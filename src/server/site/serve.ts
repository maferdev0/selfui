import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono, type Context } from 'hono'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import type { VNode } from '../versions/store.js'
import { isPage, renderPage, type PageResult, type SiteInfo } from './render.js'

const PLACEHOLDER = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'placeholder.html'), 'utf8')

export const SITE_CSP =
  "default-src 'self'; img-src 'self' data: https:; font-src 'self' https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self'"

export function siteInfo(deps: Pick<Deps, 'config' | 'settings'>): SiteInfo {
  return { name: deps.settings.get('siteName'), url: `${deps.config.production ? 'https' : 'http'}://${deps.config.siteHost}` }
}

/** Cabeceras comunes, caché y ETag/304. Recursos inmutables solo con `?v=` igual al hash del blob. */
function send(c: Context, r: PageResult, extraHeaders: Record<string, string> = {}): Response {
  const v = c.req.query('v')
  const immutable = r.status === 200 && r.blobHash !== undefined && v === r.blobHash
  const headers: Record<string, string> = {
    'Content-Security-Policy': SITE_CSP,
    'X-Content-Type-Options': 'nosniff',
    'Content-Type': r.contentType,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    ETag: `"${r.etag}"`,
    ...extraHeaders,
  }
  if (r.status === 200 && c.req.header('if-none-match') === headers.ETag) return new Response(null, { status: 304, headers })
  const body = typeof r.body === 'string' ? r.body : new Uint8Array(r.body)
  return new Response(body, { status: r.status, headers })
}

/** Ruta sin decodificar: `renderPage` decodifica una sola vez. */
const rawPath = (c: Context) => new URL(c.req.url).pathname

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** URL pública de una página: `index.html` → `/`, `a/index.html` → `/a`, `a.html` → `/a`. */
function pageUrl(path: string): string {
  const stem = path.replace(/(^|\/)index\.html?$/i, '').replace(/\.html?$/i, '')
  return '/' + stem.split('/').map(encodeURIComponent).join('/').replace(/\/$/, '')
}

function sitemap(node: VNode | null, base: string): string {
  const urls = node ? Object.keys(node.manifest).filter((p) => isPage(p) && p !== '404.html') : []
  const locs = [...new Set(urls.map(pageUrl))].sort()
  const body = locs.map((u) => `  <url><loc>${xml(base + u)}</loc></url>\n`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}</urlset>\n`
}

/** Host público: sirve el nodo publicado; sin publicado, `/` es la página en construcción y lo demás 404. Nunca pone cookies. */
export function siteApp(deps: Deps): Hono {
  const app = new Hono()
  const base = { 'Content-Security-Policy': SITE_CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' }
  const plain = (c: Context, body: string, contentType: string) => c.body(body, 200, { ...base, 'Content-Type': contentType })

  app.get('/sitemap.xml', (c) => {
    const node = deps.store.published()
    if (node && 'sitemap.xml' in node.manifest) return serveNode(c, node)
    return plain(c, sitemap(node, siteInfo(deps).url), 'application/xml; charset=utf-8')
  })
  app.get('/robots.txt', (c) => {
    const node = deps.store.published()
    if (node && 'robots.txt' in node.manifest) return serveNode(c, node)
    return plain(c, `User-agent: *\nAllow: /\nSitemap: ${siteInfo(deps).url}/sitemap.xml\n`, 'text/plain; charset=utf-8')
  })
  app.get('*', (c) => {
    const node = deps.store.published()
    if (!node && rawPath(c) !== '/') return c.text('Not found', 404, base)
    if (!node) return c.html(PLACEHOLDER, 200, base)
    return serveNode(c, node)
  })

  async function serveNode(c: Context, node: VNode): Promise<Response> {
    return send(c, await renderPage(node, deps.store, rawPath(c), siteInfo(deps)))
  }
  return app
}

/** Las rutas absolutas del sitio (`href="/a"`) pasan a colgar de la vista previa del nodo. */
function rewriteForPreview(html: string, nodeId: string): string {
  return html.replace(/(\s(?:href|src|action)=["']?)\/(?!\/)/gi, `$1/preview/${nodeId}/`)
}

/** Host de admin: `GET /preview/:nodeId/*` sirve cualquier nodo, con sesión. */
export function previewApp(deps: Deps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>()
  app.use('/preview/*', requireSession(deps))
  app.get('/preview/:nodeId/*', async (c) => {
    const nodeId = c.req.param('nodeId')
    const node = deps.store.get(nodeId)
    if (!node) return c.json({ error: 'not found' }, 404)
    const prefix = `/preview/${nodeId}`
    const path = rawPath(c)
    if (path !== prefix && !path.startsWith(`${prefix}/`)) return c.json({ error: 'not found' }, 404)
    const rest = path.slice(prefix.length) || '/'
    const r = await renderPage(node, deps.store, rest, siteInfo(deps))
    if (typeof r.body === 'string' && r.contentType.startsWith('text/html')) r.body = rewriteForPreview(r.body, nodeId)
    return send(c, r)
  })
  return app
}
