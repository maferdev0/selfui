import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useT } from '../i18n'
import { CUT_ID, type Layout, type LayoutEdge, type LayoutRow } from './layout'
import { BudRow, CutRow, NodeRow } from './NodeCard'
import { shortId, type VersionNode } from './useVersions'

/** Geometría del dibujo, en px. */
const LANE_W = 28
const PAD = 22
const ROW_H: Record<LayoutRow['kind'], number> = { node: 96, bud: 56, cut: 44 }
/** Miniaturas montadas a la vez, como mucho. */
export const MAX_LIVE_THUMBS = 8

const laneX = (lane: number) => PAD + lane * LANE_W

/**
 * El árbol: un SVG con el tronco, las ramas y las marcas, y encima una fila por elemento
 * (`role="tree"` plano con `aria-level`). Flechas arriba/abajo recorren la línea, izquierda y
 * derecha saltan entre una rama y su origen, Enter elige (en un brote, lo despliega) y `-` pliega la
 * rama que arranca en la fila.
 */
export function Tree({
  layout,
  byId,
  draftId,
  publishedId,
  selectedId,
  scrollRoot,
  onSelect,
  onToggle,
}: {
  layout: Layout
  byId: Map<string, VersionNode>
  draftId: string | null
  publishedId: string | null
  selectedId: string | null
  scrollRoot: RefObject<HTMLElement | null>
  onSelect: (id: string) => void
  onToggle: (id: string) => void
}) {
  const t = useT()
  const { rows, edges, lanes } = layout
  const graphW = PAD * 2 + Math.max(0, lanes - 1) * LANE_W

  const geo = useMemo(() => {
    const top = new Map<string, number>()
    const mid = new Map<string, number>()
    let y = 0
    for (const r of rows) {
      top.set(r.id, y)
      mid.set(r.id, y + ROW_H[r.kind] / 2)
      y += ROW_H[r.kind]
    }
    return { top, mid, height: y, byId: new Map(rows.map((r) => [r.id, r])) }
  }, [rows])

  // Filas nuevas (recién desplegadas): entran con una animación corta.
  const seen = useRef<Set<string> | null>(null)
  const fresh = useMemo(() => {
    const prev = seen.current
    return new Set(prev ? rows.filter((r) => !prev.has(r.id)).map((r) => r.id) : [])
  }, [rows])
  useEffect(() => {
    seen.current = new Set(rows.map((r) => r.id))
  }, [rows])

  const live = useLiveThumbs(rows, scrollRoot)

  // Foco itinerante: una sola fila con tabIndex 0 (la elegida, si no el borrador).
  const [focusId, setFocusId] = useState<string | null>(null)
  const current = focusId && geo.byId.has(focusId) ? focusId : selectedId && geo.byId.has(selectedId) ? selectedId : draftId && geo.byId.has(draftId) ? draftId : (rows[0]?.id ?? null)
  const refs = useRef(new Map<string, HTMLLIElement>())
  const focus = (id: string | null | undefined) => {
    if (!id) return
    setFocusId(id)
    refs.current.get(id)?.focus()
  }

  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const cur = current ? geo.byId.get(current) : undefined
    if (!cur) return
    const lane = (id: string) => geo.byId.get(id)?.lane
    const along = (dir: 'up' | 'down') => {
      // Por la línea (arista en el mismo carril); si no hay, la fila más cercana del carril.
      const edge = dir === 'up' ? edges.find((x) => x.from === cur.id && lane(x.to) === cur.lane) : edges.find((x) => x.to === cur.id && lane(x.from) === cur.lane)
      if (edge) return dir === 'up' ? edge.to : edge.from
      const same = rows.filter((r) => r.lane === cur.lane && (dir === 'up' ? r.row < cur.row : r.row > cur.row))
      return (dir === 'up' ? same.at(-1) : same[0])?.id
    }
    switch (e.key) {
      case 'ArrowUp':
        focus(along('up'))
        break
      case 'ArrowDown':
        focus(along('down'))
        break
      case 'ArrowRight': {
        // A la bifurcación más cercana que sale de esta fila.
        const forks = edges.filter((x) => x.from === cur.id && lane(x.to) !== cur.lane).map((x) => geo.byId.get(x.to)!)
        forks.sort((a, b) => b.row - a.row)
        focus(forks[0]?.id)
        break
      }
      case 'ArrowLeft':
        focus(cur.origin ?? rows.find((r) => r.lane === cur.lane - 1 && r.row >= cur.row)?.id)
        break
      case 'Home':
        focus(rows[0]?.id)
        break
      case 'End':
        focus(rows.at(-1)?.id)
        break
      case '-':
        // Pliega la rama desplegada que arranca en esta fila.
        if (cur.kind === 'node' && cur.origin !== undefined) onToggle(cur.id)
        else return
        break
      case 'Enter':
      case ' ':
        if (cur.kind === 'bud') onToggle(cur.id)
        else if (cur.kind === 'node') onSelect(cur.id)
        break
      default:
        return
    }
    e.preventDefault()
  }

  const label = (r: LayoutRow): string => {
    if (r.kind === 'cut') return t('versions.cut')
    if (r.kind === 'bud') {
      const n = r.hiddenCount ?? 0
      return `${t('versions.bud')}: ${t(n === 1 ? 'versions.count.one' : 'versions.count.other', { n })} · ${byId.get(r.newest ?? '')?.summary ?? ''}`
    }
    const node = byId.get(r.id)
    const marks = [
      r.id === draftId ? t('versions.mark.draft') : null,
      r.id === publishedId ? t('versions.mark.published') : null,
      node?.pinned ? t('versions.mark.pinned') : null,
      node?.hasErrors ? t('versions.mark.errors') : null,
      r.dimmed ? t('versions.undone') : null,
    ].filter(Boolean)
    return [node?.summary ?? '', ...marks, shortId(r.id)].join(' · ')
  }

  return (
    <div className="vtree" style={{ ['--graph-w' as string]: `${graphW}px` }}>
      <svg className="vtree-graph" width={graphW} height={geo.height} aria-hidden="true" focusable="false">
        {edges.map((e) => (
          <Edge key={`${e.from}>${e.to}`} edge={e} geo={geo} fresh={fresh.has(e.to)} />
        ))}
        {rows.map((r) => (
          <Mark key={r.id} row={r} y={geo.mid.get(r.id)!} graphW={graphW} node={byId.get(r.id)} draftId={draftId} publishedId={publishedId} selected={r.id === selectedId} />
        ))}
      </svg>
      <ul role="tree" aria-label={t('versions.tree.label')} className="vtree-rows" onKeyDown={onKey}>
        {rows.map((r) => {
          const node = r.kind === 'node' ? byId.get(r.id) : undefined
          const branchStart = r.kind === 'node' && r.origin !== undefined
          return (
            <li
              key={r.id}
              ref={(el) => {
                if (el) refs.current.set(r.id, el)
                else refs.current.delete(r.id)
              }}
              role="treeitem"
              aria-level={r.level + 1}
              aria-label={label(r)}
              aria-selected={r.kind === 'node' ? r.id === selectedId : undefined}
              aria-expanded={r.kind === 'bud' ? false : branchStart ? true : undefined}
              aria-disabled={r.kind === 'cut' || undefined}
              tabIndex={r.id === current ? 0 : -1}
              className="vrow"
              data-kind={r.kind}
              data-lane={r.lane}
              data-row={r.row}
              data-dimmed={r.dimmed || undefined}
              data-draft={r.id === draftId || undefined}
              data-fresh={fresh.has(r.id) || undefined}
              style={{ height: ROW_H[r.kind] }}
              onFocus={() => setFocusId(r.id)}
              onClick={() => {
                setFocusId(r.id)
                if (r.kind === 'bud') onToggle(r.id)
                else if (r.kind === 'node') onSelect(r.id)
              }}
            >
              {r.kind === 'node' && node ? <NodeRow node={node} row={r} draftId={draftId} publishedId={publishedId} live={live.has(r.id)} onFold={branchStart ? () => onToggle(r.id) : null} /> : null}
              {r.kind === 'bud' ? <BudRow row={r} newest={byId.get(r.newest ?? '') ?? null} /> : null}
              {r.kind === 'cut' ? <CutRow /> : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

type Geo = { top: Map<string, number>; mid: Map<string, number>; byId: Map<string, LayoutRow> }

/** Tramo entre dos filas: recto en el mismo carril; si cambia de carril, sale del origen en codo. */
function Edge({ edge, geo, fresh }: { edge: LayoutEdge; geo: Geo; fresh: boolean }) {
  const from = geo.byId.get(edge.from)
  const to = geo.byId.get(edge.to)
  if (!from || !to) return null
  const x1 = laneX(from.lane)
  const y1 = geo.mid.get(from.id)!
  const x2 = laneX(to.lane)
  const y2 = geo.mid.get(to.id)!
  let d: string
  if (x1 === x2) d = `M${x1} ${y1}V${y2}`
  else {
    // Sale hacia la derecha a la altura del origen y dobla hacia arriba con una curva.
    const r = Math.min(14, Math.abs(y1 - y2) / 2, Math.abs(x2 - x1))
    d = `M${x1} ${y1}H${x2 - r}Q${x2} ${y1} ${x2} ${y1 - r}V${y2}`
  }
  return <path className="vedge" data-kind={edge.kind} data-fresh={fresh || undefined} d={d} pathLength={fresh ? 1 : undefined} />
}

/** Marca de cada fila: registro para versiones, brote para ramas plegadas, tijera para el corte. */
function Mark({
  row,
  y,
  graphW,
  node,
  draftId,
  publishedId,
  selected,
}: {
  row: LayoutRow
  y: number
  graphW: number
  node: VersionNode | undefined
  draftId: string | null
  publishedId: string | null
  selected: boolean
}) {
  const x = laneX(row.lane)
  if (row.kind === 'cut') {
    return (
      <g className="vmark-cut">
        <path d={`M4 ${y}H${graphW - 4}`} />
      </g>
    )
  }
  if (row.kind === 'bud') {
    return (
      <g className="vmark-bud">
        <circle cx={x} cy={y} r={6} />
        <path d={`M${x - 3} ${y}H${x + 3}M${x} ${y - 3}V${y + 3}`} />
      </g>
    )
  }
  const state = row.id === draftId ? 'draft' : row.id === publishedId ? 'published' : undefined
  return (
    <g className="vmark" data-state={state} data-published={row.id === publishedId || undefined} data-errors={node?.hasErrors || undefined} data-dimmed={row.dimmed || undefined} data-trunk={row.lane === 0 || undefined}>
      {selected ? <circle className="vmark-selected" cx={x} cy={y} r={11} /> : null}
      <path className="vmark-cross" d={`M${x - 9} ${y}H${x + 9}M${x} ${y - 9}V${y + 9}`} />
      <circle className="vmark-ring" cx={x} cy={y} r={5.5} />
    </g>
  )
}

/**
 * Qué miniaturas montar: las filas de versión que están en pantalla o cerca (IntersectionObserver
 * sobre el contenedor que se desplaza), como mucho `MAX_LIVE_THUMBS`, las de más arriba primero.
 * Las que se alejan se desmontan.
 */
function useLiveThumbs(rows: LayoutRow[], scrollRoot: RefObject<HTMLElement | null>): Set<string> {
  const [near, setNear] = useState<Set<string>>(new Set())
  // Id y tipo: un brote que se despliega conserva su id pero pasa a ser una fila con miniatura.
  const key = rows.map((r) => `${r.id}:${r.kind}`).join(',')
  useEffect(() => {
    const root = scrollRoot.current
    if (!root || typeof IntersectionObserver === 'undefined') return
    const visible = new Set<string>()
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.thumb
          if (!id) continue
          if (e.isIntersecting) visible.add(id)
          else visible.delete(id)
        }
        setNear(new Set(visible))
      },
      { root, rootMargin: '120px 0px' },
    )
    for (const el of root.querySelectorAll<HTMLElement>('.vrow[data-kind="node"]')) {
      const id = rows.find((r) => r.row === Number(el.dataset.row))?.id
      if (!id) continue
      el.dataset.thumb = id
      io.observe(el)
    }
    return () => io.disconnect()
    // `key` resume las filas: se vuelve a observar solo si cambian.
  }, [key, scrollRoot])
  return useMemo(() => {
    const order = new Map(rows.map((r) => [r.id, r.row]))
    return new Set([...near].filter((id) => order.has(id) && id !== CUT_ID).sort((a, b) => order.get(a)! - order.get(b)!).slice(0, MAX_LIVE_THUMBS))
  }, [near, rows])
}
