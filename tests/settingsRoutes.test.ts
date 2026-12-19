import { describe, it, expect, beforeEach } from 'vitest'
import { createApp } from '../src/server/app.js'
import type { Deps } from '../src/server/app.js'
import { makeDeps, loginAs } from './helpers.js'

const ADMIN = 'admin.mafer.dev'
let deps: Deps
let app: ReturnType<typeof createApp>
let cookie: string

beforeEach(async () => {
  deps = makeDeps()
  app = createApp(deps)
  cookie = await loginAs(app, deps)
})

const patch = (body: unknown, c = cookie) =>
  app.request('/api/settings', { method: 'PATCH', headers: { host: ADMIN, cookie: c, 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe('/api/settings', () => {
  it('devuelve nombre del sitio, idioma y modelo elegido', async () => {
    const r = await app.request('/api/settings', { headers: { host: ADMIN, cookie } })
    expect(await r.json()).toEqual({ siteName: '', locale: 'es', currentModel: null, webSearch: true })
  })

  it('PATCH guarda nombre (recortado) e idioma', async () => {
    const r = await patch({ siteName: '  Taller Mafer ', locale: 'en' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ siteName: 'Taller Mafer', locale: 'en', currentModel: null, webSearch: true })
    expect(deps.settings.get('locale')).toBe('en')
    expect(await (await patch({ siteName: 'Otro' })).json()).toMatchObject({ siteName: 'Otro', locale: 'en' })
  })

  it('PATCH enciende y apaga la búsqueda web', async () => {
    expect(await (await patch({ webSearch: false })).json()).toMatchObject({ webSearch: false })
    expect(deps.settings.get('webSearch')).toBe(false)
    expect((await patch({ webSearch: 'no' })).status).toBe(400)
    expect(await (await patch({ webSearch: true })).json()).toMatchObject({ webSearch: true })
  })

  it('rechaza idioma desconocido, campos ajenos o nombre demasiado largo', async () => {
    expect((await patch({ locale: 'fr' })).status).toBe(400)
    expect((await patch({ historyDepth: 0 })).status).toBe(400)
    expect((await patch({ siteName: 'x'.repeat(121) })).status).toBe(400)
    expect(deps.settings.get('siteName')).toBe('')
  })

  it('exige sesión y no existe en el host público', async () => {
    expect((await app.request('/api/settings', { headers: { host: ADMIN } })).status).toBe(401)
    expect((await patch({ locale: 'en' }, '')).status).toBe(401)
    expect((await app.request('/api/settings', { headers: { host: 'mafer.dev', cookie } })).status).toBe(404)
  })

  it('auth/state informa el idioma por defecto antes de entrar', async () => {
    await patch({ locale: 'en' })
    const r = await app.request('/api/auth/state', { headers: { host: ADMIN } })
    expect(await r.json()).toEqual({ installed: true, authenticated: false, locale: 'en' })
  })
})
