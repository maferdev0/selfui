import { CLAUDE_46_OR_LATER, capabilitiesFor, parseModelRef, type CapabilityOverrides, type ModelRef } from './capabilities.js'

export type Effort = 'low' | 'medium' | 'high'
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high']

/** Presupuestos de pensamiento para Gemini 2.5 (dentro de 128–24 576, el rango común de la familia). */
const GEMINI_BUDGET: Record<Effort, number> = { low: 2_048, medium: 8_192, high: 24_576 }

/**
 * `providerOptions` del AI SDK que traducen bajo/medio/alto al parámetro de razonamiento de cada
 * proveedor. `{}` si el modelo no admite esfuerzo.
 */
export function effortOptions(ref: ModelRef, effort: Effort, overrides: CapabilityOverrides = {}): Record<string, unknown> {
  const parsed = parseModelRef(ref)
  if (!parsed || !capabilitiesFor(ref, overrides).effort) return {}
  switch (parsed.provider) {
    case 'anthropic':
      // Claude 4.6+ usa pensamiento adaptativo; Opus 4.5 solo admite presupuesto, así que va sin `thinking`.
      return CLAUDE_46_OR_LATER.test(parsed.id)
        ? { anthropic: { thinking: { type: 'adaptive' }, effort } }
        : { anthropic: { effort } }
    case 'openai':
      return { openai: { reasoningEffort: effort } }
    case 'google':
      // Gemini 2.x se configura por presupuesto; 3 en adelante, por nivel.
      return /^gemini-2\./.test(parsed.id)
        ? { google: { thinkingConfig: { thinkingBudget: GEMINI_BUDGET[effort] } } }
        : { google: { thinkingConfig: { thinkingLevel: effort } } }
    case 'fake':
      return { fake: { effort } }
  }
}
