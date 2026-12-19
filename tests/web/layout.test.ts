import { describe, it, expect } from 'vitest'
import { archivePlan, layoutTree, liveBranches, type LayoutNode } from '../../src/web/versions/layout'

/** Nodos en orden de creación: `[id, padre]`; opciones por id. */
function tree(spec: [string, string | null][], extra: Record<string, Partial<LayoutNode>> = {}): LayoutNode[] {
  return spec.map(([id, parentId], i) => ({ id, parentId, summary: `s-${id}`, createdAt: i, archived: false, parentPruned: false, ...extra[id] }))
}

const nodeRows = (l: ReturnType<typeof layoutTree>) => l.rows.filter((r) => r.kind === 'node')
const rowOf = (l: ReturnType<typeof layoutTree>, id: string) => l.rows.find((r) => r.id === id)

describe('layoutTree', () => {
  it('cadena lineal: todo en el carril 0, lo más nuevo arriba', () => {
    const nodes = tree([
      ['a', null],
      ['b', 'a'],
      ['c', 'b'],
    ])
    const l = layoutTree(nodes, ['a', 'b', 'c'], new Set())
    expect(l.rows.map((r) => [r.id, r.lane, r.row, r.kind])).toEqual([
      ['c', 0, 0, 'node'],
      ['b', 0, 1, 'node'],
      ['a', 0, 2, 'node'],
    ])
    expect(l.edges).toEqual([
      { from: 'a', to: 'b', kind: 'trunk' },
      { from: 'b', to: 'c', kind: 'trunk' },
    ])
    expect(l.lanes).toBe(1)
  })

  it('rama plegada: un brote junto a su origen con el conteo y ningún nodo suyo en filas', () => {
    // a → b → c (tronco) y desde a la rama x → y → z.
    const nodes = tree([
      ['a', null],
      ['b', 'a'],
      ['x', 'a'],
      ['y', 'x'],
      ['c', 'b'],
      ['z', 'y'],
    ])
    const l = layoutTree(nodes, ['a', 'b', 'c'], new Set())
    expect(nodeRows(l).map((r) => r.id)).toEqual(['c', 'b', 'a'])
    const buds = l.rows.filter((r) => r.kind === 'bud')
    expect(buds).toHaveLength(1)
    expect(buds[0]).toMatchObject({ id: 'x', lane: 1, kind: 'bud', hiddenCount: 3, newest: 'z', origin: 'a' })
    // El brote va justo encima de su origen.
    expect(buds[0]!.row).toBe(rowOf(l, 'a')!.row - 1)
    expect(l.edges).toContainEqual({ from: 'a', to: 'x', kind: 'bud' })
    for (const id of ['y', 'z']) expect(l.edges.some((e) => e.from === id || e.to === id)).toBe(false)
  })

  it('rama desplegada: ocupa el carril 1 y su sub-rama aparece como brote', () => {
    // Tronco a → b → c; rama desde a: x → y, y desde x una sub-rama p → q.
    const nodes = tree([
      ['a', null],
      ['b', 'a'],
      ['x', 'a'],
      ['p', 'x'],
      ['y', 'x'],
      ['q', 'p'],
      ['c', 'b'],
    ])
    const l = layoutTree(nodes, ['a', 'b', 'c'], new Set(['x']))
    expect(rowOf(l, 'x')).toMatchObject({ kind: 'node', lane: 1, origin: 'a', level: 1 })
    // La línea de la rama sigue al hijo con el nodo más nuevo (p → q es más nuevo que y).
    expect(rowOf(l, 'p')).toMatchObject({ kind: 'node', lane: 1, level: 1 })
    expect(rowOf(l, 'q')).toMatchObject({ kind: 'node', lane: 1 })
    expect(rowOf(l, 'y')).toMatchObject({ kind: 'bud', hiddenCount: 1, origin: 'x', level: 2 })
    expect(rowOf(l, 'y')!.lane).toBeGreaterThan(1)
    // Cronología: una fila por elemento, lo más nuevo arriba.
    expect(l.rows.map((r) => r.row)).toEqual(l.rows.map((_, i) => i))
    expect(rowOf(l, 'c')!.row).toBeLessThan(rowOf(l, 'q')!.row)
    expect(l.edges).toContainEqual({ from: 'a', to: 'x', kind: 'branch' })
    expect(l.edges).toContainEqual({ from: 'x', to: 'p', kind: 'branch' })
    expect(l.edges).toContainEqual({ from: 'x', to: 'y', kind: 'bud' })
  })

  it('sub-rama desplegada: un carril más a la derecha', () => {
    // La línea de x sigue a p (más nuevo); y es su bifurcación.
    const nodes = tree([
      ['a', null],
      ['b', 'a'],
      ['x', 'a'],
      ['y', 'x'],
      ['p', 'x'],
      ['c', 'b'],
    ])
    const l = layoutTree(nodes, ['a', 'b', 'c'], new Set(['x', 'y']))
    expect(rowOf(l, 'x')!.lane).toBe(1)
    expect(rowOf(l, 'y')).toMatchObject({ kind: 'node', level: 2 })
    expect(rowOf(l, 'y')!.lane).toBe(2)
    expect(l.lanes).toBe(3)
  })

  it('dos ramas que no se cruzan en el tiempo comparten carril', () => {
    // Tronco a → b → c → d; ramas cortas desde a (x) y desde c (z).
    const nodes = tree([
      ['a', null],
      ['b', 'a'],
      ['x', 'a'],
      ['c', 'b'],
      ['d', 'c'],
      ['z', 'c'],
    ])
    const l = layoutTree(nodes, ['a', 'b', 'c', 'd'], new Set(['x', 'z']))
    expect(rowOf(l, 'x')!.lane).toBe(1)
    expect(rowOf(l, 'z')!.lane).toBe(1)
  })

  it('tras ir a una rama, esa pasa al carril 0 y el tronco anterior queda como rama', () => {
    const nodes = tree([
      ['a', null],
      ['b', 'a'],
      ['x', 'a'],
      ['c', 'b'],
    ])
    const before = layoutTree(nodes, ['a', 'b', 'c'], new Set())
    expect(rowOf(before, 'x')).toMatchObject({ kind: 'bud', origin: 'a' })
    const after = layoutTree(nodes, ['a', 'x'], new Set())
    expect(nodeRows(after).map((r) => [r.id, r.lane])).toEqual([
      ['x', 0],
      ['a', 0],
    ])
    expect(rowOf(after, 'b')).toMatchObject({ kind: 'bud', hiddenCount: 2, newest: 'c', origin: 'a', lane: 1 })
  })

  it('el camino de rehacer sigue el tronco por encima del borrador, atenuado', () => {
    const nodes = tree([
      ['a', null],
      ['b', 'a'],
      ['c', 'b'],
    ])
    const l = layoutTree(nodes, ['a'], new Set(), { redoPath: ['b', 'c'] })
    expect(l.rows.map((r) => [r.id, r.lane, r.kind, r.dimmed ?? false])).toEqual([
      ['c', 0, 'node', true],
      ['b', 0, 'node', true],
      ['a', 0, 'node', false],
    ])
    expect(l.edges).toEqual([
      { from: 'a', to: 'b', kind: 'redo' },
      { from: 'b', to: 'c', kind: 'redo' },
    ])
  })

  it('huérfanos de la poda cuelgan de una fila de corte al final', () => {
    // La poda se llevó la raíz: b y x quedaron sin padre.
    const nodes = tree(
      [
        ['b', null],
        ['x', null],
        ['c', 'b'],
      ],
      { b: { parentPruned: true }, x: { parentPruned: true } },
    )
    const l = layoutTree(nodes, ['b', 'c'], new Set())
    const last = l.rows.at(-1)!
    expect(last).toMatchObject({ id: 'cut', kind: 'cut', lane: 0 })
    expect(rowOf(l, 'x')).toMatchObject({ kind: 'bud', origin: 'cut', hiddenCount: 1 })
    expect(l.edges).toContainEqual({ from: 'cut', to: 'b', kind: 'cut' })
    expect(l.edges).toContainEqual({ from: 'cut', to: 'x', kind: 'bud' })
  })

  it('las ramas archivadas se ocultan salvo que se pidan', () => {
    const nodes = tree(
      [
        ['a', null],
        ['b', 'a'],
        ['x', 'a'],
      ],
      { x: { archived: true } },
    )
    expect(rowOf(layoutTree(nodes, ['a', 'b'], new Set()), 'x')).toBeUndefined()
    expect(rowOf(layoutTree(nodes, ['a', 'b'], new Set(), { showArchived: true }), 'x')).toMatchObject({ kind: 'bud', archived: true })
  })

  it('sin borrador no hay nada que dibujar', () => {
    expect(layoutTree([], [], new Set())).toEqual({ rows: [], edges: [], lanes: 0 })
  })
})

describe('liveBranches', () => {
  it('las puntas vivas que no son el borrador, con cuántas versiones archivaría cada una', () => {
    // a → b → c (borrador) ; desde a: x → y ; desde b: z ; w archivada.
    const nodes = tree(
      [
        ['a', null],
        ['b', 'a'],
        ['x', 'a'],
        ['y', 'x'],
        ['z', 'b'],
        ['w', 'b'],
        ['c', 'b'],
      ],
      { w: { archived: true } },
    )
    expect(liveBranches(nodes, 'c')).toEqual([
      { tipId: 'z', size: 1 },
      { tipId: 'y', size: 2 },
    ])
  })
})

describe('archivePlan', () => {
  // a → b → c (borrador); desde a: x → y y x → z (dos puntas); desde b: w.
  const nodes = tree([
    ['a', null],
    ['b', 'a'],
    ['x', 'a'],
    ['y', 'x'],
    ['z', 'x'],
    ['w', 'b'],
    ['c', 'b'],
  ])
  it('desde el origen de una rama: todas sus versiones y cuántas puntas (ramas) se van', () => {
    expect(archivePlan(nodes, 'x', 'c', [])).toEqual({ ids: ['x', 'y', 'z'], branches: 2 })
  })
  it('desde una punta con hermanos vivos: solo esa punta', () => {
    expect(archivePlan(nodes, 'y', 'c', [])).toEqual({ ids: ['y'], branches: 1 })
  })
  it('null si la rama lleva al borrador o toca el camino de rehacer', () => {
    expect(archivePlan(nodes, 'b', 'c', [])).toBeNull()
    // Con el borrador en b, c queda en el camino de rehacer.
    expect(archivePlan(nodes, 'c', 'b', ['c'])).toBeNull()
    expect(archivePlan(nodes, 'w', 'b', ['c'])).toEqual({ ids: ['w'], branches: 1 })
  })
})

describe('liveBranches con camino de rehacer', () => {
  it('no ofrece archivar lo deshecho', () => {
    const nodes = tree([
      ['a', null],
      ['b', 'a'],
      ['x', 'a'],
    ])
    expect(liveBranches(nodes, 'a', ['b'])).toEqual([{ tipId: 'x', size: 1 }])
  })
})
