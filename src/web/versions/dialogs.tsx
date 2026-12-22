import { useEffect, useId, useState } from 'react'
import { useLocale, useT } from '../i18n'
import { Button } from '../ui/Button'
import { ConstructionChoice } from '../ui/ConstructionChoice'
import { Dialog } from '../ui/Dialog'
import { Stamp } from '../ui/Stamp'
import { liveBranches } from './layout'
import { ago, errorKey, shortId, type UseVersions, type VersionNode } from './useVersions'

/** El rechazo del servidor, dentro del diálogo (detrás quedaría tapado). */
function DialogError({ error }: { error: string | null }) {
  const t = useT()
  if (!error) return null
  return (
    <div className="notice" data-tone="error" role="alert">
      <span className="notice-mark">{t('problem.mark')}</span>
      <p>{t(`versions.error.${errorKey(error)}`, { code: error })}</p>
    </div>
  )
}

/** Una versión en una línea de diálogo: id, resumen y cuándo. */
function VersionLine({ node }: { node: VersionNode }) {
  const [locale] = useLocale()
  return (
    <span className="dialog-version">
      <span className="meta">{shortId(node.id)}</span>
      <span className="dialog-version-summary">{node.summary}</span>
      <span className="meta">{ago(node.createdAt, locale)}</span>
    </span>
  )
}

interface PublishDialogProps {
  node: VersionNode | null
  published: VersionNode | null
  /** «Sitio en construcción» está encendido ahora (puede llegar corregido con el diálogo abierto). */
  construction: boolean
  error: string | null
  onClose: () => void
  /** `construction`: cómo queda el modo al publicar. */
  onConfirm: (construction: boolean) => Promise<void>
}

/** Confirmación antes de publicar: qué se publica, qué reemplaza y si los visitantes van a verlo. */
export function PublishDialog({ node, published, construction, error, onClose, onConfirm }: PublishDialogProps) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  // Lo elegido acá; hasta que se toca, vale el modo guardado. Cancelar no cambia nada.
  const [choice, setChoice] = useState<boolean | null>(null)
  useEffect(() => setChoice(null), [node?.id])
  const mode = choice ?? construction
  return (
    <Dialog
      open={node !== null}
      title={t('versions.publish.title')}
      onClose={onClose}
      closeLabel={t('versions.close')}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('versions.cancel')}
          </Button>
          <Button
            busy={busy}
            disabled={!node || node.hasErrors}
            onClick={async () => {
              setBusy(true)
              await onConfirm(mode)
              setBusy(false)
            }}
          >
            {t('versions.publish.confirm')}
          </Button>
        </>
      }
    >
      {node ? (
        <div className="grid gap-3">
          {mode ? null : <p>{t('versions.publish.goesLive')}</p>}
          <p className="dialog-proof">
            <Stamp tone="published">{t('versions.mark.published')}</Stamp>
            <VersionLine node={node} />
          </p>
          {published && published.id !== node.id ? (
            <p className="meta">
              {t('versions.publish.replaces')} <VersionLine node={published} />
            </p>
          ) : !published ? (
            <p className="meta">{t('versions.publish.first')}</p>
          ) : null}
          <ConstructionChoice value={mode} onChange={setChoice} name="publish-construction" />
          <DialogError error={error} />
        </div>
      ) : null}
    </Dialog>
  )
}

/**
 * Al llegar al máximo de ramas vivas: elegir una rama para archivar (punta, edad, cuántas
 * versiones archiva) y, una vez archivada, reintentar lo que se cortó.
 */
export function BranchLimitDialog({ open, versions, onClose, onRetry }: { open: boolean; versions: UseVersions; onClose: () => void; onRetry: (() => Promise<void>) | null }) {
  const t = useT()
  const [locale] = useLocale()
  const name = useId()
  const [choice, setChoice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [archived, setArchived] = useState(false)
  const { tree, byId } = versions
  const branches = tree ? liveBranches(tree.nodes, tree.draftId, tree.redoPath) : []
  useEffect(() => {
    if (!open) return
    setArchived(false)
    setChoice(null)
  }, [open])
  const archive = async () => {
    if (!choice) return
    setBusy(true)
    const ok = await versions.archive(choice)
    setBusy(false)
    if (ok) {
      setArchived(true)
      setChoice(null)
    }
  }
  return (
    <Dialog
      open={open}
      title={t('versions.limit.title')}
      onClose={onClose}
      closeLabel={t('versions.close')}
      actions={
        archived ? (
          <>
            <Button variant="quiet" onClick={onClose}>
              {t('versions.close')}
            </Button>
            {onRetry ? <Button onClick={() => void onRetry()}>{t('problem.retry')}</Button> : null}
          </>
        ) : (
          <>
            <Button variant="quiet" onClick={onClose}>
              {t('versions.cancel')}
            </Button>
            <Button onClick={() => void archive()} disabled={!choice} busy={busy}>
              {t('versions.limit.archive')}
            </Button>
          </>
        )
      }
    >
      {archived ? (
        <p role="status">{onRetry ? t('versions.limit.doneRetry') : t('versions.limit.done')}</p>
      ) : (
        <fieldset className="grid gap-3">
          <legend className="mb-3">{t('versions.limit.lead', { max: tree?.limits.maxBranches ?? '' })}</legend>
          <div className="branch-list">
            {branches.map((b) => {
              const tip = byId.get(b.tipId)
              if (!tip) return null
              return (
                <label key={b.tipId} className="branch-option">
                  <input type="radio" name={name} value={b.tipId} checked={choice === b.tipId} onChange={() => setChoice(b.tipId)} />
                  <span className="branch-option-summary">{tip.summary}</span>
                  <span className="meta">
                    {shortId(tip.id)} · {ago(tip.createdAt, locale)} · {t(b.size === 1 ? 'versions.count.one' : 'versions.count.other', { n: b.size })}
                  </span>
                </label>
              )
            })}
            {branches.length === 0 ? <p className="meta">{t('versions.limit.none')}</p> : null}
          </div>
        </fieldset>
      )}
    </Dialog>
  )
}

/** Antes de podar: cuántas versiones se borran con la profundidad de los ajustes. */
export function PruneDialog({ preview, onClose, onConfirm }: { preview: { depth: number; count: number } | null; onClose: () => void; onConfirm: () => Promise<void> }) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open={preview !== null}
      title={t('versions.prune.title')}
      onClose={onClose}
      closeLabel={t('versions.close')}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('versions.cancel')}
          </Button>
          <Button
            busy={busy}
            disabled={!preview || preview.count === 0}
            onClick={async () => {
              setBusy(true)
              await onConfirm()
              setBusy(false)
            }}
          >
            {t('versions.prune.confirm', { n: preview?.count ?? 0 })}
          </Button>
        </>
      }
    >
      {preview ? (
        <div className="grid gap-3">
          <p>{preview.count === 0 ? t('versions.prune.none', { depth: preview.depth }) : t(preview.count === 1 ? 'versions.prune.lead.one' : 'versions.prune.lead.other', { n: preview.count, depth: preview.depth })}</p>
          <p className="meta">{t('versions.prune.keeps')}</p>
        </div>
      ) : null}
    </Dialog>
  )
}

/**
 * Confirmación antes de archivar una rama: cuántas versiones y ramas se van (calculado con
 * `archivePlan`) y que no hay vuelta atrás: no se desarchiva y compactar después las borra.
 */
export function ArchiveDialog({
  plan,
  summary,
  error,
  onClose,
  onConfirm,
}: {
  plan: { id: string; ids: string[]; branches: number } | null
  summary: string
  error: string | null
  onClose: () => void
  onConfirm: () => Promise<void>
}) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const n = plan?.ids.length ?? 0
  const b = plan?.branches ?? 0
  return (
    <Dialog
      open={plan !== null}
      title={t('versions.archive.title')}
      onClose={onClose}
      closeLabel={t('versions.close')}
      actions={
        <>
          <Button variant="quiet" onClick={onClose}>
            {t('versions.cancel')}
          </Button>
          <Button
            busy={busy}
            onClick={async () => {
              setBusy(true)
              await onConfirm()
              setBusy(false)
            }}
          >
            {t(n === 1 ? 'versions.archive.confirm.one' : 'versions.archive.confirm.other', { n })}
          </Button>
        </>
      }
    >
      {plan ? (
        <div className="grid gap-3">
          <p>
            {t('versions.archive.lead', {
              versions: t(n === 1 ? 'versions.count.one' : 'versions.count.other', { n }),
              branches: t(b === 1 ? 'versions.archive.branches.one' : 'versions.archive.branches.other', { n: b }),
              summary,
            })}
          </p>
          <p className="meta">{t('versions.archive.warning')}</p>
          <DialogError error={error} />
        </div>
      ) : null}
    </Dialog>
  )
}
