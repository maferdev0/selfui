import { beforeEach, describe, expect, it } from 'vitest'
import { createApp, type Deps } from '../../src/server/app.js'
import { loginAs, makeDeps } from '../helpers.js'
import { commitSite, SITE } from './util.js'
import { finalizeManifest } from '../../src/server/site/validate.js'

let deps: Deps
let app: ReturnType<typeof createApp>

const FORM = JSON.stringify({
  successMessage: 'Gracias',
  fields: [
    { name: 'name', type: 'text', required: true, maxLength: 10 },
    { name: 'email', type: 'email', required: true },
    { name: 'msg', type: 'textarea' },
    { name: 'topic', type: 'select', options: ['a', 'b'] },
    { name: 'ok', type: 'checkbox' },
  ],
})

beforeEach(async () => {
  deps = makeDeps()
  app = createApp(deps)
  const n = await commitSite(deps.store, { 'index.html': 'x', '_forms/contact.json': FORM })
  deps.store.publish(n.id)
})

let ipN = 0
const post = (name: string, body: unknown, opts: { ip?: string; form?: boolean; headers?: Record<string, string> } = {}) =>
  app.request(`/_forms/${name}`, {
    method: 'POST',
    headers: {
      host: 'mafer.dev',
      'x-forwarded-for': opts.ip ?? `9.9.9.${++ipN}`,
      'content-type': opts.form ? 'application/x-www-form-urlencoded' : 'application/json',
      ...(opts.headers ?? {}),
    },
    body: opts.form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body),
  })
const rows = () => deps.db.prepare('SELECT * FROM submissions ORDER BY id').all() as { id: number; form: string; data: string; ip_hash: string; read: number }[]
const good = { name: ' Ana ', email: 'a@b.co' }

describe('envío público', () => {
  it('guarda un envío válido, recorta y descarta campos no declarados', async () => {
    const r = await post('contact', { ...good, extra: 'x', ok: true })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, message: 'Gracias' })
    const [row] = rows()
    expect(JSON.parse(row!.data)).toEqual({ name: 'Ana', email: 'a@b.co', ok: true })
    expect(row!.ip_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(row!.ip_hash).not.toContain('9.9.9')
  })
  it('requerido faltante -> 422 con el campo', async () => {
    const r = await post('contact', { email: 'a@b.co' })
    expect(r.status).toBe(422)
    const j = (await r.json()) as { ok: boolean; errors: Record<string, string> }
    expect(j.ok).toBe(false)
    expect(Object.keys(j.errors)).toEqual(['name'])
    expect(rows()).toHaveLength(0)
  })
  it('email inválido, select fuera de opciones y maxLength -> 422', async () => {
    const r = await post('contact', { name: 'x'.repeat(11), email: 'nope', topic: 'z' })
    expect(r.status).toBe(422)
    expect(Object.keys(((await r.json()) as { errors: object }).errors).sort()).toEqual(['email', 'name', 'topic'])
  })
  it('_hp relleno -> 200 sin fila', async () => {
    const r = await post('contact', { ...good, _hp: 'bot' })
    expect(r.status).toBe(200)
    expect(((await r.json()) as { ok: boolean }).ok).toBe(true)
    expect(rows()).toHaveLength(0)
  })
  it('sexto envío de la misma IP -> 429', async () => {
    for (let i = 0; i < 5; i++) expect((await post('contact', good, { ip: '1.2.3.4' })).status).toBe(200)
    expect((await post('contact', good, { ip: '1.2.3.4' })).status).toBe(429)
    expect((await post('contact', good, { ip: '1.2.3.5' })).status).toBe(200)
  })
  it('formulario solo en borrador, inexistente o con nombre inválido -> 404', async () => {
    await commitSite(deps.store, { 'index.html': 'x', '_forms/draft.json': FORM })
    expect((await post('draft', good)).status).toBe(404)
    expect((await post('nope', good)).status).toBe(404)
    expect((await post('..%2Fx', good)).status).toBe(404)
    expect((await post('Contact', good)).status).toBe(404)
  })
  it('GET /_forms/x sigue siendo 404', async () => {
    expect((await app.request('/_forms/contact', { headers: { host: 'mafer.dev' } })).status).toBe(404)
  })
  it('cuerpo mayor de 64 KB -> 413', async () => {
    const r = await post('contact', { ...good, msg: 'x'.repeat(70_000) })
    expect(r.status).toBe(413)
  })
  it('JSON roto -> 400', async () => {
    const r = await app.request('/_forms/contact', { method: 'POST', headers: { host: 'mafer.dev', 'content-type': 'application/json', 'x-forwarded-for': '7.7.7.7' }, body: '{' })
    expect(r.status).toBe(400)
  })
  it('definición mal formada -> 404', async () => {
    // se salta finalizeManifest (que lo rechazaría) para simular un nodo ya publicado con definición rota
    const manifest = { 'index.html': deps.store.putBlob(Buffer.from('x')), '_forms/bad.json': deps.store.putBlob(Buffer.from('{nope')) }
    deps.store.publish(deps.store.commit({ parentId: deps.store.draft()?.id ?? null, manifest, errors: [], summary: 't' }).id)
    expect((await post('bad', good)).status).toBe(404)
  })
  it('formulario HTML: 303 de vuelta al Referer con ?enviado=1 o ?error=1', async () => {
    const ok = await post('contact', good, { form: true, headers: { referer: 'https://mafer.dev/contacto?x=1', accept: 'text/html' } })
    expect(ok.status).toBe(303)
    expect(ok.headers.get('location')).toBe('/contacto?enviado=1')
    const bad = await post('contact', { email: 'a@b.co' }, { form: true, headers: { referer: 'https://mafer.dev/contacto', accept: 'text/html' } })
    expect(bad.status).toBe(303)
    expect(bad.headers.get('location')).toBe('/contacto?error=1')
    const other = await post('contact', good, { form: true, headers: { referer: 'https://evil.com/x', accept: 'text/html' } })
    expect(other.headers.get('location')).toBe('/?enviado=1')
    expect(rows()).toHaveLength(2)
  })
  it('urlencoded con Accept json devuelve JSON; checkbox "on" es true', async () => {
    const r = await post('contact', { ...good, ok: 'on' }, { form: true, headers: { accept: 'application/json' } })
    expect(r.status).toBe(200)
    expect(JSON.parse(rows()[0]!.data).ok).toBe(true)
  })
})

describe('validación de definiciones', () => {
  it('finalizeManifest reporta _forms mal formados', async () => {
    const m = { 'index.html': deps.store.putBlob(Buffer.from('x')), '_forms/a.json': deps.store.putBlob(Buffer.from('{nope')), '_forms/b.json': deps.store.putBlob(Buffer.from('{"fields":[{"name":"x","type":"wat"}]}')), '_forms/Bad Name.json': deps.store.putBlob(Buffer.from(FORM)) }
    const fin = await finalizeManifest(deps.store, m, SITE)
    expect(fin.errors.filter((e) => e.includes('_forms/'))).toHaveLength(3)
  })
})

describe('bandeja de envíos (admin)', () => {
  const a = (path: string, cookie: string | undefined, init: RequestInit = {}) =>
    app.request(path, { ...init, headers: { host: 'admin.mafer.dev', ...(cookie ? { cookie } : {}), ...(init.headers ?? {}) } })

  it('exige sesión', async () => {
    expect((await a('/api/submissions', undefined)).status).toBe(401)
    expect((await a('/api/submissions/1', undefined, { method: 'DELETE' })).status).toBe(401)
  })
  it('lista paginada, filtra por formulario, marca leído y borra; sobrevive al borrado del formulario', async () => {
    const cookie = await loginAs(app, deps)
    for (let i = 0; i < 52; i++) deps.db.prepare("INSERT INTO submissions (form, data, ip_hash, created_at) VALUES ('contact', ?, 'h', ?)").run(JSON.stringify({ i }), 1000 + i)
    deps.db.prepare("INSERT INTO submissions (form, data, ip_hash, created_at) VALUES ('gone', '{}', 'h', 5)").run()
    const p1 = (await (await a('/api/submissions?form=contact', cookie)).json()) as { items: { id: number; data: { i: number } }[]; total: number; unread: number }
    expect(p1.total).toBe(52)
    expect(p1.unread).toBe(52)
    expect(p1.items).toHaveLength(50)
    expect(p1.items[0]!.data.i).toBe(51)
    const p2 = (await (await a('/api/submissions?form=contact&page=2', cookie)).json()) as { items: unknown[] }
    expect(p2.items).toHaveLength(2)
    const all = (await (await a('/api/submissions', cookie)).json()) as { total: number }
    expect(all.total).toBe(53)
    const gone = (await (await a('/api/submissions?form=gone', cookie)).json()) as { items: { id: number }[] }
    expect(gone.items).toHaveLength(1)
    const id = gone.items[0]!.id
    expect((await a(`/api/submissions/${id}`, cookie, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"read":true}' })).status).toBe(200)
    expect(rows().find((r) => r.id === id)!.read).toBe(1)
    const u = (await (await a('/api/submissions?form=contact', cookie)).json()) as { unread: number }
    expect(u.unread).toBe(52)
    expect((await a(`/api/submissions/${id}`, cookie, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"read":"x"}' })).status).toBe(400)
    expect((await a(`/api/submissions/${id}`, cookie, { method: 'DELETE' })).status).toBe(200)
    expect((await a(`/api/submissions/${id}`, cookie, { method: 'DELETE' })).status).toBe(404)
  })
})
