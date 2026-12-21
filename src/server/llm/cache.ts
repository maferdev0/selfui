import { parseModelRef, type ModelRef } from './capabilities.js'

/**
 * Caché de prompt por proveedor (verificado contra los tipos y el código de `@ai-sdk/*` instalados):
 * - Anthropic: un punto de caché al final del bloque estable del sistema (herramientas + reglas)
 *   y `cacheControl` a nivel del pedido, que deja que la API ponga el último punto sobre el
 *   historial (caché automática): cada paso del bucle de herramientas relee el prefijo en caché.
 * - OpenAI: la caché es automática desde 1024 tokens; `promptCacheKey` agrupa los pedidos de
 *   esta conversación para que caigan donde está el prefijo.
 * - Google: Gemini 2.5+ cachea implícitamente; no hay nada que pedir.
 */
export const STABLE_PREFIX = { anthropic: { cacheControl: { type: 'ephemeral' } } } as const

export function cacheOptions(ref: ModelRef): Record<string, Record<string, unknown>> {
  switch (parseModelRef(ref)?.provider) {
    case 'anthropic':
      return { anthropic: { cacheControl: { type: 'ephemeral' } } }
    case 'openai':
      return { openai: { promptCacheKey: 'selfui-chat' } }
    default:
      return {}
  }
}

/** Une `providerOptions` por proveedor: las claves de cada uno se suman, no se pisan. */
export function mergeProviderOptions(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = { ...((out[k] as Record<string, unknown> | undefined) ?? {}), ...(v as Record<string, unknown>) }
  return out
}
