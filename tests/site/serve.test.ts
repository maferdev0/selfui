import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Liquid } from 'liquidjs'
import { createPreviewToken } from '../../src/server/site/previewToken.js'
import { hasViewport } from '../../src/server/site/validate.js'
import { createApp, type Deps } from '../../src/server/app.js'
import { loginAs, makeDeps } from '../helpers.js'
import { commitSite } from './util.js'

let deps: Deps
let app: ReturnType<typeof createApp>
beforeEach(() => {
  deps = makeDeps()
  app = createApp(deps)
})

const pub = (path: string, headers: Record<string, string> = {}) => app.request(path, { headers: { host: 'mafer.dev', ...headers } })
const admin = (path: string, cookie?: string) => app.request(path, { headers: { host: 'admin.mafer.dev', ...(cookie ? { cookie } : {}) } })

const CSP =
  "default-src 'self'; img-src 'self' data: https:; font-src 'self' https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; script-src 'self'; base-uri 'self'; form-action 'self'"

describe('sitio público', () => {
  it('sin publicado y con el modo apagado sirve la página en construcción con 200', async () => {
    const r = await pub('/')
    expect(r.status).toBe(200)
    const html = await r.text()
    expect(html).toContain('en construcción')
    // El placeholder también es responsivo: viewport, alto dinámico y sin anchos fijos.
    expect(hasViewport(html)).toBe(true)
    expect(html).toContain('100svh')
    expect(html).not.toMatch(/width:\s*\d{3,}px/)
  })
  it('público sirve el publicado aunque el borrador sea otro', async () => {
    const a = await commitSite(deps.store, { 'index.html': 'publicado' })
    deps.store.publish(a.id)
    await commitSite(deps.store, { 'index.html': 'borrador' })
    expect(deps.store.draft()!.id).not.toBe(a.id)
    const r = await pub('/')
    expect(await r.text()).toBe('publicado')
  })
  it('rutas _… dan 404', async () => {
    const a = await commitSite(deps.store, { 'index.html': 'x', '_partials/h.html': 'p', '_collections/x/schema.json': '{"label":"X","fields":[]}' })
    deps.store.publish(a.id)
    for (const url of ['/_collections/x/schema.json', '/_partials/h.html', '/_derived/site.css', '/%5Fpartials/h.html', '/a/../_partials/h.html']) {
      expect((await pub(url)).status, url).toBe(404)
    }
  })
  it('usa 404.html del nodo si existe', async () => {
    const a = await commitSite(deps.store, { 'index.html': 'x', '404.html': 'perdido' })
    deps.store.publish(a.id)
    const r = await pub('/nada')
    expect(r.status).toBe(404)
    expect(await r.text()).toBe('perdido')
  })
  it('cabeceras: CSP, nosniff, sin cookies, no-cache en HTML, ETag', async () => {
    const a = await commitSite(deps.store, { 'index.html': 'x' })
    deps.store.publish(a.id)
    const r = await pub('/')
    expect(r.headers.get('content-security-policy')).toBe(CSP)
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('set-cookie')).toBeNull()
    expect(r.headers.get('cache-control')).toBe('no-cache')
    const etag = r.headers.get('etag')!
    expect(etag).toMatch(/^"[0-9a-f]+"$/)
    expect((await pub('/', { 'if-none-match': etag })).status).toBe(304)
  })
  it('cachea el HTML del publicado y lo vacía al cambiar de publicado', async () => {
    const a = await commitSite(deps.store, { 'index.html': 'uno', 'a.html': 'A' })
    deps.store.publish(a.id)
    const parse = vi.spyOn(Liquid.prototype, 'parse')
    try {
      expect(await (await pub('/')).text()).toBe('uno')
      expect(await (await pub('/')).text()).toBe('uno')
      expect(await (await pub('/index.html')).text()).toBe('uno')
      expect(parse).toHaveBeenCalledTimes(1)
      await pub('/a')
      await pub('/a.html')
      expect(parse).toHaveBeenCalledTimes(2)
      const b = await commitSite(deps.store, { 'index.html': 'dos' })
      parse.mockClear()
      deps.store.publish(b.id)
      expect(await (await pub('/')).text()).toBe('dos')
      expect(parse).toHaveBeenCalledTimes(1)
    } finally {
      parse.mockRestore()
    }
  })
  it('un render en curso del publicado anterior no contamina la caché del nuevo', async () => {
    const a = await commitSite(deps.store, { 'index.html': 'uno' })
    const b = await commitSite(deps.store, { 'index.html': 'dos' })
    deps.store.publish(a.id)
    const orig = Liquid.prototype.render
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let reached!: () => void
    const atRender = new Promise<void>((r) => (reached = r))
    const spy = vi.spyOn(Liquid.prototype, 'render').mockImplementationOnce(async function (this: Liquid, ...args: Parameters<Liquid['render']>) {
      reached()
      await gate
      return orig.apply(this, args)
    })
    try {
      const slow = pub('/') // A: render de `a`, frenado
      await atRender
      deps.store.publish(b.id)
      expect(await (await pub('/')).text()).toBe('dos') // B
      release()
      expect(await (await slow).text()).toBe('uno')
      expect(await (await pub('/')).text()).toBe('dos') // C: no debe salir el HTML de `a`
    } finally {
      spy.mockRestore()
    }
  })
  it('la caché se invalida si cambia el nombre del sitio', async () => {
    const a = await commitSite(deps.store, { 'index.html': '{{ site.name }}' })
    deps.store.publish(a.id)
    deps.settings.set('siteName', 'Uno')
    expect(await (await pub('/')).text()).toBe('Uno')
    deps.settings.set('siteName', 'Otro')
    expect(await (await pub('/')).text()).toBe('Otro')
  })
  it('/assets/site.css sirve _derived/site.css con clases usadas en el HTML', async () => {
    const a = await commitSite(deps.store, { 'index.html': '<h1 class="text-3xl font-bold">x</h1>' })
    deps.store.publish(a.id)
    const r = await pub('/assets/site.css')
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('text/css; charset=utf-8')
    const css = await r.text()
    expect(css).toContain('.text-3xl')
    expect(css).toContain('.font-bold')
    const hash = a.manifest['_derived/site.css'] ?? deps.store.get(a.id)!.manifest['_derived/site.css']!
    expect(r.headers.get('etag')).toBe(`"${hash}"`)
    expect(r.headers.get('cache-control')).toBe('no-cache')
    const versioned = await pub(`/assets/site.css?v=${hash}`)
    expect(versioned.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect((await pub('/assets/site.css?v=otro')).headers.get('cache-control')).toBe('no-cache')
  })
  it('sitemap lista las páginas del publicado y omite 404.html', async () => {
    const a = await commitSite(deps.store, { 'index.html': 'x', 'a.html': 'a', 'b/index.html': 'b', '404.html': 'n', '_partials/p.html': 'p', 'img.png': 'i' })
    deps.store.publish(a.id)
    await commitSite(deps.store, { 'index.html': 'x', 'solo-borrador.html': 'z' })
    const r = await pub('/sitemap.xml')
    expect(r.headers.get('content-type')).toContain('application/xml')
    const xml = await r.text()
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
    expect(locs).toEqual(['http://mafer.dev/', 'http://mafer.dev/a', 'http://mafer.dev/b'])
  })
  it('robots.txt apunta al sitemap', async () => {
    const r = await pub('/robots.txt')
    expect(r.status).toBe(200)
    expect(await r.text()).toContain('Sitemap: http://mafer.dev/sitemap.xml')
  })
})

async function previewToken(cookie: string, nodeId: string): Promise<string> {
  const r = await admin(`/api/preview-token?node=${nodeId}`, cookie)
  expect(r.status).toBe(200)
  const body = (await r.json()) as { token: string; expiresAt: number }
  expect(body.expiresAt).toBeGreaterThan(Date.now() + 59 * 60 * 1000)
  return body.token
}

describe('preview', () => {
  it('el token exige sesión, un nodo existente y no existe en el host público', async () => {
    const a = await commitSite(deps.store, { 'index.html': 'x' })
    expect((await admin(`/api/preview-token?node=${a.id}`)).status).toBe(401)
    const cookie = await loginAs(app, deps)
    expect((await pub(`/api/preview-token?node=${a.id}`, { cookie })).status).toBe(404)
    expect((await admin('/api/preview-token', cookie)).status).toBe(400)
    expect((await admin('/api/preview-token?node=noexiste', cookie)).status).toBe(400)
    const r = await admin(`/api/preview-token?node=${a.id}`, cookie)
    expect(r.headers.get('cache-control')).toBe('no-store')
  })
  it('el token de un nodo no sirve para otro', async () => {
    const cookie = await loginAs(app, deps)
    const a = await commitSite(deps.store, { 'index.html': 'A' })
    const b = await commitSite(deps.store, { 'index.html': 'B' })
    const tokenA = await previewToken(cookie, a.id)
    expect((await admin(`/preview/${tokenA}/${a.id}/`)).status).toBe(200)
    expect((await admin(`/preview/${tokenA}/${b.id}/`)).status).toBe(404)
  })
  it('sin token, con token inválido o vencido → 404; la cookie sola no alcanza', async () => {
    const cookie = await loginAs(app, deps)
    const a = await commitSite(deps.store, { 'index.html': 'x' })
    const good = await previewToken(cookie, a.id)
    const expired = createPreviewToken(deps.masterKey, { kind: 'node', id: a.id }, Date.now() - 2 * 60 * 60 * 1000).token
    const forged = createPreviewToken(Buffer.alloc(32, 2), { kind: 'node', id: a.id }).token
    const tampered = good.replace(/^\d+/, (n) => String(Number(n) + 1000))
    for (const url of [`/preview/${a.id}/`, `/preview/x/${a.id}/`, `/preview/${expired}/${a.id}/`, `/preview/${forged}/${a.id}/`, `/preview/${tampered}/${a.id}/`]) {
      const r = await admin(url, cookie)
      expect(r.status, url).toBe(404)
      expect(await r.text(), url).not.toContain('x</')
    }
    expect((await pub(`/preview/${good}/${a.id}/`)).status).toBe(404)
  })
  it('con token válido sirve cualquier nodo en sandbox y reescribe rutas absolutas', async () => {
    const cookie = await loginAs(app, deps)
    const a = await commitSite(deps.store, { 'index.html': '<link rel="stylesheet" href="/assets/site.css"><a href="/a">a</a><a href="//x.com/">x</a>', 'a.html': 'A' })
    await commitSite(deps.store, { 'index.html': 'otro' })
    const token = await previewToken(cookie, a.id)
    const prefix = `/preview/${token}/${a.id}`
    const r = await admin(`${prefix}/`)
    expect(r.status).toBe(200)
    expect(await r.text()).toBe(`<link rel="stylesheet" href="${prefix}/assets/site.css"><a href="${prefix}/a">a</a><a href="//x.com/">x</a>`)
    const csp = r.headers.get('content-security-policy')!
    expect(csp).toMatch(/^sandbox allow-scripts allow-forms;/)
    expect(csp).not.toContain('allow-same-origin')
    expect(csp).toContain(CSP)
    expect(r.headers.get('referrer-policy')).toBe('no-referrer')
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(r.headers.get('set-cookie')).toBeNull()
    expect(await (await admin(prefix)).text()).toContain(prefix)
    expect(await (await admin(`${prefix}/a`)).text()).toBe('A')
    const css = await admin(`${prefix}/assets/site.css`)
    expect(css.status).toBe(200)
    expect(css.headers.get('content-security-policy')).toContain('sandbox')
    expect((await admin(`/preview/${token}/noexiste/`)).status).toBe(404)
    expect((await admin(`/preview/${createPreviewToken(deps.masterKey, { kind: 'node', id: 'noexiste' }).token}/noexiste/`)).status).toBe(404)
  })
  it('CSS de la vista previa: url(/…) en la hoja compilada y en otras hojas del árbol; el publicado no cambia', async () => {
    const cookie = await loginAs(app, deps)
    const a = await commitSite(deps.store, {
      'index.html': '<link rel="stylesheet" href="/assets/site.css"><link rel="stylesheet" href="/css/extra.css"><div class="hero"></div>',
      'styles.css': '@import "tailwindcss";\n@font-face { font-family: Propia; src: url("/fonts/propia.woff2") format("woff2"); }\n.hero { background-image: url(/img/hero.jpg); }\n.d { background: url(data:image/gif;base64,R0lGOD); }\n.c { background: url(//cdn.example.com/x.png); }',
      'css/extra.css': ".x { background: url('/img/x.png'), url(https://example.com/y.png); }",
    })
    deps.store.publish(a.id)
    const token = await previewToken(cookie, a.id)
    const prefix = `/preview/${token}/${a.id}`
    const site = await (await admin(`${prefix}/assets/site.css`)).text()
    // Tailwind normaliza url(x) a url("x").
    expect(site).toContain(`url("${prefix}/fonts/propia.woff2")`)
    expect(site).toContain(`url("${prefix}/img/hero.jpg")`)
    expect(site).toContain('url("data:image/gif;base64,R0lGOD")')
    expect(site).toContain('url("//cdn.example.com/x.png")')
    const extra = await admin(`${prefix}/css/extra.css`)
    expect(extra.headers.get('content-type')).toMatch(/^text\/css/)
    expect(await extra.text()).toBe(`.x { background: url('${prefix}/img/x.png'), url(https://example.com/y.png); }`)
    // El sitio publicado sirve las mismas hojas sin tocar.
    const published = await (await pub('/assets/site.css')).text()
    expect(published).toContain('url("/img/hero.jpg")')
    expect(published).not.toContain('/preview/')
    expect(await (await pub('/css/extra.css')).text()).toBe(".x { background: url('/img/x.png'), url(https://example.com/y.png); }")
    expect(await (await pub('/')).text()).toContain('href="/assets/site.css"')
  })
  it('HTML de la vista previa: srcset, atributo style y bloques <style>', async () => {
    const cookie = await loginAs(app, deps)
    const a = await commitSite(deps.store, {
      'index.html': '<style>.h{background:url(/img/h.jpg)}</style><div style="background:url(/img/s.jpg)"></div><img srcset="/img/a.jpg 1x, /img/b.jpg 2x" src="/img/a.jpg">',
    })
    const token = await previewToken(cookie, a.id)
    const prefix = `/preview/${token}/${a.id}`
    expect(await (await admin(`${prefix}/`)).text()).toBe(
      `<style>.h{background:url(${prefix}/img/h.jpg)}</style><div style="background:url(${prefix}/img/s.jpg)"></div><img srcset="${prefix}/img/a.jpg 1x, ${prefix}/img/b.jpg 2x" src="${prefix}/img/a.jpg">`,
    )
  })
  it('Access-Control-Allow-Origin: * solo en las respuestas de la vista previa', async () => {
    const cookie = await loginAs(app, deps)
    const a = await commitSite(deps.store, { 'index.html': 'x', 'fonts/f.woff2': 'woff' })
    deps.store.publish(a.id)
    const token = await previewToken(cookie, a.id)
    const prefix = `/preview/${token}/${a.id}`
    for (const url of [`${prefix}/`, `${prefix}/fonts/f.woff2`, `${prefix}/assets/site.css`, `${prefix}/no-existe`, `/preview/x/${a.id}/`]) {
      expect((await admin(url)).headers.get('access-control-allow-origin'), url).toBe('*')
    }
    expect((await admin(`${prefix}/`)).headers.get('content-security-policy')).toMatch(/^sandbox allow-scripts allow-forms;/)
    for (const url of [`/api/preview-token?node=${a.id}`, '/api/versions', '/api/auth/state', '/api/settings', '/']) {
      expect((await admin(url, cookie)).headers.get('access-control-allow-origin'), url).toBeNull()
    }
    expect((await pub('/fonts/f.woff2')).headers.get('access-control-allow-origin')).toBeNull()
  })
  it('rutas _… dan 404 en preview', async () => {
    const cookie = await loginAs(app, deps)
    const a = await commitSite(deps.store, { 'index.html': 'x', '_partials/h.html': 'p', '_collections/x/schema.json': '{"label":"X","fields":[]}' })
    const token = await previewToken(cookie, a.id)
    for (const url of ['/_collections/x/schema.json', '/_partials/h.html']) {
      expect((await admin(`/preview/${token}/${a.id}${url}`)).status, url).toBe(404)
    }
  })
})
