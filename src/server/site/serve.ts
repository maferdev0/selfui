import { Hono, type Context } from 'hono'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import type { VNode } from '../versions/store.js'
import { isPage, pageUrl, renderPage, PAGE_CACHE_MAX, type PageCache, type PageResult, type SiteInfo } from './render.js'
import { formsPublicApp } from './forms.js'
import { CONSTRUCTION_HEADERS, constructionPage, constructionResponse } from './construction.js'
import { isOwner, openOwnerLink } from './ownerAccess.js'
import { createPreviewToken, verifyPreviewToken, type PreviewTarget } from './previewToken.js'
import { ProposalStore } from '../proposals/store.js'
import { rewriteCss, rewriteHtml } from './previewRewrite.js'

export const SITE_CSP =
  "default-src 'self'; img-src 'self' data: https:; font-src 'self' https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self'; base-uri 'self'; form-action 'self'"
/** Vista previa en el origen de admin: documento aislado (origen opaco), sin acceso a la sesión. */
export const PREVIEW_CSP = `sandbox allow-scripts allow-forms; ${SITE_CSP}`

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

function sitemap(node: VNode | null, base: string): string {
  const urls = node ? Object.keys(node.manifest).filter((p) => isPage(p) && p !== '404.html') : []
  const locs = [...new Set(urls.map(pageUrl))].sort()
  const body = locs.map((u) => `  <url><loc>${xml(base + u)}</loc></url>\n`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}</urlset>\n`
}

/** `node`: lo que se sirve en este pedido (el publicado; para el dueño en construcción, quizá el borrador). */
type SiteEnv = { Variables: { node: VNode | null } }

/**
 * Host público. Con «Sitio en construcción» encendido, todo pedido recibe esa página con 503 (y un
 * `robots.txt` que prohíbe todo), salvo el del dueño (ver `ownerAccess.ts`), que ve el publicado o, si
 * no hay, el borrador, sin caché ni indexación. Apagado, sirve el nodo publicado; sin publicado, `/`
 * es la página en construcción y lo demás 404. La única cookie que pone es la del dueño, en `/_owner`.
 */
export function siteApp(deps: Deps): Hono<SiteEnv> {
  const app = new Hono<SiteEnv>()
  const base = { 'Content-Security-Policy': SITE_CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' }
  const plain = (c: Context, body: string, contentType: string) => c.body(body, 200, { ...base, 'Content-Type': contentType })

  // Va antes que cualquier otra ruta: nada del sitio (recursos, formularios, sitemap) queda afuera.
  app.use('*', async (c, next) => {
    const opened = openOwnerLink(deps, c)
    if (opened) return opened
    if (!deps.settings.get('construction')) {
      c.set('node', deps.store.published())
      return next()
    }
    if (c.req.path === '/robots.txt' && ['GET', 'HEAD'].includes(c.req.method)) {
      return c.body('User-agent: *\nDisallow: /\n', 200, { ...CONSTRUCTION_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' })
    }
    const node = isOwner(deps, c) ? (deps.store.published() ?? deps.store.draft()) : null
    if (!node) return constructionResponse(deps.settings)
    c.set('node', node)
    await next()
    c.res.headers.set('Cache-Control', 'private, no-store')
    c.res.headers.set('X-Robots-Tag', 'noindex')
    c.res.headers.set('Vary', 'Cookie')
  })

  app.route('/', formsPublicApp(deps, { node: (c: Context<SiteEnv>) => c.get('node') }))
  app.get('/sitemap.xml', (c) => {
    const node = c.get('node')
    if (node && 'sitemap.xml' in node.manifest) return serveNode(c, node)
    return plain(c, sitemap(node, siteInfo(deps).url), 'application/xml; charset=utf-8')
  })
  app.get('/robots.txt', (c) => {
    const node = c.get('node')
    if (node && 'robots.txt' in node.manifest) return serveNode(c, node)
    return plain(c, `User-agent: *\nAllow: /\nSitemap: ${siteInfo(deps).url}/sitemap.xml\n`, 'text/plain; charset=utf-8')
  })
  app.get('*', (c) => {
    const node = c.get('node')
    if (!node && rawPath(c) !== '/') return c.text('Not found', 404, base)
    if (!node) return c.html(constructionPage(deps.settings, { noindex: false }), 200, base)
    return serveNode(c, node)
  })

  // HTML renderizado del nodo servido. Un Map nuevo por (nodo, datos del sitio): un render en curso
  // escribe en el Map que tomó antes de esperar, así nunca contamina la caché de otro publicado.
  let current: { key: string; map: PageCache } = { key: '', map: new Map() }
  async function serveNode(c: Context, node: VNode): Promise<Response> {
    const site = siteInfo(deps)
    const key = JSON.stringify([node.id, site.name, site.url])
    if (current.key !== key) current = { key, map: new Map() }
    const cache = current.map
    return send(c, await renderPage(node, deps.store, rawPath(c), site, cache))
  }
  return app
}

/** Las rutas absolutas del sitio (`href="/a"`, `url(/a)`, `srcset`) pasan a colgar de la vista previa (`prefix`). */
function rewriteForPreview(r: PageResult, prefix: string): PageResult['body'] {
  if (r.contentType.startsWith('text/html')) return rewriteHtml(r.body.toString(), prefix)
  if (r.contentType.startsWith('text/css')) return rewriteCss(r.body.toString(), prefix)
  return r.body
}

/**
 * Host de admin. `GET /api/preview-token?node=<id>` o `?proposal=<id>` (con sesión) entrega un token
 * firmado de una hora, válido solo para ese nodo o esa propuesta; `GET /preview/<token>/<nodeId>/…` y
 * `GET /proposal/<token>/<proposalId>/…` los sirven sin mirar la cookie, en un documento con `sandbox`
 * (sin `allow-same-origin`), así el JS del árbol no puede usar la sesión. Token inválido o vencido → 404.
 */
export function previewApp(deps: Deps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>()
  const proposals = new ProposalStore(deps.db)
  const load: Record<PreviewTarget['kind'], (id: string) => Pick<VNode, 'id' | 'manifest'> | null> = {
    node: (id) => deps.store.get(id),
    proposal: (id) => proposals.get(id),
  }
  app.get('/api/preview-token', requireSession(deps), (c) => {
    c.header('Cache-Control', 'no-store')
    const node = c.req.query('node')
    const proposal = c.req.query('proposal')
    if (node !== undefined && proposal !== undefined) return c.json({ error: 'pedí node o proposal, no ambos' }, 400)
    const target: PreviewTarget | null = node ? { kind: 'node', id: node } : proposal ? { kind: 'proposal', id: proposal } : null
    if (!target || !load[target.kind](target.id)) return c.json({ error: `${target?.kind ?? 'node'} inválido` }, 400)
    return c.json(createPreviewToken(deps.masterKey, target))
  })
  const serve = (kind: PreviewTarget['kind'], base: string) =>
    app.get(`/${base}/:token/:id/*`, async (c) => {
      // El documento aislado tiene origen opaco: fuentes, módulos y `fetch` a este origen son pedidos
      // CORS. Quien tiene la URL con token ya puede leer la respuesta, así que `*` no abre nada nuevo.
      const headers = {
        'Content-Security-Policy': PREVIEW_CSP,
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Allow-Origin': '*',
      }
      const notFound = () => c.text('Not found', 404, headers)
      const token = c.req.param('token')
      const id = c.req.param('id')
      if (!verifyPreviewToken(deps.masterKey, token, { kind, id })) return notFound()
      const source = load[kind](id)
      if (!source) return notFound()
      const prefix = `/${base}/${token}/${id}`
      const path = rawPath(c)
      if (path !== prefix && !path.startsWith(`${prefix}/`)) return notFound()
      const r = await renderPage(source, deps.store, path.slice(prefix.length) || '/', siteInfo(deps))
      return send(c, { ...r, body: rewriteForPreview(r, prefix) }, headers)
    })
  serve('node', 'preview')
  serve('proposal', 'proposal')
  return app
}
