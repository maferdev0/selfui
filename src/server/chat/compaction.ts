import { generateText, type FilePart, type LanguageModel, type ModelMessage, type TextPart } from 'ai'
import type { Conversation } from './stages.js'
import { toModelMessages, type AttachmentParts, type Message, type MessageStore, type Part } from './messages.js'
import type { Locale } from './prompt.js'
import { MAX_EMBED_TEXT_BYTES, type AttachmentKind } from '../attachments/store.js'

/** Por encima de esta fracción de la ventana de contexto se compacta. */
export const COMPACTION_THRESHOLD = 0.7
export const KEEP_LAST = 12
const CHARS_PER_TOKEN = 3.5
const TOKENS_PER_IMAGE = 1500
const TRANSCRIPT_TOOL_MAX = 600

export interface CompactionDeps {
  messages: MessageStore
  conversation: Conversation
  model: LanguageModel
  providerOptions: Record<string, unknown>
  locale: Locale
  /** Mensaje del turno en curso (aún vacío): ni se resume ni cuenta. */
  excludeId?: string
  signal?: AbortSignal
  /** Partes de un adjunto; `full` falso pide solo el marcador. Sin esto, los adjuntos se omiten. */
  attachmentParts?: (id: string, full: boolean) => (TextPart | FilePart)[]
}

/** Los adjuntos de los últimos mensajes (y del último del usuario) viajan completos; los anteriores, como marcador. */
export const FULL_ATTACHMENT_MESSAGES = 6

export const textTokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN)

function partChars(p: Part): number {
  switch (p.type) {
    case 'text':
      return p.text.length
    case 'tool':
      return JSON.stringify(p.input ?? null).length + (p.error ?? JSON.stringify(p.output ?? null)).length + p.name.length
    default:
      return 0 // el razonamiento no se reenvía; las imágenes se cuentan aparte
  }
}

/** Tipo y tamaño de un adjunto, para estimar cuánto ocupa; null si ya no existe. */
export type AttachmentInfo = (id: string) => { kind: AttachmentKind; size: number } | null

/**
 * Estimación de lo que ocupan los mensajes en el contexto del modelo. Un adjunto de texto cuenta
 * por lo que se incrusta (hasta 200 KB); cualquier otro, o uno que no se conoce, 1500 fijos.
 */
export function estimateTokens(messages: Message[], attachmentInfo?: AttachmentInfo): number {
  let chars = 0
  let images = 0
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== 'attachment') {
        chars += partChars(p)
        continue
      }
      const info = attachmentInfo?.(p.id)
      if (info?.kind === 'text') chars += Math.min(info.size, MAX_EMBED_TEXT_BYTES)
      else images++
    }
  }
  return Math.ceil(chars / CHARS_PER_TOKEN) + images * TOKENS_PER_IMAGE
}

export function needsCompaction(tokens: number, contextWindow: number): boolean {
  return tokens > contextWindow * COMPACTION_THRESHOLD
}

/** Mensajes vigentes del historial, sin el del turno en curso. */
function history(d: Pick<CompactionDeps, 'messages' | 'excludeId'>): Message[] {
  return d.messages.active().filter((m) => m.id !== d.excludeId)
}

/** Mensajes que el modelo ve tal cual: posteriores al último resumido. */
export function pending(d: Pick<CompactionDeps, 'messages' | 'conversation' | 'excludeId'>): Message[] {
  const upto = d.conversation.state().summaryUptoSeq
  return history(d).filter((m) => m.seq > upto)
}

/**
 * Herramientas propias cuyo contenido pesado (cuerpos de archivos, páginas traídas, archivos
 * escritos, el manual) se puede volver a pedir o ya está en el prompt de sistema. Las del
 * proveedor (búsqueda web) no se tocan: su resultado puede venir cifrado y tiene que volver igual.
 */
const ELIDABLE_TOOLS = new Set(['read_file', 'fetch_url', 'write_file', 'edit_file', 'create_proposal', 'save_style_guide'])
/** Los mensajes más recientes viajan enteros: el modelo suele seguir trabajando sobre eso. */
export const FULL_TOOL_MESSAGES = 6
/** Un texto de una herramienta vieja más largo que esto viaja como marcador con su tamaño. */
export const ELIDE_MIN_CHARS = 1000

const ELIDED: Record<Locale, (n: number) => string> = {
  es: (n) => `[omitido: ${n} caracteres; ya no está en el contexto — volvé a leer el archivo o la página si lo necesitás]`,
  en: (n) => `[omitted: ${n} characters; no longer in context — read the file or page again if you need it]`,
}

function elide(value: unknown, locale: Locale): unknown {
  if (typeof value === 'string') return value.length > ELIDE_MIN_CHARS ? ELIDED[locale](value.length) : value
  if (Array.isArray(value)) return value.map((v) => elide(v, locale))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, elide(v, locale)]))
  return value
}

/**
 * Copia de los mensajes con lo pesado de las herramientas viejas reemplazado por un marcador
 * (rutas, ids y la forma del resultado quedan). No cambia lo guardado ni lo que ve el usuario.
 */
export function elideToolPayloads(msgs: Message[], locale: Locale, keepLast = FULL_TOOL_MESSAGES): Message[] {
  const cut = msgs.length - keepLast
  return msgs.map((m, i) => {
    if (i >= cut || m.role !== 'assistant' || !m.parts.some((p) => p.type === 'tool' && ELIDABLE_TOOLS.has(p.name))) return m
    return {
      ...m,
      parts: m.parts.map((p) => (p.type === 'tool' && ELIDABLE_TOOLS.has(p.name) ? { ...p, input: elide(p.input, locale), ...(p.output !== undefined ? { output: elide(p.output, locale) } : {}) } : p)),
    }
  })
}

const SUMMARY_NOTE: Record<Locale, (s: string) => string> = {
  es: (s) => `<system-note>\nResumen de la conversación anterior (los mensajes originales siguen en el historial del usuario, pero ya no los ves):\n\n${s}\n</system-note>`,
  en: (s) => `<system-note>\nSummary of the earlier conversation (the original messages remain in the user's history, but you no longer see them):\n\n${s}\n</system-note>`,
}

/**
 * Historial para el modelo (el prompt de sistema va aparte, en `instructions`): el resumen como
 * primer mensaje y los mensajes vigentes posteriores al último resumido. Lo resumido no viaja
 * (tampoco sus adjuntos); de los adjuntos y herramientas viejos va solo un marcador.
 */
export function contextFor(d: Pick<CompactionDeps, 'messages' | 'conversation' | 'locale' | 'excludeId' | 'attachmentParts'>): ModelMessage[] {
  const { summary } = d.conversation.state()
  const msgs = pending(d)
  const parts = d.attachmentParts
  let render: AttachmentParts | undefined
  if (parts) {
    const full = new Set(msgs.slice(-FULL_ATTACHMENT_MESSAGES).map((m) => m.id))
    const lastUser = msgs.findLast((m) => m.role === 'user')
    if (lastUser) full.add(lastUser.id)
    render = (id, m) => parts(id, full.has(m.id))
  }
  const out = toModelMessages(elideToolPayloads(msgs, d.locale), render)
  return summary ? [{ role: 'user', content: SUMMARY_NOTE[d.locale](summary) }, ...out] : out
}

const SUMMARY_PROMPT: Record<Locale, string> = {
  es: [
    'Sos quien resume una conversación larga entre un usuario y su asistente que construye un sitio web, para que el asistente pueda seguir sin releer nada. Escribí en español, en texto plano (sin Markdown pesado), en tercera persona, de forma densa y fiel; no inventes nada.',
    'Conservá sin falta:',
    '- las decisiones que tomó el usuario (y cuáles quedaron firmes);',
    '- sus preferencias y lo que rechazó (con el motivo si lo dio);',
    '- los pedidos pendientes, todavía sin cumplir;',
    '- los nombres de los archivos, páginas y colecciones creados o modificados;',
    '- los errores sin resolver;',
    '- las descripciones de imágenes o archivos adjuntos que ya se dieron en la conversación.',
    'Si te dan un resumen previo, integralo con lo nuevo en un solo resumen coherente. Descartá saludos, rodeos y detalles ya resueltos.',
    'Límite: 1500 palabras como máximo.',
  ].join('\n'),
  en: [
    'You summarize a long conversation between a user and their assistant, who is building a website, so the assistant can carry on without rereading anything. Write in English, in plain text (no heavy Markdown), in third person, dense and faithful; invent nothing.',
    'Always preserve:',
    '- the decisions the user made (and which ones are settled);',
    '- their preferences and what they rejected (with the reason if given);',
    '- pending requests, not yet fulfilled;',
    '- the names of the files, pages and collections created or changed;',
    '- unresolved errors;',
    '- any descriptions of attached images or files that were already given in the conversation.',
    'If you are given a previous summary, merge it with the new material into one coherent summary. Drop greetings, detours and details already settled.',
    'Limit: 1500 words at most.',
  ].join('\n'),
}

const LABELS: Record<Locale, { previous: string; transcript: string; user: string; assistant: string; system: string; attachment: string; tool: string }> = {
  es: { previous: 'Resumen previo', transcript: 'Mensajes nuevos', user: 'Usuario', assistant: 'Asistente', system: 'Nota del sistema', attachment: 'imagen o archivo adjunto', tool: 'herramienta' },
  en: { previous: 'Previous summary', transcript: 'New messages', user: 'User', assistant: 'Assistant', system: 'System note', attachment: 'attached image or file', tool: 'tool' },
}

const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max)}…`)

function render(m: Message, locale: Locale): string {
  const l = LABELS[locale]
  const lines: string[] = []
  for (const p of m.parts) {
    if (p.type === 'text' && p.text !== '') lines.push(p.text)
    else if (p.type === 'attachment') lines.push(`[${l.attachment}]`)
    else if (p.type === 'tool') {
      const result = p.error !== undefined ? `error: ${p.error}` : p.output !== undefined ? JSON.stringify(p.output) : '…'
      lines.push(`[${l.tool} ${p.name}(${clip(JSON.stringify(p.input ?? null), TRANSCRIPT_TOOL_MAX)}) → ${clip(result, TRANSCRIPT_TOOL_MAX)}]`)
    }
  }
  return `${l[m.role]} (#${m.seq}): ${lines.join('\n')}`
}

/**
 * Resume con el modelo actual los mensajes anteriores a los últimos `keepLast` y guarda el
 * resumen (más el anterior, si había). No borra mensajes. Una herramienta y su resultado viven
 * en el mismo mensaje, así que el corte nunca los separa. Devuelve el `seq` hasta el que se
 * resumió, o el valor previo si no había nada que resumir. Si el modelo falla, lanza y no cambia nada.
 */
export async function compact(d: CompactionDeps, keepLast = KEEP_LAST): Promise<number> {
  const state = d.conversation.state()
  const msgs = pending(d)
  if (msgs.length < keepLast + 1) return state.summaryUptoSeq
  const head = msgs.slice(0, msgs.length - keepLast)
  const uptoSeq = head.at(-1)!.seq
  const l = LABELS[d.locale]
  const prompt = [
    state.summary ? `## ${l.previous}\n${state.summary}` : '',
    `## ${l.transcript}\n${head.map((m) => render(m, d.locale)).join('\n\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n')
  const r = await generateText({
    model: d.model,
    instructions: SUMMARY_PROMPT[d.locale],
    prompt,
    abortSignal: d.signal,
    maxRetries: 0,
    providerOptions: d.providerOptions as never,
  })
  const summary = r.text.trim()
  if (summary === '') throw new Error('el modelo devolvió un resumen vacío')
  d.conversation.saveSummary(summary, uptoSeq)
  return uptoSeq
}
