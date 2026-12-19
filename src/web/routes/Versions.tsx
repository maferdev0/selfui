import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { NARROW, useMedia } from '../ui/breakpoints'
import { Compare } from '../versions/Compare'
import { PruneDialog } from '../versions/dialogs'
import { layoutTree } from '../versions/layout'
import { NodePanel } from '../versions/Panel'
import { Tree } from '../versions/Tree'
import { shortId, type UseVersions } from '../versions/useVersions'

const EXPANDED_KEY = 'selfui.versions.expanded'
const ARCHIVED_KEY = 'selfui.versions.showArchived'

/** Ramas desplegadas (por su primer nodo), recordadas en este navegador. */
function useExpanded(): [Set<string>, (id: string) => void] {
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '[]') as unknown
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
    } catch {
      return new Set()
    }
  })
  const toggle = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      try {
        localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]))
      } catch {
        // sin almacenamiento: vale para esta pestaña
      }
      return next
    })
  }, [])
  return [expanded, toggle]
}

function useShowArchived(): [boolean, (v: boolean) => void] {
  const [show, setShow] = useState(() => {
    try {
      return localStorage.getItem(ARCHIVED_KEY) === '1'
    } catch {
      return false
    }
  })
  const set = useCallback((v: boolean) => {
    setShow(v)
    try {
      localStorage.setItem(ARCHIVED_KEY, v ? '1' : '0')
    } catch {
      // idem
    }
  }, [])
  return [show, set]
}

/**
 * Pantalla de versiones: el árbol cronológico (tronco, ramas desplegadas y brotes) a la izquierda
 * y, a la derecha, la versión elegida en grande o la comparación de dos.
 */
export function Versions({
  versions,
  running,
  onPublish,
  initialSelected = null,
}: {
  versions: UseVersions
  running: boolean
  onPublish: (id: string) => void
  /** Versión abierta al entrar (el aviso de errores del borrador lleva a la suya). */
  initialSelected?: string | null
}) {
  const t = useT()
  const { tree, byId } = versions
  const [expanded, toggle] = useExpanded()
  const [showArchived, setShowArchived] = useShowArchived()
  const [selected, setSelected] = useState<string | null>(initialSelected)
  const [compareFrom, setCompareFrom] = useState<string | null>(null)
  const [compare, setCompare] = useState<[string, string] | null>(null)
  const [prunePreview, setPrunePreview] = useState<{ depth: number; count: number } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const side = useRef<HTMLDivElement>(null)
  // Angosto: el árbol o la versión elegida, uno por vez. Al elegir, el foco va al panel; al cerrarlo, vuelve a la fila.
  const narrow = useMedia(NARROW)
  const [focusSide, setFocusSide] = useState(initialSelected && narrow ? 1 : 0)
  useEffect(() => {
    if (focusSide > 0) side.current?.querySelector<HTMLElement>('h2')?.focus()
  }, [focusSide])
  const backToTree = () => {
    if (narrow) requestAnimationFrame(() => scroller.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus())
  }

  const layout = useMemo(
    () => (tree ? layoutTree(tree.nodes, tree.mainLine, expanded, { redoPath: tree.redoPath, showArchived }) : { rows: [], edges: [], lanes: 0 }),
    [tree, expanded, showArchived],
  )

  // Lo elegido que desaparece (poda, archivado oculto) deja de estar elegido.
  useEffect(() => {
    if (selected && tree && !byId.has(selected)) setSelected(null)
  }, [selected, tree, byId])

  // Al entrar, el borrador a la vista.
  const scrolled = useRef(false)
  useEffect(() => {
    if (scrolled.current || !tree?.draftId) return
    scrolled.current = true
    scroller.current?.querySelector('[data-draft]')?.scrollIntoView({ block: 'center' })
  }, [tree])

  const select = (id: string) => {
    if (narrow) setFocusSide((n) => n + 1)
    if (compareFrom && id !== compareFrom) {
      setCompare([compareFrom, id])
      setCompareFrom(null)
      setSelected(id)
      return
    }
    setCompare(null)
    setSelected(id)
  }

  const askPrune = async () => {
    const p = await versions.prunePreview()
    if (p) setPrunePreview(p)
  }

  if (!tree) {
    return (
      <p className="meta p-6" role="status">
        {t('app.loading')}
      </p>
    )
  }
  // Ramas vivas = puntas no archivadas, como las cuenta el servidor para el máximo.
  const live = tree.nodes.filter((n) => !n.archived && !tree.nodes.some((c) => c.parentId === n.id && !c.archived)).length
  const archivedCount = tree.nodes.filter((n) => n.archived).length

  return (
    <div className="versions-screen" data-mode={compareFrom ? 'pick' : compare ? 'compare' : selected ? 'panel' : 'tree'}>
      <div className="ticket">
        <span className="ticket-label">{t('nav.versions')}</span>
        <span className="meta">
          {t(tree.nodes.length === 1 ? 'versions.count.one' : 'versions.count.other', { n: tree.nodes.length })} · {t('versions.liveBranches', { n: live, max: tree.limits.maxBranches })} · {t('versions.historyDepth', { n: tree.limits.historyDepth })}
        </span>
        <span className="slug-spacer" />
        <label className="ticket-toggle">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          {t('versions.showArchived', { n: archivedCount })}
        </label>
        <Button variant="quiet" onClick={() => void askPrune()} disabled={running}>
          {t('versions.prune.title')}
        </Button>
      </div>
      <div className="versions-desk">
        <div ref={scroller} className="versions-tree-col">
          {compareFrom ? (
            <div className="vpick" role="status">
              <span>{t('versions.compare.pick', { id: shortId(compareFrom) })}</span>
              <Button variant="quiet" size="sm" onClick={() => setCompareFrom(null)}>
                {t('versions.cancel')}
              </Button>
            </div>
          ) : null}
          {layout.rows.length === 0 ? (
            <p className="lead p-6">{t('versions.empty')}</p>
          ) : (
            <Tree layout={layout} byId={byId} draftId={tree.draftId} publishedId={tree.publishedId} selectedId={compare ? null : selected} scrollRoot={scroller} onSelect={select} onToggle={toggle} />
          )}
        </div>
        <div ref={side} className="versions-side">
          {compare ? (
            <Compare
              a={compare[0]}
              b={compare[1]}
              versions={versions}
              onClose={() => {
                // Vuelve la ficha de la versión elegida: el foco, a su título (si no, se pierde en el body).
                setCompare(null)
                setFocusSide((n) => n + 1)
              }}
            />
          ) : selected ? (
            <NodePanel
              key={selected}
              id={selected}
              versions={versions}
              running={running}
              onPublish={onPublish}
              onCompare={(id) => {
                setCompareFrom(id)
                setCompare(null)
                backToTree()
              }}
              onClose={() => {
                setSelected(null)
                backToTree()
              }}
            />
          ) : (
            <div className="pane-sheet">
              <p className="kicker">{t('nav.versions')}</p>
              <p className="lead">{t('versions.hint')}</p>
              <ul className="vlegend">
                <li>{t('versions.legend.trunk')}</li>
                <li>{t('versions.legend.bud')}</li>
                <li>{t('versions.legend.keys')}</li>
              </ul>
            </div>
          )}
        </div>
      </div>
      <PruneDialog
        preview={prunePreview}
        onClose={() => setPrunePreview(null)}
        onConfirm={async () => {
          if (await versions.prune()) setPrunePreview(null)
        }}
      />
    </div>
  )
}
