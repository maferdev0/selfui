import { isProviderId, type ProviderId } from './keys.js'

/** Proveedores de modelos: los tres reales más el simulado de los tests. */
export type ModelProviderId = ProviderId | 'fake'
export type ModelRef = `${ModelProviderId}:${string}`

export interface Capabilities {
  effort: boolean
  image: boolean
  pdf: boolean
  audio: boolean
  video: boolean
  webSearch: boolean
  contextWindow: number
}

export type CapabilityOverrides = Record<string, Partial<Capabilities>>

export function parseModelRef(s: string): { provider: ModelProviderId; id: string } | null {
  const i = s.indexOf(':')
  if (i <= 0 || i === s.length - 1) return null
  const provider = s.slice(0, i)
  if (provider !== 'fake' && !isProviderId(provider)) return null
  return { provider, id: s.slice(i + 1) }
}

/** Lo que se asume de un modelo que la tabla no conoce: nada salvo texto, 100K de contexto. */
export const UNKNOWN_CAPABILITIES: Readonly<Capabilities> = Object.freeze({
  effort: false,
  image: false,
  pdf: false,
  audio: false,
  video: false,
  webSearch: false,
  contextWindow: 100_000,
})

/** Claude 4.6 en adelante: pensamiento adaptativo y la búsqueda web con filtrado dinámico. */
export const CLAUDE_46_OR_LATER = /^claude-(fable-|mythos-|opus-5|sonnet-5|haiku-5|opus-4-[678]|sonnet-4-6)/

const caps = (c: Partial<Capabilities>): Capabilities => ({ ...UNKNOWN_CAPABILITIES, ...c })

/**
 * VALORES POR DEFECTO EDITABLES. Tabla chica y conservadora por familia de modelo; la primera
 * fila que coincide gana. El usuario los corrige en Ajustes (`settings.modelOverrides`, por
 * ModelRef). Fuentes: catálogos de modelos de `@ai-sdk/anthropic`, `@ai-sdk/openai` y
 * `@ai-sdk/google` instalados (esfuerzos, imagen, audio, video, búsqueda) y la tabla de modelos
 * de Anthropic (contexto). Donde no hay un dato verificable, queda el mínimo de UNKNOWN.
 */
export const FAMILY_DEFAULTS: readonly { provider: ModelProviderId; match: RegExp; caps: Capabilities }[] = [
  // Anthropic
  { provider: 'anthropic', match: CLAUDE_46_OR_LATER, caps: caps({ effort: true, image: true, pdf: true, webSearch: true, contextWindow: 1_000_000 }) },
  { provider: 'anthropic', match: /^claude-haiku-4-5/, caps: caps({ image: true, pdf: true, webSearch: true, contextWindow: 200_000 }) },
  { provider: 'anthropic', match: /^claude-opus-4-5/, caps: caps({ effort: true, image: true, pdf: true, webSearch: true }) },
  { provider: 'anthropic', match: /^claude-/, caps: caps({ image: true, pdf: true, webSearch: true }) },
  // OpenAI: los "pro" no admiten "low" y los "chat" solo "medium": sin control de esfuerzo.
  { provider: 'openai', match: /^gpt-[\d.]+-(pro|chat)/, caps: caps({ image: true, pdf: true }) },
  { provider: 'openai', match: /^gpt-6\.3-astra/, caps: caps({ effort: true, image: true, pdf: true, audio: true, video: true, webSearch: true }) },
  { provider: 'openai', match: /^(gpt-5|gpt-6|o3|o4-mini)/, caps: caps({ effort: true, image: true, pdf: true, webSearch: true }) },
  { provider: 'openai', match: /^(gpt-4o|gpt-4\.1)/, caps: caps({ image: true, pdf: true, webSearch: true }) },
  // Google: Gemini 2.5 en adelante.
  { provider: 'google', match: /^gemini-(2\.5|[3-9])/, caps: caps({ effort: true, image: true, pdf: true, audio: true, video: true, webSearch: true }) },
  // Modelo simulado de los tests.
  { provider: 'fake', match: /^/, caps: caps({ effort: true, image: true, pdf: true }) },
]

const NUMERIC: readonly (keyof Capabilities)[] = ['contextWindow']

export function capabilitiesFor(ref: ModelRef, overrides: CapabilityOverrides): Capabilities {
  const parsed = parseModelRef(ref)
  const row = parsed && FAMILY_DEFAULTS.find((r) => r.provider === parsed.provider && r.match.test(parsed.id))
  const result: Capabilities = { ...(row ? row.caps : UNKNOWN_CAPABILITIES) }
  const override = overrides[ref]
  if (override && typeof override === 'object') {
    for (const key of Object.keys(result) as (keyof Capabilities)[]) {
      const value: unknown = override[key]
      if (NUMERIC.includes(key)) {
        if (typeof value === 'number' && Number.isInteger(value) && value > 0) (result[key] as number) = value
      } else if (typeof value === 'boolean') {
        ;(result[key] as boolean) = value
      }
    }
  }
  return result
}
