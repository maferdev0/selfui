import { describe, it, expect } from 'vitest'
import { effortOptions } from '../../src/server/llm/effort.js'

describe('effortOptions', () => {
  it('Claude 4.6 en adelante: pensamiento adaptativo + effort', () => {
    expect(effortOptions('anthropic:claude-opus-5-5', 'high')).toEqual({
      anthropic: { thinking: { type: 'adaptive' }, effort: 'high' },
    })
    expect(effortOptions('anthropic:claude-sonnet-4-6', 'low')).toEqual({
      anthropic: { thinking: { type: 'adaptive' }, effort: 'low' },
    })
  })

  it('Claude Opus 4.5: solo effort (no admite pensamiento adaptativo)', () => {
    expect(effortOptions('anthropic:claude-opus-4-5', 'medium')).toEqual({ anthropic: { effort: 'medium' } })
  })

  it('OpenAI razonador: reasoningEffort', () => {
    expect(effortOptions('openai:gpt-5.5', 'medium')).toEqual({ openai: { reasoningEffort: 'medium' } })
    expect(effortOptions('openai:o3', 'low')).toEqual({ openai: { reasoningEffort: 'low' } })
  })

  it('Gemini 3+: thinkingLevel; Gemini 2.5: thinkingBudget dentro de los límites', () => {
    expect(effortOptions('google:gemini-3.5-flash', 'high')).toEqual({ google: { thinkingConfig: { thinkingLevel: 'high' } } })
    const budgets = (['low', 'medium', 'high'] as const).map((e) => {
      const opts = effortOptions('google:gemini-2.5-pro', e) as { google: { thinkingConfig: { thinkingBudget: number } } }
      return opts.google.thinkingConfig.thinkingBudget
    })
    expect(budgets[0]).toBeLessThan(budgets[1]!)
    expect(budgets[1]).toBeLessThan(budgets[2]!)
    for (const b of budgets) {
      expect(b).toBeGreaterThanOrEqual(128)
      expect(b).toBeLessThanOrEqual(24_576)
    }
  })

  it('vacío cuando el modelo no admite esfuerzo', () => {
    expect(effortOptions('anthropic:claude-haiku-4-5', 'high')).toEqual({})
    expect(effortOptions('openai:gpt-4o', 'high')).toEqual({})
    expect(effortOptions('openai:gpt-5-pro', 'low')).toEqual({})
    expect(effortOptions('google:gemini-1.0-pro', 'low')).toEqual({})
  })

  it('respeta los overrides de capacidades', () => {
    expect(effortOptions('openai:gpt-5.5', 'high', { 'openai:gpt-5.5': { effort: false } })).toEqual({})
    expect(effortOptions('openai:my-reasoner', 'low', { 'openai:my-reasoner': { effort: true } })).toEqual({
      openai: { reasoningEffort: 'low' },
    })
  })

  it('modelo simulado: lo pasa tal cual para que los tests lo vean', () => {
    expect(effortOptions('fake:basic', 'low')).toEqual({ fake: { effort: 'low' } })
  })
})
