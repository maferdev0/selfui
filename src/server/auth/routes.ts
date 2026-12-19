import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { getConnInfo } from '@hono/node-server/conninfo'
import { hash, verify } from '@node-rs/argon2'
import { z } from 'zod'
import type { Deps } from '../app.js'
import type { Config } from '../config.js'
import { hasUser, verifyInstallToken } from './install.js'
import { RateLimiter } from './ratelimit.js'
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
    if (!limiter.hit(`install:${clientIp(c, config.trustProxyHops)}`)) return c.json({ error: 'too many attempts' }, 429)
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
    limiter.reset(`install:${clientIp(c, config.trustProxyHops)}`)
    startSession(c, userId)
    return c.json({ ok: true })
  })

  routes.post('/api/auth/login', async (c) => {
    if (!limiter.hit(`login:${clientIp(c, config.trustProxyHops)}`)) return c.json({ error: 'too many attempts' }, 429)
    const body = loginBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    const row = db
      .prepare('SELECT id, password_hash AS passwordHash FROM users WHERE username = ?')
      .get(body.data.username.trim()) as { id: number; passwordHash: string } | undefined
    dummyHash ??= hash('selfui-dummy-password')
    const ok = await verify(row?.passwordHash ?? (await dummyHash), body.data.password).catch(() => false)
    if (!row || !ok) return c.json({ error: 'invalid credentials' }, 401)
    limiter.reset(`login:${clientIp(c, config.trustProxyHops)}`)
    startSession(c, row.id)
    return c.json({ ok: true })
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
    })()
    limiter.reset(key)
    return c.json({ ok: true })
  })

  return routes
}
