import { describe, it, expect } from 'vitest'
import { forkLevels, type LevelNode } from '../../src/server/versions/forkLevels'
import { layoutTree, type LayoutNode } from '../../src/web/versions/layout'

/** Nodos en orden de creación: `[id, padre]`; `archived` por id. */
function nodes(spec: [string, string | null][], archived: string[] = []): LevelNode[] {
  return spec.map(([id, parentId]) => ({ id, parentId, archived: archived.includes(id) }))
}

/** Camino raíz → `id`. */
function pathTo(ns: LevelNode[], id: string): string[] {
  const byId = new Map(ns.map((n) => [n.id, n]))
  const out: string[] = []
  for (let cur = byId.get(id); cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) out.push(cur.id)
  return out.reverse()
}

describe('forkLevels', () => {
  it('línea principal 0, rama del tronco 1, rama de esa rama 2', () => {
    const ns = nodes([
      ['a', null],
      ['b', 'a'],
      ['b1', 'b'],
      ['x', 'a'],
      ['x1', 'x'],
      ['y', 'x'],
    ])
    // Borrador en y: el tronco es a → x → y.
    const l = forkLevels(ns, ['a', 'x', 'y'], [])
    expect(Object.fromEntries(l)).toEqual({ a: 0, x: 0, y: 0, b: 1, b1: 1, x1: 1 })
    // Borrador en b1: lo que antes era tronco pasa a rama y sus bifurcaciones a nivel 2.
    const m = forkLevels(ns, ['a', 'b', 'b1'], [])
    expect(Object.fromEntries(m)).toEqual({ a: 0, b: 0, b1: 0, x: 1, y: 1, x1: 2 })
  })

  it('el camino de rehacer sigue en el tronco', () => {
    const ns = nodes([
      ['a', null],
      ['b', 'a'],
      ['c', 'b'],
    ])
    expect(Object.fromEntries(forkLevels(ns, ['a'], ['b', 'c']))).toEqual({ a: 0, b: 0, c: 0 })
    expect(Object.fromEntries(forkLevels(ns, ['a'], []))).toEqual({ a: 0, b: 1, c: 1 })
  })

  it('las ramas archivadas no cuentan ni desvían la línea de una rama viva', () => {
    const ns = nodes(
      [
        ['a', null],
        ['b', 'a'],
        ['x', 'a'],
        ['x1', 'x'],
        ['x2', 'x'], // archivada, la más nueva
      ],
      ['x2'],
    )
    const l = forkLevels(ns, ['a', 'b'], [])
    expect(l.get('x1')).toBe(1)
    expect(l.has('x2')).toBe(false)
    const all = forkLevels(ns, ['a', 'b'], [], true)
    expect(all.get('x2')).toBe(1)
    expect(all.get('x1')).toBe(2)
  })

  it('otra raíz es una rama de nivel 1 que sigue a su hijo más nuevo', () => {
    const ns = nodes([
      ['a', null],
      ['r', null],
      ['r1', 'r'],
      ['r2', 'r'],
    ])
    expect(Object.fromEntries(forkLevels(ns, ['a'], []))).toEqual({ a: 0, r: 1, r2: 1, r1: 2 })
  })

  it('coincide con los niveles de layoutTree (todo desplegado) en árboles al azar', () => {
    let seed = 7
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed % n
    }
    for (let round = 0; round < 200; round++) {
      const spec: [string, string | null][] = [['n0', null]]
      const size = 2 + rand(30)
      for (let i = 1; i < size; i++) spec.push([`n${i}`, rand(12) === 0 ? null : `n${rand(i)}`])
      const archived = spec.filter(() => rand(6) === 0).map(([id]) => id)
      const ns = nodes(spec, archived)
      const draft = spec[rand(spec.length)]![0]
      const main = pathTo(ns, draft)
      const showArchived = rand(2) === 0
      // Camino de rehacer: hijos al azar desde el borrador.
      const redo: string[] = []
      for (let cur = draft; ; ) {
        const kids = ns.filter((n) => n.parentId === cur)
        if (kids.length === 0 || rand(3) === 0) break
        cur = kids[rand(kids.length)]!.id
        redo.push(cur)
      }
      const levels = forkLevels(ns, main, redo, showArchived)
      const lnodes: LayoutNode[] = ns.map((n, i) => ({ ...n, createdAt: i, summary: '', parentPruned: false }))
      const layout = layoutTree(lnodes, main, new Set(ns.map((n) => n.id)), { showArchived, redoPath: redo })
      const fromLayout = Object.fromEntries(layout.rows.filter((r) => r.kind === 'node').map((r) => [r.id, r.level]))
      expect(Object.fromEntries(levels)).toEqual(fromLayout)
    }
  })
})
