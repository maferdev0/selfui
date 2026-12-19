import { describe, it, expect, beforeEach } from 'vitest'
import { createApp } from '../src/server/app.js'
import { makeDeps, loginAs } from './helpers.js'
import { ProviderKeys } from '../src/server/llm/keys.js'

const ADMIN = 'admin.mafer.dev'
const KEY = 'sk-ant-api03-ABCDEFGHIJKLMNOP1234'
let deps: ReturnType<typeof makeDeps>
let app: ReturnType<typeof createApp>
let cookie: string

const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method,
    headers: { host: ADMIN, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

beforeEach(async () => {
  deps = makeDeps()
  app = createApp(deps)
  cookie = await loginAs(app, deps)
})

describe('ProviderKeys', () => {
  it('set/get/remove y list sin exponer la clave', () => {
    expect(deps.keys.get('anthropic')).toBeNull()
    deps.keys.set('anthropic', KEY)
    expect(deps.keys.get('anthropic')).toBe(KEY)
    const list = deps.keys.list()
    expect(list).toEqual([
      { id: 'anthropic', configured: true, last4: '1234', unreadable: false },
      { id: 'openai', configured: false, last4: null, unreadable: false },
      { id: 'google', configured: false, last4: null, unreadable: false },
    ])
    expect(JSON.stringify(list)).not.toContain(KEY)
    deps.keys.remove('anthropic')
    expect(deps.keys.get('anthropic')).toBeNull()
  })
  it('una clave cifrada con otra clave maestra se informa ilegible, get da null y se puede reemplazar', async () => {
    new ProviderKeys(deps.db, Buffer.alloc(32, 9)).set('google', 'gkey-vieja-2222')
    expect(deps.keys.get('google')).toBeNull()
    expect(deps.keys.list().find((p) => p.id === 'google')).toEqual({ id: 'google', configured: true, last4: '2222', unreadable: true })
    const res = await call('GET', '/api/providers', undefined, { cookie })
    expect(((await res.json()) as { id: string; unreadable: boolean }[]).find((p) => p.id === 'google')).toMatchObject({ unreadable: true })
    deps.keys.set('google', 'gkey-nueva-3333')
    expect(deps.keys.get('google')).toBe('gkey-nueva-3333')
    expect(deps.keys.list().find((p) => p.id === 'google')).toMatchObject({ unreadable: false, last4: '3333' })
  })
  it('set reemplaza la clave existente', () => {
    deps.keys.set('openai', 'aaaa1111')
    deps.keys.set('openai', 'bbbb2222')
    expect(deps.keys.get('openai')).toBe('bbbb2222')
  })
  it('la columna en SQLite no contiene el texto plano', () => {
    deps.keys.set('anthropic', KEY)
    const rows = deps.db.prepare('SELECT * FROM provider_keys').all()
    expect(JSON.stringify(rows)).not.toContain(KEY)
    expect(JSON.stringify(rows)).not.toContain('ABCDEFGHIJKLMNOP')
  })
})

describe('rutas /api/providers', () => {
  it('exigen sesión', async () => {
    expect((await call('GET', '/api/providers')).status).toBe(401)
    expect((await call('PUT', '/api/providers/openai', { apiKey: 'x' })).status).toBe(401)
    expect((await call('DELETE', '/api/providers/openai')).status).toBe(401)
  })
  it('PUT guarda, GET lista sin la clave completa, DELETE borra', async () => {
    const put = await call('PUT', '/api/providers/anthropic', { apiKey: KEY }, { cookie })
    expect(put.status).toBe(200)
    expect(await put.text()).not.toContain(KEY)
    const res = await call('GET', '/api/providers', undefined, { cookie })
    const text = await res.text()
    expect(text).not.toContain(KEY)
    expect(JSON.parse(text)).toContainEqual({ id: 'anthropic', configured: true, last4: '1234', unreadable: false })
    expect(deps.keys.get('anthropic')).toBe(KEY)
    expect((await call('DELETE', '/api/providers/anthropic', undefined, { cookie })).status).toBe(200)
    expect(deps.keys.get('anthropic')).toBeNull()
  })
  it('id desconocido → 400', async () => {
    expect((await call('PUT', '/api/providers/foo', { apiKey: 'abcd1234' }, { cookie })).status).toBe(400)
    expect((await call('DELETE', '/api/providers/foo', undefined, { cookie })).status).toBe(400)
  })
  it('apiKey inválida → 400', async () => {
    expect((await call('PUT', '/api/providers/openai', { apiKey: '' }, { cookie })).status).toBe(400)
    expect((await call('PUT', '/api/providers/openai', {}, { cookie })).status).toBe(400)
    expect((await call('PUT', '/api/providers/openai', { apiKey: '1234567' }, { cookie })).status).toBe(400)
    expect((await call('PUT', '/api/providers/openai', { apiKey: '12345678' }, { cookie })).status).toBe(200)
  })
  it('no existen en el host público', async () => {
    expect((await app.request('/api/providers', { headers: { host: 'mafer.dev', cookie } })).status).toBe(404)
  })
})
