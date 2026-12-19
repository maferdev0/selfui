import { Hono } from 'hono'
import { z } from 'zod'
import type { LanguageModel, Tool } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createGoogle } from '@ai-sdk/google'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import { PROVIDER_IDS, type ProviderId, type ProviderKeys } from './keys.js'
import {
  CLAUDE_46_OR_LATER,
  capabilitiesFor,
  parseModelRef,
  type Capabilities,
  type ModelProviderId,
  type ModelRef,
} from './capabilities.js'
import { EFFORTS } from './effort.js'
import type { FakeProvider } from './fake.js'

export type { ModelRef, ModelProviderId } from './capabilities.js'

export interface Provider {
  listModels(): Promise<{ id: string; label: string }[]>
  languageModel(id: string): LanguageModel
  /** Búsqueda web nativa del proveedor; con `modelId` elige la variante que ese modelo admite. */
  webSearchTool(modelId?: string): Tool | null
}

export interface ModelEntry {
  ref: ModelRef
  label: string
  caps: Capabilities
  hidden: boolean
}

const LIST_TIMEOUT_MS = 10_000
const CACHE_TTL_MS = 10 * 60 * 1000

/** Ids que claramente no son modelos de chat (embeddings, voz, imagen, moderación, tiempo real…). */
const NON_CHAT =
  /embed|tts|speech|whisper|transcri|audio|realtime|live|image|dall-e|imagen|banana|veo|sora|moderation|aqa|davinci|babbage|instruct/i

async function getJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`)
  return res.json()
}

const anthropicList = z.object({ data: z.array(z.object({ id: z.string(), display_name: z.string().optional() })) })
const openaiList = z.object({ data: z.array(z.object({ id: z.string() })) })
const googleList = z.object({
  models: z
    .array(z.object({ name: z.string(), displayName: z.string().optional(), supportedGenerationMethods: z.array(z.string()).optional() }))
    .default([]),
})

const chatOnly = (models: { id: string; label: string }[]) => models.filter((m) => !NON_CHAT.test(m.id))

function anthropicProvider(apiKey: string): Provider {
  const sdk = createAnthropic({ apiKey })
  return {
    async listModels() {
      const body = anthropicList.parse(
        await getJson('https://api.anthropic.com/v1/models?limit=1000', { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }),
      )
      return chatOnly(body.data.map((m) => ({ id: m.id, label: m.display_name ?? m.id })))
    },
    languageModel: (id) => sdk.languageModel(id),
    // La variante con filtrado dinámico exige Claude 4.6+; los anteriores usan la básica.
    webSearchTool: (modelId) =>
      modelId && CLAUDE_46_OR_LATER.test(modelId) ? sdk.tools.webSearch_20260318() : sdk.tools.webSearch_20250305(),
  }
}

function openaiProvider(apiKey: string): Provider {
  const sdk = createOpenAI({ apiKey })
  return {
    async listModels() {
      const body = openaiList.parse(await getJson('https://api.openai.com/v1/models', { authorization: `Bearer ${apiKey}` }))
      return chatOnly(body.data.map((m) => ({ id: m.id, label: m.id })))
    },
    languageModel: (id) => sdk.languageModel(id),
    webSearchTool: () => sdk.tools.webSearch(),
  }
}

function googleProvider(apiKey: string): Provider {
  const sdk = createGoogle({ apiKey })
  return {
    async listModels() {
      const body = googleList.parse(
        await getJson('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { 'x-goog-api-key': apiKey }),
      )
      return chatOnly(
        body.models
          .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
          .map((m) => {
            const id = m.name.replace(/^models\//, '')
            return { id, label: m.displayName ?? id }
          }),
      )
    },
    languageModel: (id) => sdk.languageModel(id),
    webSearchTool: () => sdk.tools.googleSearch({}),
  }
}

const FACTORIES: Record<ProviderId, (apiKey: string) => Provider> = {
  anthropic: anthropicProvider,
  openai: openaiProvider,
  google: googleProvider,
}

export function providerFor(id: ProviderId, keys: ProviderKeys): Provider | null {
  const apiKey = keys.get(id)
  return apiKey ? FACTORIES[id](apiKey) : null
}

/** Estado de la capa de modelos: proveedor simulado (si está registrado) y caché de listados. */
export class LlmRegistry {
  readonly fake: FakeProvider | null
  cache: { fingerprint: string; at: number; models: { ref: ModelRef; label: string }[] } | null = null

  constructor(opts: { fake?: FakeProvider | null } = {}) {
    this.fake = opts.fake ?? null
  }
}

type LlmDeps = Pick<Deps, 'keys' | 'settings' | 'llm'>

export function getProvider(deps: Pick<Deps, 'keys' | 'llm'>, id: ModelProviderId): Provider | null {
  return id === 'fake' ? deps.llm.fake : providerFor(id, deps.keys)
}

async function fetchModelList(deps: LlmDeps): Promise<{ models: { ref: ModelRef; label: string }[]; complete: boolean }> {
  const sources: [ModelProviderId, Provider][] = []
  if (deps.llm.fake) sources.push(['fake', deps.llm.fake])
  for (const id of PROVIDER_IDS) {
    const p = providerFor(id, deps.keys)
    if (p) sources.push([id, p])
  }
  const results = await Promise.allSettled(sources.map(([, p]) => p.listModels()))
  const models: { ref: ModelRef; label: string }[] = []
  let complete = true
  results.forEach((r, i) => {
    const providerId = sources[i]![0]
    if (r.status === 'rejected') {
      complete = false
      console.warn(`modelos de ${providerId}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`)
      return
    }
    for (const m of r.value) models.push({ ref: `${providerId}:${m.id}`, label: m.label })
  })
  return { models, complete }
}

/**
 * Modelos de todos los proveedores con clave (y el simulado si está registrado). Un proveedor
 * que falla no tumba a los demás. Los listados se cachean 10 minutos mientras no cambien las
 * claves; capacidades y ocultos se calculan en cada llamada.
 */
export async function listAllModels(deps: LlmDeps): Promise<ModelEntry[]> {
  const fingerprint = JSON.stringify(deps.keys.list())
  const cached = deps.llm.cache
  let models: { ref: ModelRef; label: string }[]
  if (cached && cached.fingerprint === fingerprint && Date.now() - cached.at < CACHE_TTL_MS) {
    models = cached.models
  } else {
    const fresh = await fetchModelList(deps)
    models = fresh.models
    deps.llm.cache = fresh.complete ? { fingerprint, at: Date.now(), models } : null
  }
  const overrides = deps.settings.get('modelOverrides')
  const hidden = new Set(deps.settings.get('hiddenModels'))
  return models.map((m) => ({ ...m, caps: capabilitiesFor(m.ref, overrides), hidden: hidden.has(m.ref) }))
}

const currentBody = z.object({ ref: z.string().max(300), effort: z.enum(EFFORTS) })
const hiddenBody = z.object({ hidden: z.boolean() })

export function createModelRoutes(deps: LlmDeps & Pick<Deps, 'db' | 'config'>): Hono<AuthEnv> {
  const routes = new Hono<AuthEnv>()
  routes.use('/api/models', requireSession(deps))
  routes.use('/api/models/*', requireSession(deps))

  routes.get('/api/models', async (c) =>
    c.json({ models: await listAllModels(deps), current: deps.settings.get('currentModel'), effort: deps.settings.get('currentEffort') }),
  )

  routes.put('/api/models/current', async (c) => {
    const body = currentBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    const entry = (await listAllModels(deps)).find((m) => m.ref === body.data.ref)
    if (!entry || entry.hidden) return c.json({ error: 'unknown model' }, 400)
    deps.settings.set('currentModel', entry.ref)
    deps.settings.set('currentEffort', body.data.effort)
    return c.json({ ok: true })
  })

  routes.put('/api/models/:ref/hidden', async (c) => {
    const ref = c.req.param('ref')
    if (!parseModelRef(ref)) return c.json({ error: 'invalid model' }, 400)
    const body = hiddenBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    const hidden = new Set(deps.settings.get('hiddenModels'))
    if (body.data.hidden) hidden.add(ref)
    else hidden.delete(ref)
    deps.settings.set('hiddenModels', [...hidden])
    return c.json({ ok: true })
  })

  return routes
}
