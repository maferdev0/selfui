import { useEffect, useRef, useState } from 'react'
import { useLocale, useT } from '../i18n'
import { Stamp } from '../ui/Stamp'
import { PREVIEW_FRAME, usePreviewToken } from '../chat/PreviewPane'
import type { LayoutRow } from './layout'
import { ago, shortId, type VersionNode } from './useVersions'

/** Ancho al que se dibuja el sitio antes de reducirlo (como un escritorio). */
const RENDER_WIDTH = 1280

/**
 * Una versión en su iframe aislado (token propio, `sandbox`), dibujada a 1280 px de ancho y
 * reducida para llenar su caja. `interactive`: se puede usar (vista grande); si no, es una imagen.
 */
export function ScaledFrame({ nodeId, page = '/', title, interactive = false }: { nodeId: string; page?: string; title: string; interactive?: boolean }) {
  const token = usePreviewToken('node', nodeId)
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const scale = size.w > 0 ? size.w / RENDER_WIDTH : 0
  return (
    <div ref={box} className="vframe" data-interactive={interactive || undefined}>
      {token && scale > 0 ? (
        <iframe
          src={`/preview/${token}/${encodeURIComponent(nodeId)}${page === '/' ? '/' : page}`}
          title={title}
          tabIndex={interactive ? 0 : -1}
          style={{ width: RENDER_WIDTH, height: size.h / scale, transform: `scale(${scale})` }}
          {...PREVIEW_FRAME}
        />
      ) : null}
    </div>
  )
}

/** Miniatura de la fila: el iframe solo mientras la fila está cerca de la vista (`live`). */
function Thumb({ node, live }: { node: VersionNode; live: boolean }) {
  const t = useT()
  return (
    <div className="vthumb" data-empty={!live || undefined}>
      {live ? <ScaledFrame nodeId={node.id} title={t('versions.thumb', { id: shortId(node.id) })} /> : <span className="vthumb-id">{shortId(node.id)}</span>}
    </div>
  )
}

/** Sellos de estado de una versión: siempre con texto (el color nunca va solo). */
export function NodeStamps({ node, draftId, publishedId }: { node: VersionNode; draftId: string | null; publishedId: string | null }) {
  const t = useT()
  return (
    <>
      {node.id === draftId ? <Stamp tone="draft">{t('versions.mark.draft')}</Stamp> : null}
      {node.id === publishedId ? <Stamp tone="published">{t('versions.mark.published')}</Stamp> : null}
      {node.pinned ? <Stamp tone="ok">{t('versions.mark.pinned')}</Stamp> : null}
      {node.hasErrors ? <Stamp tone="error">{t('versions.mark.errors')}</Stamp> : null}
      {node.archived ? <Stamp tone="muted">{t('versions.mark.archived')}</Stamp> : null}
    </>
  )
}

/** Contenido de una fila de versión: miniatura, id y sellos, resumen, hora y archivos. */
export function NodeRow({
  node,
  row,
  draftId,
  publishedId,
  live,
  onFold,
}: {
  node: VersionNode
  row: LayoutRow
  draftId: string | null
  publishedId: string | null
  live: boolean
  /** Primer nodo de una rama desplegada: la vuelve a plegar. */
  onFold: (() => void) | null
}) {
  const t = useT()
  const [locale] = useLocale()
  return (
    <div className="vcard">
      <Thumb node={node} live={live} />
      <div className="vcard-text">
        <div className="vcard-head">
          <span className="vcard-id">{shortId(node.id)}</span>
          <NodeStamps node={node} draftId={draftId} publishedId={publishedId} />
          {row.dimmed ? <span className="vcard-undone">{t('versions.undone')}</span> : null}
        </div>
        <p className="vcard-summary">{node.summary}</p>
        <p className="meta">
          <time dateTime={new Date(node.createdAt).toISOString()} title={new Date(node.createdAt).toLocaleString(locale)}>
            {ago(node.createdAt, locale)}
          </time>{' '}
          · {t(node.fileCount === 1 ? 'versions.files.one' : 'versions.files.other', { n: node.fileCount })}
          {row.level > 0 ? ` · ${t('versions.level', { n: row.level })}` : ''}
        </p>
      </div>
      {onFold ? (
        <button
          type="button"
          className="vfold"
          tabIndex={-1}
          title={t('versions.fold')}
          onClick={(e) => {
            e.stopPropagation()
            onFold()
          }}
        >
          <span aria-hidden="true">−</span> <span className="vfold-label">{t('versions.fold')}</span>
        </button>
      ) : null}
    </div>
  )
}

/** Brote: una rama plegada con cuántas versiones esconde y la más nueva. */
export function BudRow({ row, newest }: { row: LayoutRow; newest: VersionNode | null }) {
  const t = useT()
  const [locale] = useLocale()
  const n = row.hiddenCount ?? 0
  return (
    <div className="vbud">
      <span className="vbud-label">
        {t('versions.bud')} · {t(n === 1 ? 'versions.count.one' : 'versions.count.other', { n })}
        {row.archived ? ` · ${t('versions.mark.archived')}` : ''}
      </span>
      {newest ? (
        <span className="vbud-newest">
          <span className="vbud-summary">{newest.summary}</span>
          <span className="meta"> · {ago(newest.createdAt, locale)}</span>
        </span>
      ) : null}
      <span className="vbud-open" aria-hidden="true">
        {t('versions.unfold')} ↗
      </span>
    </div>
  )
}

/** Fila de corte: lo anterior se compactó. */
export function CutRow() {
  const t = useT()
  return (
    <div className="vcut">
      <span aria-hidden="true">✂</span> {t('versions.cut')}
    </div>
  )
}
