import { describe, it, expect } from 'vitest'
import { UNKNOWN_CAPABILITIES, capabilitiesFor, parseModelRef } from '../../src/server/llm/capabilities.js'

describe('parseModelRef', () => {
  it('separa proveedor e id en el primer ":"', () => {
    expect(parseModelRef('anthropic:claude-opus-5-5')).toEqual({ provider: 'anthropic', id: 'claude-opus-5-5' })
    expect(parseModelRef('fake:a:b')).toEqual({ provider: 'fake', id: 'a:b' })
  })
  it.each(['', 'anthropic', 'anthropic:', 'mistral:large', ':x'])('rechaza %j', (s) => expect(parseModelRef(s)).toBeNull())
})

describe('capabilitiesFor', () => {
  it('familia Claude reciente: esfuerzo, imagen, PDF, búsqueda y 1M de contexto', () => {
    expect(capabilitiesFor('anthropic:claude-opus-5-5', {})).toEqual({
      effort: true,
      image: true,
      pdf: true,
      audio: false,
      video: false,
      webSearch: true,
      contextWindow: 1_000_000,
    })
    expect(capabilitiesFor('anthropic:claude-sonnet-4-6', {}).contextWindow).toBe(1_000_000)
  })

  it('Claude Haiku 4.5: sin esfuerzo y 200K', () => {
    const caps = capabilitiesFor('anthropic:claude-haiku-4-5-20251001', {})
    expect(caps.effort).toBe(false)
    expect(caps.contextWindow).toBe(200_000)
    expect(caps.image).toBe(true)
  })

  it('OpenAI: gpt-5.x con esfuerzo; pro y chat sin esfuerzo', () => {
    expect(capabilitiesFor('openai:gpt-5.5', {})).toMatchObject({ effort: true, image: true, pdf: true, webSearch: true })
    expect(capabilitiesFor('openai:gpt-5-pro', {}).effort).toBe(false)
    expect(capabilitiesFor('openai:gpt-5.2-chat-latest', {}).effort).toBe(false)
    expect(capabilitiesFor('openai:gpt-4o', {})).toMatchObject({ effort: false, image: true })
  })

  it('Gemini 2.5 en adelante: esfuerzo, audio y video', () => {
    expect(capabilitiesFor('google:gemini-2.5-pro', {})).toMatchObject({ effort: true, image: true, audio: true, video: true, webSearch: true })
    expect(capabilitiesFor('google:gemini-3.5-flash', {}).effort).toBe(true)
  })

  it('modelo desconocido → mínimos', () => {
    expect(capabilitiesFor('openai:davinci-9', {})).toEqual(UNKNOWN_CAPABILITIES)
    expect(capabilitiesFor('google:gemini-1.0-pro', {})).toEqual(UNKNOWN_CAPABILITIES)
    expect(UNKNOWN_CAPABILITIES).toEqual({
      effort: false,
      image: false,
      pdf: false,
      audio: false,
      video: false,
      webSearch: false,
      contextWindow: 100_000,
    })
  })

  it('el override del usuario gana, campo por campo', () => {
    const caps = capabilitiesFor('openai:gpt-5.5', { 'openai:gpt-5.5': { video: true, contextWindow: 400_000 } })
    expect(caps).toMatchObject({ video: true, contextWindow: 400_000, effort: true, image: true })
    const unknown = capabilitiesFor('openai:davinci-9', { 'openai:davinci-9': { image: true } })
    expect(unknown).toEqual({ ...UNKNOWN_CAPABILITIES, image: true })
  })

  it('ignora overrides con tipos inválidos', () => {
    const caps = capabilitiesFor('openai:gpt-4o', {
      'openai:gpt-4o': { effort: 'sí', contextWindow: -5, video: 1 } as never,
    })
    expect(caps).toMatchObject({ effort: false, video: false })
    expect(caps.contextWindow).toBe(UNKNOWN_CAPABILITIES.contextWindow)
  })

  it('devuelve una copia: mutarla no altera la tabla', () => {
    const caps = capabilitiesFor('anthropic:claude-opus-5-5', {})
    caps.effort = false
    expect(capabilitiesFor('anthropic:claude-opus-5-5', {}).effort).toBe(true)
    const unknown = capabilitiesFor('openai:davinci-9', {})
    unknown.image = true
    expect(UNKNOWN_CAPABILITIES.image).toBe(false)
  })
})
