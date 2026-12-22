import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import { sessionCookieName, sessionId } from '../auth/sessions.js'
import type { Db } from '../db.js'

/**
 * Cómo ve el dueño su sitio con «Sitio en construcción» encendido. La cookie de la consola es solo del
 * host de admin, así que la consola pide un enlace firmado de un uso y un minuto (`POST
 * /api/owner-link`) y abre `https://<sitio>/_owner?t=<token>`; el host público lo canjea por una
 * cookie propia. En la base solo hay hashes, atados a la sesión de la consola: al cerrarla (salir,
 * recuperar el acceso) caen con ella; al cambiar la contraseña se borran todos.
 */
export const OWNER_PATH = '/_owner'
export const OWNER_TOKEN_TTL_MS = 60 * 1000
export const OWNER_COOKIE_TTL_MS = 12 * 60 * 60 * 1000
const CONTEXT = 'selfui/owner-link/v1'

type AccessDeps = Pick<Deps, 'config' | 'db' | 'masterKey'>

const bareHost = (host: string) => host.trim().toLowerCase().replace(/:\d+$/, '')
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
/** En producción `__Host-`: exige Secure y Path=/, y un subdominio no puede plantarla. */
const ownerCookieName = (production: boolean) => (production ? '__Host-selfui_owner' : 'selfui_owner')

function sign(deps: AccessDeps, expiresAt: number, nonce: string): string {
  const key = createHmac('sha256', deps.masterKey).update(CONTEXT).digest()
  return createHmac('sha256', key).update(`${expiresAt}.${nonce}.${bareHost(deps.config.siteHost)}`).digest('base64url')
}

function insert(db: Db, kind: 'link' | 'cookie', secret: string, session: string, expiresAt: number): void {
  db.prepare('INSERT INTO owner_access (id, kind, session_id, expires_at) VALUES (?, ?, ?, ?)').run(digest(secret), kind, session, expiresAt)
}

/** Token `<expiresAt>.<nonce>.<HMAC>` para la sesión (id hasheado) dada; de paso limpia los vencidos. */
export function createOwnerToken(deps: AccessDeps, session: string, now = Date.now()): string {
  const expiresAt = now + OWNER_TOKEN_TTL_MS
  const nonce = randomBytes(32).toString('base64url')
  deps.db.prepare('DELETE FROM owner_access WHERE expires_at <= ?').run(Date.now())
  insert(deps.db, 'link', nonce, session, expiresAt)
  return `${expiresAt}.${nonce}.${sign(deps, expiresAt, nonce)}`
}

/** Canjea el token (una sola vez) por el valor de una cookie nueva; null si no vale. */
export function redeemOwnerToken(deps: AccessDeps, token: string, now = Date.now()): string | null {
  const m = /^(\d{1,15})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!m) return null
  const expiresAt = Number(m[1])
  const nonce = m[2]!
  if (!timingSafeEqual(Buffer.from(m[3]!), Buffer.from(sign(deps, expiresAt, nonce)))) return null
  if (expiresAt <= now) return null
  return deps.db
    .transaction(() => {
      // Borrar es canjear: dos pedidos a la vez no pueden borrar la misma fila.
      const link = deps.db
        .prepare("DELETE FROM owner_access WHERE id = ? AND kind = 'link' AND expires_at > ? RETURNING session_id AS session")
        .get(digest(nonce), now) as { session: string } | undefined
      if (!link) return null
      const live = deps.db.prepare('SELECT 1 FROM sessions WHERE id = ? AND expires_at > ?').get(link.session, now)
      if (!live) return null
      const value = randomBytes(32).toString('base64url')
      insert(deps.db, 'cookie', value, link.session, now + OWNER_COOKIE_TTL_MS)
      return value
    })
    .immediate()
}

/** El pedido al host público trae una cookie de dueño vigente, de una sesión de la consola vigente. */
export function isOwner(deps: AccessDeps, c: Context, now = Date.now()): boolean {
  const value = getCookie(c, ownerCookieName(deps.config.production))
  if (!value) return false
  return (
    deps.db
      .prepare(
        "SELECT 1 FROM owner_access a JOIN sessions s ON s.id = a.session_id WHERE a.id = ? AND a.kind = 'cookie' AND a.expires_at > ? AND s.expires_at > ?",
      )
      .get(digest(value), now, now) !== undefined
  )
}

export function revokeOwnerAccess(db: Db): void {
  db.prepare('DELETE FROM owner_access').run()
}

/**
 * `GET /_owner?t=…` en el host del sitio: con un token válido pone la cookie y va a `/` (destino
 * fijo). Con cualquier otra cosa, null: la ruta se comporta como si no existiera.
 */
export function openOwnerLink(deps: AccessDeps, c: Context): Response | null {
  if (c.req.method !== 'GET' || c.req.path !== OWNER_PATH) return null
  if (bareHost(c.req.header('host') ?? '') !== bareHost(deps.config.siteHost)) return null
  const value = redeemOwnerToken(deps, c.req.query('t') ?? '')
  if (!value) return null
  setCookie(c, ownerCookieName(deps.config.production), value, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: deps.config.production,
    maxAge: OWNER_COOKIE_TTL_MS / 1000,
  })
  c.header('Cache-Control', 'no-store')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Robots-Tag', 'noindex')
  return c.redirect('/', 303)
}

/** Host de admin: `POST /api/owner-link` (con sesión) → `{ token, host }`; el navegador arma la URL. */
export function createOwnerRoutes(deps: AccessDeps): Hono<AuthEnv> {
  const routes = new Hono<AuthEnv>()
  routes.post('/api/owner-link', requireSession(deps), (c) => {
    c.header('Cache-Control', 'no-store')
    const session = sessionId(getCookie(c, sessionCookieName(deps.config.production))!)
    return c.json({ token: createOwnerToken(deps, session), host: bareHost(deps.config.siteHost) })
  })
  // El enlace es del host del sitio: acá no abre nada, tampoco la consola.
  routes.all(OWNER_PATH, (c) => c.json({ error: 'not found' }, 404))
  return routes
}
