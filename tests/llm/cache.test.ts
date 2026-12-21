import { describe, it, expect, afterEach, vi } from 'vitest'
import { generateText } from 'ai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { cacheOptions, mergeProviderOptions, STABLE_PREFIX } from '../../src/server/llm/cache.js'

afterEach(() => vi.restoreAllMocks())

describe('cacheOptions', () => {
  it('Anthropic: caché automática de todo el prefijo (cache_control en el pedido)', () => {
    expect(cacheOptions('anthropic:claude-opus-5-5')).toEqual({ anthropic: { cacheControl: { type: 'ephemeral' } } })
  })
  it('OpenAI: la caché es automática; una clave fija agrupa los pedidos de la misma conversación', () => {
    expect(cacheOptions('openai:gpt-5.5')).toEqual({ openai: { promptCacheKey: 'selfui-chat' } })
  })
  it('Google y el simulado: nada (Gemini cachea implícitamente)', () => {
    expect(cacheOptions('google:gemini-3.5-flash')).toEqual({})
    expect(cacheOptions('fake:basic')).toEqual({})
  })
  it('mezcla por proveedor sin pisar el esfuerzo', () => {
    expect(mergeProviderOptions({ anthropic: { effort: 'high' } }, { anthropic: { cacheControl: { type: 'ephemeral' } } })).toEqual({
      anthropic: { effort: 'high', cacheControl: { type: 'ephemeral' } },
    })
    expect(mergeProviderOptions({ openai: { reasoningEffort: 'low' } }, {})).toEqual({ openai: { reasoningEffort: 'low' } })
  })
})

/** Lo que el SDK instalado manda de verdad, con `fetch` interceptado. */
function capture(response: unknown) {
  const bodies: Record<string, unknown>[] = []
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
    return new Response(JSON.stringify(response), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  return { bodies, fetch: fetch as unknown as typeof globalThis.fetch }
}

describe('el pedido real lleva los puntos de caché', () => {
  it('Anthropic: cache_control en el bloque estable del sistema y en el pedido; el bloque del estado, sin marca', async () => {
    const { bodies, fetch } = capture({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [{ type: 'text', text: 'ok' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 },
    })
    const sdk = createAnthropic({ apiKey: 'k', fetch })
    await generateText({
      model: sdk.languageModel('claude-opus-5-5'),
      instructions: [
        { role: 'system', content: 'ESTABLE', providerOptions: STABLE_PREFIX },
        { role: 'system', content: 'ESTADO' },
      ],
      prompt: 'hola',
      providerOptions: cacheOptions('anthropic:claude-opus-5-5') as never,
    })
    const body = bodies[0]!
    expect(body.system).toEqual([
      { type: 'text', text: 'ESTABLE', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'ESTADO' },
    ])
    expect(body.cache_control).toEqual({ type: 'ephemeral' })
  })

  it('OpenAI: prompt_cache_key en el pedido', async () => {
    const { bodies, fetch } = capture({})
    const sdk = createOpenAI({ apiKey: 'k', fetch })
    await generateText({ model: sdk.languageModel('gpt-5.5'), prompt: 'hola', providerOptions: cacheOptions('openai:gpt-5.5') as never, maxRetries: 0 }).catch(() => {})
    expect(bodies[0]!.prompt_cache_key).toBe('selfui-chat')
  })
})
