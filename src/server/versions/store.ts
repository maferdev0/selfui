import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from '../db.js'
import type { Settings } from '../settings.js'
import { forkLevels } from './forkLevels.js'

/** ruta → sha256 */
export type Manifest = Record<string, string>

export interface VNode {
  id: string
  parentId: string | null
  manifest: Manifest
  summary: string
  messageId: string | null
  createdAt: number
  pinned: boolean
  archived: boolean
  hasErrors: boolean
  errors: string[]
  parentPruned: boolean
}

export class ForkDepthError extends Error {
  constructor(depth: number, max: number) {
    super(
      `con esta bifurcación quedaría una rama viva anidada a ${depth} niveles del tronco; el máximo es ${max}. ` +
        'Archivá las ramas más profundas o subí el límite en Ajustes → Historial.',
    )
    this.name = 'ForkDepthError'
  }
}

/** Mover el borrador a una versión archivada: ni ir a ella ni rehacer hacia ella. */
export class ArchivedNodeError extends Error {
  constructor(id: string) {
    super(`la versión ${id} está archivada`)
    this.name = 'ArchivedNodeError'
  }
}

export class BranchLimitError extends Error {
  constructor(max: number) {
    super(`hay ${max} ramas vivas; archivá una antes de abrir otra`)
    this.name = 'BranchLimitError'
  }
}

interface Row {
  id: string
  seq: number
  parent_id: string | null
  manifest: string
  summary: string
  message_id: string | null
  created_at: number
  pinned: number
  archived: number
  errors: string
  parent_pruned: number
  fork_depth: number
  redo_child_id: string | null
}

const HASH_RE = /^[0-9a-f]{64}$/
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

function newId(): string {
  return [...randomBytes(12)].map((b) => BASE32[b & 31]).join('')
}

function toNode(r: Row): VNode {
  const errors = JSON.parse(r.errors) as string[]
  return {
    id: r.id,
    parentId: r.parent_id,
    manifest: JSON.parse(r.manifest) as Manifest,
    summary: r.summary,
    messageId: r.message_id,
    createdAt: r.created_at,
    pinned: r.pinned === 1,
    archived: r.archived === 1,
    hasErrors: errors.length > 0,
    errors,
    parentPruned: r.parent_pruned === 1,
  }
}

/** Blobs direccionados por sha256: en memoria (dataDir ':memory:') o en `<dataDir>/blobs/ab/cdef…`. */
class BlobStore {
  private mem: Map<string, Buffer> | null
  private dir: string

  constructor(dataDir: string) {
    this.mem = dataDir === ':memory:' ? new Map() : null
    this.dir = join(dataDir, 'blobs')
  }

  private path(hash: string): string {
    return join(this.dir, hash.slice(0, 2), hash.slice(2))
  }

  put(data: Buffer): string {
    const hash = createHash('sha256').update(data).digest('hex')
    if (this.mem) {
      if (!this.mem.has(hash)) this.mem.set(hash, Buffer.from(data))
      return hash
    }
    const file = this.path(hash)
    if (existsSync(file)) return hash
    mkdirSync(join(this.dir, hash.slice(0, 2)), { recursive: true })
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`
    writeFileSync(tmp, data)
    renameSync(tmp, file)
    return hash
  }

  has(hash: string): boolean {
    if (!HASH_RE.test(hash)) return false
    return this.mem ? this.mem.has(hash) : existsSync(this.path(hash))
  }

  get(hash: string): Buffer {
    if (!this.has(hash)) throw new Error(`blob inexistente: ${hash}`)
    return this.mem ? Buffer.from(this.mem.get(hash)!) : readFileSync(this.path(hash))
  }

  list(): string[] {
    if (this.mem) return [...this.mem.keys()]
    if (!existsSync(this.dir)) return []
    const out: string[] = []
    for (const prefix of readdirSync(this.dir)) {
      if (!/^[0-9a-f]{2}$/.test(prefix)) continue
      for (const rest of readdirSync(join(this.dir, prefix))) {
        const hash = prefix + rest
        if (HASH_RE.test(hash)) out.push(hash)
      }
    }
    return out
  }

  delete(hash: string): void {
    if (!HASH_RE.test(hash)) return
    if (this.mem) this.mem.delete(hash)
    else rmSync(this.path(hash), { force: true })
  }
}

export class VersionStore {
  private blobs: BlobStore

  constructor(
    private db: Db,
    dataDir: string,
    private settings: Settings,
  ) {
    this.blobs = new BlobStore(dataDir)
  }

  putBlob(data: Buffer): string {
    return this.blobs.put(data)
  }

  getBlob(hash: string): Buffer {
    return this.blobs.get(hash)
  }

  listBlobs(): string[] {
    return this.blobs.list()
  }

  deleteBlob(hash: string): void {
    this.blobs.delete(hash)
  }

  private row(id: string): Row | undefined {
    return this.db.prepare('SELECT * FROM version_nodes WHERE id = ?').get(id) as Row | undefined
  }

  private mustRow(id: string): Row {
    const r = this.row(id)
    if (!r) throw new Error(`versión inexistente: ${id}`)
    return r
  }

  private pointers(): { draft_id: string | null; published_id: string | null } {
    return this.db.prepare('SELECT draft_id, published_id FROM version_pointers WHERE id = 1').get() as {
      draft_id: string | null
      published_id: string | null
    }
  }

  private setDraft(id: string | null): void {
    this.db.prepare('UPDATE version_pointers SET draft_id = ? WHERE id = 1').run(id)
  }

  /** Hijos no archivados de `id`; con `null`, raíces no archivadas. */
  liveChildCount(id: string | null): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM version_nodes WHERE parent_id IS ? AND archived = 0').get(id) as { n: number }).n
  }

  /**
   * Si un nodo hijo de `parentId` abriría una rama: el padre ya tiene hijos vivos (su continuación
   * pasaría a dibujarse como rama), está archivado (agrega una punta), o es una raíz nueva junto a
   * otras vivas. Extender la punta no abre nada.
   */
  private opensBranch(parentId: string | null): boolean {
    if (parentId === null) return this.liveChildCount(null) > 0
    return this.mustRow(parentId).archived === 1 || this.liveChildCount(parentId) > 0
  }

  /**
   * Los límites del árbol para un nodo nuevo hijo de `parentId`, sin escribir nada; `commit` los
   * vuelve a comprobar. Solo una bifurcación puede fallar: con más ramas vivas que `maxBranches`
   * (`BranchLimitError`) o si el árbol resultante, con el nodo nuevo como borrador, tendría una
   * rama viva anidada a más de `maxForkDepth` niveles de la línea principal (`ForkDepthError`).
   */
  assertCanCommit(parentId: string | null): void {
    if (!this.opensBranch(parentId)) return
    const maxForkDepth = this.settings.get('maxForkDepth')
    const depth = this.depthAfterFork(parentId)
    if (depth > maxForkDepth) throw new ForkDepthError(depth, maxForkDepth)
    const maxBranches = this.settings.get('maxBranches')
    if (this.tips().length >= maxBranches) throw new BranchLimitError(maxBranches)
  }

  /** Anidamiento máximo de las ramas vivas si se confirmara un hijo de `parentId` y pasara a ser el borrador. */
  private depthAfterFork(parentId: string | null): number {
    const rows = this.db.prepare('SELECT id, parent_id, archived FROM version_nodes ORDER BY seq').all() as Pick<Row, 'id' | 'parent_id' | 'archived'>[]
    const nodes = rows.map((r) => ({ id: r.id, parentId: r.parent_id, archived: r.archived === 1 }))
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const line: string[] = []
    for (let cur = parentId ? byId.get(parentId) : undefined; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
      // `commit` desarchiva los ancestros del nodo nuevo.
      cur.archived = false
      line.unshift(cur.id)
    }
    const fresh = '\0nuevo'
    nodes.push({ id: fresh, parentId, archived: false })
    line.push(fresh)
    return Math.max(0, ...forkLevels(nodes, line, []).values())
  }

  commit(a: { parentId: string | null; manifest: Manifest; summary: string; messageId?: string; errors?: string[] }): VNode {
    return this.db.transaction(() => {
      for (const [path, hash] of Object.entries(a.manifest)) {
        if (!this.blobs.has(hash)) throw new Error(`el manifiesto referencia un blob inexistente: ${path} → ${hash}`)
      }
      this.assertCanCommit(a.parentId)

      const id = newId()
      const seq = (this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS s FROM version_nodes').get() as { s: number }).s
      this.db
        .prepare(
          `INSERT INTO version_nodes (id, seq, parent_id, manifest, summary, message_id, created_at, errors, fork_depth)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        // `fork_depth` ya no se usa: el nivel se mide contra la línea principal (`forkLevels`).
        .run(id, seq, a.parentId, JSON.stringify(a.manifest), a.summary, a.messageId ?? null, Date.now(), JSON.stringify(a.errors ?? []), 0)
      if (a.parentId !== null) {
        this.db.prepare('UPDATE version_nodes SET redo_child_id = ? WHERE id = ?').run(id, a.parentId)
        // Ningún nodo archivado puede quedar con un hijo vivo.
        let cur = this.row(a.parentId)
        while (cur && cur.archived === 1) {
          this.db.prepare('UPDATE version_nodes SET archived = 0 WHERE id = ?').run(cur.id)
          cur = cur.parent_id ? this.row(cur.parent_id) : undefined
        }
      }
      this.setDraft(id)
      return toNode(this.mustRow(id))
    })()
  }

  get(id: string): VNode | null {
    const r = this.row(id)
    return r ? toNode(r) : null
  }

  draft(): VNode | null {
    const id = this.pointers().draft_id
    return id ? this.get(id) : null
  }

  published(): VNode | null {
    const id = this.pointers().published_id
    return id ? this.get(id) : null
  }

  /** Borrador → padre; el padre recuerda por qué hijo se volvió. */
  undo(): VNode | null {
    return this.db.transaction(() => {
      const draft = this.draft()
      if (!draft || draft.parentId === null) return null
      this.db.prepare('UPDATE version_nodes SET redo_child_id = ? WHERE id = ?').run(draft.id, draft.parentId)
      this.setDraft(draft.parentId)
      return this.get(draft.parentId)
    })()
  }

  redo(): VNode | null {
    return this.db.transaction(() => {
      const id = this.pointers().draft_id
      if (!id) return null
      const childId = this.mustRow(id).redo_child_id
      const child = childId ? this.get(childId) : null
      if (child?.archived) {
        // Rehacer nunca lleva a una versión archivada; el puntero viejo se olvida.
        this.db.prepare('UPDATE version_nodes SET redo_child_id = NULL WHERE id = ?').run(id)
        return null
      }
      if (!child) return null
      this.setDraft(child.id)
      return child
    })()
  }

  /** Mueve el borrador a `id`; con `allowArchived` falso (la acción del usuario) una versión archivada lanza `ArchivedNodeError`. */
  goto(id: string, opts: { allowArchived?: boolean } = {}): VNode {
    const node = toNode(this.mustRow(id))
    if (node.archived && opts.allowArchived === false) throw new ArchivedNodeError(id)
    this.setDraft(id)
    return node
  }

  publish(id: string): VNode {
    const node = toNode(this.mustRow(id))
    if (node.hasErrors) throw new Error(`la versión ${id} tiene errores y no se puede publicar`)
    this.db.prepare('UPDATE version_pointers SET published_id = ? WHERE id = 1').run(id)
    return node
  }

  pin(id: string, on: boolean): void {
    this.mustRow(id)
    this.db.prepare('UPDATE version_nodes SET pinned = ? WHERE id = ?').run(on ? 1 : 0, id)
  }

  /**
   * Archiva la punta y los ancestros que solo le pertenecen a ella; se detiene en el
   * primer ancestro con otros hijos vivos o en el borrador.
   */
  archiveBranch(tipId: string): void {
    this.db.transaction(() => {
      const tip = this.mustRow(tipId)
      if (this.liveChildCount(tipId) > 0) throw new Error(`${tipId} no es una punta`)
      const draftId = this.pointers().draft_id
      if (tipId === draftId) throw new Error('no se puede archivar la rama del borrador')
      const mark = this.db.prepare('UPDATE version_nodes SET archived = 1 WHERE id = ?')
      // Un `redo_child_id` que apunte a lo archivado llevaría el borrador ahí: se olvida.
      const clearRedo = this.db.prepare('UPDATE version_nodes SET redo_child_id = NULL WHERE redo_child_id = ?')
      let cur: Row | undefined = tip
      while (cur && cur.id !== draftId && this.liveChildCount(cur.id) === 0) {
        mark.run(cur.id)
        clearRedo.run(cur.id)
        cur = cur.parent_id ? this.row(cur.parent_id) : undefined
      }
    })()
  }

  /** Nodos no archivados sin hijos vivos. */
  tips(): VNode[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM version_nodes n WHERE archived = 0
         AND NOT EXISTS (SELECT 1 FROM version_nodes c WHERE c.parent_id = n.id AND c.archived = 0)
         ORDER BY seq`,
      )
      .all() as Row[]
    return rows.map(toNode)
  }

  tree(): { nodes: VNode[]; draftId: string | null; publishedId: string | null } {
    const p = this.pointers()
    const nodes = (this.db.prepare('SELECT * FROM version_nodes ORDER BY seq').all() as Row[]).map(toNode)
    return { nodes, draftId: p.draft_id, publishedId: p.published_id }
  }

  /** Ids desde la raíz (o el primer nodo tras un corte de poda) hasta el borrador. */
  mainLine(): string[] {
    const out: string[] = []
    let id = this.pointers().draft_id
    while (id) {
      out.push(id)
      id = this.mustRow(id).parent_id
    }
    return out.reverse()
  }

  /** Ids desde el hijo de rehacer del borrador hacia adelante, siguiendo `redo_child_id`. */
  redoPath(): string[] {
    const out: string[] = []
    let id = this.pointers().draft_id
    while (id) {
      const next: string | null = this.mustRow(id).redo_child_id
      if (!next || out.includes(next) || this.mustRow(next).archived === 1) break
      out.push(next)
      id = next
    }
    return out
  }

  /**
   * Nivel de bifurcación de cada nodo contra la línea principal actual (ver `forkLevels`): el de
   * las ramas vivas sin contar las archivadas; el de cada archivada, como se dibuja al mostrarlas.
   */
  forkLevels(): Map<string, number> {
    const nodes = (this.db.prepare('SELECT id, parent_id, archived FROM version_nodes ORDER BY seq').all() as Pick<Row, 'id' | 'parent_id' | 'archived'>[]).map(
      (r) => ({ id: r.id, parentId: r.parent_id, archived: r.archived === 1 }),
    )
    const main = this.mainLine()
    const redo = this.redoPath()
    const live = forkLevels(nodes, main, redo)
    for (const [id, level] of forkLevels(nodes, main, redo, true)) if (!live.has(id)) live.set(id, level)
    return live
  }

  forkDepth(id: string): number {
    this.mustRow(id)
    return this.forkLevels().get(id) ?? 0
  }

  diff(a: string, b: string): { added: string[]; removed: string[]; changed: string[] } {
    const ma = toNode(this.mustRow(a)).manifest
    const mb = toNode(this.mustRow(b)).manifest
    const added = Object.keys(mb).filter((k) => !(k in ma)).sort()
    const removed = Object.keys(ma).filter((k) => !(k in mb)).sort()
    const changed = Object.keys(mb).filter((k) => k in ma && ma[k] !== mb[k]).sort()
    return { added, removed, changed }
  }

  /**
   * Borra nodos. Los sobrevivientes cuyo padre se va quedan como raíz con `parentPruned`;
   * los `redo_child_id` que apuntaban a nodos borrados se limpian.
   */
  removeNodes(ids: string[]): void {
    if (ids.length === 0) return
    this.db.transaction(() => {
      const gone = new Set(ids)
      const p = this.pointers()
      if ((p.draft_id && gone.has(p.draft_id)) || (p.published_id && gone.has(p.published_id))) {
        throw new Error('no se puede borrar el borrador ni el publicado')
      }
      const orphan = this.db.prepare('UPDATE version_nodes SET parent_id = NULL, parent_pruned = 1 WHERE parent_id = ?')
      const clearRedo = this.db.prepare('UPDATE version_nodes SET redo_child_id = NULL WHERE redo_child_id = ?')
      const del = this.db.prepare('DELETE FROM version_nodes WHERE id = ?')
      for (const id of gone) del.run(id)
      for (const id of gone) {
        orphan.run(id)
        clearRedo.run(id)
      }
    })()
  }
}
