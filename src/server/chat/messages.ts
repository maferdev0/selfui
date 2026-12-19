import { randomUUID } from 'node:crypto'
import type { AssistantContent, FilePart, JSONValue, ModelMessage, TextPart, ToolResultPart } from 'ai'
import type { Db } from '../db.js'
import type { VNode } from '../versions/store.js'
import type { ProposalSummary } from '../proposals/store.js'
import type { Brief, Stage } from './stages.js'

/** Partes de un mensaje, tal como se guardan (JSON) y se muestran. */
export type Part =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool'; id: string; name: string; input: unknown; output?: unknown; error?: string }
  | { type: 'attachment'; id: string }

export type Role = 'user' | 'assistant' | 'system'
export type MessageStatus = 'complete' | 'streaming' | 'aborted' | 'error'

export type ChatEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'reasoning-delta'; text: string }
  | { type: 'tool-start'; id: string; name: string; input: unknown }
  | { type: 'tool-end'; id: string; output: unknown; error?: string }
  | { type: 'node'; node: VNode }
  | { type: 'stage'; stage: Stage }
  | { type: 'brief-pending'; brief: Brief }
  | { type: 'proposal'; proposal: ProposalSummary }
  /** La conversación se compactó: los mensajes hasta `uptoSeq` ya no los ve el modelo (el usuario los sigue viendo). */
  | { type: 'compacted'; uptoSeq: number }
  | { type: 'done'; messageId: string }
  | { type: 'error'; message: string; code?: string }
  /** Primer evento de quien se engancha a un turno en curso: debe recargar los mensajes. */
  | { type: 'resync' }

export interface Message {
  id: string
  seq: number
  role: Role
  parts: Part[]
  status: MessageStatus
  nodeId: string | null
  model: string | null
  createdAt: number
  superseded: boolean
}

interface Row {
  id: string
  seq: number
  role: Role
  parts: string
  status: MessageStatus
  node_id: string | null
  model: string | null
  created_at: number
  superseded: number
}

const toMessage = (r: Row): Message => ({
  id: r.id,
  seq: r.seq,
  role: r.role,
  parts: JSON.parse(r.parts) as Part[],
  status: r.status,
  nodeId: r.node_id,
  model: r.model,
  createdAt: r.created_at,
  superseded: r.superseded === 1,
})

/** Tabla `messages`: el historial completo; los reemplazados por editar/regenerar quedan con `superseded`. */
export class MessageStore {
  constructor(private db: Db) {}

  insert(m: { role: Role; parts: Part[]; status: MessageStatus; model?: string | null }): Message {
    const id = randomUUID()
    const seq = (this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS s FROM messages').get() as { s: number }).s
    this.db
      .prepare('INSERT INTO messages (id, seq, role, parts, status, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, seq, m.role, JSON.stringify(m.parts), m.status, m.model ?? null, Date.now())
    return this.get(id)!
  }

  update(id: string, patch: { parts?: Part[]; status?: MessageStatus; nodeId?: string | null }): void {
    if (patch.parts !== undefined) this.db.prepare('UPDATE messages SET parts = ? WHERE id = ?').run(JSON.stringify(patch.parts), id)
    if (patch.status !== undefined) this.db.prepare('UPDATE messages SET status = ? WHERE id = ?').run(patch.status, id)
    if (patch.nodeId !== undefined) this.db.prepare('UPDATE messages SET node_id = ? WHERE id = ?').run(patch.nodeId, id)
  }

  get(id: string): Message | null {
    const r = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined
    return r ? toMessage(r) : null
  }

  /** Mensajes vigentes (no reemplazados), en orden. */
  active(): Message[] {
    return (this.db.prepare('SELECT * FROM messages WHERE superseded = 0 ORDER BY seq').all() as Row[]).map(toMessage)
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n
  }

  /** Página del historial completo (incluye reemplazados), en orden ascendente, anterior a `before`. */
  page(opts: { before?: number; limit: number }): { messages: Message[]; hasMore: boolean } {
    const before = opts.before ?? Number.MAX_SAFE_INTEGER
    const rows = this.db.prepare('SELECT * FROM messages WHERE seq < ? ORDER BY seq DESC LIMIT ?').all(before, opts.limit + 1) as Row[]
    const hasMore = rows.length > opts.limit
    return { messages: rows.slice(0, opts.limit).reverse().map(toMessage), hasMore }
  }

  /** Marca como reemplazados los mensajes desde `seq` (inclusive); devuelve los afectados. */
  supersedeFrom(seq: number): Message[] {
    const rows = this.db.prepare('SELECT * FROM messages WHERE seq >= ? AND superseded = 0 ORDER BY seq').all(seq) as Row[]
    this.db.prepare('UPDATE messages SET superseded = 1 WHERE seq >= ?').run(seq)
    return rows.map(toMessage)
  }

  /** Tras un reinicio: ningún mensaje puede quedar transmitiéndose. */
  abortStreaming(): void {
    this.db.prepare("UPDATE messages SET status = 'aborted' WHERE status = 'streaming'").run()
  }
}

const textOf = (parts: Part[]) =>
  parts
    .filter((p): p is Extract<Part, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('')

/** Partes con que un adjunto llega al modelo (el mensaje que lo contiene va como segundo argumento). */
export type AttachmentParts = (id: string, message: Message) => (TextPart | FilePart)[]

/**
 * Historial para el modelo. Las notas de sistema viajan como mensajes de usuario marcados;
 * el razonamiento no se reenvía; una herramienta cortada sin resultado vuelve como error.
 * Los adjuntos de un mensaje de usuario van antes de su texto, según `attachment` (sin él, se omiten).
 */
export function toModelMessages(messages: Message[], attachment?: AttachmentParts): ModelMessage[] {
  const out: ModelMessage[] = []
  for (const m of messages) {
    if (m.role === 'user' || m.role === 'system') {
      const text = textOf(m.parts)
      const files = m.role === 'user' && attachment ? m.parts.flatMap((p) => (p.type === 'attachment' ? attachment(p.id, m) : [])) : []
      if (files.length > 0) {
        out.push({ role: 'user', content: text === '' ? files : [...files, { type: 'text', text }] })
        continue
      }
      if (text === '') continue
      out.push({ role: 'user', content: m.role === 'system' ? `<system-note>\n${text}\n</system-note>` : text })
      continue
    }
    let content: Exclude<AssistantContent, string> = []
    let results: ToolResultPart[] = []
    const flush = () => {
      if (content.length > 0) out.push({ role: 'assistant', content })
      if (results.length > 0) out.push({ role: 'tool', content: results })
      content = []
      results = []
    }
    for (const p of m.parts) {
      if (p.type === 'text') {
        if (p.text === '') continue
        if (results.length > 0) flush()
        content.push({ type: 'text', text: p.text })
      } else if (p.type === 'tool') {
        content.push({ type: 'tool-call', toolCallId: p.id, toolName: p.name, input: p.input })
        const output: ToolResultPart['output'] =
          p.error !== undefined
            ? { type: 'error-text', value: p.error }
            : p.output !== undefined
              ? { type: 'json', value: p.output as JSONValue }
              : { type: 'error-text', value: 'interrumpido' }
        results.push({ type: 'tool-result', toolCallId: p.id, toolName: p.name, output })
      }
    }
    flush()
  }
  return out
}
