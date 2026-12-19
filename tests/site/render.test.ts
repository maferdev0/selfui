import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '../../src/server/db.js'
import { Settings } from '../../src/server/settings.js'
import { VersionStore } from '../../src/server/versions/store.js'
import { PAGE_CACHE_MAX, renderPage, resolvePath, type PageCache } from '../../src/server/site/render.js'
import { loadCollections } from '../../src/server/site/collections.js'
import { compileTailwind } from '../../src/server/site/tailwind.js'
import { commitSite, SITE } from './util.js'

let store: VersionStore
beforeEach(() => {
  const db = openDb(':memory:')
  store = new VersionStore(db, ':memory:', new Settings(db))
})

const text = (r: { body: string | Buffer }) => r.body.toString()

describe('resolvePath', () => {
  const m = { 'index.html': 'h', 'a.html': 'h', 'b/index.html': 'h', 'img/x.png': 'h', '_partials/h.html': 'h', 'c/_x.html': 'h', '_derived/site.css': 'h' }
  it.each([
    ['/', 'index.html'],
    ['/a', 'a.html'],
    ['/a.html', 'a.html'],
    ['/b', 'b/index.html'],
    ['/b/', 'b/index.html'],
    ['/img/x.png', 'img/x.png'],
    ['/assets/site.css', '_derived/site.css'],
    ['/%61.html', 'a.html'],
  ])('%s → %s', (url, path) => expect(resolvePath(m, url)).toBe(path))
  it.each(['/_partials/h.html', '/_partials/h', '/c/_x.html', '/_derived/site.css', '/nada', '/../a.html', '/a/../a.html', '/%2e%2e/a.html', '/a%00.html', '/%E0%A4%A', '/a\u202e.html', '/b//', '/a\\b'])(
    '%j → null',
    (url) => expect(resolvePath(m, url)).toBeNull(),
  )
})

describe('renderPage', () => {
  it('resuelve /, /a → a.html y /a → a/index.html', async () => {
    const node = await commitSite(store, { 'index.html': 'inicio', 'a.html': 'pagina a', 'b/index.html': 'pagina b' })
    expect(text(await renderPage(node, store, '/', SITE))).toBe('inicio')
    expect(text(await renderPage(node, store, '/a', SITE))).toBe('pagina a')
    const b = await renderPage(node, store, '/b', SITE)
    expect([b.status, text(b), b.contentType]).toEqual([200, 'pagina b', 'text/html; charset=utf-8'])
  })
  it('rutas _… dan 404', async () => {
    const node = await commitSite(store, { 'index.html': 'x', '_partials/h.html': 'parcial', '_collections/x/schema.json': '{"label":"X","fields":[]}' })
    for (const url of ['/_collections/x/schema.json', '/_partials/h.html', '/_partials/h']) {
      expect((await renderPage(node, store, url, SITE)).status).toBe(404)
    }
  })
  it('render incluye parciales y colecciones', async () => {
    const node = await commitSite(store, {
      'index.html': "{% render 'cabecera', titulo: 'Hola' %}<ul>{% for n in collections.noticias.entries %}<li>{{ n.titulo }}</li>{% endfor %}</ul>{{ site.name }}|{{ site.url }}|{{ page.path }}",
      '_partials/cabecera.html': '<h1>{{ titulo }}</h1>',
      '_collections/noticias/schema.json': JSON.stringify({ label: 'Noticias', fields: [{ name: 'titulo', type: 'text', required: true }] }),
      '_collections/noticias/entries/1.json': '{"titulo":"Uno"}',
      '_collections/noticias/entries/2.json': '{"titulo":"Dos"}',
    })
    expect(text(await renderPage(node, store, '/', SITE))).toBe('<h1>Hola</h1><ul><li>Uno</li><li>Dos</li></ul>Mafer|https://mafer.dev|/')
  })
  it('entrada con campo faltante renderiza vacío, no lanza', async () => {
    const node = await commitSite(store, {
      'index.html': '{% for n in collections.noticias.entries %}[{{ n.titulo }}|{{ n.cuerpo }}|{{ n.orden }}]{% endfor %}',
      '_collections/noticias/schema.json': JSON.stringify({
        label: 'Noticias',
        fields: [
          { name: 'titulo', type: 'text' },
          { name: 'cuerpo', type: 'richtext' },
          { name: 'orden', type: 'number' },
        ],
      }),
      '_collections/noticias/entries/1.json': '{"titulo":"Uno"}',
    })
    expect(node.errors).toEqual([])
    expect(text(await renderPage(node, store, '/', SITE))).toBe('[Uno||]')
  })
  it('usa 404.html del nodo si existe', async () => {
    const node = await commitSite(store, { 'index.html': 'x', '404.html': 'no está {{ page.path }}' })
    const r = await renderPage(node, store, '/nada', SITE)
    expect([r.status, text(r)]).toEqual([404, 'no está /nada'])
    const bare = await commitSite(store, { 'index.html': 'x' })
    expect((await renderPage(bare, store, '/nada', SITE)).status).toBe(404)
  })
  it('escapa la salida por defecto y `raw` la deja tal cual', async () => {
    const node = await commitSite(store, {
      'index.html': '{% for n in collections.n.entries %}{{ n.t }}|{{ n.cuerpo | raw }}{% endfor %}',
      '_collections/n/schema.json': JSON.stringify({ label: 'N', fields: [{ name: 't', type: 'text' }, { name: 'cuerpo', type: 'richtext' }] }),
      '_collections/n/entries/1.json': JSON.stringify({ t: '<script>alert(1)</script>', cuerpo: '<p>Hola <b>mundo</b></p>' }),
    })
    expect(text(await renderPage(node, store, '/', SITE))).toBe('&lt;script&gt;alert(1)&lt;/script&gt;|<p>Hola <b>mundo</b></p>')
  })
  it('page.path es la URL canónica de la página', async () => {
    const node = await commitSite(store, { 'index.html': '{{ page.path }}', 'a.html': '{{ page.path }}', 'b/index.html': '{{ page.path }}' })
    expect(text(await renderPage(node, store, '/index.html', SITE))).toBe('/')
    expect(text(await renderPage(node, store, '/a.html', SITE))).toBe('/a')
    expect(text(await renderPage(node, store, '/b/', SITE))).toBe('/b')
  })
  it('un fallo al renderizar responde 500 genérico y lo registra', async () => {
    const node = store.commit({ parentId: null, manifest: { 'index.html': store.putBlob(Buffer.from("{% render 'falta' %}")) }, summary: 's' })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const r = await renderPage(node, store, '/', SITE)
      expect([r.status, text(r)]).toEqual([500, 'Error al renderizar la página'])
      expect(spy).toHaveBeenCalledTimes(1)
      expect(String(spy.mock.calls[0]![0])).toMatch(/index\.html.*falta/)
    } finally {
      spy.mockRestore()
    }
  })
  it('la caché de páginas no pasa de 500 entradas', async () => {
    const node = await commitSite(store, { 'index.html': 'x' })
    const cache: PageCache = new Map()
    for (let i = 0; i < PAGE_CACHE_MAX; i++) cache.set(`p${i}.html`, { status: 200, body: '', contentType: 'text/html', etag: '' })
    await renderPage(node, store, '/', SITE, cache)
    expect(cache.size).toBe(PAGE_CACHE_MAX)
    expect(cache.has('p0.html')).toBe(false)
    expect(cache.has('index.html')).toBe(true)
  })
  it('sirve archivos no HTML como bytes con su tipo, sin Liquid', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2])
    const node = store.commit({ parentId: null, manifest: { 'img/x.png': store.putBlob(png), 'app.js': store.putBlob(Buffer.from('let a = "{{ x }}"')) }, summary: 's' })
    const r = await renderPage(node, store, '/img/x.png', SITE)
    expect(r.status).toBe(200)
    expect(r.contentType).toBe('image/png')
    expect(Buffer.compare(r.body as Buffer, png)).toBe(0)
    const js = await renderPage(node, store, '/app.js', SITE)
    expect(js.contentType).toBe('text/javascript; charset=utf-8')
    expect(text(js)).toBe('let a = "{{ x }}"')
  })
})

describe('loadCollections', () => {
  const files: Record<string, string> = {
    '_collections/n/schema.json': JSON.stringify({ label: 'N', fields: [{ name: 't', type: 'text' }, { name: 'ok', type: 'boolean' }, { name: 'd', type: 'date' }] }),
    '_collections/n/entries/b.json': '{"t":"B","extra":1,"ok":true}',
    '_collections/n/entries/a.json': '{"t":"A"}',
    '_collections/n/entries/rota.json': '{no es json',
    '_collections/mala/schema.json': '[]',
  }
  const read = (p: string) => (p in files ? Buffer.from(files[p]!) : null)
  const list = (prefix: string) => Object.keys(files).filter((p) => p.startsWith(prefix)).sort()
  it('tolera faltantes, ignora sobrantes y omite JSON inválido con aviso', () => {
    const warnings: string[] = []
    const cols = loadCollections(read, list, (w) => warnings.push(w))
    expect(Object.keys(cols)).toEqual(['n'])
    expect(cols.n!.schema.label).toBe('N')
    expect(cols.n!.entries).toEqual([
      { id: 'a', t: 'A', ok: null, d: '' },
      { id: 'b', t: 'B', ok: true, d: '' },
    ])
    expect(warnings.some((w) => w.includes('rota.json'))).toBe(true)
    expect(warnings.some((w) => w.includes('mala'))).toBe(true)
  })
})

describe('compileTailwind', () => {
  it('genera solo las clases usadas en HTML y Liquid', async () => {
    const css = await compileTailwind(new Map([['index.html', Buffer.from('<div class="bg-red-500 md:p-4 {{ x }}">')]]))
    expect(css).toContain('.bg-red-500')
    expect(css).toContain('md\\:p-4')
    expect(css).not.toContain('.bg-blue-500')
  })
  it('usa styles.css del árbol como entrada', async () => {
    const css = await compileTailwind(
      new Map([
        ['styles.css', Buffer.from('@import "tailwindcss";\n@theme { --color-marca: #123456; }\n.propia { color: red; }')],
        ['index.html', Buffer.from('<p class="text-marca">')],
      ]),
    )
    expect(css).toContain('.text-marca')
    expect(css).toContain('#123456')
    expect(css).toContain('.propia')
  })
  it('no lee archivos del disco ni carga plugins', async () => {
    for (const input of ['@import "/etc/passwd";', '@import "../package.json";', '@import "tailwindcss";\n@plugin "./x.js";', '@config "./tailwind.config.js";']) {
      await expect(compileTailwind(new Map([['styles.css', Buffer.from(input)]]))).rejects.toThrow()
    }
  })
  it('no importa archivos que no son .css ni de carpetas _…', async () => {
    for (const [path, input] of [
      ['_forms/x.json', '@import "./_forms/x.json";'],
      ['_privado/x.css', '@import "./_privado/x.css";'],
      ['x.json', '@import "./x.json";'],
    ]) {
      await expect(compileTailwind(new Map([['styles.css', Buffer.from(input!)], [path!, Buffer.from('.x { color: red }')]]))).rejects.toThrow()
    }
  })
  it('importa otro css del árbol', async () => {
    const css = await compileTailwind(
      new Map([
        ['styles.css', Buffer.from('@import "tailwindcss";\n@import "./css/extra.css";')],
        ['css/extra.css', Buffer.from('.extra { color: blue; }')],
      ]),
    )
    expect(css).toContain('.extra')
  })
})
