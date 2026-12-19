import { useEffect, useId, useState } from 'react'
import { api } from '../api'
import { useLocale, useT } from '../i18n'
import { Button } from '../ui/Button'
import { ArchiveDialog } from './dialogs'
import { archivePlan } from './layout'
import { NodeStamps, ScaledFrame } from './NodeCard'
import { ago, shortId, type UseVersions, type VersionDetail } from './useVersions'

/** Detalle de una versión (`GET /api/versions/:id`), recargado si cambia `reload`. */
export function useVersionDetail(id: string | null, reload: unknown): VersionDetail | null {
  const [detail, setDetail] = useState<VersionDetail | null>(null)
  useEffect(() => {
    if (!id) return
    let live = true
    api<VersionDetail>(`/api/versions/${encodeURIComponent(id)}`)
      .then((d) => live && setDetail(d))
      .catch(() => live && setDetail(null))
    return () => {
      live = false
    }
  }, [id, reload])
  return detail && detail.id === id ? detail : null
}

/** Selector de página compartido por la vista grande y la comparación. */
export function PageSelect({ pages, value, onChange }: { pages: string[]; value: string; onChange: (p: string) => void }) {
  const t = useT()
  const id = useId()
  return (
    <label className="ticket-field" htmlFor={id}>
      <span className="ticket-label">{t('preview.page')}</span>
      <select id={id} className="ticket-select" value={value} onChange={(e) => onChange(e.target.value)} disabled={pages.length < 2}>
        {(pages.length > 0 ? pages : ['/']).map((p) => (
          <option key={p} value={p}>
            {decodeURIComponent(p)}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * Panel de la versión elegida: vista grande con selector de página y las acciones (ir aquí,
 * publicar, fijar, comparar, archivar rama).
 */
export function NodePanel({
  id,
  versions,
  running,
  onPublish,
  onCompare,
  onClose,
}: {
  id: string
  versions: UseVersions
  running: boolean
  onPublish: (id: string) => void
  onCompare: (id: string) => void
  onClose: () => void
}) {
  const t = useT()
  const [locale] = useLocale()
  const titleId = useId()
  const { tree } = versions
  const node = versions.byId.get(id) ?? null
  const detail = useVersionDetail(id, node)
  const [page, setPage] = useState('/')
  const [confirmArchive, setConfirmArchive] = useState(false)
  if (!node || !tree) return null
  const pages = detail?.pages ?? []
  const current = pages.includes(page) ? page : (pages[0] ?? '/')
  const isDraft = id === tree.draftId
  const isPublished = id === tree.publishedId
  // Lo que archivaría «Archivar rama»; null en el tronco, en lo deshecho (rehacer) o si ya está archivada.
  const plan = node.archived ? null : archivePlan(tree.nodes, id, tree.draftId, tree.redoPath)

  return (
    <section className="vpanel" aria-labelledby={titleId}>
      <div className="vpanel-head">
        <h2 id={titleId} className="vpanel-kicker" tabIndex={-1}>
          {t('versions.panel.title', { id: shortId(id) })}
        </h2>
        <span className="slug-spacer" />
        <Button variant="quiet" size="sm" onClick={onClose}>
          <span className="wide-only">{t('versions.close')}</span>
          <span className="narrow-only">{t('versions.backToTree')}</span>
        </Button>
      </div>
      <div className="vpanel-meta">
        <div className="vcard-head">
          <NodeStamps node={node} draftId={tree.draftId} publishedId={tree.publishedId} />
        </div>
        <p className="vpanel-summary">{node.summary}</p>
        <p className="meta">
          {new Date(node.createdAt).toLocaleString(locale)} ({ago(node.createdAt, locale)}) · {t(node.fileCount === 1 ? 'versions.files.one' : 'versions.files.other', { n: node.fileCount })} ·{' '}
          {t('versions.forkDepth', { n: node.forkDepth, max: tree.limits.maxForkDepth })}
        </p>
      </div>
      <div className="vpanel-actions">
        <Button size="sm" onClick={() => void versions.goto(id)} disabled={isDraft || node.archived || running} title={node.archived ? t('versions.error.archived') : undefined}>
          {t('versions.goto')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => onPublish(id)} disabled={isPublished || node.hasErrors || running}>
          {t('versions.publish')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => void versions.pin(id, !node.pinned)}>
          {node.pinned ? t('versions.unpin') : t('versions.pin')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => onCompare(id)}>
          {t('versions.compare')}
        </Button>
        {plan ? (
          <Button
            size="sm"
            variant="quiet"
            disabled={running}
            onClick={() => {
              versions.dismissError()
              setConfirmArchive(true)
            }}
          >
            {t('versions.archive')}
          </Button>
        ) : null}
      </div>
      {isPublished ? <p className="meta vpanel-note">{t('versions.publish.already')}</p> : null}
      {detail && detail.errors.length > 0 ? (
        <div className="notice vpanel-errors" data-tone="error" role="alert">
          <span className="notice-mark">{t('versions.mark.errors')}</span>
          <div>
            <p>{t('preview.errors')}</p>
            <ul className="msg-node-errors">
              {detail.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      <div className="vpanel-bar">
        <PageSelect pages={pages} value={current} onChange={setPage} />
      </div>
      <div className="vpanel-preview">
        <ScaledFrame key={id} nodeId={id} page={current} title={t('versions.frame', { id: shortId(id) })} interactive />
      </div>
      {detail ? (
        <details className="vpanel-files">
          <summary className="caps">{t('versions.files.list', { n: detail.files.length })}</summary>
          <ul>
            {detail.files.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <ArchiveDialog
        plan={confirmArchive && plan ? { id, ...plan } : null}
        summary={node.summary}
        error={confirmArchive ? versions.error : null}
        onClose={() => {
          setConfirmArchive(false)
          versions.dismissError()
        }}
        onConfirm={async () => {
          if (await versions.archive(id)) setConfirmArchive(false)
        }}
      />
    </section>
  )
}
