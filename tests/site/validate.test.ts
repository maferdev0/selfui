import { beforeEach, describe, expect, it } from 'vitest'
import { openDb } from '../../src/server/db.js'
import { Settings } from '../../src/server/settings.js'
import { VersionStore } from '../../src/server/versions/store.js'
import { finalizeManifest } from '../../src/server/site/validate.js'
import { renderPage } from '../../src/server/site/render.js'
import { commitSite, SITE } from './util.js'

let store: VersionStore
beforeEach(() => {
  const db = openDb(':memory:')
  store = new VersionStore(db, ':memory:', new Settings(db))
})

const fin = (m: Record<string, string>) => finalizeManifest(store, m, SITE)
const manifestOf = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([p, c]) => [p, store.putBlob(Buffer.from(c))]))

describe('finalizeManifest', () => {
  it('agrega _derived/site.css y descarta _derived heredado', async () => {
    const m = manifestOf({ 'index.html': '<p class="text-center">x</p>', '_derived/viejo.css': 'x' })
    const { manifest, errors } = await fin(m)
    expect(errors).toEqual([])
    expect(Object.keys(manifest).sort()).toEqual(['_derived/site.css', 'index.html'])
    expect(store.getBlob(manifest['_derived/site.css']!).toString()).toContain('.text-center')
    expect(m['_derived/viejo.css']).toBeDefined() // no muta la entrada
  })
  it('plantilla con sintaxis inválida → errors no vacío', async () => {
    const { errors } = await fin(manifestOf({ 'index.html': 'ok', 'rota.html': '{% if %}' }))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('rota.html')
  })
  it('bucle {% for i in (1..100000000) %} corta y reporta', async () => {
    const { errors } = await fin(manifestOf({ 'index.html': '{% for i in (1..100000000) %}{{ i }}{% endfor %}' }))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/index\.html.*limit exceeded/)
  })
  it('bucle anidado corta por renderLimit y reporta', async () => {
    const t0 = Date.now()
    const { errors } = await fin(manifestOf({ 'index.html': '{% for i in (1..5000) %}{% for j in (1..5000) %}{% endfor %}{% endfor %}' }))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/index\.html.*template render limit exceeded/)
    expect(Date.now() - t0).toBeLessThan(5000)
  }, 10_000)
  it('parcial inexistente reporta la página y el parcial', async () => {
    const { errors } = await fin(manifestOf({ 'blog/index.html': "{% render 'no-existe' %}" }))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('blog/index.html')
    expect(errors[0]).toContain('no-existe')
  })
  it('un parcial no puede leer fuera de _partials/', async () => {
    const { errors } = await fin(
      manifestOf({ 'a.html': "{% render '../secreto' %}", 'b.html': "{% include '/etc/passwd' %}", 'secreto.html': 'S', '_partials/ok.html': 'ok' }),
    )
    expect(errors).toHaveLength(2)
    expect(errors[0]).toMatch(/^a\.html: .*secreto/)
    expect(errors[1]).toMatch(/^b\.html: .*etc\/passwd/)
  })
  it('valida cada página con el mismo page.path que al servirla', async () => {
    const { errors } = await fin(manifestOf({ 'index.html': "{% if page.path == '/' %}{% render 'missing' %}{% endif %}" }))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^index\.html: .*missing/)
  })
  it('styles.css no puede importar archivos que no son .css ni de carpetas _…', async () => {
    for (const [path, input] of [
      ['_forms/x.json', '@import "./_forms/x.json";'],
      ['_privado/x.css', '@import "./_privado/x.css";'],
    ]) {
      const { errors } = await fin(manifestOf({ 'index.html': 'x', 'styles.css': `@import "tailwindcss";\n${input}`, [path!]: path === '_forms/x.json' ? '{"fields":[]}' : '.x { color: red }' }))
      expect(errors, input).toHaveLength(1)
      expect(errors[0]).toMatch(/^styles\.css: /)
    }
  })
  it('demasiadas clases candidatas o fuentes demasiado grandes → error', async () => {
    const many = Array.from({ length: 50_001 }, (_, i) => `c${i}`).join(' ')
    const big = 'a '.repeat(5 * 1024 * 1024)
    const tooMany = await fin(manifestOf({ 'index.html': many }))
    expect(tooMany.errors.join()).toMatch(/styles\.css: .*50000/)
    const tooBig = await fin(manifestOf({ 'a.txt': big, 'b.txt': big, 'c.txt': big, 'd.txt': big + 'x' }))
    expect(tooBig.errors.join()).toMatch(/styles\.css: .*bytes/)
  }, 20_000)
  it('styles.css que no compila → error en styles.css, sin site.css', async () => {
    const { manifest, errors } = await fin(manifestOf({ 'index.html': 'x', 'styles.css': '@import "inexistente";' }))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^styles\.css: /)
    expect(manifest['_derived/site.css']).toBeUndefined()
  })
  it('no renderiza páginas dentro de carpetas _…', async () => {
    const { errors } = await fin(manifestOf({ 'index.html': 'x', '_partials/roto.html': '{% if %}', '_drafts/p.html': '{% if %}' }))
    expect(errors).toEqual([])
  })
  it('JSON de colección inválido es aviso, no error', async () => {
    const res = await fin(
      manifestOf({ 'index.html': 'x', '_collections/n/schema.json': '{"label":"N","fields":[]}', '_collections/n/entries/a.json': '{' }),
    )
    expect(res.errors).toEqual([])
    expect(res.warnings.join()).toContain('a.json')
  })
})

describe('nodo con errores', () => {
  it('no se puede publicar y el publicado no cambia', async () => {
    const good = await commitSite(store, { 'index.html': 'bueno' })
    store.publish(good.id)
    const bad = await commitSite(store, { 'index.html': '{% for %}' })
    expect(bad.hasErrors).toBe(true)
    expect(() => store.publish(bad.id)).toThrow()
    expect(store.published()!.id).toBe(good.id)
    expect((await renderPage(store.published()!, store, '/', SITE)).body.toString()).toBe('bueno')
  })
})
