import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { Liquid, type FS } from 'liquidjs'
import { normalizePath, PathError } from '../tree/paths.js'
import type { Manifest, VersionStore, VNode } from '../versions/store.js'
import { loadCollections, type Collection } from './collections.js'

export interface SiteInfo {
  name: string
  url: string
}

export interface PageResult {
  /** 500: la plantilla falló al renderizar (solo en nodos que no pasaron por `finalizeManifest` o por límites). */
  status: 200 | 404 | 500
  body: string | Buffer
  contentType: string
  /** Valor para `ETag`: hash del blob en archivos crudos, hash del cuerpo en páginas renderizadas. */
  etag: string
  /** Hash del blob servido tal cual (no en páginas renderizadas). */
  blobHash?: string
}

export const SITE_CSS = '_derived/site.css'
export const SITE_CSS_URL = '/assets/site.css'
const PARTIALS = '_partials'

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  webmanifest: 'application/manifest+json',
}

export function mimeType(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
  return (ext && MIME[ext]) ?? 'application/octet-stream'
}

export const isHtml = (path: string) => /\.html?$/i.test(path)
/** Archivo interno: algún segmento empieza con `_`. Nunca se sirve. */
export const isPrivate = (path: string) => path.split('/').some((s) => s.startsWith('_'))
/** Página que se sirve y se valida: HTML fuera de carpetas `_…`. */
export const isPage = (path: string) => isHtml(path) && !isPrivate(path)

/**
 * URL del sitio → ruta del manifiesto, o `null` si no existe o no se puede servir.
 * Decodifica, pasa por `normalizePath` y no sirve nada bajo `_…` salvo `/assets/site.css`.
 */
export function resolvePath(manifest: Manifest, urlPath: string): string | null {
  if (urlPath === SITE_CSS_URL) return SITE_CSS in manifest ? SITE_CSS : null
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (!decoded.startsWith('/')) return null
  const rel = decoded.slice(1)
  const candidates = rel === '' ? ['index.html'] : rel.endsWith('/') ? [`${rel}index.html`] : [rel, `${rel}.html`, `${rel}/index.html`]
  for (const c of candidates) {
    let p: string
    try {
      p = normalizePath(c)
    } catch (e) {
      if (e instanceof PathError) return null
      throw e
    }
    // Una URL con `..` o `//` no es la forma canónica de ningún archivo.
    if (p !== c || isPrivate(p)) return null
    if (p in manifest) return p
  }
  return null
}

/** `fs` de LiquidJS que solo ve `_partials/` del manifiesto. */
function partialsFs(manifest: Manifest, store: VersionStore): FS {
  const inPartials = (file: string): string | null => {
    try {
      const p = normalizePath(file)
      return p.startsWith(`${PARTIALS}/`) && p in manifest ? p : null
    } catch {
      return null
    }
  }
  const read = (file: string): string => {
    const p = inPartials(file)
    if (!p) throw new Error(`ENOENT: parcial inexistente "${file}"`)
    return store.getBlob(manifest[p]!).toString('utf8')
  }
  return {
    exists: async (file) => inPartials(file) !== null,
    existsSync: (file) => inPartials(file) !== null,
    readFile: async (file) => read(file),
    readFileSync: read,
    resolve: (dir, file, ext) => posix.join(dir, posix.extname(file) ? file : file + ext),
    contains: async (_root, file) => inPartials(file) !== null,
    containsSync: (_root, file) => inPartials(file) !== null,
    sep: '/',
    dirname: posix.dirname,
  }
}

export function createEngine(manifest: Manifest, store: VersionStore): Liquid {
  return new Liquid({
    fs: partialsFs(manifest, store),
    root: [PARTIALS],
    partials: [PARTIALS],
    layouts: [PARTIALS],
    extname: '.html',
    relativeReference: false,
    ownPropertyOnly: true,
    // Toda salida `{{ }}` se escapa como HTML; `| raw` (último filtro) la deja tal cual.
    outputEscape: 'escape',
    renderLimit: 2000,
    parseLimit: 1024 * 1024,
    memoryLimit: 50 * 1024 * 1024,
  })
}

/** Lectura del manifiesto para colecciones y Tailwind. */
export function manifestReader(manifest: Manifest, store: VersionStore) {
  return {
    read: (p: string): Buffer | null => (p in manifest ? store.getBlob(manifest[p]!) : null),
    list: (prefix: string): string[] => Object.keys(manifest).filter((p) => p.startsWith(prefix)),
  }
}

export interface RenderContext {
  collections: Record<string, Collection>
  site: SiteInfo
}

export function renderContext(manifest: Manifest, store: VersionStore, site: SiteInfo, warn?: (m: string) => void): RenderContext {
  const { read, list } = manifestReader(manifest, store)
  return { collections: loadCollections(read, list, warn), site }
}

/** Renderiza la plantilla `path` del manifiesto con un motor propio (límites por página); lanza si Liquid falla. */
export async function renderTemplate(ctx: RenderContext, manifest: Manifest, store: VersionStore, path: string, urlPath: string): Promise<string> {
  const engine = createEngine(manifest, store)
  const source = store.getBlob(manifest[path]!).toString('utf8')
  const tpl = engine.parse(source, path)
  return String(await engine.render(tpl, { collections: ctx.collections, site: ctx.site, page: { path: urlPath } }))
}

/**
 * URL canónica de una página, la que ve la plantilla en `page.path` al servirse y al validarse:
 * `index.html` → `/`, `a/index.html` → `/a`, `a.html` → `/a`.
 */
export function pageUrl(path: string): string {
  const stem = path.replace(/(^|\/)index\.html?$/i, '').replace(/\.html?$/i, '')
  return '/' + stem.split('/').map(encodeURIComponent).join('/').replace(/\/$/, '')
}

/** Caché de HTML renderizado de un nodo, por ruta del manifiesto. */
export type PageCache = Map<string, PageResult>
export const PAGE_CACHE_MAX = 500

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

function htmlResult(status: 200 | 404 | 500, body: string): PageResult {
  return { status, body, contentType: MIME.html!, etag: sha(body) }
}

/**
 * Respuesta para `urlPath` en el nodo: página renderizada, archivo crudo o 404 (con `404.html` si existe).
 * Las páginas reciben `page.path = pageUrl(ruta)`; la de 404 recibe la URL pedida.
 * Con `cache` (que debe ser de este nodo) las páginas 200 se renderizan una sola vez.
 */
export async function renderPage(node: Pick<VNode, 'id' | 'manifest'>, store: VersionStore, urlPath: string, site: SiteInfo, cache?: PageCache): Promise<PageResult> {
  const manifest = node.manifest
  const path = resolvePath(manifest, urlPath)
  if (path !== null && !isHtml(path)) {
    const hash = manifest[path]!
    return { status: 200, body: store.getBlob(hash), contentType: mimeType(path), etag: hash, blobHash: hash }
  }
  const target = path ?? ('404.html' in manifest ? '404.html' : null)
  if (target === null) return { status: 404, body: 'Not found', contentType: MIME.txt!, etag: sha('Not found') }
  const status = path === null ? 404 : 200
  const cached = status === 200 ? cache?.get(target) : undefined
  if (cached) return cached
  try {
    const html = await renderTemplate(renderContext(manifest, store, site), manifest, store, target, status === 200 ? pageUrl(target) : urlPath)
    const result = htmlResult(status, html)
    if (cache && status === 200) {
      if (cache.size >= PAGE_CACHE_MAX) cache.delete(cache.keys().next().value!)
      cache.set(target, result)
    }
    return result
  } catch (e) {
    console.error(`[site] error al renderizar ${target} (nodo ${node.id}): ${e instanceof Error ? e.message : String(e)}`)
    return { status: 500, body: 'Error al renderizar la página', contentType: MIME.txt!, etag: sha(`500:${target}`) }
  }
}
