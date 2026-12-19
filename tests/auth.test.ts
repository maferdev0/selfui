import { describe, it, expect, beforeEach } from 'vitest'
import { createApp } from '../src/server/app.js'
import { ensureInstallToken } from '../src/server/auth/install.js'
import { RateLimiter } from '../src/server/auth/ratelimit.js'
import { createSession, getSessionUser } from '../src/server/auth/sessions.js'
import { makeDeps, loginAs } from './helpers.js'

const ADMIN = 'admin.mafer.dev'
let deps: ReturnType<typeof makeDeps>
let app: ReturnType<typeof createApp>

const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method,
    headers: { host: ADMIN, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const post = (path: string, body: unknown, headers?: Record<string, string>) => call('POST', path, body, headers)
const get = (path: string, headers?: Record<string, string>) => call('GET', path, undefined, headers)

beforeEach(() => {
  deps = makeDeps()
  app = createApp(deps)
})

describe('instalación', () => {
  it('la clave sirve una vez y crea el usuario', async () => {
    const token = ensureInstallToken(deps.db)!
    expect(token).toMatch(/^([A-Z2-7]{4}-){12}[A-Z2-7]{1,4}$/)
    const ok = await post('/api/auth/install', { token, username: 'martin', password: 'una-clave-larga' })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('set-cookie')).toMatch(/selfui_session=.*HttpOnly.*SameSite=Strict/i)
    const again = await post('/api/auth/install', { token, username: 'x', password: 'otra-clave-larga' })
    expect(again.status).toBe(409)
    expect(ensureInstallToken(deps.db)).toBeNull()
  })
  it('clave incorrecta → 401 y al sexto intento → 429', async () => {
    ensureInstallToken(deps.db)
    for (let i = 0; i < 5; i++) {
      const r = await post('/api/auth/install', { token: 'MALA', username: 'a', password: 'una-clave-larga' })
      expect(r.status).toBe(401)
    }
    expect((await post('/api/auth/install', { token: 'MALA', username: 'a', password: 'una-clave-larga' })).status).toBe(429)
  })
  it('el límite es por IP: la que agrega el proxy, a la derecha de X-Forwarded-For', async () => {
    ensureInstallToken(deps.db)
    for (let i = 0; i < 5; i++) await post('/api/auth/install', { token: 'MALA', username: 'a', password: 'una-clave-larga' }, { 'x-forwarded-for': '10.0.0.1, 1.1.1.1' })
    const blocked = await post('/api/auth/install', { token: 'MALA', username: 'a', password: 'una-clave-larga' }, { 'x-forwarded-for': '1.1.1.1' })
    expect(blocked.status).toBe(429)
    const other = await post('/api/auth/install', { token: 'MALA', username: 'a', password: 'una-clave-larga' }, { 'x-forwarded-for': '2.2.2.2' })
    expect(other.status).toBe(401)
  })
  it('contraseña de menos de 10 caracteres → 400', async () => {
    const token = ensureInstallToken(deps.db)!
    const r = await post('/api/auth/install', { token, username: 'martin', password: 'corta' })
    expect(r.status).toBe(400)
  })
  it('acepta la clave sin guiones y en minúsculas', async () => {
    const token = ensureInstallToken(deps.db)!
    const r = await post('/api/auth/install', { token: token.replace(/-/g, '').toLowerCase(), username: 'martin', password: 'una-clave-larga' })
    expect(r.status).toBe(200)
  })
  it('auth/state refleja instalación y sesión', async () => {
    expect(await (await get('/api/auth/state')).json()).toEqual({ installed: false, authenticated: false, locale: 'es' })
    const cookie = await loginAs(app, deps)
    expect(await (await get('/api/auth/state', { cookie })).json()).toEqual({ installed: true, authenticated: true, locale: 'es' })
  })
})

describe('sesiones', () => {
  it('rutas protegidas sin sesión → 401', async () => {
    expect((await get('/api/me')).status).toBe(401)
  })
  it('login correcto da sesión; logout la invalida', async () => {
    await loginAs(app, deps)
    const bad = await post('/api/auth/login', { username: 'tester', password: 'incorrecta-123' })
    expect(bad.status).toBe(401)
    const login = await post('/api/auth/login', { username: 'tester', password: 'una-clave-larga-123' })
    expect(login.status).toBe(200)
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!
    const me = await get('/api/me', { cookie })
    expect(await me.json()).toEqual({ username: 'tester' })
    expect((await post('/api/auth/logout', {}, { cookie })).status).toBe(200)
    expect((await get('/api/me', { cookie })).status).toBe(401)
  })
  it('login con usuario inexistente → 401 y al sexto intento → 429', async () => {
    for (let i = 0; i < 5; i++) expect((await post('/api/auth/login', { username: 'nadie', password: 'cualquiera-123' })).status).toBe(401)
    expect((await post('/api/auth/login', { username: 'nadie', password: 'cualquiera-123' })).status).toBe(429)
  })
  it('una sesión vencida se rechaza y se borra', async () => {
    await loginAs(app, deps)
    const uid = (deps.db.prepare('SELECT id FROM users').get() as { id: number }).id
    const token = createSession(deps.db, uid, 0) // venció hace décadas
    expect(getSessionUser(deps.db, token)).toBeNull()
    expect(deps.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE expires_at <= ?').get(Date.now())).toEqual({ n: 0 })
    expect((await get('/api/me', { cookie: `selfui_session=${token}` })).status).toBe(401)
  })
  it('en producción la cookie es __Host- (Secure, Path=/, sin Domain); en desarrollo, el nombre simple sin Secure', async () => {
    const prod = makeDeps()
    prod.config.production = true
    const prodApp = createApp(prod)
    const cookie = await loginAs(prodApp, prod)
    expect(cookie).toMatch(/^__Host-selfui_session=/)
    const t = ensureInstallToken(deps.db)!
    const prodRes = await prodApp.request('/api/auth/login', {
      method: 'POST',
      headers: { host: ADMIN, 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'tester', password: 'una-clave-larga-123' }),
    })
    const set = prodRes.headers.get('set-cookie')!
    expect(set).toMatch(/^__Host-selfui_session=/)
    expect(set).toMatch(/; Secure/i)
    expect(set).toMatch(/; Path=\//i)
    expect(set).not.toMatch(/Domain=/i)
    const prodGet = (c: string) => prodApp.request('/api/me', { headers: { host: ADMIN, cookie: c } })
    expect((await prodGet(cookie)).status).toBe(200)
    // Una cookie sin prefijo (la que podría plantar el sitio público con Domain=) no cuenta, aunque traiga un token válido.
    expect((await prodGet(`selfui_session=${cookie.split('=')[1]}`)).status).toBe(401)
    const out = await prodApp.request('/api/auth/logout', { method: 'POST', headers: { host: ADMIN, cookie } })
    expect(out.headers.get('set-cookie')).toMatch(/^__Host-selfui_session=;.*Secure/i)
    const dev = await post('/api/auth/install', { token: t, username: 'a', password: 'una-clave-larga' })
    expect(dev.headers.get('set-cookie')).toMatch(/^selfui_session=/)
    expect(dev.headers.get('set-cookie')).not.toMatch(/Secure/i)
  })
})

describe('host y origen', () => {
  it('nada de /api/auth existe en el host público', async () => {
    for (const path of ['/api/auth/state', '/api/me']) {
      expect((await app.request(path, { headers: { host: 'mafer.dev' } })).status).toBe(404)
    }
    const r = await app.request('/api/auth/login', { method: 'POST', headers: { host: 'mafer.dev' }, body: '{}' })
    expect(r.status).toBe(404)
  })
  it('POST con Origin ajeno → 403; con Origin de admin o sin Origin pasa', async () => {
    const body = { username: 'nadie', password: 'cualquiera-123' }
    expect((await post('/api/auth/login', body, { origin: 'https://evil.com' })).status).toBe(403)
    expect((await post('/api/auth/login', body, { origin: 'null' })).status).toBe(403)
    expect((await post('/api/auth/login', body, { origin: 'https://mafer.dev' })).status).toBe(403)
    expect((await post('/api/auth/login', body, { origin: `https://${ADMIN}` })).status).toBe(401)
    expect((await post('/api/auth/login', body)).status).toBe(401)
  })
  it('GET con Origin ajeno no se bloquea', async () => {
    expect((await get('/api/auth/state', { origin: 'https://evil.com' })).status).toBe(200)
  })
})

describe('RateLimiter', () => {
  it('libera la ventana con el tiempo', () => {
    let t = 0
    const rl = new RateLimiter(2, 1000, () => t)
    expect([rl.hit('a'), rl.hit('a'), rl.hit('a')]).toEqual([true, true, false])
    t = 1001
    expect(rl.hit('a')).toBe(true)
  })
  it('reset(key) libera la clave', () => {
    const rl = new RateLimiter(1, 1000, () => 0)
    expect([rl.hit('a'), rl.hit('a')]).toEqual([true, false])
    rl.reset('a')
    expect(rl.hit('a')).toBe(true)
  })
  it('limita el mapa a 10.000 claves descartando las más viejas', () => {
    let t = 0
    const rl = new RateLimiter(1, 10 * 60_000, () => t)
    for (let i = 0; i < 10_050; i++) rl.hit(`k${i}`)
    expect(rl.size).toBe(10_000)
    expect(rl.hit('k0')).toBe(true) // k0 fue descartada
    expect(rl.hit('k10049')).toBe(false) // la más nueva sigue limitada
  })
  it('barre vencidas como máximo una vez por minuto', () => {
    let t = 0
    const rl = new RateLimiter(1, 1000, () => t)
    for (let i = 0; i < 100; i++) rl.hit(`k${i}`)
    t = 5000 // todas vencidas, pero el último barrido fue hace < 1 min
    rl.hit('nueva')
    expect(rl.size).toBe(101)
    t = 61_000
    rl.hit('otra')
    expect(rl.size).toBe(1)
  })
})

describe('el login exitoso reinicia el límite de la IP', () => {
  it('login correcto después de fallos devuelve el cupo completo', async () => {
    await loginAs(app, deps)
    const bad = { username: 'tester', password: 'mala' }
    for (let i = 0; i < 4; i++) expect((await post('/api/auth/login', bad)).status).toBe(401)
    expect((await post('/api/auth/login', { username: 'tester', password: 'una-clave-larga-123' })).status).toBe(200)
    for (let i = 0; i < 5; i++) expect((await post('/api/auth/login', bad)).status).toBe(401)
    expect((await post('/api/auth/login', bad)).status).toBe(429)
  })
})

describe('IP del cliente detrás del proxy (TRUST_PROXY_HOPS)', () => {
  const bad = { username: 'nadie', password: 'cualquiera-123' }
  /** Pedido como lo entrega Node: con el socket en `env.incoming`. */
  const fromSocket = (a: ReturnType<typeof createApp>, remoteAddress: string, xff?: string) =>
    a.request(
      '/api/auth/login',
      { method: 'POST', headers: { host: ADMIN, 'content-type': 'application/json', ...(xff ? { 'x-forwarded-for': xff } : {}) }, body: JSON.stringify(bad) },
      { incoming: { socket: { remoteAddress } } },
    )

  it('rotar el valor de la izquierda (lo escribe el cliente) no da un cupo nuevo', async () => {
    for (let i = 0; i < 5; i++) expect((await fromSocket(app, '172.18.0.2', `6.6.6.${i}, 1.1.1.1`)).status).toBe(401)
    expect((await fromSocket(app, '172.18.0.2', '6.6.6.99, 1.1.1.1')).status).toBe(429)
    expect((await fromSocket(app, '172.18.0.2', '1.1.1.1, 2.2.2.2')).status).toBe(401)
  })
  it('con dos saltos toma el segundo desde la derecha', async () => {
    const two = createApp({ ...deps, config: { ...deps.config, trustProxyHops: 2 } })
    for (let i = 0; i < 5; i++) expect((await fromSocket(two, '172.18.0.2', `6.6.6.${i}, 1.1.1.1, 203.0.113.9`)).status).toBe(401)
    expect((await fromSocket(two, '172.18.0.2', '7.7.7.7, 1.1.1.1, 203.0.113.10')).status).toBe(429)
  })
  it('sin cabecera, o más corta que los saltos, usa la dirección del socket', async () => {
    const two = createApp({ ...deps, config: { ...deps.config, trustProxyHops: 2 } })
    for (let i = 0; i < 5; i++) expect((await fromSocket(two, '5.5.5.5', i % 2 ? undefined : `9.9.9.${i}`)).status).toBe(401)
    expect((await fromSocket(two, '5.5.5.5')).status).toBe(429)
    expect((await fromSocket(two, '5.5.5.6', '9.9.9.9')).status).toBe(401)
  })
  it('si la entrada elegida está vacía (`a, `), usa el socket', async () => {
    for (let i = 0; i < 5; i++) expect((await fromSocket(app, '5.5.5.5', `${i}.1.1.1, `)).status).toBe(401)
    expect((await fromSocket(app, '5.5.5.5')).status).toBe(429)
    expect((await fromSocket(app, '5.5.5.6', '0.1.1.1, ')).status).toBe(401)
  })
  it('con 0 saltos ignora X-Forwarded-For y usa el socket', async () => {
    const direct = createApp({ ...deps, config: { ...deps.config, trustProxyHops: 0 } })
    for (let i = 0; i < 5; i++) expect((await fromSocket(direct, '5.5.5.5', `1.1.1.${i}`)).status).toBe(401)
    expect((await fromSocket(direct, '5.5.5.5', '2.2.2.2')).status).toBe(429)
    expect((await fromSocket(direct, '5.5.5.6', '1.1.1.0')).status).toBe(401)
  })
})
