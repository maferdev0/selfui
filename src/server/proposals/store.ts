import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Db } from '../db.js'
import type { Manifest } from '../versions/store.js'

/** Propuestas guardadas como máximo; al pasarse se borran las más viejas sin usar de rondas anteriores. */
export const MAX_PROPOSALS = 12

/** La galería está llena y no hay propuestas viejas sin usar para hacer lugar. */
export class ProposalLimitError extends Error {
  constructor() {
    super(
      `ya hay ${MAX_PROPOSALS} propuestas y ninguna de rondas anteriores se puede borrar: no crees más; pedile al usuario que elija una de las existentes o que descarte algunas`,
    )
    this.name = 'ProposalLimitError'
  }
}

export const axesSchema = z.object({
  typography: z.string().trim().min(1).max(300),
  structure: z.string().trim().min(1).max(300),
  color: z.string().trim().min(1).max(300),
  tone: z.string().trim().min(1).max(300),
})
export type Axes = z.infer<typeof axesSchema>

export interface Proposal {
  id: string
  round: number
  title: string
  rationale: string
  axes: Axes
  manifest: Manifest
  errors: string[]
  createdAt: number
  used: boolean
}

/** Lo que ve la consola (y el evento `proposal`): todo menos el manifiesto. */
export type ProposalSummary = Omit<Proposal, 'manifest'>

interface Row {
  id: string
  seq: number
  round: number
  title: string
  rationale: string
  axes: string
  manifest: string
  errors: string
  created_at: number
  used_at: number | null
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'
const newId = () => [...randomBytes(12)].map((b) => BASE32[b & 31]).join('')

const toProposal = (r: Row): Proposal => ({
  id: r.id,
  round: r.round,
  title: r.title,
  rationale: r.rationale,
  axes: JSON.parse(r.axes) as Axes,
  manifest: JSON.parse(r.manifest) as Manifest,
  errors: JSON.parse(r.errors) as string[],
  createdAt: r.created_at,
  used: r.used_at !== null,
})

export function summarize(p: Proposal): ProposalSummary {
  const { manifest: _manifest, ...rest } = p
  return rest
}

/**
 * Manifiestos de propuestas que se están armando (blobs escritos, fila todavía no guardada):
 * la poda los trata como vivos igual que a las áreas temporales de los turnos.
 */
const pending = new Set<Manifest>()

export function pendingProposalManifests(): Manifest[] {
  return [...pending]
}

/** Registra `manifest` como pendiente hasta que termine `fn`. */
export async function withPendingManifest<T>(manifest: Manifest, fn: () => Promise<T>): Promise<T> {
  pending.add(manifest)
  try {
    return await fn()
  } finally {
    pending.delete(manifest)
  }
}

/**
 * Tabla `proposals`: direcciones de diseño en el mismo formato de blobs y manifiesto que los nodos,
 * agrupadas por ronda. La ronda actual vive en `conversation.proposal_round`.
 */
export class ProposalStore {
  constructor(private db: Db) {}

  currentRound(): number {
    return (this.db.prepare('SELECT proposal_round AS r FROM conversation WHERE id = 1').get() as { r: number }).r
  }

  /** Abre una ronda nueva, salvo que la actual todavía no tenga propuestas. Devuelve la ronda vigente. */
  newRound(): number {
    const round = this.currentRound()
    const used = this.db.prepare('SELECT 1 FROM proposals WHERE round = ? LIMIT 1').get(round) !== undefined
    if (!used) return round
    this.db.prepare('UPDATE conversation SET proposal_round = ? WHERE id = 1').run(round + 1)
    return round + 1
  }

  /**
   * Guarda una propuesta en la ronda actual. Si la galería está en `MAX_PROPOSALS`, primero borra
   * las más viejas sin usar de rondas anteriores; si así no hay lugar, lanza `ProposalLimitError`.
   */
  create(a: { title: string; rationale: string; axes: Axes; manifest: Manifest; errors: string[] }): Proposal {
    return this.db.transaction(() => {
      const id = newId()
      const round = this.currentRound()
      this.makeRoom(round)
      const seq = (this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS s FROM proposals').get() as { s: number }).s
      this.db
        .prepare('INSERT INTO proposals (id, seq, round, title, rationale, axes, manifest, errors, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, seq, round, a.title, a.rationale, JSON.stringify(a.axes), JSON.stringify(a.manifest), JSON.stringify(a.errors), Date.now())
      return this.get(id)!
    })()
  }

  private count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM proposals').get() as { n: number }).n
  }

  private makeRoom(round: number): void {
    const excess = this.count() - MAX_PROPOSALS + 1
    if (excess <= 0) return
    const victims = this.db
      .prepare('SELECT id FROM proposals WHERE round < ? AND used_at IS NULL ORDER BY seq LIMIT ?')
      .all(round, excess) as { id: string }[]
    for (const v of victims) this.delete(v.id)
    if (this.count() >= MAX_PROPOSALS) throw new ProposalLimitError()
  }

  get(id: string): Proposal | null {
    const r = this.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Row | undefined
    return r ? toProposal(r) : null
  }

  /** Todas, de la más vieja a la más nueva. */
  list(): Proposal[] {
    return (this.db.prepare('SELECT * FROM proposals ORDER BY seq').all() as Row[]).map(toProposal)
  }

  markUsed(id: string): void {
    this.db.prepare('UPDATE proposals SET used_at = ? WHERE id = ?').run(Date.now(), id)
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM proposals WHERE id = ?').run(id)
  }

  manifests(): Manifest[] {
    return (this.db.prepare('SELECT manifest FROM proposals').all() as { manifest: string }[]).map((r) => JSON.parse(r.manifest) as Manifest)
  }
}
