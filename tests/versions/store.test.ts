import { describe, it, expect, beforeEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { openDb } from '../../src/server/db.js'
import { Settings } from '../../src/server/settings.js'
import { ArchivedNodeError, BranchLimitError, ForkDepthError, VersionStore, type Manifest, type VNode } from '../../src/server/versions/store.js'

let s: VersionStore
let settings: Settings
let db: ReturnType<typeof openDb>
let n = 0

/** Commit con un archivo propio, para que cada nodo tenga contenido distinto. */
const c = (parentId: string | null, extra: Partial<Parameters<VersionStore['commit']>[0]> = {}): VNode => {
  n++
  const manifest: Manifest = { 'index.html': s.putBlob(Buffer.from(`v${n}`)) }
  return s.commit({ parentId, manifest, summary: `v${n}`, ...extra })
}

beforeEach(() => {
  db = openDb(':memory:')
  settings = new Settings(db)
  s = new VersionStore(db, ':memory:', settings)
})

describe('blobs', () => {
  it('putBlob es idempotente y devuelve sha256', () => {
    const data = Buffer.from('hola')
    const h = s.putBlob(data)
    expect(h).toBe(createHash('sha256').update(data).digest('hex'))
    expect(s.putBlob(Buffer.from('hola'))).toBe(h)
    expect(s.getBlob(h).toString()).toBe('hola')
  })
  it('getBlob de hash desconocido o malformado lanza', () => {
    expect(() => s.getBlob('0'.repeat(64))).toThrow()
    expect(() => s.getBlob('../../etc/passwd')).toThrow()
  })
  it('en disco guarda en blobs/ab/cdef…', () => {
    const dir = mkdtempSync(join(tmpdir(), 'selfui-'))
    try {
      const db = openDb(dir)
      const disk = new VersionStore(db, dir, new Settings(db))
      const h = disk.putBlob(Buffer.from('en disco'))
      const file = join(dir, 'blobs', h.slice(0, 2), h.slice(2))
      expect(readFileSync(file, 'utf8')).toBe('en disco')
      expect(disk.putBlob(Buffer.from('en disco'))).toBe(h)
      expect(disk.getBlob(h).toString()).toBe('en disco')
      expect(disk.listBlobs()).toEqual([h])
      disk.deleteBlob(h)
      expect(existsSync(file)).toBe(false)
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('VersionStore', () => {
  it('commit encadena y mueve el borrador', () => {
    expect(s.draft()).toBeNull()
    const a = c(null)
    expect(a.id).toMatch(/^[a-z2-7]{12}$/)
    expect(a.parentId).toBeNull()
    expect(s.draft()!.id).toBe(a.id)
    const b = c(a.id, { messageId: 'm1' })
    expect(b.parentId).toBe(a.id)
    expect(b.messageId).toBe('m1')
    expect(s.draft()!.id).toBe(b.id)
    expect(s.get(b.id)).toEqual(b)
    expect(b).toMatchObject({ pinned: false, archived: false, hasErrors: false, errors: [], parentPruned: false })
  })
  it('liveChildCount cuenta solo hijos no archivados (null: raíces)', () => {
    expect(s.liveChildCount(null)).toBe(0)
    const a = c(null)
    expect(s.liveChildCount(null)).toBe(1)
    expect(s.liveChildCount(a.id)).toBe(0)
    const b1 = c(a.id)
    const b2 = c(a.id)
    expect(s.liveChildCount(a.id)).toBe(2)
    s.goto(b1.id)
    s.archiveBranch(b2.id)
    expect(s.liveChildCount(a.id)).toBe(1)
  })
  it('commit rechaza padre inexistente y blobs que no existen', () => {
    expect(() => s.commit({ parentId: 'noexiste1234', manifest: {}, summary: 'x' })).toThrow()
    expect(() => s.commit({ parentId: null, manifest: { 'a.html': 'f'.repeat(64) }, summary: 'x' })).toThrow()
    expect(s.tree().nodes).toHaveLength(0)
  })
  it('undo y redo vuelven por el mismo hijo aunque haya ramas', () => {
    const a = c(null), b = c(a.id)
    s.undo()
    const b2 = c(a.id)
    expect(s.draft()!.id).toBe(b2.id)
    s.goto(b.id)
    expect(s.undo()!.id).toBe(a.id)
    expect(s.redo()!.id).toBe(b.id)
    expect(s.draft()!.id).toBe(b.id)
  })
  it('undo en la raíz o sin nodos devuelve null y no mueve', () => {
    expect(s.undo()).toBeNull()
    const a = c(null)
    expect(s.undo()).toBeNull()
    expect(s.draft()!.id).toBe(a.id)
  })
  it('commit desde un nodo con hijos abre rama y no pierde la anterior', () => {
    const a = c(null), b = c(a.id)
    const b2 = c(a.id)
    expect(s.get(b.id)).not.toBeNull()
    expect(s.tips().map((t) => t.id).sort()).toEqual([b.id, b2.id].sort())
  })
  it('redo sin historial devuelve null', () => {
    expect(s.redo()).toBeNull()
    c(null)
    expect(s.redo()).toBeNull()
  })
  it('publish rechaza nodos con errores', () => {
    const a = c(null, { errors: ['plantilla rota'] })
    expect(a.hasErrors).toBe(true)
    expect(a.errors).toEqual(['plantilla rota'])
    expect(() => s.publish(a.id)).toThrow()
    expect(s.published()).toBeNull()
    const b = c(a.id)
    expect(s.publish(b.id).id).toBe(b.id)
    expect(s.published()!.id).toBe(b.id)
    expect(() => s.publish('noexiste1234')).toThrow()
  })
  it('goto a un id desconocido lanza', () => {
    expect(() => s.goto('noexiste1234')).toThrow()
  })
  it('pin marca y desmarca', () => {
    const a = c(null)
    s.pin(a.id, true)
    expect(s.get(a.id)!.pinned).toBe(true)
    s.pin(a.id, false)
    expect(s.get(a.id)!.pinned).toBe(false)
  })
  it('diff lista added/removed/changed', () => {
    const h1 = s.putBlob(Buffer.from('1')), h2 = s.putBlob(Buffer.from('2'))
    const a = s.commit({ parentId: null, manifest: { 'a.html': h1, 'b.html': h1, 'c.html': h1 }, summary: 'a' })
    const b = s.commit({ parentId: a.id, manifest: { 'b.html': h2, 'c.html': h1, 'd.html': h1 }, summary: 'b' })
    expect(s.diff(a.id, b.id)).toEqual({ added: ['d.html'], removed: ['a.html'], changed: ['b.html'] })
  })
  it('BranchLimitError al superar maxBranches', () => {
    settings.set('maxBranches', 2)
    const a = c(null), b = c(a.id)
    c(a.id) // segunda rama: tips = 2
    expect(() => c(a.id)).toThrow(BranchLimitError)
    expect(() => c(null)).toThrow(BranchLimitError)
    s.goto(b.id)
    expect(() => c(b.id)).not.toThrow() // extender una punta no abre rama
  })
  it('archiveBranch libera una rama: punta y ancestros exclusivos', () => {
    settings.set('maxBranches', 2)
    const a = c(null), b = c(a.id), b1 = c(b.id)
    const x = c(a.id)
    s.archiveBranch(b1.id)
    expect(s.get(b1.id)!.archived).toBe(true)
    expect(s.get(b.id)!.archived).toBe(true)
    expect(s.get(a.id)!.archived).toBe(false)
    expect(s.tips().map((t) => t.id)).toEqual([x.id])
    expect(() => c(a.id)).not.toThrow()
  })
  it('commit desde un nodo archivado cuenta como rama nueva (límite)', () => {
    settings.set('maxBranches', 2)
    const a = c(null), b = c(a.id), b1 = c(b.id)
    const x = c(a.id)
    s.archiveBranch(b1.id)
    c(x.id)
    c(a.id) // tips = 2
    s.goto(b.id)
    expect(() => c(b.id)).toThrow(BranchLimitError)
    expect(s.tips()).toHaveLength(2)
  })
  it('commit desde un nodo archivado lo desarchiva hasta el primer ancestro vivo', () => {
    const a = c(null), b = c(a.id), b1 = c(b.id), b2 = c(b1.id)
    c(a.id)
    s.archiveBranch(b2.id)
    s.goto(b1.id)
    const nb = c(b1.id)
    expect(s.get(b1.id)!.archived).toBe(false)
    expect(s.get(b.id)!.archived).toBe(false)
    expect(s.get(b2.id)!.archived).toBe(true)
    expect(s.tips().map((t) => t.id)).toContain(nb.id)
    for (const v of s.tree().nodes) {
      if (v.archived) expect(s.tree().nodes.some((k) => k.parentId === v.id && !k.archived)).toBe(false)
    }
  })
  it('commit desde una punta que no es el borrador no abre rama', () => {
    settings.set('maxBranches', 2)
    const a = c(null), b = c(a.id)
    const x = c(a.id) // borrador en x, tips = b, x
    const b1 = c(b.id)
    expect(b1.parentId).toBe(b.id)
    expect(s.draft()!.id).toBe(b1.id)
    expect(s.tips().map((t) => t.id).sort()).toEqual([b1.id, x.id].sort())
  })
  it('commit desde un nodo cuyos hijos están todos archivados no abre rama', () => {
    settings.set('maxBranches', 1)
    const a = c(null), b = c(a.id)
    s.undo()
    s.archiveBranch(b.id) // a queda como única punta
    expect(s.tips().map((t) => t.id)).toEqual([a.id])
    const a2 = c(a.id)
    expect(s.forkDepth(a2.id)).toBe(0)
    expect(s.tips().map((t) => t.id)).toEqual([a2.id])
  })
  it('rehacer nunca lleva el borrador a una versión archivada', () => {
    // P con hijos A y B (B el último); borrador en A, se archiva B, se vuelve a P y se rehace.
    const p = c(null), a = c(p.id)
    s.undo()
    const b = c(p.id)
    s.goto(a.id)
    s.archiveBranch(b.id)
    s.goto(p.id)
    expect(s.redoPath()).toEqual([])
    expect(s.redo()).toBeNull()
    expect(s.draft()!.id).toBe(p.id)
  })
  it('un redo_child_id viejo que apunta a una versión archivada se ignora y se limpia', () => {
    const p = c(null), a = c(p.id)
    s.undo()
    s.archiveBranch(a.id)
    // Como lo dejaba la versión anterior: el puntero sigue apuntando a lo archivado.
    db.prepare('UPDATE version_nodes SET redo_child_id = ? WHERE id = ?').run(a.id, p.id)
    expect(s.redoPath()).toEqual([])
    expect(s.redo()).toBeNull()
    expect(s.draft()!.id).toBe(p.id)
    expect((db.prepare('SELECT redo_child_id AS r FROM version_nodes WHERE id = ?').get(p.id) as { r: string | null }).r).toBeNull()
  })
  it('goto a una versión archivada: la acción del usuario lanza ArchivedNodeError', () => {
    const p = c(null), a = c(p.id)
    s.undo()
    s.archiveBranch(a.id)
    expect(() => s.goto(a.id, { allowArchived: false })).toThrow(ArchivedNodeError)
    expect(s.draft()!.id).toBe(p.id)
  })
  it('getBlob en memoria devuelve una copia', () => {
    const h = s.putBlob(Buffer.from('abc'))
    s.getBlob(h)[0] = 0x7a
    expect(s.getBlob(h).toString()).toBe('abc')
  })
  it('archiveBranch no archiva el borrador', () => {
    const a = c(null), b = c(a.id)
    expect(() => s.archiveBranch(b.id)).toThrow()
    s.undo()
    s.archiveBranch(b.id)
    expect(s.get(b.id)!.archived).toBe(true)
    expect(s.get(a.id)!.archived).toBe(false)
    expect(s.tips().map((t) => t.id)).toEqual([a.id])
  })
  it('forkDepth se mide contra la línea principal: tronco 0, rama 1, rama de rama 2', () => {
    const a = c(null), b = c(a.id), b1 = c(b.id)
    const x = c(a.id), x1 = c(x.id)
    const y = c(x.id)
    // Borrador en y: el tronco es a → x → y.
    expect([a, x, y].map((v) => s.forkDepth(v.id))).toEqual([0, 0, 0])
    expect([b, b1, x1].map((v) => s.forkDepth(v.id))).toEqual([1, 1, 1])
    // Ir a b1 convierte su camino en el tronco; lo que era tronco pasa a rama y su bifurcación a nivel 2.
    s.goto(b1.id)
    expect([a, b, b1].map((v) => s.forkDepth(v.id))).toEqual([0, 0, 0])
    expect([x, y, x1].map((v) => s.forkDepth(v.id))).toEqual([1, 1, 2])
  })
  it('ForkDepthError solo si la bifurcación deja una rama viva más anidada que maxForkDepth', () => {
    settings.set('maxForkDepth', 1)
    const a = c(null), b = c(a.id), b1 = c(b.id)
    const x = c(a.id) // b → b1 pasa a ser rama de nivel 1
    c(x.id) // extender la punta nunca falla
    s.goto(b1.id) // la línea vieja (x) cuelga en el nivel 1
    s.goto(b.id)
    // Bifurcar en b: b1 pasaría a nivel 1 y x seguiría en 1 → se puede.
    expect(() => c(b.id)).not.toThrow()
    // Ahora el tronco es a → b → nuevo; bifurcar en a deja x en 1, b1 en 2 → no.
    s.goto(a.id)
    let err: unknown
    try {
      c(a.id)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(ForkDepthError)
    expect((err as Error).message).toMatch(/Archivá las ramas más profundas o subí el límite/)
    s.archiveBranch(b1.id)
    expect(() => c(a.id)).not.toThrow()
  })
  it('extender la línea principal nunca se rechaza aunque el árbol ya esté más anidado que el máximo', () => {
    const a = c(null), b = c(a.id)
    const x = c(a.id), x1 = c(x.id)
    s.goto(x.id)
    c(x.id) // x1 queda en nivel 1, b en 1
    s.goto(b.id) // ahora x → … en 1 y x1 en 2
    settings.set('maxForkDepth', 0)
    expect(Math.max(...s.forkLevels().values())).toBe(2)
    expect(() => c(b.id)).not.toThrow()
    expect(() => c(s.draft()!.id)).not.toThrow()
    expect(s.forkDepth(x1.id)).toBe(2)
  })
  it('deshacer, cambiar, archivar lo abandonado y seguir: nunca choca con los límites por defecto', () => {
    c(null)
    c(s.draft()!.id)
    for (let round = 0; round < 15; round++) {
      const abandoned = s.draft()!.id
      s.undo()
      expect(() => c(s.draft()!.id)).not.toThrow()
      s.archiveBranch(abandoned)
      expect(() => c(s.draft()!.id)).not.toThrow()
    }
    expect(s.tips()).toHaveLength(1)
    expect(Math.max(...s.forkLevels().values())).toBe(1) // solo lo archivado, al mostrarlo
    expect(s.forkDepth(s.draft()!.id)).toBe(0)
  })
  it('assertCanCommit comprueba los límites sin escribir nada', () => {
    settings.set('maxBranches', 1)
    const a = c(null), b = c(a.id)
    s.undo()
    const before = s.tree()
    expect(() => s.assertCanCommit(b.id)).not.toThrow()
    expect(() => s.assertCanCommit(a.id)).toThrow(BranchLimitError)
    expect(s.tree()).toEqual(before)
  })
  it('mainLine sigue al borrador tras goto a otra rama', () => {
    const a = c(null), b = c(a.id), b1 = c(b.id)
    const x = c(a.id)
    expect(s.mainLine()).toEqual([a.id, x.id])
    s.goto(b1.id)
    expect(s.mainLine()).toEqual([a.id, b.id, b1.id])
  })
  it('tree devuelve todos los nodos en orden de creación con punteros', () => {
    const a = c(null), b = c(a.id)
    s.publish(a.id)
    expect(s.tree()).toEqual({ nodes: [s.get(a.id), s.get(b.id)], draftId: b.id, publishedId: a.id })
  })
})
