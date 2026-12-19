import { describe, it, expect, beforeEach } from 'vitest'
import { createApp } from '../src/server/app.js'
import type { Deps } from '../src/server/app.js'
import { makeDeps, loginAs } from './helpers.js'
import { commitSite } from './site/util.js'

const ADMIN = 'admin.mafer.dev'
let deps: Deps
let app: ReturnType<typeof createApp>
let cookie: string

beforeEach(async () => {
  deps = makeDeps()
  app = createApp(deps)
  cookie = await loginAs(app, deps)
})

const DEFAULT_VIEW = { siteName: '', locale: 'es', currentModel: null, webSearch: true, historyDepth: 10, maxBranches: 20, maxForkDepth: 10, modelOverrides: {} }

const patch = (body: unknown, c = cookie) =>
  app.request('/api/settings', { method: 'PATCH', headers: { host: ADMIN, cookie: c, 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe('/api/settings', () => {
  it('devuelve nombre del sitio, idioma y modelo elegido', async () => {
    const r = await app.request('/api/settings', { headers: { host: ADMIN, cookie } })
    expect(await r.json()).toEqual({ ...DEFAULT_VIEW })
  })

  it('PATCH guarda nombre (recortado) e idioma', async () => {
    const r = await patch({ siteName: '  Taller Mafer ', locale: 'en' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ...DEFAULT_VIEW, siteName: 'Taller Mafer', locale: 'en' })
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
    expect((await patch({ currentModel: 'fake:basic' })).status).toBe(400)
    expect((await patch({ siteName: 'x'.repeat(121) })).status).toBe(400)
    expect(deps.settings.get('siteName')).toBe('')
  })

  it('PATCH guarda los límites del historial, enteros dentro de su rango', async () => {
    expect(await (await patch({ historyDepth: 100, maxBranches: 1, maxForkDepth: 50 })).json()).toMatchObject({ historyDepth: 100, maxBranches: 1, maxForkDepth: 50 })
    expect(deps.settings.get('historyDepth')).toBe(100)
    for (const bad of [
      { historyDepth: 0 },
      { historyDepth: 101 },
      { historyDepth: 2.5 },
      { historyDepth: '10' },
      { maxBranches: 0 },
      { maxBranches: 101 },
      { maxForkDepth: 0 },
      { maxForkDepth: 51 },
    ]) {
      expect([bad, (await patch(bad)).status]).toEqual([bad, 400])
    }
    expect(deps.settings.get('historyDepth')).toBe(100)
    expect(deps.settings.get('maxBranches')).toBe(1)
  })

  it('bajar los límites por debajo del árbol actual no rompe nada: solo limita lo nuevo', async () => {
    const a = await commitSite(deps.store, { 'index.html': 'a' }, null)
    await commitSite(deps.store, { 'index.html': 'b' }, a.id)
    await commitSite(deps.store, { 'index.html': 'c' }, a.id)
    expect((await patch({ maxBranches: 1, maxForkDepth: 1 })).status).toBe(200)
    expect((await app.request('/api/versions', { headers: { host: ADMIN, cookie } })).status).toBe(200)
    // Seguir una punta sigue andando; abrir otra rama no.
    expect(() => deps.store.commit({ parentId: deps.store.draft()!.id, manifest: {}, summary: 'sigue' })).not.toThrow()
    expect(() => deps.store.commit({ parentId: a.id, manifest: {}, summary: 'otra' })).toThrow(/ramas/)
  })

  it('PATCH reemplaza las correcciones de capacidades por modelo y valida su forma', async () => {
    const overrides = { 'anthropic:claude-x': { image: false, contextWindow: 200_000 } }
    expect(await (await patch({ modelOverrides: overrides })).json()).toMatchObject({ modelOverrides: overrides })
    expect(deps.settings.get('modelOverrides')).toEqual(overrides)
    for (const bad of [
      { modelOverrides: { 'sin-proveedor': { image: true } } },
      { modelOverrides: { 'anthropic:x': { image: 'sí' } } },
      { modelOverrides: { 'anthropic:x': { teleport: true } } },
      { modelOverrides: { 'anthropic:x': { contextWindow: -1 } } },
    ]) {
      expect([bad, (await patch(bad)).status]).toEqual([bad, 400])
    }
    expect(await (await patch({ modelOverrides: {} })).json()).toMatchObject({ modelOverrides: {} })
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
