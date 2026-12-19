import { Hono, type Context, type MiddlewareHandler } from 'hono'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import type { VNode } from '../versions/store.js'
import { mimeType } from './render.js'
import { isDerived } from './validate.js'

/** Caracteres de texto que se muestran como mucho; el resto se corta (`truncated`). */
export const MAX_FILE_TEXT = 200_000

/** Texto si no hay bytes nulos y es UTF-8 válido. */
function asText(buf: Buffer): string | null {
  if (buf.subarray(0, 8192).includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return null
  }
}

/**
 * Explorador de archivos de solo lectura, con sesión. `GET /api/files?node=` lista el manifiesto de
 * un nodo (por defecto el borrador) con tamaños; `GET /api/files/content?node=&path=` devuelve el
 * contenido como cadena dentro de JSON: el HTML, JS o SVG del árbol nunca se sirve con su tipo en
 * el origen de admin. Los binarios, solo metadatos.
 */
export function createFileRoutes(deps: Pick<Deps, 'db' | 'config' | 'store'>): Hono<AuthEnv> {
  const { store } = deps
  const routes = new Hono<AuthEnv>()
  routes.use('/api/files', requireSession(deps))
  routes.use('/api/files/*', requireSession(deps))
  const noSniff: MiddlewareHandler = async (c, next) => {
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Cache-Control', 'no-store')
  }
  routes.use('/api/files', noSniff)
  routes.use('/api/files/*', noSniff)

  /** El nodo de `?node=` o el borrador; `undefined` si se pidió uno que no existe. */
  const nodeOf = (c: Context): VNode | null | undefined => {
    const id = c.req.query('node')
    return id ? (store.get(id) ?? undefined) : store.draft()
  }

  routes.get('/api/files', (c) => {
    const node = nodeOf(c)
    if (node === undefined) return c.json({ error: 'not_found' }, 404)
    if (!node) return c.json({ nodeId: null, files: [] })
    const files = Object.entries(node.manifest)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, hash]) => ({ path, size: store.getBlob(hash).length, derived: isDerived(path) }))
    return c.json({ nodeId: node.id, files })
  })

  routes.get('/api/files/content', (c) => {
    const path = c.req.query('path')
    if (!path) return c.json({ error: 'hace falta path' }, 400)
    const node = nodeOf(c)
    // Solo rutas que están en el manifiesto tal cual: nada se resuelve contra el disco.
    const hash = node && Object.hasOwn(node.manifest, path) ? node.manifest[path] : undefined
    if (!hash) return c.json({ error: 'not_found' }, 404)
    const buf = store.getBlob(hash)
    const text = asText(buf)
    if (text === null) return c.json({ path, size: buf.length, kind: 'binary', mime: mimeType(path) })
    const truncated = text.length > MAX_FILE_TEXT
    return c.json({ path, size: buf.length, kind: 'text', mime: mimeType(path), text: truncated ? text.slice(0, MAX_FILE_TEXT) : text, truncated })
  })

  return routes
}
