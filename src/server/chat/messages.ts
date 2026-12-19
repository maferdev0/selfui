import type { VNode } from '../versions/store.js'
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
  | { type: 'done'; messageId: string }
  | { type: 'error'; message: string; code?: string }
  /** Primer evento de quien se engancha a un turno en curso: debe recargar los mensajes. */
  | { type: 'resync' }
