import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { generateText, isStepCount, streamText, tool } from 'ai'
import { z } from 'zod'
import { createApp } from '../../src/server/app.js'
import { LlmRegistry, getProvider, listAllModels, providerFor } from '../../src/server/llm/providers.js'
import { FakeProvider } from '../../src/server/llm/fake.js'
import { ProviderKeys } from '../../src/server/llm/keys.js'
import { makeDeps, loginAs } from '../helpers.js'

const ADMIN = 'admin.mafer.dev'
type FetchArgs = [input: string | URL | Request, init?: RequestInit]

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const ANTHROPIC_MODELS = {
  data: [
    { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', type: 'model' },
    { id: 'claude-haiku-4-5-20251001', display_name: 'Claude Haiku 4.5', type: 'model' },
  ],
  has_more: false,
}
const OPENAI_MODELS = {
  data: ['gpt-5.5', 'text-embedding-3-large', 'tts-1', 'dall-e-3', 'whisper-1', 'omni-moderation-latest', 'gpt-image-1', 'gpt-realtime', 'gpt-4o-audio-preview', 'gpt-4o-transcribe'].map((id) => ({ id, object: 'model' })),
}
const GOOGLE_MODELS = {
  models: [
    { name: 'models/gemini-3.5-flash', displayName: 'Gemini 3.5 Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
    { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/gemini-nano-banana-3', displayName: 'Nano Banana', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/imagen-4.0-generate-001', displayName: 'Imagen', supportedGenerationMethods: ['predict'] },
  ],
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn(async (...[input, init]: FetchArgs) => handler(String(input instanceof Request ? input.url : input), init))
  vi.stubGlobal('fetch', fn)
  return fn
}

function byHost(url: string): Response {
  if (url.startsWith('https://api.anthropic.com/')) return json(ANTHROPIC_MODELS)
  if (url.startsWith('https://api.openai.com/')) return json(OPENAI_MODELS)
  if (url.startsWith('https://generativelanguage.googleapis.com/')) return json(GOOGLE_MODELS)
  throw new Error(`inesperado: ${url}`)
}

let deps: ReturnType<typeof makeDeps>
beforeEach(() => {
  deps = makeDeps()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('providerFor', () => {
  it('null sin clave cargada', () => {
    expect(providerFor('anthropic', deps.keys)).toBeNull()
    expect(providerFor('openai', deps.keys)).toBeNull()
    expect(providerFor('google', deps.keys)).toBeNull()
  })

  it('con clave da un modelo de lenguaje v4 y la búsqueda web nativa', () => {
    deps.keys.set('anthropic', 'sk-ant-12345678')
    deps.keys.set('openai', 'sk-op-12345678')
    deps.keys.set('google', 'AIza12345678')
    for (const [id, modelId] of [['anthropic', 'claude-opus-5-5'], ['openai', 'gpt-5.5'], ['google', 'gemini-3.5-flash']] as const) {
      const p = providerFor(id, deps.keys)!
      const model = p.languageModel(modelId)
      expect(typeof model).toBe('object')
      expect(model).toMatchObject({ specificationVersion: 'v4', modelId })
      expect(p.webSearchTool(modelId)).toMatchObject({ type: 'provider' })
    }
  })

  it('Claude anterior a 4.6 recibe la variante básica de búsqueda web', () => {
    deps.keys.set('anthropic', 'sk-ant-12345678')
    const p = providerFor('anthropic', deps.keys)!
    expect(p.webSearchTool('claude-opus-5-5')).toMatchObject({ id: 'anthropic.web_search_20260318' })
    expect(p.webSearchTool('claude-haiku-4-5')).toMatchObject({ id: 'anthropic.web_search_20250305' })
    expect(p.webSearchTool()).toMatchObject({ id: 'anthropic.web_search_20250305' })
  })
})

describe('listModels', () => {
  it('Anthropic: endpoint de modelos con la clave, timeout y display_name', async () => {
    deps.keys.set('anthropic', 'sk-ant-12345678')
    const fetchMock = stubFetch(byHost)
    const models = await providerFor('anthropic', deps.keys)!.listModels()
    expect(models).toEqual([
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5' },
    ])
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/models/)
    const headers = new Headers(init?.headers)
    expect(headers.get('x-api-key')).toBe('sk-ant-12345678')
    expect(headers.get('anthropic-version')).toBeTruthy()
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('OpenAI: filtra modelos que no son de chat', async () => {
    deps.keys.set('openai', 'sk-op-12345678')
    const fetchMock = stubFetch(byHost)
    const models = await providerFor('openai', deps.keys)!.listModels()
    expect(models).toEqual([{ id: 'gpt-5.5', label: 'gpt-5.5' }])
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).get('authorization')).toBe('Bearer sk-op-12345678')
  })

  it('Google: quita "models/" y exige generateContent', async () => {
    deps.keys.set('google', 'AIza12345678')
    const fetchMock = stubFetch(byHost)
    const models = await providerFor('google', deps.keys)!.listModels()
    expect(models).toEqual([{ id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' }])
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).get('x-goog-api-key')).toBe('AIza12345678')
  })

  it('respuesta HTTP de error → rechaza con el estado', async () => {
    deps.keys.set('openai', 'sk-op-12345678')
    stubFetch(() => json({ error: 'bad key' }, 401))
    await expect(providerFor('openai', deps.keys)!.listModels()).rejects.toThrow(/401/)
  })
})

describe('listAllModels', () => {
  it('un proveedor que falla no tumba a los demás', async () => {
    deps.keys.set('anthropic', 'sk-ant-12345678')
    deps.keys.set('openai', 'sk-op-12345678')
    stubFetch((url) => {
      if (url.startsWith('https://api.openai.com/')) throw new TypeError('fetch failed')
      return byHost(url)
    })
    const models = await listAllModels(deps)
    const refs = models.map((m) => m.ref)
    expect(refs).toContain('anthropic:claude-opus-5-5')
    expect(refs).toContain('fake:basic')
    expect(refs.some((r) => r.startsWith('openai:'))).toBe(false)
  })

  it('incluye capacidades (con overrides) y marca ocultos', async () => {
    deps.keys.set('anthropic', 'sk-ant-12345678')
    stubFetch(byHost)
    deps.settings.set('hiddenModels', ['anthropic:claude-haiku-4-5-20251001'])
    deps.settings.set('modelOverrides', { 'anthropic:claude-opus-5-5': { video: true } })
    const models = await listAllModels(deps)
    const opus = models.find((m) => m.ref === 'anthropic:claude-opus-5-5')!
    expect(opus).toMatchObject({ label: 'Claude Opus 5.5', hidden: false })
    expect(opus.caps).toMatchObject({ effort: true, video: true, contextWindow: 1_000_000 })
    expect(models.find((m) => m.ref === 'anthropic:claude-haiku-4-5-20251001')!.hidden).toBe(true)
  })

  it('cachea 10 minutos y se invalida al cambiar las claves', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    deps.keys.set('anthropic', 'sk-ant-12345678')
    const fetchMock = stubFetch(byHost)
    await listAllModels(deps)
    await listAllModels(deps)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(9 * 60 * 1000)
    await listAllModels(deps)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2 * 60 * 1000)
    await listAllModels(deps)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    deps.keys.set('openai', 'sk-op-12345678')
    await listAllModels(deps)
    expect(fetchMock).toHaveBeenCalledTimes(4) // anthropic + openai de nuevo
  })

  it('no cachea una lista incompleta por fallo de un proveedor', async () => {
    deps.keys.set('openai', 'sk-op-12345678')
    let fail = true
    stubFetch((url) => {
      if (fail) return json({}, 500)
      return byHost(url)
    })
    expect((await listAllModels(deps)).some((m) => m.ref.startsWith('openai:'))).toBe(false)
    fail = false
    expect((await listAllModels(deps)).some((m) => m.ref === 'openai:gpt-5.5')).toBe(true)
  })
})

describe('getProvider', () => {
  it('fake solo si está registrado', () => {
    expect(getProvider(deps, 'fake')).toBe(deps.llm.fake)
    const prod = makeDeps({ llm: new LlmRegistry() })
    expect(getProvider(prod, 'fake')).toBeNull()
  })
})

describe('FakeProvider con el AI SDK', () => {
  it('streamText con una herramienta: la ejecuta y transmite el texto', async () => {
    const fake = new FakeProvider()
    fake.script([{ tool: 'sumar', input: { a: 2, b: 3 } }, { text: 'El resultado es 5.' }])
    const executed: unknown[] = []
    const result = streamText({
      model: fake.languageModel('basic'),
      prompt: 'Cuánto es 2 + 3?',
      tools: {
        sumar: tool({
          description: 'Suma dos números',
          inputSchema: z.object({ a: z.number(), b: z.number() }),
          execute: async (input) => {
            executed.push(input)
            return input.a + input.b
          },
        }),
      },
      stopWhen: isStepCount(5),
    })
    let text = ''
    for await (const delta of result.textStream) text += delta
    expect(executed).toEqual([{ a: 2, b: 3 }])
    expect(text).toBe('El resultado es 5.')
    expect(fake.calls).toHaveLength(2)
    expect(fake.calls[0]!.tools?.map((t) => t.name)).toEqual(['sumar'])
    const lastPrompt = JSON.stringify(fake.calls[1]!.prompt)
    expect(lastPrompt).toContain('tool-result')
    expect(lastPrompt).toContain('Cuánto es 2 + 3?')
  })

  it('un paso { error } hace fallar el stream a mitad', async () => {
    const fake = new FakeProvider()
    fake.script([{ text: 'Empiezo ' }, { error: 'proveedor caído' }])
    const result = streamText({ model: fake.languageModel('basic'), prompt: 'hola', onError: () => {} })
    let text = ''
    await expect(
      (async () => {
        for await (const delta of result.textStream) text += delta
      })(),
    ).rejects.toThrow('proveedor caído')
    expect(text).toBe('Empiezo ')
  })

  it('script() varias veces encola turnos', async () => {
    const fake = new FakeProvider()
    fake.script([{ text: 'uno' }])
    fake.script([{ text: 'dos' }])
    expect(await streamText({ model: fake.languageModel('basic'), prompt: 'a' }).text).toBe('uno')
    expect((await generateText({ model: fake.languageModel('basic'), prompt: 'b' })).text).toBe('dos')
    expect(fake.calls.map((c) => c.modelId)).toEqual(['basic', 'basic'])
  })

  it('sin guion lanza un error claro', async () => {
    const fake = new FakeProvider()
    await expect(generateText({ model: fake.languageModel('basic'), prompt: 'a' })).rejects.toThrow(/guion/)
  })

  it('respeta abortSignal a mitad del stream', async () => {
    const fake = new FakeProvider()
    fake.script([{ text: 'una respuesta bastante larga con muchas palabras para cortar' }])
    const controller = new AbortController()
    const result = streamText({ model: fake.languageModel('basic'), prompt: 'a', abortSignal: controller.signal, onError: () => {} })
    let text = ''
    let aborted = false
    try {
      for await (const delta of result.textStream) {
        text += delta
        controller.abort()
      }
    } catch {
      aborted = true
    }
    const full = 'una respuesta bastante larga con muchas palabras para cortar'
    expect(aborted || text.length < full.length).toBe(true)
    expect(text.length).toBeLessThan(full.length)
  })
})

describe('rutas de modelos', () => {
  let app: ReturnType<typeof createApp>
  let cookie: string
  const call = (method: string, path: string, body?: unknown, withCookie = true) =>
    app.request(path, {
      method,
      headers: { host: ADMIN, 'content-type': 'application/json', ...(withCookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

  beforeEach(async () => {
    app = createApp(deps)
    cookie = await loginAs(app, deps)
  })

  it('exigen sesión', async () => {
    expect((await call('GET', '/api/models', undefined, false)).status).toBe(401)
    expect((await call('PUT', '/api/models/current', { ref: 'fake:basic', effort: 'low' }, false)).status).toBe(401)
    expect((await call('PUT', '/api/models/fake:basic/hidden', { hidden: true }, false)).status).toBe(401)
  })

  it('GET /api/models lista modelos, actual y esfuerzo', async () => {
    const res = await call('GET', '/api/models')
    expect(res.status).toBe(200)
    const body = (await res.json()) as { models: { ref: string; hidden: boolean }[]; current: string | null; effort: string }
    expect(body.models.map((m) => m.ref)).toEqual(['fake:basic'])
    expect(body).toMatchObject({ current: null, effort: 'medium' })
  })

  it('tras cambiar SELFUI_SECRET, una clave que no se descifra no tumba GET /api/models', async () => {
    deps.keys.set('openai', 'sk-vieja-0000')
    // Lo mismo que deja una clave maestra nueva: el texto cifrado ya no abre con la actual.
    const other = new ProviderKeys(deps.db, Buffer.alloc(32, 9))
    other.set('anthropic', 'sk-ant-vieja-1111')
    const res = await call('GET', '/api/models')
    expect(res.status).toBe(200)
    expect(((await res.json()) as { models: { ref: string }[] }).models.map((m) => m.ref)).toEqual(['fake:basic'])
    expect(getProvider(deps, 'anthropic')).toBeNull()
  })

  it('PUT current con ref inexistente → 400', async () => {
    expect((await call('PUT', '/api/models/current', { ref: 'openai:gpt-5.5', effort: 'low' })).status).toBe(400)
    expect((await call('PUT', '/api/models/current', { ref: 'nada', effort: 'low' })).status).toBe(400)
    expect(deps.settings.get('currentModel')).toBeNull()
  })

  it('PUT current con esfuerzo inválido → 400', async () => {
    expect((await call('PUT', '/api/models/current', { ref: 'fake:basic', effort: 'max' })).status).toBe(400)
  })

  it('PUT current válido guarda modelo y esfuerzo', async () => {
    expect((await call('PUT', '/api/models/current', { ref: 'fake:basic', effort: 'high' })).status).toBe(200)
    expect(deps.settings.get('currentModel')).toBe('fake:basic')
    expect(deps.settings.get('currentEffort')).toBe('high')
  })

  it('PUT hidden oculta y muestra; un modelo oculto no se puede elegir', async () => {
    expect((await call('PUT', '/api/models/fake:basic/hidden', { hidden: true })).status).toBe(200)
    expect(deps.settings.get('hiddenModels')).toEqual(['fake:basic'])
    const body = (await (await call('GET', '/api/models')).json()) as { models: { ref: string; hidden: boolean }[] }
    expect(body.models).toEqual([expect.objectContaining({ ref: 'fake:basic', hidden: true })])
    expect((await call('PUT', '/api/models/current', { ref: 'fake:basic', effort: 'low' })).status).toBe(400)
    expect((await call('PUT', '/api/models/fake:basic/hidden', { hidden: false })).status).toBe(200)
    expect(deps.settings.get('hiddenModels')).toEqual([])
  })

  it('PUT hidden valida ref y cuerpo', async () => {
    expect((await call('PUT', '/api/models/nada/hidden', { hidden: true })).status).toBe(400)
    expect((await call('PUT', '/api/models/fake:basic/hidden', { hidden: 'sí' })).status).toBe(400)
  })
})

describe('FakeProvider: ritmo y reinicio (para las pruebas de la consola)', () => {
  it('delayMs separa las partes del stream', async () => {
    const fake = new FakeProvider()
    fake.script([{ text: 'a b c d' }], { delayMs: 30 })
    const started = Date.now()
    expect(await streamText({ model: fake.languageModel('basic'), prompt: 'x' }).text).toBe('a b c d')
    // stream-start, text-start, 4 deltas, text-end y finish: al menos 7 esperas de 30 ms.
    expect(Date.now() - started).toBeGreaterThanOrEqual(7 * 30 - 15)
  })

  it('reset() vacía los turnos encolados', async () => {
    const fake = new FakeProvider()
    fake.script([{ text: 'viejo' }])
    fake.reset()
    fake.script([{ text: 'nuevo' }])
    expect(await streamText({ model: fake.languageModel('basic'), prompt: 'x' }).text).toBe('nuevo')
    await expect(generateText({ model: fake.languageModel('basic'), prompt: 'y' })).rejects.toThrow(/guion/)
  })
})
