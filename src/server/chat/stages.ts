import { z } from 'zod'
import type { Db } from '../db.js'

/** Etapas de la única conversación: el orden no se saltea, porque las herramientas dependen de ella. */
export type Stage = 'brief' | 'proposals' | 'build'
export const STAGES: readonly Stage[] = ['brief', 'proposals', 'build']

/** Violación de una regla de la conversación; el mensaje se le devuelve tal cual al modelo o al cliente. */
export class StageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StageError'
  }
}

export const briefSchema = z.object({
  audience: z.string().trim().min(10).max(2000),
  goal: z.string().trim().min(10).max(2000),
  references: z.array(z.string().trim().min(1).max(500)).max(30),
  tone: z.string().trim().min(1).max(1000),
  notes: z.string().trim().max(4000).optional(),
})
export type Brief = z.infer<typeof briefSchema>

export interface ConversationState {
  stage: Stage
  brief: Brief | null
  briefConfirmed: boolean
  styleGuide: string | null
  summary: string | null
  summaryUptoSeq: number
  runningMessageId: string | null
  /** Borrador al cerrar el último turno: si cambió por fuera del chat, el turno siguiente lo avisa. */
  lastDraftId: string | null
}

interface Row {
  stage: Stage
  brief: string | null
  brief_confirmed: number
  style_guide: string | null
  summary: string | null
  summary_upto_seq: number
  running_message_id: string | null
  last_draft_id: string | null
}

const MAX_STYLE_GUIDE = 50_000

/** Fila única `conversation`: etapa, brief, manual de estilo y turno en curso. */
export class Conversation {
  constructor(private db: Db) {}

  state(): ConversationState {
    const r = this.db.prepare('SELECT * FROM conversation WHERE id = 1').get() as Row
    return {
      stage: r.stage,
      brief: r.brief === null ? null : (JSON.parse(r.brief) as Brief),
      briefConfirmed: r.brief_confirmed === 1,
      styleGuide: r.style_guide,
      summary: r.summary,
      summaryUptoSeq: r.summary_upto_seq,
      runningMessageId: r.running_message_id,
      lastDraftId: r.last_draft_id,
    }
  }

  /** Guarda el brief pendiente de confirmación. Solo en etapa `brief`; rechaza briefs vacíos. */
  saveBrief(input: unknown): Brief {
    if (this.state().stage !== 'brief') throw new StageError('el brief solo se guarda en la etapa brief')
    const r = briefSchema.safeParse(input)
    if (!r.success) {
      throw new StageError(`brief inválido: ${r.error.issues.map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`).join('; ')}`)
    }
    this.db.prepare('UPDATE conversation SET brief = ?, brief_confirmed = 0 WHERE id = 1').run(JSON.stringify(r.data))
    return r.data
  }

  /** El usuario confirma el brief: única forma de pasar a `proposals`. */
  confirmBrief(): void {
    const s = this.state()
    if (s.stage !== 'brief') throw new StageError('la conversación ya no está en la etapa brief')
    if (!s.brief) throw new StageError('todavía no hay un brief para confirmar')
    this.db.prepare("UPDATE conversation SET brief_confirmed = 1, stage = 'proposals' WHERE id = 1").run()
  }

  saveStyleGuide(markdown: string): void {
    if (this.state().stage !== 'build') throw new StageError('el manual de estilo solo se guarda en la etapa de desarrollo')
    const md = markdown.trim()
    if (md === '') throw new StageError('el manual de estilo está vacío')
    if (md.length > MAX_STYLE_GUIDE) throw new StageError(`el manual de estilo supera ${MAX_STYLE_GUIDE} caracteres`)
    this.db.prepare('UPDATE conversation SET style_guide = ? WHERE id = 1').run(md)
  }

  /** Al elegir una propuesta: el manual anterior no vale para la dirección nueva. */
  clearStyleGuide(): void {
    this.db.prepare('UPDATE conversation SET style_guide = NULL WHERE id = 1').run()
  }

  /** Resumen en texto plano de los mensajes hasta `uptoSeq` (inclusive); no borra mensajes. */
  saveSummary(summary: string, uptoSeq: number): void {
    this.db.prepare('UPDATE conversation SET summary = ?, summary_upto_seq = ? WHERE id = 1').run(summary, uptoSeq)
  }

  clearSummary(): void {
    this.db.prepare('UPDATE conversation SET summary = NULL, summary_upto_seq = 0 WHERE id = 1').run()
  }

  setStage(stage: Stage): void {
    this.db.prepare('UPDATE conversation SET stage = ? WHERE id = 1').run(stage)
  }

  setRunning(messageId: string | null): void {
    this.db.prepare('UPDATE conversation SET running_message_id = ? WHERE id = 1').run(messageId)
  }

  setLastDraft(nodeId: string | null): void {
    this.db.prepare('UPDATE conversation SET last_draft_id = ? WHERE id = 1').run(nodeId)
  }
}
