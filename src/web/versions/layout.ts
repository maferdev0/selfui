/**
 * Disposición del árbol de versiones: qué fila y qué carril ocupa cada cosa. Sin DOM ni React:
 * se prueba sola (tests/web/layout.test.ts) y `Tree.tsx` solo dibuja lo que sale de acá.
 *
 * - El tronco es la línea principal (raíz → borrador) y ocupa siempre el carril 0. El camino de
 *   rehacer (lo que se deshizo) sigue el tronco por encima del borrador, atenuado.
 * - Cronología: una fila por elemento, lo más nuevo arriba.
 * - Cada hijo que no sigue la línea dibujada es una rama. Plegada, es un brote justo encima de su
 *   nodo de origen con cuántas versiones esconde; desplegada (su primer nodo está en `expanded`),
 *   sus nodos van en el primer carril libre a la derecha de su origen y su línea sigue al hijo con
 *   la versión más nueva; sus otras bifurcaciones se pliegan igual, recursivamente.
 * - Los nodos que la poda dejó sin padre cuelgan de una fila `cut` al final.
 */

/** Lo que la disposición necesita de cada nodo; `nodes` llega en orden de creación. */
export interface LayoutNode {
  id: string
  parentId: string | null
  createdAt: number
  summary: string
  archived: boolean
  parentPruned: boolean
}

export type RowKind = 'node' | 'bud' | 'cut'

export interface LayoutRow {
  /** Id del nodo; en un brote, el primer nodo de la rama plegada; `cut` en la fila de corte. */
  id: string
  lane: number
  row: number
  kind: RowKind
  /** Anidamiento: 0 el tronco, 1 una rama del tronco, 2 una rama de esa rama… */
  level: number
  /** En un brote o en el primer nodo de una rama desplegada: de qué fila sale (`cut` para la poda). */
  origin?: string
  /** Brote: versiones que esconde y la más nueva de ellas. */
  hiddenCount?: number
  newest?: string
  /** Tronco por encima del borrador (camino de rehacer). */
  dimmed?: boolean
  archived?: boolean
}

export type EdgeKind = 'trunk' | 'redo' | 'branch' | 'bud' | 'cut'

export interface LayoutEdge {
  from: string
  to: string
  kind: EdgeKind
}

export interface Layout {
  rows: LayoutRow[]
  edges: LayoutEdge[]
  /** Carriles usados (el más a la derecha + 1). */
  lanes: number
}

export interface LayoutOptions {
  /** Ids desde el hijo de rehacer del borrador hacia adelante. */
  redoPath?: string[]
  /** Mostrar ramas archivadas (si no, solo las del tronco). */
  showArchived?: boolean
}

export const CUT_ID = 'cut'

interface Item extends Omit<LayoutRow, 'row'> {
  /** Orden cronológico: mayor = más nuevo = más arriba. */
  key: number
}

/** Rama a ubicar en un carril: sus filas y la del origen. */
interface Group {
  origin: string
  ids: string[]
  level: number
}

export function layoutTree(nodes: LayoutNode[], mainLine: string[], expanded: ReadonlySet<string>, opts: LayoutOptions = {}): Layout {
  const order = new Map(nodes.map((n, i) => [n.id, i]))
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const trunk = mainLine.filter((id) => byId.has(id))
  if (trunk.length === 0) return { rows: [], edges: [], lanes: 0 }
  const redo: string[] = []
  for (const id of opts.redoPath ?? []) {
    const prev = redo.at(-1) ?? trunk.at(-1)!
    if (byId.get(id)?.parentId !== prev) break
    redo.push(id)
  }
  const onTrunk = new Set([...trunk, ...redo])
  const visible = nodes.filter((n) => onTrunk.has(n.id) || opts.showArchived || !n.archived)
  const shown = new Set(visible.map((n) => n.id))

  const kids = new Map<string, string[]>()
  const roots: string[] = []
  for (const n of visible) {
    if (n.parentId && shown.has(n.parentId)) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id])
    else roots.push(n.id)
  }
  const childrenOf = (id: string) => kids.get(id) ?? []

  // Tamaño y nodo más nuevo de cada subárbol (memorizados).
  const stats = new Map<string, { size: number; newest: string }>()
  const statsOf = (id: string): { size: number; newest: string } => {
    const hit = stats.get(id)
    if (hit) return hit
    let size = 1
    let newest = id
    for (const c of childrenOf(id)) {
      const s = statsOf(c)
      size += s.size
      if (order.get(s.newest)! > order.get(newest)!) newest = s.newest
    }
    const out = { size, newest }
    stats.set(id, out)
    return out
  }

  const items = new Map<string, Item>()
  const edges: LayoutEdge[] = []
  const groups: Group[] = []
  const keyOf = (id: string) => items.get(id)!.key

  // Tronco y camino de rehacer.
  const line = [...trunk, ...redo]
  line.forEach((id, i) => {
    const dimmed = i >= trunk.length
    items.set(id, { id, kind: 'node', lane: 0, level: 0, key: order.get(id)!, ...(dimmed ? { dimmed } : {}), ...archivedFlag(byId.get(id)!) })
    if (i > 0) edges.push({ from: line[i - 1]!, to: id, kind: dimmed ? 'redo' : 'trunk' })
  })

  const hasCut = visible.some((n) => n.parentPruned)
  if (hasCut) {
    items.set(CUT_ID, { id: CUT_ID, kind: 'cut', lane: 0, level: 0, key: -1 })
    if (byId.get(trunk[0]!)!.parentPruned) edges.push({ from: CUT_ID, to: trunk[0]!, kind: 'cut' })
  }

  /** Brotes por origen, para ordenarlos entre sí (el más nuevo más arriba). */
  const budsByOrigin = new Map<string, string[]>()

  const fork = (child: string, origin: string, level: number) => {
    if (expanded.has(child)) {
      const ids = [child]
      for (let cur = child; ; ) {
        const next = childrenOf(cur).reduce<string | null>((best, c) => (best === null || order.get(statsOf(c).newest)! > order.get(statsOf(best).newest)! ? c : best), null)
        if (!next) break
        ids.push(next)
        cur = next
      }
      ids.forEach((id, i) => {
        items.set(id, { id, kind: 'node', lane: -1, level, key: order.get(id)!, ...(i === 0 ? { origin } : {}), ...archivedFlag(byId.get(id)!) })
        edges.push({ from: i === 0 ? origin : ids[i - 1]!, to: id, kind: 'branch' })
      })
      groups.push({ origin, ids, level })
      forksAlong(ids, level)
    } else {
      const s = statsOf(child)
      items.set(child, { id: child, kind: 'bud', lane: -1, level, key: 0, origin, hiddenCount: s.size, newest: s.newest, ...archivedFlag(byId.get(child)!) })
      edges.push({ from: origin, to: child, kind: 'bud' })
      groups.push({ origin, ids: [child], level })
      budsByOrigin.set(origin, [...(budsByOrigin.get(origin) ?? []), child])
    }
  }
  /** Las bifurcaciones de cada nodo de una línea ya dibujada. */
  const forksAlong = (ids: string[], level: number) => {
    ids.forEach((id, i) => {
      for (const c of childrenOf(id)) if (c !== ids[i + 1]) fork(c, id, level + 1)
    })
  }

  forksAlong(line, 0)
  for (const r of roots) {
    if (r === trunk[0]) continue
    // Sin padre: si lo perdió en la poda cuelga del corte; si es otra raíz, sale de la del tronco.
    fork(r, byId.get(r)!.parentPruned && hasCut ? CUT_ID : trunk[0]!, 1)
  }

  // Brotes: justo encima de su origen, los de un mismo origen en orden de creación.
  for (const [origin, buds] of budsByOrigin) {
    buds.sort((a, b) => order.get(a)! - order.get(b)!)
    buds.forEach((id, i) => (items.get(id)!.key = keyOf(origin) + 0.5 + i / (buds.length + 1) / 2))
  }

  const sorted = [...items.values()].sort((a, b) => b.key - a.key)
  const rowOf = new Map(sorted.map((it, i) => [it.id, i]))

  // Carriles: primero en encajar a la derecha del origen, sin pisar filas de otra rama en ese carril.
  const occupied: [number, number][][] = [[[0, Number.MAX_SAFE_INTEGER]]]
  groups.sort((a, b) => a.level - b.level || rowOf.get(b.origin)! - rowOf.get(a.origin)!)
  // Las ramas más profundas necesitan el carril de su origen: se ubican por nivel.
  for (const g of groups) {
    const rows = [rowOf.get(g.origin)!, ...g.ids.map((id) => rowOf.get(id)!)]
    const lo = Math.min(...rows)
    const hi = Math.max(...rows)
    let lane = items.get(g.origin)!.lane + 1
    while ((occupied[lane] ?? []).some(([a, b]) => a <= hi && lo <= b)) lane++
    ;(occupied[lane] ??= []).push([lo, hi])
    for (const id of g.ids) items.get(id)!.lane = lane
  }

  const rows: LayoutRow[] = sorted.map(({ key: _key, ...it }, row) => ({ ...it, row }))
  return { rows, edges, lanes: Math.max(...rows.map((r) => r.lane)) + 1 }
}

const archivedFlag = (n: LayoutNode) => (n.archived ? { archived: true } : {})

/**
 * Qué archivaría «Archivar rama» sobre `id`, igual que el servidor: cada punta viva de su subárbol,
 * subiendo mientras la versión no tenga otros hijos vivos y no sea el borrador. `ids` en orden de
 * creación y `branches` = puntas. null si no se puede: el subárbol lleva al borrador o lo archivado
 * tocaría el camino de rehacer.
 */
export function archivePlan(nodes: LayoutNode[], id: string, draftId: string | null, redoPath: string[]): { ids: string[]; branches: number } | null {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  if (!byId.has(id)) return null
  const kids = new Map<string, string[]>()
  const live = new Map<string, number>()
  for (const n of nodes) {
    if (!n.parentId) continue
    kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id])
    if (!n.archived) live.set(n.parentId, (live.get(n.parentId) ?? 0) + 1)
  }
  const subtree: string[] = []
  for (const stack = [id]; stack.length > 0; ) {
    const cur = stack.pop()!
    subtree.push(cur)
    stack.push(...(kids.get(cur) ?? []))
  }
  if (draftId && subtree.includes(draftId)) return null
  const tips = subtree.filter((n) => !byId.get(n)!.archived && (live.get(n) ?? 0) === 0)
  const gone = new Set<string>()
  for (const tip of tips) {
    for (let cur = byId.get(tip); cur && cur.id !== draftId && (live.get(cur.id) ?? 0) === 0 && !gone.has(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
      gone.add(cur.id)
      if (cur.parentId && !cur.archived) live.set(cur.parentId, (live.get(cur.parentId) ?? 0) - 1)
    }
  }
  if (redoPath.some((r) => gone.has(r))) return null
  return { ids: nodes.filter((n) => gone.has(n.id)).map((n) => n.id), branches: tips.length }
}

/**
 * Ramas vivas que se pueden archivar (para elegir una al llegar al máximo): cada punta viva que no
 * es el borrador ni lo deshecho, con cuántas versiones archivaría. La más nueva primero.
 */
export function liveBranches(nodes: LayoutNode[], draftId: string | null, redoPath: string[] = []): { tipId: string; size: number }[] {
  const live = new Set<string>()
  for (const n of nodes) if (!n.archived && n.parentId) live.add(n.parentId)
  const out: { tipId: string; size: number }[] = []
  for (const n of [...nodes].reverse()) {
    if (n.archived || n.id === draftId || live.has(n.id)) continue
    const plan = archivePlan(nodes, n.id, draftId, redoPath)
    if (plan) out.push({ tipId: n.id, size: plan.ids.length })
  }
  return out
}
