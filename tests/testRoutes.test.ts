import { describe, it, expect } from 'vitest'
import { generateText } from 'ai'
import { createApp } from '../src/server/app.js'
import { fakeProviderFromEnv, testRoutesEnabled } from '../src/server/testRoutes.js'
import { FakeProvider } from '../src/server/llm/fake.js'
import { loadConfig } from '../src/server/config.js'
import { LlmRegistry } from '../src/server/llm/providers.js'
import { makeDeps, loginAs } from './helpers.js'

const ADMIN = 'admin.mafer.dev'

async function setup(opts: Parameters<typeof createApp>[1], deps = makeDeps()) {
  const app = createApp(deps, opts)
  const cookie = await loginAs(app, deps)
  const post = (body: unknown, c = cookie) =>
    app.request('/api/_test/fake-script', { method: 'POST', headers: { host: ADMIN, cookie: c, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { app, deps, cookie, post }
}

describe('/api/_test/fake-script (solo pruebas de punta a punta)', () => {
  it('no existe si no se pide al crear la app', async () => {
    const { post } = await setup({})
    expect((await post({ steps: [{ text: 'hola' }] })).status).toBe(404)
  })

  it('no existe sin proveedor simulado aunque se pida', async () => {
    const { post } = await setup({ testRoutes: true }, makeDeps({ llm: new LlmRegistry() }))
    expect((await post({ steps: [{ text: 'hola' }] })).status).toBe(404)
  })

  it('con testRoutes encola el guion del proveedor simulado, con sesión', async () => {
    const { post, deps } = await setup({ testRoutes: true })
    expect((await post({ steps: [{ text: 'hola' }] }, 'selfui_session=nada')).status).toBe(401)
    expect((await post({ steps: 'no' })).status).toBe(400)
    expect((await post({ steps: [{ text: 'hola' }], delayMs: 5 })).status).toBe(200)
    expect((await generateText({ model: deps.llm.fake!.languageModel('basic'), prompt: 'x' })).text).toBe('hola')
  })

  it('reset: DELETE vacía la cola', async () => {
    const { app, post, deps, cookie } = await setup({ testRoutes: true })
    await post({ steps: [{ text: 'viejo' }] })
    const r = await app.request('/api/_test/fake-script', { method: 'DELETE', headers: { host: ADMIN, cookie } })
    expect(r.status).toBe(200)
    await expect(generateText({ model: deps.llm.fake!.languageModel('basic'), prompt: 'x' })).rejects.toThrow(/guion/)
  })

  it('nunca en el host público', async () => {
    const { app, cookie } = await setup({ testRoutes: true })
    const r = await app.request('/api/_test/fake-script', { method: 'POST', headers: { host: 'mafer.dev', cookie, 'content-type': 'application/json' }, body: '{"steps":[]}' })
    expect(r.status).toBe(404)
  })
})

describe('testRoutesEnabled (guarda de index.ts)', () => {
  const dev = loadConfig({ SITE_HOST: 'mafer.dev' })
  const prod = loadConfig({ SITE_HOST: 'mafer.dev', NODE_ENV: 'production' })
  it('solo con SELFUI_FAKE_LLM=1 y fuera de producción', () => {
    expect(testRoutesEnabled({ SELFUI_FAKE_LLM: '1' }, prod)).toBe(false)
    expect(testRoutesEnabled({ SELFUI_FAKE_LLM: '1' }, dev)).toBe(true)
    expect(testRoutesEnabled({}, dev)).toBe(false)
    expect(testRoutesEnabled({ SELFUI_FAKE_LLM: 'true' }, dev)).toBe(false)
  })
})

describe('fakeProviderFromEnv (proveedor simulado de index.ts)', () => {
  const dev = loadConfig({ SITE_HOST: 'mafer.dev' })
  const prod = loadConfig({ SITE_HOST: 'mafer.dev', NODE_ENV: 'production' })
  it('en producción no hay proveedor simulado aunque se pida', () => {
    expect(fakeProviderFromEnv({ SELFUI_FAKE_LLM: '1' }, prod)).toBeNull()
  })
  it('fuera de producción, solo con SELFUI_FAKE_LLM=1', () => {
    expect(fakeProviderFromEnv({ SELFUI_FAKE_LLM: '1' }, dev)).toBeInstanceOf(FakeProvider)
    expect(fakeProviderFromEnv({}, dev)).toBeNull()
  })
})
