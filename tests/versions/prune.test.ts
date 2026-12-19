import { describe, it, expect, beforeEach } from 'vitest'
import { openDb } from '../../src/server/db.js'
import { Settings } from '../../src/server/settings.js'
import { VersionStore, type VNode } from '../../src/server/versions/store.js'
import { prune, prunePreview } from '../../src/server/versions/prune.js'

let s: VersionStore
let n = 0
const c = (parentId: string | null): VNode => {
  n++
  return s.commit({ parentId, manifest: { 'index.html': s.putBlob(Buffer.from(`v${n}`)) }, summary: `v${n}` })
}
const chain = (from: string | null, len: number): VNode[] => {
  const out: VNode[] = []
  let parent = from
  for (let i = 0; i < len; i++) {
    const v = c(parent)
    out.push(v)
    parent = v.id
  }
  return out
}

beforeEach(() => {
  const db = openDb(':memory:')
  s = new VersionStore(db, ':memory:', new Settings(db))
})

describe('prune', () => {
  it('cadena de 15 con depth 10 elimina 4 y marca parentPruned', () => {
    const vs = chain(null, 15)
    const res = prune(s, 10)
    expect(res.removedNodes).toBe(4)
    expect(res.removedBlobs).toBe(4)
    expect(s.tree().nodes.map((v) => v.id)).toEqual(vs.slice(4).map((v) => v.id))
    const first = s.get(vs[4]!.id)!
    expect(first.parentId).toBeNull()
    expect(first.parentPruned).toBe(true)
    expect(s.get(vs[5]!.id)!.parentPruned).toBe(false)
    expect(s.mainLine()).toHaveLength(11)
  })
  it('no elimina publicado ni fijado aunque estén lejos', () => {
    const vs = chain(null, 15)
    s.publish(vs[0]!.id)
    s.pin(vs[1]!.id, true)
    expect(prunePreview(s, 10)).toEqual([vs[2]!.id, vs[3]!.id])
    prune(s, 10)
    for (const i of [0, 1]) expect(s.get(vs[i]!.id)).not.toBeNull()
    expect(s.get(vs[0]!.id)!.parentPruned).toBe(false)
    expect(s.get(vs[4]!.id)!.parentPruned).toBe(true)
  })
  it('no elimina el borrador aunque esté lejos de toda punta', () => {
    const vs = chain(null, 15)
    const other = c(vs[0]!.id) // borrador en una rama corta desde la raíz
    s.goto(other.id)
    prune(s, 1)
    expect(s.get(other.id)).not.toBeNull()
    expect(s.get(vs[0]!.id)).not.toBeNull()
  })
  it('rama que nace de un ancestro podado sobrevive y los niveles se miden después de la poda', () => {
    const vs = chain(null, 15)
    const branch = chain(vs[1]!.id, 2)
    // El borrador está en la rama: es la línea principal y la cadena vieja cuelga en el nivel 1.
    expect(s.forkDepth(branch[0]!.id)).toBe(0)
    expect(s.forkDepth(vs[14]!.id)).toBe(1)
    prune(s, 1)
    expect(s.get(vs[1]!.id)).toBeNull()
    expect(s.get(branch[1]!.id)).not.toBeNull()
    const b0 = s.get(branch[0]!.id)!
    expect(b0.parentId).toBeNull()
    expect(b0.parentPruned).toBe(true)
    expect(s.forkDepth(branch[0]!.id)).toBe(0)
    expect(s.forkDepth(vs[14]!.id)).toBe(1)
    // Tras ir a la otra punta, los niveles se dan vuelta: nada queda fijo del momento de crear.
    s.goto(vs[14]!.id)
    expect(s.forkDepth(vs[14]!.id)).toBe(0)
    expect(s.forkDepth(branch[1]!.id)).toBe(1)
  })
  it('borra blobs huérfanos y conserva los compartidos', () => {
    const shared = s.putBlob(Buffer.from('compartido'))
    const old = s.putBlob(Buffer.from('viejo'))
    const a = s.commit({ parentId: null, manifest: { 's.css': shared, 'o.html': old }, summary: 'a' })
    let parent = a.id
    for (let i = 0; i < 3; i++) parent = s.commit({ parentId: parent, manifest: { 's.css': shared }, summary: `${i}` }).id
    const res = prune(s, 2)
    expect(res).toEqual({ removedNodes: 1, removedBlobs: 1 })
    expect(() => s.getBlob(old)).toThrow()
    expect(s.getBlob(shared).toString()).toBe('compartido')
  })
  it('extraManifests cuentan como referencias vivas', () => {
    const keep = s.putBlob(Buffer.from('propuesta'))
    const a = s.commit({ parentId: null, manifest: { 'p.html': keep }, summary: 'a' })
    chain(a.id, 3)
    prune(s, 1, () => [{ 'x.html': keep }])
    expect(s.get(a.id)).toBeNull()
    expect(s.getBlob(keep).toString()).toBe('propuesta')
  })
  it('borra blobs sueltos que ningún manifiesto referencia', () => {
    c(null)
    const loose = s.putBlob(Buffer.from('suelto'))
    expect(prune(s, 10)).toEqual({ removedNodes: 0, removedBlobs: 1 })
    expect(() => s.getBlob(loose)).toThrow()
  })
  it('prunePreview coincide con lo que prune elimina', () => {
    const vs = chain(null, 12)
    chain(vs[3]!.id, 2)
    s.goto(vs[6]!.id)
    const before = new Set(s.tree().nodes.map((v) => v.id))
    const preview = prunePreview(s, 3)
    expect(preview.length).toBeGreaterThan(0)
    expect(s.tree().nodes).toHaveLength(before.size) // preview no borra nada
    const res = prune(s, 3)
    const after = new Set(s.tree().nodes.map((v) => v.id))
    const gone = [...before].filter((id) => !after.has(id))
    expect(gone.sort()).toEqual([...preview].sort())
    expect(res.removedNodes).toBe(preview.length)
  })
  it('las ramas archivadas se podan aunque sean puntas', () => {
    const a = c(null)
    const b = chain(a.id, 2)
    c(a.id)
    s.archiveBranch(b[1]!.id)
    prune(s, 10)
    expect(s.get(b[0]!.id)).toBeNull()
    expect(s.get(b[1]!.id)).toBeNull()
    expect(s.get(a.id)).not.toBeNull()
  })
  it('depth inválido lanza y no borra nada', () => {
    chain(null, 5)
    for (const d of [NaN, -1, 1.5, Infinity]) {
      expect(() => prunePreview(s, d)).toThrow()
      expect(() => prune(s, d)).toThrow()
    }
    expect(s.tree().nodes).toHaveLength(5)
    expect(prunePreview(s, 0, () => [])).toHaveLength(4) // solo queda la punta/borrador
  })
  it('conserva ancestros del borrador y el camino de rehacer', () => {
    const vs = chain(null, 20)
    for (let i = 0; i < 15; i++) s.undo()
    expect(s.draft()!.id).toBe(vs[4]!.id)
    expect(prunePreview(s, 10)).toEqual([])
    expect(prune(s, 10).removedNodes).toBe(0)
    for (const v of vs.slice(0, 4)) expect(s.get(v.id)).not.toBeNull()
    for (let i = 5; i < 20; i++) expect(s.redo()!.id).toBe(vs[i]!.id)
    expect(s.redo()).toBeNull()
  })
  it('ancestros del borrador más allá de depth se podan', () => {
    const vs = chain(null, 20)
    s.goto(vs[14]!.id) // camino de rehacer: vs15..vs19
    expect(prunePreview(s, 3)).toEqual(vs.slice(0, 11).map((v) => v.id))
  })
  it('redo hacia un hijo podado devuelve null', () => {
    const vs = chain(null, 4)
    s.goto(vs[1]!.id)
    s.undo() // vs0.redo = vs1, borrador en vs0
    s.goto(vs[3]!.id)
    s.pin(vs[0]!.id, true)
    prune(s, 1) // quedan vs2, vs3 (y vs0 fijado)
    s.goto(vs[0]!.id)
    expect(s.redo()).toBeNull()
  })
})
