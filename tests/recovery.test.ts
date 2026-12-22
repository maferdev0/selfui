import { describe, it, expect, beforeEach } from 'vitest'
import { createApp } from '../src/server/app.js'
import { ensureInstallToken } from '../src/server/auth/install.js'
import { issueRecoveryKey, verifyRecoveryKey, RECOVERY_TTL_MS } from '../src/server/auth/recovery.js'
import { startupBanners } from '../src/server/auth/banner.js'
import { RateLimiter } from '../src/server/auth/ratelimit.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/server/db.js'
import { makeDeps, loginAs } from './helpers.js'

const ADMIN = 'admin.mafer.dev'
const PASSWORD = 'una-clave-larga-123'
const NEW_PASSWORD = 'otra-clave-bien-larga'
let deps: ReturnType<typeof makeDeps>
let app: ReturnType<typeof createApp>

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: 'POST',
    headers: { host: ADMIN, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
const me = (cookie: string) => app.request('/api/me', { headers: { host: ADMIN, cookie } })
const login = (username: string, password: string, headers?: Record<string, string>) => post('/api/auth/login', { username, password }, headers)
const recover = (key: string, password = NEW_PASSWORD, headers?: Record<string, string>) => post('/api/auth/recover', { key, password }, headers)
const sessions = () => (deps.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n

beforeEach(() => {
  deps = makeDeps()
  app = createApp(deps)
})

describe('clave de recuperación', () => {
  it('sin usuario no se genera', () => {
    expect(issueRecoveryKey(deps.db)).toBeNull()
  })
  it('mismo formato y fuerza que la de instalación; solo se guarda el hash, con vencimiento a 30 minutos', async () => {
    await loginAs(app, deps)
    const now = 1_000_000
    const key = issueRecoveryKey(deps.db, now)!
    expect(key).toMatch(/^([A-Z2-7]{4}-){12}[A-Z2-7]{1,4}$/) // 256 bits en base32
    const row = deps.db.prepare('SELECT * FROM recovery_key').get() as Record<string, unknown>
    expect(row).toEqual({ id: 1, hash: expect.stringMatching(/^[0-9a-f]{64}$/), expires_at: now + RECOVERY_TTL_MS })
    expect(JSON.stringify(row)).not.toContain(key.replace(/-/g, ''))
    expect(RECOVERY_TTL_MS).toBe(30 * 60 * 1000)
    expect(verifyRecoveryKey(deps.db, key, now + RECOVERY_TTL_MS - 1)).toBe(true)
    expect(verifyRecoveryKey(deps.db, key.replace(/-/g, '').toLowerCase(), now)).toBe(true)
    expect(verifyRecoveryKey(deps.db, key, now + RECOVERY_TTL_MS)).toBe(false)
  })
  it('generar una nueva reemplaza la anterior', async () => {
    await loginAs(app, deps)
    const first = issueRecoveryKey(deps.db)!
    const second = issueRecoveryKey(deps.db)!
    expect(second).not.toBe(first)
    expect(verifyRecoveryKey(deps.db, first)).toBe(false)
    expect(verifyRecoveryKey(deps.db, second)).toBe(true)
    expect(deps.db.prepare('SELECT COUNT(*) AS n FROM recovery_key').get()).toEqual({ n: 1 })
  })
})

describe('POST /api/auth/recover', () => {
  it('con la clave: guarda la contraseña nueva, cierra TODAS las sesiones, abre una nueva y devuelve el usuario', async () => {
    const first = await loginAs(app, deps)
    const second = (await login('tester', PASSWORD)).headers.get('set-cookie')!.split(';')[0]!
    expect(sessions()).toBe(2)
    const key = issueRecoveryKey(deps.db)!
    const res = await recover(key)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, username: 'tester' })
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!
    expect(res.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Strict/i)
    expect((await me(first)).status).toBe(401)
    expect((await me(second)).status).toBe(401)
    expect((await me(cookie)).status).toBe(200)
    expect(sessions()).toBe(1)
    expect((await login('tester', PASSWORD)).status).toBe(401)
    expect((await login('tester', NEW_PASSWORD)).status).toBe(200)
    expect(deps.db.prepare('SELECT COUNT(*) AS n FROM recovery_key').get()).toEqual({ n: 0 })
  })
  it('la clave sirve una sola vez', async () => {
    await loginAs(app, deps)
    const key = issueRecoveryKey(deps.db)!
    expect((await recover(key)).status).toBe(200)
    const again = await recover(key, 'tercera-clave-larga')
    expect(again.status).toBe(401)
    expect((await login('tester', NEW_PASSWORD)).status).toBe(200)
  })
  it('vencida → 401 y no cambia nada', async () => {
    await loginAs(app, deps)
    const key = issueRecoveryKey(deps.db, Date.now() - RECOVERY_TTL_MS - 1)!
    const res = await recover(key)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'invalid key' })
    expect((await login('tester', PASSWORD)).status).toBe(200)
  })
  it('sin clave pendiente, con clave incorrecta y sin usuario: la misma respuesta', async () => {
    const noUser = await recover('AAAA-BBBB')
    expect(noUser.status).toBe(401)
    const noUserBody = await noUser.json()
    await loginAs(app, deps)
    const none = await recover('AAAA-BBBB', NEW_PASSWORD, { 'x-forwarded-for': '9.9.9.1' })
    issueRecoveryKey(deps.db)
    const wrong = await recover('AAAA-BBBB', NEW_PASSWORD, { 'x-forwarded-for': '9.9.9.2' })
    expect([none.status, wrong.status]).toEqual([401, 401])
    expect(await none.json()).toEqual(noUserBody)
    expect(await wrong.json()).toEqual(noUserBody)
  })
  it('contraseña nueva que no cumple la política → 400 y la clave sigue sirviendo', async () => {
    await loginAs(app, deps)
    const key = issueRecoveryKey(deps.db)!
    expect((await recover(key, 'corta')).status).toBe(400)
    expect((await recover(key)).status).toBe(200)
  })
  it('limita los intentos por IP (cupo propio) y avisa cuándo reintentar', async () => {
    await loginAs(app, deps)
    const key = issueRecoveryKey(deps.db)!
    for (let i = 0; i < 5; i++) expect((await recover('MALA', NEW_PASSWORD, { 'x-forwarded-for': '1.1.1.1' })).status).toBe(401)
    const blocked = await recover('MALA', NEW_PASSWORD, { 'x-forwarded-for': '1.1.1.1' })
    expect(blocked.status).toBe(429)
    const retry = Number(blocked.headers.get('retry-after'))
    expect(retry).toBeGreaterThan(0)
    expect(retry).toBeLessThanOrEqual(15 * 60)
    expect(await blocked.json()).toEqual({ error: 'too many attempts', retryAfter: retry })
    // El acceso de esa IP no gastó intentos por los de recuperación…
    expect((await login('tester', PASSWORD, { 'x-forwarded-for': '1.1.1.1' })).status).toBe(200)
    // …y una clave (la de antes la borró ese acceso correcto) sirve aun desde la IP bloqueada.
    expect(key).toBeTruthy()
    expect((await recover(issueRecoveryKey(deps.db)!, NEW_PASSWORD, { 'x-forwarded-for': '1.1.1.1' })).status).toBe(200)
  })
  it('recuperar el acceso libera el bloqueo del acceso para ese cliente', async () => {
    await loginAs(app, deps)
    const ip = { 'x-forwarded-for': '3.3.3.3' }
    for (let i = 0; i < 5; i++) expect((await login('tester', 'mala-mala-mala', ip)).status).toBe(401)
    expect((await login('tester', PASSWORD, ip)).status).toBe(429)
    expect((await recover(issueRecoveryKey(deps.db)!, NEW_PASSWORD, ip)).status).toBe(200)
    expect((await login('tester', NEW_PASSWORD, ip)).status).toBe(200)
  })
  it('respeta originGuard y no existe en el host público', async () => {
    await loginAs(app, deps)
    const key = issueRecoveryKey(deps.db)!
    expect((await recover(key, NEW_PASSWORD, { origin: 'https://evil.com' })).status).toBe(403)
    const pub = await app.request('/api/auth/recover', { method: 'POST', headers: { host: 'mafer.dev', 'content-type': 'application/json' }, body: JSON.stringify({ key, password: NEW_PASSWORD }) })
    expect(pub.status).toBe(404)
    expect((await recover(key)).status).toBe(200)
  })
  it('auth/state no dice si hay una clave pendiente', async () => {
    const cookie = await loginAs(app, deps)
    const before = await (await app.request('/api/auth/state', { headers: { host: ADMIN } })).text()
    issueRecoveryKey(deps.db)
    expect(await (await app.request('/api/auth/state', { headers: { host: ADMIN } })).text()).toBe(before)
    expect(cookie).toBeTruthy()
  })
  it('nunca devuelve la clave ni hashes', async () => {
    await loginAs(app, deps)
    const key = issueRecoveryKey(deps.db)!
    const hash = (deps.db.prepare('SELECT hash FROM recovery_key').get() as { hash: string }).hash
    const res = await recover(key)
    const text = await res.text()
    expect(text).not.toContain(key)
    expect(text).not.toContain(hash)
    expect(text).not.toMatch(/argon2/)
  })
})

describe('acceso sin distinguir mayúsculas en el usuario', () => {
  it('Martin, martin y " martin " entran igual; se guarda como se escribió', async () => {
    const token = ensureInstallToken(deps.db)!
    expect((await post('/api/auth/install', { token, username: 'Martin', password: PASSWORD })).status).toBe(200)
    for (const name of ['Martin', 'martin', ' martin ', 'MARTIN']) expect((await login(name, PASSWORD, { 'x-forwarded-for': `4.4.4.${name.length}` })).status, name).toBe(200)
    expect((await login('martín', PASSWORD)).status).toBe(401)
    const cookie = (await login('martin', PASSWORD)).headers.get('set-cookie')!.split(';')[0]!
    expect(await (await me(cookie)).json()).toEqual({ username: 'Martin' })
  })
  it('también sin distinguir mayúsculas fuera del ASCII', async () => {
    const token = ensureInstallToken(deps.db)!
    expect((await post('/api/auth/install', { token, username: 'Íñigo', password: PASSWORD })).status).toBe(200)
    expect((await login('íñigo', PASSWORD)).status).toBe(200)
  })
  it('la base no admite dos usuarios que solo difieren en mayúsculas', async () => {
    await loginAs(app, deps)
    expect(() => deps.db.prepare("INSERT INTO users (username, password_hash, created_at) VALUES ('TESTER', 'x', 0)").run()).toThrow(/UNIQUE/)
  })
})

describe('Retry-After en los 429 de acceso e instalación', () => {
  it('login: 429 con Retry-After y retryAfter en segundos', async () => {
    for (let i = 0; i < 5; i++) await login('nadie', 'cualquiera-123')
    const r = await login('nadie', 'cualquiera-123')
    expect(r.status).toBe(429)
    const s = Number(r.headers.get('retry-after'))
    expect(s).toBeGreaterThan(14 * 60)
    expect(s).toBeLessThanOrEqual(15 * 60)
    expect(await r.json()).toEqual({ error: 'too many attempts', retryAfter: s })
  })
  it('instalación: 429 con Retry-After', async () => {
    ensureInstallToken(deps.db)
    for (let i = 0; i < 5; i++) await post('/api/auth/install', { token: 'MALA', username: 'a', password: PASSWORD })
    const r = await post('/api/auth/install', { token: 'MALA', username: 'a', password: PASSWORD })
    expect(r.status).toBe(429)
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('el bloqueo del acceso es una ventana deslizante: nunca permanente', () => {
  it('los intentos rechazados no alargan el bloqueo y retryAfter llega a 0', () => {
    let t = 0
    const rl = new RateLimiter(5, 15 * 60_000, () => t)
    for (let i = 0; i < 5; i++) {
      expect(rl.hit('login:x')).toBe(true)
      t += 1000
    }
    expect(rl.hit('login:x')).toBe(false)
    expect(rl.retryAfterMs('login:x')).toBe(15 * 60_000 - 5000)
    // Insistir durante todo el bloqueo no lo extiende.
    for (; t < 15 * 60_000; t += 30_000) expect(rl.hit('login:x')).toBe(false)
    t = 15 * 60_000
    expect(rl.retryAfterMs('login:x')).toBe(0)
    expect(rl.hit('login:x')).toBe(true)
  })
  it('retryAfterMs de una clave sin intentos es 0', () => {
    expect(new RateLimiter(1, 1000, () => 0).retryAfterMs('nada')).toBe(0)
  })
})

describe('SELFUI_RECOVERY al arrancar', () => {
  const cfg = (recovery: boolean) => ({ ...deps.config, recovery })
  it('sin usuario: imprime la clave de instalación y no una de recuperación', () => {
    const out = startupBanners(deps.db, cfg(true))
    expect(out.installToken).toMatch(/^[A-Z2-7-]+$/)
    expect(out.recoveryKey).toBeNull()
    expect(out.text).toMatch(/CLAVE DE INSTALACIÓN/)
    expect(out.text).not.toMatch(/RECUPERACIÓN/)
    expect(out.text).toMatch(/SELFUI_RECOVERY/) // avisa que se ignoró
    expect(out.text).toContain(ADMIN)
    expect(out.text).not.toMatch(/https?:\/\//)
  })
  it('con usuario y la variable: imprime una clave de recuperación nueva, que reemplaza la anterior', async () => {
    await loginAs(app, deps)
    const a = startupBanners(deps.db, cfg(true))
    expect(a.recoveryKey).toMatch(/^([A-Z2-7]{4}-){12}[A-Z2-7]{1,4}$/)
    expect(a.text).toContain(a.recoveryKey!)
    expect(a.text).toMatch(/CLAVE DE RECUPERACIÓN/)
    // Solo el host: el esquema y el puerto dependen de cómo se publicó (proxy, puerto local).
    expect(a.text).toContain(ADMIN)
    expect(a.text).not.toMatch(/https?:\/\//)
    const b = startupBanners(deps.db, cfg(true))
    expect(verifyRecoveryKey(deps.db, a.recoveryKey!)).toBe(false)
    expect(verifyRecoveryKey(deps.db, b.recoveryKey!)).toBe(true)
  })
  it('con usuario y sin la variable: nada', async () => {
    await loginAs(app, deps)
    const out = startupBanners(deps.db, cfg(false))
    expect(out).toEqual({ installToken: null, recoveryKey: null, text: '' })
    expect(deps.db.prepare('SELECT COUNT(*) AS n FROM recovery_key').get()).toEqual({ n: 0 })
  })
})

describe('fix 1: la clave correcta nunca recibe 429', () => {
  it('con el cupo de recuperación y el de acceso llenos por un atacante, la clave igual entra', async () => {
    await loginAs(app, deps)
    const ip = { 'x-forwarded-for': '7.7.7.7' }
    for (let i = 0; i < 5; i++) expect((await login('tester', 'mala-mala-mala', ip)).status).toBe(401)
    for (let i = 0; i < 5; i++) expect((await recover('MALA', NEW_PASSWORD, ip)).status).toBe(401)
    expect((await recover('MALA', NEW_PASSWORD, ip)).status).toBe(429)
    expect((await login('tester', PASSWORD, ip)).status).toBe(429)
    const key = issueRecoveryKey(deps.db)!
    const ok = await recover(key, NEW_PASSWORD, ip)
    expect(ok.status).toBe(200)
    // Una clave equivocada sigue limitada (el éxito liberó el cupo: hacen falta 5 fallos de nuevo).
    for (let i = 0; i < 5; i++) expect((await recover('MALA', NEW_PASSWORD, ip)).status).toBe(401)
    expect((await recover('MALA', NEW_PASSWORD, ip)).status).toBe(429)
  })
  it('solo los fallos cuentan: una clave correcta con contraseña corta (400) no gasta cupo', async () => {
    await loginAs(app, deps)
    const key = issueRecoveryKey(deps.db)!
    const ip = { 'x-forwarded-for': '8.8.8.8' }
    for (let i = 0; i < 6; i++) expect((await recover(key, 'corta', ip)).status).toBe(400)
    for (let i = 0; i < 5; i++) expect((await recover('MALA', NEW_PASSWORD, ip)).status).toBe(401)
    expect((await recover('MALA', NEW_PASSWORD, ip)).status).toBe(429)
  })
  it('el 400 dice qué campo: la clave o la contraseña', async () => {
    await loginAs(app, deps)
    const key = issueRecoveryKey(deps.db)!
    expect(await (await recover(key, 'corta')).json()).toEqual({ error: 'invalid input', field: 'password' })
    expect(await (await post('/api/auth/recover', { key: '', password: NEW_PASSWORD })).json()).toEqual({ error: 'invalid input', field: 'key' })
  })
})

describe('fix 1: entrar o cambiar la contraseña borra una clave pendiente', () => {
  const pending = () => (deps.db.prepare('SELECT COUNT(*) AS n FROM recovery_key').get() as { n: number }).n
  it('al entrar', async () => {
    await loginAs(app, deps)
    issueRecoveryKey(deps.db)
    expect((await login('tester', 'mala-mala-mala')).status).toBe(401)
    expect(pending()).toBe(1)
    expect((await login('tester', PASSWORD)).status).toBe(200)
    expect(pending()).toBe(0)
  })
  it('al cambiar la contraseña en Ajustes', async () => {
    const cookie = await loginAs(app, deps)
    issueRecoveryKey(deps.db)
    const r = await post('/api/account/password', { current: PASSWORD, next: NEW_PASSWORD }, { cookie })
    expect(r.status).toBe(200)
    expect(pending()).toBe(0)
  })
})

describe('fix 1: escritura concurrente (la CLI) durante la recuperación', () => {
  it('si la base está bloqueada por otra escritura, 401 y no 500; sin cambios', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'selfui-rec-'))
    try {
      const db = openDb(dir)
      db.pragma('busy_timeout = 50')
      const fileDeps = makeDeps({ db })
      const a = createApp(fileDeps)
      await loginAs(a, fileDeps)
      const key = issueRecoveryKey(db)!
      const other = openDb(dir)
      other.prepare('BEGIN IMMEDIATE').run()
      const res = await a.request('/api/auth/recover', { method: 'POST', headers: { host: ADMIN, 'content-type': 'application/json' }, body: JSON.stringify({ key, password: NEW_PASSWORD }) })
      other.prepare('ROLLBACK').run()
      other.close()
      expect(res.status).toBe(401)
      expect(verifyRecoveryKey(db, key)).toBe(true)
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
