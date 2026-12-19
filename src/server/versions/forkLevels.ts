/** Lo que hace falta de cada nodo para medir niveles de bifurcación. */
export interface LevelNode {
  id: string
  parentId: string | null
  archived: boolean
}

/**
 * Nivel de bifurcación de cada nodo, medido contra la línea principal actual (raíz → borrador,
 * seguida del camino de rehacer): 0 en esa línea, 1 en una rama que sale de ella, 2 en una rama de
 * esa rama… Es la misma regla con la que `layoutTree` (src/web/versions/layout.ts) dibuja el árbol:
 * una rama sigue al hijo con la versión más nueva de su subárbol y cada otro hijo abre un nivel
 * más; otra raíz cuelga del tronco en el nivel 1.
 *
 * `nodes` en orden de creación. Sin `includeArchived` las ramas archivadas no existen (no reciben
 * nivel ni desvían la línea de una rama viva); los nodos de la línea principal cuentan siempre.
 */
export function forkLevels(nodes: LevelNode[], mainLine: string[], redoPath: string[], includeArchived = false): Map<string, number> {
  const levels = new Map<string, number>()
  const order = new Map(nodes.map((n, i) => [n.id, i]))
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const trunk = mainLine.filter((id) => byId.has(id))
  if (trunk.length === 0) return levels
  const line = [...trunk]
  for (const id of redoPath) {
    if (byId.get(id)?.parentId !== line.at(-1)) break
    line.push(id)
  }
  const onLine = new Set(line)
  const visible = nodes.filter((n) => onLine.has(n.id) || includeArchived || !n.archived)
  const shown = new Set(visible.map((n) => n.id))

  const kids = new Map<string, string[]>()
  const roots: string[] = []
  for (const n of visible) {
    if (n.parentId && shown.has(n.parentId)) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id])
    else roots.push(n.id)
  }
  const childrenOf = (id: string) => kids.get(id) ?? []

  // Versión más nueva de cada subárbol: un hijo siempre es posterior a su padre, así que alcanza
  // con recorrer de lo más nuevo a lo más viejo.
  const newest = new Map<string, number>()
  for (const n of [...visible].reverse()) {
    let best = order.get(n.id)!
    for (const c of childrenOf(n.id)) best = Math.max(best, newest.get(c)!)
    newest.set(n.id, best)
  }

  // Líneas pendientes: [nodos de la línea, nivel]. Cada hijo fuera de la línea abre otra, un nivel más.
  const pending: [string[], number][] = [[line, 0]]
  for (const r of roots) if (r !== trunk[0]) pending.push([follow(r), 1])
  function follow(start: string): string[] {
    const ids = [start]
    for (let cur = start; ; ) {
      const next = childrenOf(cur).reduce<string | null>((b, c) => (b === null || newest.get(c)! > newest.get(b)! ? c : b), null)
      if (!next) return ids
      ids.push(next)
      cur = next
    }
  }
  while (pending.length > 0) {
    const [ids, level] = pending.pop()!
    ids.forEach((id, i) => {
      levels.set(id, level)
      for (const c of childrenOf(id)) if (c !== ids[i + 1]) pending.push([follow(c), level + 1])
    })
  }
  return levels
}
