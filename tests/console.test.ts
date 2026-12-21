import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../src/server/app.js'
import { CONSOLE_CSP, consoleApp, devTarget } from '../src/server/console.js'
import { makeDeps } from './helpers.js'

const ADMIN = 'admin.mafer.dev'
/** Carpeta propia de la prueba: la consola en `web/` y, al lado, un archivo que no debe alcanzarse. */
let parent: string
let dir: string
let app: ReturnType<typeof createApp>

beforeAll(() => {
  parent = mkdtempSync(join(tmpdir(), 'selfui-web-'))
  dir = join(parent, 'web')
  mkdirSync(join(dir, 'assets'), { recursive: true })
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>consola</title><div id="root"></div>')
  writeFileSync(join(dir, 'assets', 'main-abc123.js'), 'console.log(1)')
  writeFileSync(join(dir, 'assets', 'main-abc123.css'), 'body{}')
  writeFileSync(join(dir, 'favicon.svg'), '<svg/>')
  writeFileSync(join(dir, 'favicon.ico'), Buffer.from([0, 0, 1, 0]))
  writeFileSync(join(dir, 'logo-64.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  writeFileSync(join(parent, 'fuera-de-la-consola.txt'), 'secreto')
  app = createApp(makeDeps(), { web: { dir } })
})
afterAll(() => {
  rmSync(parent, { recursive: true, force: true })
})

const get = (path: string, host = ADMIN) => app.request(path, { headers: { host } })

describe('consola compilada en el host de admin', () => {
  it('sirve index.html sin caché y con la CSP estricta', async () => {
    const r = await get('/')
    expect(r.status).toBe(200)
    expect(await r.text()).toContain('<title>consola</title>')
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(r.headers.get('cache-control')).toBe('no-cache')
    expect(r.headers.get('content-security-policy')).toBe(CONSOLE_CSP)
    expect(CONSOLE_CSP).toContain("script-src 'self';")
    expect(CONSOLE_CSP).toContain("frame-ancestors 'none'")
    // Imágenes del Markdown del asistente: adjuntos propios o https (con no-referrer); nunca http.
    expect(CONSOLE_CSP).toContain("img-src 'self' data: blob: https:;")
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('los recursos con hash se cachean un año, inmutables, con su tipo', async () => {
    const js = await get('/assets/main-abc123.js')
    expect(js.status).toBe(200)
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(js.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect((await get('/assets/main-abc123.css')).headers.get('content-type')).toBe('text/css; charset=utf-8')
    const icon = await get('/favicon.svg')
    expect(icon.headers.get('cache-control')).toBe('no-cache')
  })

  it('el logo y el favicon de public/ salen con su tipo', async () => {
    const ico = await get('/favicon.ico')
    expect(ico.status).toBe(200)
    expect(ico.headers.get('content-type')).toBe('image/x-icon')
    const png = await get('/logo-64.png')
    expect(png.status).toBe(200)
    expect(png.headers.get('content-type')).toBe('image/png')
  })

  it('una ruta de la consola sin archivo cae en index.html', async () => {
    for (const path of ['/versiones', '/ajustes/cuenta']) {
      const r = await get(path)
      expect(r.status).toBe(200)
      expect(await r.text()).toContain('<title>consola</title>')
    }
  })

  it('un recurso que falta es 404, no index.html', async () => {
    expect((await get('/assets/no-existe.js')).status).toBe(404)
    expect((await get('/logo.png')).status).toBe(404)
  })

  it('las rutas del servidor no caen en la consola', async () => {
    const r = await get('/api/no-existe')
    expect(r.status).toBe(404)
    expect(await r.json()).toEqual({ error: 'not found' })
    expect((await get('/preview/x/y/')).status).toBe(404)
    expect((await get('/api/health')).status).toBe(200)
  })

  it('no sale de la carpeta de la consola', async () => {
    for (const path of ['/../fuera-de-la-consola.txt', '/%2e%2e/fuera-de-la-consola.txt', '/assets/..%2f..%2ffuera-de-la-consola.txt', '/a%00.js']) {
      const r = await get(path)
      expect(r.status, path).toBe(404)
      expect(await r.text()).not.toContain('secreto')
    }
  })
})

describe('el host público nunca sirve la consola', () => {
  it.each(['/', '/index.html', '/assets/main-abc123.js', '/favicon.svg', '/versiones'])('%s', async (path) => {
    for (const host of ['mafer.dev', 'otro.com', '']) {
      const r = await get(path, host)
      const body = await r.text()
      expect(body).not.toContain('<title>consola</title>')
      expect(body).not.toContain('console.log(1)')
      expect(r.headers.get('content-security-policy')).not.toBe(CONSOLE_CSP)
    }
  })
})

describe('proxy de desarrollo hacia Vite', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('el destino conserva el host de Vite aunque la ruta empiece con //', () => {
    const dev = 'http://127.0.0.1:5173'
    expect(devTarget(dev, 'http://admin.mafer.dev//evil.example/x?y=1').href).toBe('http://127.0.0.1:5173//evil.example/x?y=1')
    expect(devTarget(dev, 'http://admin.mafer.dev/src/main.tsx?t=2').href).toBe('http://127.0.0.1:5173/src/main.tsx?t=2')
  })

  it('un pedido a //otro.host no sale del servidor de Vite', async () => {
    const seen: string[] = []
    vi.stubGlobal('fetch', async (input: URL | string) => {
      seen.push(String(input))
      return new Response('ok')
    })
    const proxy = consoleApp({ devServer: 'http://127.0.0.1:5173' })
    const r = await proxy.request('http://admin.mafer.dev//evil.example/robar')
    expect(r.status).toBe(200)
    expect(seen).toHaveLength(1)
    expect(new URL(seen[0]!).host).toBe('127.0.0.1:5173')
  })
})
