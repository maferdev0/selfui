/**
 * Formas que la consola recibe del chat. Copian las del servidor (`src/server/chat/messages.ts`,
 * `stages.ts`, `proposals/store.ts`) sin importarlas: la consola no compila código del servidor.
 */
export type Stage = 'brief' | 'proposals' | 'build'

export interface Brief {
  audience: string
  goal: string
  references: string[]
  tone: string
  notes?: string
}

export type Part =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool'; id: string; name: string; input: unknown; output?: unknown; error?: string }
  | { type: 'attachment'; id: string }

export type Role = 'user' | 'assistant' | 'system'
export type MessageStatus = 'complete' | 'streaming' | 'aborted' | 'error'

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

export interface Axes {
  typography: string
  structure: string
  color: string
  tone: string
}

export interface Proposal {
  id: string
  round: number
  title: string
  rationale: string
  axes: Axes
  errors: string[]
  createdAt: number
  used: boolean
}

/** Nodo del árbol tal como llega en el evento `node` (con el manifiesto, que la consola no usa). */
export interface VNode {
  id: string
  parentId: string | null
  summary: string
  messageId: string | null
  createdAt: number
  hasErrors: boolean
  errors: string[]
}

/** El borrador según `GET /api/chat/state`. */
export interface DraftView {
  id: string
  summary: string
  createdAt: number
  hasErrors: boolean
  errors: string[]
  pages: string[]
}

export interface ChatState {
  stage: Stage
  brief: Brief | null
  briefConfirmed: boolean
  styleGuide: string | null
  running: string | null
  draft: DraftView | null
}

export type ChatEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'reasoning-delta'; text: string }
  | { type: 'tool-start'; id: string; name: string; input: unknown }
  | { type: 'tool-end'; id: string; output: unknown; error?: string }
  | { type: 'node'; node: VNode }
  | { type: 'stage'; stage: Stage }
  | { type: 'brief-pending'; brief: Brief }
  | { type: 'proposal'; proposal: Proposal }
  | { type: 'compacted'; uptoSeq: number }
  | { type: 'done'; messageId: string }
  | { type: 'error'; message: string; code?: string }
  | { type: 'resync' }

export type AttachmentKind = 'image' | 'pdf' | 'audio' | 'video' | 'text' | 'other'

export type { Capabilities } from '../api'
