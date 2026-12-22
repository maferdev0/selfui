import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { getConnInfo } from '@hono/node-server/conninfo'
import { hash, verify } from '@node-rs/argon2'
import { z } from 'zod'
import type { Deps } from '../app.js'
import type { Config } from '../config.js'
import { hasUser, verifyInstallToken } from './install.js'
import { deleteRecoveryKey, verifyRecoveryKey } from './recovery.js'
import { RateLimiter } from './ratelimit.js'
import { revokeOwnerAccess } from '../site/ownerAccess.js'
import {
  sessionCookieName,
  SESSION_TTL_MS,
  createSession,
  destroyOtherSessions,
  destroySession,
  getSessionUser,
  type SessionUser,
} from './sessions.js'

export type AuthEnv = { Variables: { user: SessionUser } }

/** Política de contraseñas: la misma al instalar y al cambiarla. */
const newPassword = z.string().min(10).max(1024)
const credentials = z.object({
  username: z.string().trim().min(1).max(64),
  password: newPassword,
})
const passwordBody = z.object({ current: z.string().max(1024), next: newPassword })
const installBody = credentials.extend({ token: z.string().min(1).max(256) })
const loginBody = z.object({ username: z.string().max(64), password: z.string().max(1024) })
const recoverBody = z.object({ key: z.string().min(1).max(256), password: newPassword })

/**
 * Forma de comparar usuarios al entrar: sin espacios alrededor, en NFC y sin distinguir mayúsculas
 * (también fuera del ASCII: `Íñigo` = `íñigo`). No pliega tildes: `martín` ≠ `martin`.
 */
export const usernameKey = (s: string) => s.trim().normalize('NFC').toLowerCase()

/**
 * IP del cliente para los límites de intentos. `X-Forwarded-For` lo arma cada proxy agregando a la
 * derecha la dirección de quien le habló; lo de la izquierda lo puede escribir cualquiera. Con
 * `hops` proxies de confianza delante, la IP real es la entrada `hops` contando desde la derecha.
 * Con 0, o si la cabecera falta o es más corta, vale la dirección del socket.
 */
export function clientIp(c: Context, hops: number): string {
  if (hops > 0) {
    const entries = (c.req.header('x-forwarded-for') ?? '').split(',').map((s) => s.trim())
    const ip = entries.length >= hops ? entries[entries.length - hops] : undefined
    if (ip) return ip
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

/** Rutas protegidas: exige cookie de sesión válida y deja `user` en el contexto. */
export function requireSession(deps: Pick<Deps, 'db' | 'config'>): MiddlewareHandler<AuthEnv> {
  const name = sessionCookieName(deps.config.production)
  return async (c, next) => {
    const user = getSessionUser(deps.db, getCookie(c, name))
    if (!user) return c.json({ error: 'unauthorized' }, 401)
    c.set('user', user)
    await next()
  }
}

/** Rechaza (403) métodos mutantes con cabecera Origin que no sea el host de admin. */
export function originGuard(config: Config): MiddlewareHandler {
  const adminHost = config.adminHost.replace(/:\d+$/, '')
  return async (c, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
      const origin = c.req.header('origin')
      if (origin !== undefined) {
        let host: string | null = null
        try {
          host = new URL(origin).hostname.toLowerCase()
        } catch {
          host = null
        }
        if (host !== adminHost) return c.json({ error: 'forbidden origin' }, 403)
      }
    }
    await next()
  }
}

export function createAuthRoutes(deps: Deps): Hono<AuthEnv> {
  const { db, config } = deps
  const routes = new Hono<AuthEnv>()
  const limiter = new RateLimiter(5, 15 * 60 * 1000)
  const cookieName = sessionCookieName(config.production)
  let dummyHash: Promise<string> | null = null // para igualar tiempos con usuario inexistente

  /** 429 con `Retry-After` (y `retryAfter` en el cuerpo, en segundos), para decir cuándo reintentar. */
  const tooMany = (c: Context, key: string) => {
    const retryAfter = Math.max(1, Math.ceil(limiter.retryAfterMs(key) / 1000))
    c.header('Retry-After', String(retryAfter))
    return c.json({ error: 'too many attempts', retryAfter }, 429)
  }

  const startSession = (c: Context, userId: number) => {
    setCookie(c, cookieName, createSession(db, userId), {
      httpOnly: true,
      sameSite: 'Strict',
      path: '/',
      secure: config.production,
      maxAge: SESSION_TTL_MS / 1000,
    })
  }

  routes.get('/api/auth/state', (c) =>
    c.json({
      installed: hasUser(db),
      authenticated: getSessionUser(db, getCookie(c, cookieName)) !== null,
      // Idioma por defecto de la consola, para las pantallas previas al acceso.
      locale: deps.settings.get('locale'),
    }),
  )

  routes.post('/api/auth/install', async (c) => {
    const limitKey = `install:${clientIp(c, config.trustProxyHops)}`
    if (!limiter.hit(limitKey)) return tooMany(c, limitKey)
    if (hasUser(db)) return c.json({ error: 'already installed' }, 409)
    const body = installBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    if (!verifyInstallToken(db, body.data.token)) return c.json({ error: 'invalid token' }, 401)
    const passwordHash = await hash(body.data.password)
    const userId = db.transaction(() => {
      if (hasUser(db)) return null
      const r = db
        .prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)')
        .run(body.data.username, passwordHash, Date.now())
      db.prepare('DELETE FROM install_token').run()
      return Number(r.lastInsertRowid)
    })()
    if (userId === null) return c.json({ error: 'already installed' }, 409)
    limiter.reset(limitKey)
    startSession(c, userId)
    return c.json({ ok: true })
  })

  routes.post('/api/auth/login', async (c) => {
    const limitKey = `login:${clientIp(c, config.trustProxyHops)}`
    if (!limiter.hit(limitKey)) return tooMany(c, limitKey)
    const body = loginBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    // Hay un solo usuario: se compara en JS para no distinguir mayúsculas también fuera del ASCII.
    const wanted = usernameKey(body.data.username)
    const users = db.prepare('SELECT id, username, password_hash AS passwordHash FROM users').all() as { id: number; username: string; passwordHash: string }[]
    const row = users.find((u) => usernameKey(u.username) === wanted)
    dummyHash ??= hash('selfui-dummy-password')
    const ok = await verify(row?.passwordHash ?? (await dummyHash), body.data.password).catch(() => false)
    if (!row || !ok) return c.json({ error: 'invalid credentials' }, 401)
    limiter.reset(limitKey)
    // Quien entra con su contraseña no necesita una clave de recuperación pendiente.
    deleteRecoveryKey(db)
    startSession(c, row.id)
    return c.json({ ok: true })
  })

  /**
   * Recuperar el acceso con la clave que genera quien tiene el servidor (CLI o `SELFUI_RECOVERY`).
   * La clave se mira primero (sha256 en tiempo constante, barato): quien la tiene nunca recibe 429,
   * así nadie que comparta la IP del dueño (CGNAT, un proxy mal contado) lo deja afuera llenando el
   * cupo. Solo los fallos cuentan en el cupo `recover:<ip>`, y con el cupo lleno una clave
   * equivocada recibe 429. La misma respuesta (401) sin usuario, sin clave pendiente, vencida o
   * incorrecta. Con la clave: contraseña nueva, clave consumida, TODAS las sesiones cerradas, el
   * límite del acceso de este cliente liberado y una sesión nueva. Devuelve el nombre de usuario.
   */
  routes.post('/api/auth/recover', async (c) => {
    const ip = clientIp(c, config.trustProxyHops)
    const limitKey = `recover:${ip}`
    const raw = (await c.req.json().catch(() => null)) as unknown
    const key = typeof (raw as { key?: unknown } | null)?.key === 'string' ? (raw as { key: string }).key : ''
    const keyOk = key.length > 0 && key.length <= 256 && verifyRecoveryKey(db, key)
    if (!keyOk) {
      // Un fallo: se anota; si el cupo ya estaba lleno, 429.
      if (!limiter.hit(limitKey)) return tooMany(c, limitKey)
      const shape = recoverBody.safeParse(raw)
      if (!shape.success && shape.error.issues.some((i) => i.path[0] === 'key')) return c.json({ error: 'invalid input', field: 'key' }, 400)
      return c.json({ error: 'invalid key' }, 401)
    }
    const body = recoverBody.safeParse(raw)
    if (!body.success) return c.json({ error: 'invalid input', field: 'password' }, 400)
    const passwordHash = await hash(body.data.password)
    // Inmediata: toma el bloqueo de escritura al empezar. Se vuelve a comprobar la clave adentro: dos
    // pedidos (o la CLI generando otra) no la usan dos veces. Si otra escritura tiene la base
    // bloqueada más que el busy_timeout, 401 como cualquier clave que no sirve, nunca 500.
    let user: { id: number; username: string } | null
    try {
      user = db
        .transaction(() => {
          if (!verifyRecoveryKey(db, body.data.key)) return null
          const u = db.prepare('SELECT id, username FROM users ORDER BY id LIMIT 1').get() as { id: number; username: string } | undefined
          if (!u) return null
          db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, u.id)
          deleteRecoveryKey(db)
          db.prepare('DELETE FROM sessions').run()
          return u
        })
        .immediate()
    } catch (err) {
      if ((err as { code?: unknown }).code === 'SQLITE_BUSY') user = null
      else throw err
    }
    if (!user) return c.json({ error: 'invalid key' }, 401)
    limiter.reset(limitKey)
    limiter.reset(`login:${ip}`)
    startSession(c, user.id)
    return c.json({ ok: true, username: user.username })
  })

  routes.post('/api/auth/logout', (c) => {
    destroySession(db, getCookie(c, cookieName))
    deleteCookie(c, cookieName, { path: '/', secure: config.production })
    return c.json({ ok: true })
  })

  routes.get('/api/me', requireSession(deps), (c) => c.json({ username: c.get('user').username }))

  /**
   * Cambio de contraseña: cada intento cuenta en el limitador, por usuario (como el acceso, pero sin
   * depender de la IP del cliente); con la actual
   * correcta guarda la nueva y cierra todas las demás sesiones, no la de este pedido.
   */
  routes.post('/api/account/password', requireSession(deps), async (c) => {
    // Por usuario, no por IP: con una cookie robada, quien cambia de IP (o, si hay un proxy que
    // confía en la parte de `X-Forwarded-For` que escribe el cliente, quien la rota) tendría
    // intentos sin límite contra la contraseña actual.
    const user = c.get('user')
    const key = `password:${user.id}`
    if (!limiter.hit(key)) return c.json({ error: 'too many attempts' }, 429)
    const body = passwordBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    const row = db.prepare('SELECT password_hash AS passwordHash FROM users WHERE id = ?').get(user.id) as { passwordHash: string } | undefined
    const ok = row ? await verify(row.passwordHash, body.data.current).catch(() => false) : false
    if (!ok) return c.json({ error: 'invalid credentials' }, 401)
    const passwordHash = await hash(body.data.next)
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, user.id)
      destroyOtherSessions(db, user.id, getCookie(c, cookieName)!)
      // La sesión de este pedido sigue; el acceso al sitio en construcción se vuelve a pedir.
      revokeOwnerAccess(db)
      deleteRecoveryKey(db)
    })()
    limiter.reset(key)
    return c.json({ ok: true })
  })

  return routes
}
