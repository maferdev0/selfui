import { beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, type Deps } from '../../src/server/app.js'
import { loadConfig } from '../../src/server/config.js'
import { openDb } from '../../src/server/db.js'
import { Settings } from '../../src/server/settings.js'
import { issueRecoveryKey } from '../../src/server/auth/recovery.js'
import { createOwnerToken, redeemOwnerToken } from '../../src/server/site/ownerAccess.js'
import { hasViewport } from '../../src/server/site/validate.js'
import { loginAs, makeDeps } from '../helpers.js'
import { commitSite } from './util.js'

const SITE = 'mafer.dev'
const ADMIN = 'admin.mafer.dev'
let deps: Deps
let app: ReturnType<typeof createApp>
/** Como recién instalado: `makeDeps` apaga el modo; acá vale el de fábrica. */
function fresh(overrides: Partial<Deps> = {}) {
  deps = makeDeps(overrides)
  deps.db.prepare("DELETE FROM settings WHERE key = 'construction'").run()
  app = createApp(deps)
}
beforeEach(() => fresh())

const req = (host: string, path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { host, ...(init.headers as Record<string, string>) } })
const pub = (path: string, cookie?: string) => req(SITE, path, cookie ? { headers: { cookie } } : {})
const post = (path: string, cookie: string, body: unknown = {}, method = 'POST') =>
  req(ADMIN, path, { method, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })

const FORM = JSON.stringify({ fields: [{ name: 'nombre', type: 'text', required: true }] })
const FILES = { 'index.html': 'portada', 'a.html': 'interior', 'img.png': 'png', '_forms/contacto.json': FORM }

async function expectConstruction(r: Response, where = '') {
  expect(r.status, where).toBe(503)
  expect(r.headers.get('retry-after'), where).toBe('3600')
  expect(r.headers.get('x-robots-tag'), where).toBe('noindex, nofollow, noarchive')
  expect(r.headers.get('cache-control'), where).toBe('no-store')
  expect(r.headers.get('vary'), where).toBe('Cookie')
  expect(r.headers.get('content-type'), where).toBe('text/html; charset=utf-8')
  expect(r.headers.get('etag'), where).toBeNull()
  expect(r.headers.get('set-cookie'), where).toBeNull()
  const html = await r.text()
  expect(html, where).toContain('Sitio en construcción')
  return html
}

async function mint(cookie: string): Promise<string> {
  const r = await post('/api/owner-link', cookie)
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toBe('no-store')
  const body = (await r.json()) as { token: string; host: string }
  expect(body.host).toBe(SITE)
  return body.token
}
/** Abre `/_owner?t=…` y devuelve la cookie que puso (null si ninguna). */
async function open(token: string, host = SITE) {
  const r = await req(host, `/_owner?t=${encodeURIComponent(token)}`)
  return { r, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? null }
}
async function ownerCookie(cookie: string): Promise<string> {
  const { r, cookie: c } = await open(await mint(cookie))
  expect(r.status).toBe(303)
  return c!
}

describe('sitio en construcción: visitantes', () => {
  it('encendido al instalar; toda ruta y todo método reciben la página con 503', async () => {
    expect(deps.settings.get('construction')).toBe(true)
    const node = await commitSite(deps.store, FILES)
    deps.store.publish(node.id)
    for (const path of ['/', '/index.html', '/a', '/no-existe', '/img.png', '/assets/site.css', `/assets/site.css?v=${node.manifest['_derived/site.css']}`, '/sitemap.xml', '/_forms/contacto', '/_owner']) {
      await expectConstruction(await pub(path), path)
    }
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) await expectConstruction(await req(SITE, '/_forms/contacto', { method }), method)
    expect((await req(SITE, '/', { method: 'HEAD' })).status).toBe(503)
    expect((await req(SITE, '/', { headers: { 'if-none-match': '*' } })).status).toBe(503)
  })

  it('los formularios no guardan nada', async () => {
    deps.store.publish((await commitSite(deps.store, FILES)).id)
    await expectConstruction(
      await req(SITE, '/_forms/contacto', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nombre: 'Ana' }) }),
    )
    expect(deps.db.prepare('SELECT COUNT(*) n FROM submissions').get()).toEqual({ n: 0 })
  })

  it('robots.txt prohíbe todo, sin sitemap, aunque el sitio traiga el suyo', async () => {
    deps.store.publish((await commitSite(deps.store, { ...FILES, 'robots.txt': 'User-agent: *\nAllow: /' })).id)
    const r = await pub('/robots.txt')
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(await r.text()).toBe('User-agent: *\nDisallow: /\n')
  })

  it('robots.txt solo por GET y HEAD; con otro método, la página en construcción', async () => {
    expect((await req(SITE, '/robots.txt', { method: 'HEAD' })).status).toBe(200)
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) await expectConstruction(await req(SITE, '/robots.txt', { method }), method)
  })

  it('sin personalizar, el texto sigue al idioma por defecto; personalizado, no', async () => {
    const cookie = await loginAs(app, deps)
    const view = async () => ((await (await req(ADMIN, '/api/settings', { headers: { cookie } })).json()) as { constructionText: string }).constructionText
    await post('/api/settings', cookie, { locale: 'en' }, 'PATCH')
    expect(await view()).toBe('Site under construction')
    const html = await (await pub('/')).text()
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<h1>Site under construction</h1>')
    await post('/api/settings', cookie, { constructionText: 'Volvemos pronto' }, 'PATCH')
    expect(await view()).toBe('Volvemos pronto')
    await post('/api/settings', cookie, { locale: 'es' }, 'PATCH')
    expect(await view()).toBe('Volvemos pronto')
  })

  it('/_health no cambia', async () => {
    const r = await pub('/_health')
    expect([r.status, await r.text()]).toEqual([200, 'ok'])
  })

  it('la página: documento completo, solo el texto, sin pedidos externos ni datos de la instalación', async () => {
    deps.settings.set('siteName', 'Taller Secreto')
    const r = await pub('/')
    const headers = [...r.headers].flat().join('\n')
    const html = await r.text()
    expect(html).toMatch(/^<!doctype html>\n<html lang="es">/)
    expect(hasViewport(html)).toBe(true)
    expect(html).toContain('<meta name="robots" content="noindex,nofollow">')
    expect(html).toContain('prefers-color-scheme:dark')
    expect(html).toContain('<title>Sitio en construcción</title>')
    expect(html).not.toMatch(/https?:|url\(|<script|<img|<link|::before|::after|border(?!-box)/)
    expect(html.slice(html.indexOf('<body>')).replace(/<[^>]+>/g, '').trim()).toBe('Sitio en construcción')
    for (const leak of [/selfui/i, /Taller Secreto/, /admin/i]) {
      expect(html).not.toMatch(leak)
      expect(headers).not.toMatch(leak)
    }
  })

  it('texto y segundo renglón propios, escapados; el idioma es el de la instalación', async () => {
    deps.settings.set('constructionText', `</title><script>alert("1")</script> & 'x' $& $1`)
    deps.settings.set('constructionNote', '<img src=x onerror=alert(1)>')
    deps.settings.set('locale', 'en')
    const html = await (await pub('/')).text()
    const text = '&lt;/title&gt;&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; &#39;x&#39; $&amp; $1'
    expect(html).toContain(`<title>${text}</title>`)
    expect(html).toContain(`<h1>${text}</h1>`)
    expect(html).toContain('<p>&lt;img src=x onerror=alert(1)&gt;</p>')
    expect(html).not.toMatch(/<script|<img/)
    expect(html).toContain('<html lang="en">')
  })

  it('apagado: el sitio como siempre; sin publicado, la página en / con 200 y lo demás 404', async () => {
    deps.settings.set('construction', false)
    const r = await pub('/')
    expect(r.status).toBe(200)
    expect(r.headers.get('x-robots-tag')).toBeNull()
    const html = await r.text()
    expect(html).toContain('Sitio en construcción')
    expect(html).not.toContain('name="robots"')
    expect((await pub('/a')).status).toBe(404)
    deps.store.publish((await commitSite(deps.store, FILES)).id)
    const site = await pub('/')
    expect(await site.text()).toBe('portada')
    expect(site.headers.get('cache-control')).toBe('no-cache')
    expect(site.headers.get('vary')).toBeNull()
    expect((await pub('/sitemap.xml')).status).toBe(200)
  })
})

describe('sitio en construcción: ajustes', () => {
  it('PATCH con sesión cambia el modo y los textos, con sus límites', async () => {
    const cookie = await loginAs(app, deps)
    const patch = (body: unknown) => post('/api/settings', cookie, body, 'PATCH')
    expect(await (await req(ADMIN, '/api/settings', { headers: { cookie } })).json()).toMatchObject({ construction: true, constructionText: 'Sitio en construcción', constructionNote: '' })
    expect(await (await patch({ construction: false, constructionText: '  Volvemos pronto ', constructionNote: ' Marzo ' })).json()).toMatchObject({
      construction: false,
      constructionText: 'Volvemos pronto',
      constructionNote: 'Marzo',
    })
    for (const bad of [{ construction: 'no' }, { constructionText: '  ' }, { constructionText: 'x'.repeat(121) }, { constructionNote: 'x'.repeat(201) }]) {
      expect([bad, (await patch(bad)).status]).toEqual([bad, 400])
    }
    expect((await patch({ constructionText: 'x'.repeat(120), constructionNote: '' })).status).toBe(200)
    expect((await post('/api/settings', '', { construction: true }, 'PATCH')).status).toBe(401)
  })
})

describe('sitio en construcción: acceso del dueño', () => {
  it('el enlace pone la cookie, redirige a / y muestra el publicado sin caché ni indexación', async () => {
    const cookie = await loginAs(app, deps)
    deps.store.publish((await commitSite(deps.store, FILES)).id)
    await commitSite(deps.store, { ...FILES, 'index.html': 'borrador' })
    const { r, cookie: owner } = await open(await mint(cookie))
    expect(r.status).toBe(303)
    expect(r.headers.get('location')).toBe('/')
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(r.headers.get('referrer-policy')).toBe('no-referrer')
    const set = r.headers.get('set-cookie')!
    expect(set).toMatch(/^selfui_owner=[A-Za-z0-9_-]{43}; Max-Age=43200; Path=\/; HttpOnly; SameSite=Lax$/)
    for (const [path, body] of [['/', 'portada'], ['/a', 'interior'], ['/img.png', 'png']] as const) {
      const page = await pub(path, owner!)
      expect(page.status, path).toBe(200)
      expect(await page.text()).toBe(body)
      expect(page.headers.get('cache-control')).toBe('private, no-store')
      expect(page.headers.get('x-robots-tag')).toBe('noindex')
      expect(page.headers.get('vary')).toBe('Cookie')
    }
    const css = deps.store.published()!.manifest['_derived/site.css']
    expect((await pub(`/assets/site.css?v=${css}`, owner!)).headers.get('cache-control')).toBe('private, no-store')
    expect((await pub('/no-existe', owner!)).headers.get('cache-control')).toBe('private, no-store')
    expect(await (await pub('/robots.txt', owner!)).text()).toBe('User-agent: *\nDisallow: /\n')
    await expectConstruction(await pub('/'))
  })

  it('sin publicado se ve el borrador; sin nada, la página en construcción', async () => {
    const owner = await ownerCookie(await loginAs(app, deps))
    await expectConstruction(await pub('/', owner))
    await commitSite(deps.store, { ...FILES, 'index.html': '<link rel="stylesheet" href="/assets/site.css">borrador' })
    expect(await (await pub('/', owner)).text()).toBe('<link rel="stylesheet" href="/assets/site.css">borrador')
    const sent = await req(SITE, '/_forms/contacto', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ nombre: 'Yo' }) })
    expect(sent.status).toBe(200)
    // Apagado, el borrador nunca se sirve, tampoco con la cookie.
    deps.settings.set('construction', false)
    expect(await (await pub('/', owner)).text()).toContain('Sitio en construcción')
    expect((await pub('/a', owner)).status).toBe(404)
  })

  it('en producción la cookie es __Host- y Secure', async () => {
    fresh({ config: loadConfig({ NODE_ENV: 'production', SITE_HOST: SITE, DATA_DIR: ':memory:' }) })
    const { r } = await open(await mint(await loginAs(app, deps)))
    expect(r.headers.get('set-cookie')).toMatch(/^__Host-selfui_owner=[^;]+; Max-Age=43200; Path=\/; HttpOnly; Secure; SameSite=Lax$/)
  })

  it('pedir el enlace exige sesión, POST y el host de admin; la base no guarda ni el token ni la cookie', async () => {
    expect((await post('/api/owner-link', '')).status).toBe(401)
    const cookie = await loginAs(app, deps)
    expect((await req(ADMIN, '/api/owner-link', { headers: { cookie } })).status).toBe(404)
    await expectConstruction(await req(SITE, '/api/owner-link', { method: 'POST', headers: { cookie } }))
    expect((await req(ADMIN, '/api/owner-link', { method: 'POST', headers: { cookie, origin: `http://${SITE}` } })).status).toBe(403)
    const token = await mint(cookie)
    const stored = () => JSON.stringify(deps.db.prepare('SELECT * FROM owner_access').all())
    for (const part of token.split('.').slice(1)) expect(stored()).not.toContain(part)
    const { cookie: owner } = await open(token)
    expect(stored()).not.toContain(owner!.split('=')[1])
  })

  it('un solo uso, solo en el host del sitio y solo en /_owner', async () => {
    const cookie = await loginAs(app, deps)
    deps.store.publish((await commitSite(deps.store, FILES)).id)
    const token = await mint(cookie)
    // En otra ruta, en el host de admin, en un host ajeno o con HEAD: ni sirve ni se gasta.
    await expectConstruction(await pub(`/?t=${token}`))
    const onAdmin = await open(token, ADMIN)
    expect([onAdmin.r.status, onAdmin.cookie]).toEqual([404, null])
    await expectConstruction((await open(token, 'otro.example')).r)
    expect((await req(SITE, `/_owner?t=${token}`, { method: 'HEAD' })).headers.get('set-cookie')).toBeNull()
    expect((await open(token)).cookie).not.toBeNull()
    await expectConstruction((await open(token)).r)
  })

  it('el destino es fijo: nada en la consulta lo cambia', async () => {
    const token = await mint(await loginAs(app, deps))
    const r = await pub(`/_owner?t=${token}&next=https://malo.example&to=//malo.example`)
    expect(r.headers.get('location')).toBe('/')
  })

  it('vencido, adulterado, firmado con otra clave o sin forma de token: página en construcción', async () => {
    const cookie = await loginAs(app, deps)
    const token = await mint(cookie)
    const [exp, nonce, sig] = token.split('.') as [string, string, string]
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1)
    for (const bad of ['', 'x', `${Number(exp) + 60_000}.${nonce}.${sig}`, `${exp}.${flip(nonce)}.${sig}`, `${exp}.${nonce}.${flip(sig)}`, `${token}x`]) {
      await expectConstruction((await open(bad)).r, bad)
    }
    const session = (deps.db.prepare('SELECT id FROM sessions').get() as { id: string }).id
    const now = Date.now()
    const old = createOwnerToken(deps, session, now - 60_001)
    await expectConstruction((await open(old)).r)
    const other = createOwnerToken({ ...deps, masterKey: Buffer.alloc(32, 9) }, session)
    await expectConstruction((await open(other)).r)
    // Justo al minuto ya no vale; un instante antes, sí.
    const edge = createOwnerToken(deps, session, now)
    expect(redeemOwnerToken(deps, edge, now + 60_000)).toBeNull()
    expect(redeemOwnerToken(deps, edge, now + 59_999)).not.toBeNull()
  })

  it('una cookie inventada, o la de la sesión de admin, no abre nada', async () => {
    const cookie = await loginAs(app, deps)
    deps.store.publish((await commitSite(deps.store, FILES)).id)
    await expectConstruction(await pub('/', 'selfui_owner=inventada'))
    await expectConstruction(await pub('/', cookie))
    await expectConstruction(await pub('/', `selfui_owner=${cookie.split('=')[1]}`))
    // Y la del dueño no es una sesión de la consola.
    const owner = await ownerCookie(cookie)
    expect((await req(ADMIN, '/api/me', { headers: { cookie: `selfui_session=${owner.split('=')[1]}` } })).status).toBe(401)
  })

  it('vence a las 12 horas o con la sesión, lo que pase antes', async () => {
    const cookie = await loginAs(app, deps)
    deps.store.publish((await commitSite(deps.store, FILES)).id)
    const owner = await ownerCookie(cookie)
    const left = (deps.db.prepare("SELECT expires_at e FROM owner_access WHERE kind = 'cookie'").get() as { e: number }).e - Date.now()
    expect(left).toBeGreaterThan(12 * 3600_000 - 5000)
    expect(left).toBeLessThanOrEqual(12 * 3600_000)
    deps.db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1)
    await expectConstruction(await pub('/', owner))
    deps.db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() + 60_000)
    expect((await pub('/', owner)).status).toBe(200)
    deps.db.prepare('UPDATE owner_access SET expires_at = ?').run(Date.now() - 1)
    await expectConstruction(await pub('/', owner))
  })

  const revocations: [string, (cookie: string) => Promise<Response>][] = [
    ['cerrar sesión', async (cookie) => post('/api/auth/logout', cookie)],
    ['cambiar la contraseña', async (cookie) => post('/api/account/password', cookie, { current: 'una-clave-larga-123', next: 'otra-clave-larga-123' })],
    ['recuperar el acceso', async () => post('/api/auth/recover', '', { key: issueRecoveryKey(deps.db), password: 'otra-clave-larga-123' })],
  ]
  for (const [name, revoke] of revocations) {
    it(`${name} revoca la cookie y los enlaces pendientes`, async () => {
      const cookie = await loginAs(app, deps)
      deps.store.publish((await commitSite(deps.store, FILES)).id)
      const owner = await ownerCookie(cookie)
      const pending = await mint(cookie)
      expect((await pub('/', owner)).status).toBe(200)
      expect((await revoke(cookie)).status).toBe(200)
      await expectConstruction(await pub('/', owner))
      await expectConstruction((await open(pending)).r)
    })
  }
})

describe('migración 011', () => {
  for (const published of [true, false]) {
    it(published ? 'con algo publicado queda apagado' : 'sin publicar queda encendido', () => {
      const dir = mkdtempSync(join(tmpdir(), 'selfui-011-'))
      try {
        // Una instalación anterior: la base como la dejaba la migración 010.
        const old = openDb(dir)
        old.exec("DROP TABLE owner_access; DELETE FROM migrations WHERE id = 11; DELETE FROM settings WHERE key = 'construction'")
        old.prepare("INSERT INTO version_nodes (id, seq, parent_id, manifest, summary, created_at) VALUES ('n1', 1, NULL, '{}', 'uno', 1)").run()
        old.prepare('UPDATE version_pointers SET draft_id = ?, published_id = ? WHERE id = 1').run('n1', published ? 'n1' : null)
        old.close()
        const db = openDb(dir)
        expect(new Settings(db).get('construction')).toBe(!published)
        db.close()
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})
