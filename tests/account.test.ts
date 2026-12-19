import { describe, it, expect, beforeEach } from 'vitest'
import { createApp, type Deps } from '../src/server/app.js'
import { makeDeps, loginAs } from './helpers.js'

const ADMIN = 'admin.mafer.dev'
const PASSWORD = 'una-clave-larga-123'

let deps: Deps
let app: ReturnType<typeof createApp>
let cookie: string

const change = (body: unknown, c = cookie, extra: Record<string, string> = {}) =>
  app.request('/api/account/password', {
    method: 'POST',
    headers: { host: ADMIN, cookie: c, 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.7', ...extra },
    body: JSON.stringify(body),
  })
const me = (c: string) => app.request('/api/me', { headers: { host: ADMIN, cookie: c } })
const login = async (password: string) => {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { host: ADMIN, 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.8' },
    body: JSON.stringify({ username: 'tester', password }),
  })
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' }
}

beforeEach(async () => {
  deps = makeDeps()
  app = createApp(deps)
  cookie = await loginAs(app, deps)
})

describe('POST /api/account/password', () => {
  it('con la actual correcta cambia la contraseña, invalida las otras sesiones y deja la actual', async () => {
    const other = (await login(PASSWORD)).cookie
    expect((await me(other)).status).toBe(200)
    const res = await change({ current: PASSWORD, next: 'otra-clave-bien-larga' })
    expect(res.status).toBe(200)
    expect((await me(cookie)).status).toBe(200)
    expect((await me(other)).status).toBe(401)
    expect((await login(PASSWORD)).status).toBe(401)
    expect((await login('otra-clave-bien-larga')).status).toBe(200)
  })

  it('con la actual incorrecta → 401 y nada cambia', async () => {
    const other = (await login(PASSWORD)).cookie
    const res = await change({ current: 'no-es-esta-clave', next: 'otra-clave-bien-larga' })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'invalid credentials' })
    expect((await me(other)).status).toBe(200)
    expect((await login(PASSWORD)).status).toBe(200)
  })

  it('los intentos fallidos cuentan por usuario: al sexto → 429, aun con la correcta y cambiando X-Forwarded-For', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await change({ current: 'no-es-esta-clave', next: 'otra-clave-bien-larga' }, cookie, { 'x-forwarded-for': `10.9.0.${i}` })
      expect(res.status).toBe(401)
    }
    for (const ip of ['10.0.0.7', '10.0.0.9', '203.0.113.5']) {
      expect((await change({ current: PASSWORD, next: 'otra-clave-bien-larga' }, cookie, { 'x-forwarded-for': ip })).status).toBe(429)
    }
    expect((await login(PASSWORD)).status).toBe(200)
  })

  it('la nueva sigue la política de la instalación (10 a 1024 caracteres)', async () => {
    expect((await change({ current: PASSWORD, next: 'corta' })).status).toBe(400)
    expect((await change({ current: PASSWORD, next: 'x'.repeat(1025) })).status).toBe(400)
    expect((await change({ current: PASSWORD })).status).toBe(400)
    expect((await login(PASSWORD)).status).toBe(200)
  })

  it('exige sesión, origen de admin y no existe en el host público', async () => {
    expect((await change({ current: PASSWORD, next: 'otra-clave-bien-larga' }, '')).status).toBe(401)
    expect((await change({ current: PASSWORD, next: 'otra-clave-bien-larga' }, cookie, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await change({ current: PASSWORD, next: 'otra-clave-bien-larga' }, cookie, { host: 'mafer.dev' })).status).toBe(404)
    expect((await login(PASSWORD)).status).toBe(200)
  })
})
