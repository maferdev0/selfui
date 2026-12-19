import { readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'

/** De dónde sale la consola: la compilación (`dist/web`) o, en desarrollo, el servidor de Vite. */
export type WebSource = { dir: string } | { devServer: string }

/**
 * CSP de la consola. Los iframes de vista previa son del mismo host (`frame-src 'self'`). Las
 * imágenes `https:` son las que el asistente cita en Markdown (se piden sin referrer).
 */
export const CONSOLE_CSP =
  "default-src 'self'; frame-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
  "connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

const SECURITY_HEADERS = {
  'Content-Security-Policy': CONSOLE_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
}

/** Prefijos que son del servidor: lo que no exista ahí es 404, nunca la consola. */
const SERVER_PREFIXES = ['/api/', '/preview/', '/proposal/']

/** Carpeta del repositorio (la que tiene `package.json`), desde el código fuente o el compilado. */
export function projectRoot(from = dirname(fileURLToPath(import.meta.url))): string {
  for (let dir = from; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'package.json'))) return dir
    if (dirname(dir) === dir) throw new Error(`no se encontró package.json por encima de ${from}`)
  }
}

/** Ruta del archivo pedido dentro de `root`, o null si la ruta es inválida o intenta salir. */
function fileFor(root: string, urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null
  const full = resolve(root, `.${decoded}`)
  return full === root || full.startsWith(root + sep) ? full : null
}

async function readIfFile(path: string | null): Promise<Buffer | null> {
  if (!path) return null
  try {
    if (!(await stat(path)).isFile()) return null
    return await readFile(path)
  } catch {
    return null
  }
}

/**
 * Consola compilada en el host de admin. `/assets/*` (con hash en el nombre) se cachea un año e
 * inmutable; `index.html` y el resto, `no-cache`. Una ruta sin extensión que no es archivo cae en
 * `index.html` (la consola decide qué mostrar); un recurso que falta es 404.
 */
function staticConsole(dirPath: string): Hono {
  const root = resolve(dirPath)
  const app = new Hono()
  const index = async () => {
    const html = await readIfFile(join(root, 'index.html'))
    if (!html) return new Response('Console not built (npm run build)', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    return new Response(new Uint8Array(html), {
      headers: { ...SECURITY_HEADERS, 'Content-Type': MIME['.html']!, 'Cache-Control': 'no-cache' },
    })
  }
  app.on(['GET', 'HEAD'], '*', async (c) => {
    const path = c.req.path
    if (SERVER_PREFIXES.some((p) => path.startsWith(p))) return c.json({ error: 'not found' }, 404)
    if (path === '/' || path === '/index.html') return index()
    const file = fileFor(root, path)
    const data = await readIfFile(file)
    if (data) {
      const immutable = path.startsWith('/assets/')
      return new Response(new Uint8Array(data), {
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': MIME[extname(file!).toLowerCase()] ?? 'application/octet-stream',
          'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        },
      })
    }
    if (path.startsWith('/assets/') || extname(path) !== '') return c.text('Not found', 404, SECURITY_HEADERS)
    return index()
  })
  return app
}

/** URL en el servidor de Vite para el pedido `requestUrl`: mismo origen que `devServer` siempre. */
export function devTarget(devServer: string, requestUrl: string): URL {
  const req = new URL(requestUrl)
  const url = new URL(devServer)
  url.pathname = req.pathname
  url.search = req.search
  url.hash = ''
  return url
}

/**
 * Solo desarrollo: reenvía al servidor de Vite lo que no es API, así `admin.localhost:3000` sirve
 * la consola con recarga en caliente (el websocket de HMR va directo al puerto de Vite).
 */
function viteProxy(devServer: string): Hono {
  const app = new Hono()
  app.on(['GET', 'HEAD'], '*', async (c) => {
    if (SERVER_PREFIXES.some((p) => c.req.path.startsWith(p))) return c.json({ error: 'not found' }, 404)
    // El destino sale siempre del servidor de Vite: una ruta como `//otro.host/x` resuelta contra
    // él cambiaría de host, por eso ruta y consulta se asignan aparte.
    const url = devTarget(devServer, c.req.url)
    const res = await fetch(url, { method: c.req.method, headers: { accept: c.req.header('accept') ?? '*/*' } })
    const headers = new Headers(res.headers)
    headers.delete('content-encoding')
    headers.delete('content-length')
    return new Response(res.body, { status: res.status, headers })
  })
  return app
}

export function consoleApp(source: WebSource): Hono {
  return 'dir' in source ? staticConsole(source.dir) : viteProxy(source.devServer)
}
