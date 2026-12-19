/** Respuesta no 2xx de la API: `status` HTTP y el cuerpo (JSON si lo era, si no el texto). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`HTTP ${status}`)
    this.name = 'ApiError'
  }

  /** `error` del cuerpo JSON (`{ error: '...' }`), si lo hay. */
  get code(): string | null {
    const b = this.body as { error?: unknown } | null
    return b && typeof b.error === 'string' ? b.error : null
  }
}

export type ApiInit = Omit<RequestInit, 'body'> & { body?: BodyInit | null; json?: unknown }

/**
 * Pedido a la API de la consola (mismo origen, con la cookie de sesión). `json` se manda como
 * cuerpo JSON. Devuelve el cuerpo JSON (o undefined si no hay) y lanza `ApiError` si no es 2xx.
 */
export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { json, headers, ...rest } = init
  const h = new Headers(headers)
  if (json !== undefined) h.set('content-type', 'application/json')
  h.set('accept', 'application/json')
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...rest,
    headers: h,
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  })
  const text = await res.text()
  let body: unknown = text
  if (text !== '' && (res.headers.get('content-type') ?? '').includes('application/json')) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }
  if (!res.ok) throw new ApiError(res.status, body)
  return (text === '' ? undefined : body) as T
}

// Formas de las respuestas que usa la consola.
export interface AuthState {
  installed: boolean
  authenticated: boolean
  locale: 'es' | 'en'
}
export interface SettingsView {
  siteName: string
  locale: 'es' | 'en'
  currentModel: string | null
  webSearch: boolean
  historyDepth: number
  maxBranches: number
  maxForkDepth: number
  modelOverrides: Record<string, Partial<Capabilities>>
}
export interface ProviderStatus {
  id: 'anthropic' | 'openai' | 'google'
  configured: boolean
  last4: string | null
}
export interface ModelEntry {
  ref: string
  label: string
  hidden: boolean
  caps: Capabilities
}
export interface Capabilities {
  effort: boolean
  image: boolean
  pdf: boolean
  audio: boolean
  video: boolean
  webSearch: boolean
  contextWindow: number
}
export type Effort = 'low' | 'medium' | 'high'
export interface ModelList {
  models: ModelEntry[]
  current: string | null
  effort: Effort
}
