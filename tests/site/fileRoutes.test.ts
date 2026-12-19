import { describe, it, expect, beforeEach } from 'vitest'
import { createApp, type Deps } from '../../src/server/app.js'
import { makeDeps, loginAs } from '../helpers.js'
import { commitSite } from './util.js'
import { MAX_FILE_TEXT } from '../../src/server/site/fileRoutes.js'

const ADMIN = 'admin.mafer.dev'

let deps: Deps
let app: ReturnType<typeof createApp>
let cookie: string

const get = (path: string, extra: Record<string, string> = {}) => app.request(path, { headers: { host: ADMIN, cookie, ...extra } })

beforeEach(async () => {
  deps = makeDeps()
  app = createApp(deps)
  cookie = await loginAs(app, deps)
})

describe('GET /api/files', () => {
  it('lista los archivos del borrador (o del nodo pedido) con tamaños, marcando los generados', async () => {
    const a = await commitSite(deps.store, { 'index.html': '<h1>hola</h1>', 'img/logo.svg': '<svg/>' })
    const b = await commitSite(deps.store, { 'index.html': '<h1>chau</h1>' })
    const body = (await (await get('/api/files')).json()) as { nodeId: string; files: { path: string; size: number; derived: boolean }[] }
    expect(body.nodeId).toBe(b.id)
    expect(body.files.find((f) => f.path === 'index.html')).toEqual({ path: 'index.html', size: 13, derived: false })
    expect(body.files.find((f) => f.path === '_derived/site.css')).toMatchObject({ derived: true })
    expect(body.files.some((f) => f.path === 'img/logo.svg')).toBe(false)
    const old = (await (await get(`/api/files?node=${a.id}`)).json()) as { files: { path: string }[] }
    expect(old.files.map((f) => f.path)).toContain('img/logo.svg')
    expect((await get('/api/files?node=nada')).status).toBe(404)
  })
  it('sin borrador: lista vacía', async () => {
    expect(await (await get('/api/files')).json()).toEqual({ nodeId: null, files: [] })
  })
  it('exige sesión y no existe en el host público', async () => {
    await commitSite(deps.store, { 'index.html': 'x' })
    expect((await get('/api/files', { cookie: '' })).status).toBe(401)
    expect((await get('/api/files/content?path=index.html', { cookie: '' })).status).toBe(401)
    expect((await get('/api/files', { host: 'mafer.dev' })).status).toBe(404)
  })
})

describe('GET /api/files/content', () => {
  it('devuelve el texto como cadena JSON, nunca como HTML ni SVG ejecutable', async () => {
    const html = '<script>alert(document.cookie)</script>'
    await commitSite(deps.store, { 'index.html': html, 'img/x.svg': '<svg onload="alert(1)"/>' })
    for (const [path, content] of [
      ['index.html', html],
      ['img/x.svg', '<svg onload="alert(1)"/>'],
    ]) {
      const res = await get(`/api/files/content?path=${encodeURIComponent(path!)}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toMatch(/^application\/json/)
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
      expect(await res.json()).toMatchObject({ path, kind: 'text', text: content, truncated: false })
    }
  })
  it('recorta los textos largos', async () => {
    await commitSite(deps.store, { 'index.html': 'x', 'big.txt': 'a'.repeat(MAX_FILE_TEXT + 10) })
    const body = (await (await get('/api/files/content?path=big.txt')).json()) as { text: string; truncated: boolean; size: number }
    expect(body.truncated).toBe(true)
    expect(body.text.length).toBe(MAX_FILE_TEXT)
    expect(body.size).toBe(MAX_FILE_TEXT + 10)
  })
  it('un binario devuelve solo metadatos', async () => {
    const node = await commitSite(deps.store, { 'index.html': 'x' })
    const png = deps.store.putBlob(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3]))
    const withPng = deps.store.commit({ parentId: node.id, manifest: { ...node.manifest, 'img/a.png': png }, summary: 'png' })
    const body = await (await get(`/api/files/content?node=${withPng.id}&path=img/a.png`)).json()
    expect(body).toEqual({ path: 'img/a.png', size: 10, kind: 'binary', mime: 'image/png' })
  })
  it('ruta inexistente o que escapa del árbol → 404', async () => {
    await commitSite(deps.store, { 'index.html': 'x' })
    for (const p of ['nada.html', '../index.html', '/etc/passwd', '%2e%2e/index.html']) expect((await get(`/api/files/content?path=${p}`)).status).toBe(404)
    expect((await get('/api/files/content')).status).toBe(400)
  })
})
