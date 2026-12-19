import type { MouseEvent } from 'react'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { shortId, type UseVersions } from '../versions/useVersions'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl+'

/**
 * Deshacer, rehacer y publicar el borrador, en la cabecera de la consola; en el chat, además, un
 * enlace al árbol con el id del borrador. Nada de esto anda mientras corre un turno.
 */
export function HeaderActions({
  versions,
  running,
  onPublish,
  treeHref,
  onOpenTree,
}: {
  versions: UseVersions
  running: boolean
  onPublish: () => void
  /** Enlace al árbol de versiones (null en la propia pantalla de versiones). */
  treeHref: string | null
  onOpenTree: (e: MouseEvent<HTMLAnchorElement>) => void
}) {
  const t = useT()
  const { draft, published, canUndo, canRedo } = versions
  if (!draft) return null
  const isPublished = published?.id === draft.id
  return (
    <div className="header-actions" role="group" aria-label={t('versions.actions.label')}>
      <Button variant="quiet" size="sm" onClick={() => void versions.undo()} disabled={!canUndo || running} title={`${t('versions.undo')} (${mod}Z)`}>
        <span aria-hidden="true">↶</span> <span className="header-label">{t('versions.undo')}</span>
      </Button>
      <Button variant="quiet" size="sm" onClick={() => void versions.redo()} disabled={!canRedo || running} title={`${t('versions.redo')} (${isMac ? '⇧⌘Z' : 'Shift+Ctrl+Z'})`}>
        <span className="header-label">{t('versions.redo')}</span> <span aria-hidden="true">↷</span>
      </Button>
      {treeHref ? (
        <a className="header-draft" href={treeHref} onClick={onOpenTree} aria-label={t('versions.openTree', { id: shortId(draft.id) })}>
          <span className="header-draft-id">{shortId(draft.id)}</span>
          <span className="header-label" aria-hidden="true">
            {t('versions.tree')} →
          </span>
        </a>
      ) : null}
      {/* Apagado, dice por qué con texto a la vista (un `title` no se ve en un teléfono): «Publicada», o
          «Con errores» junto al aviso del borrador bajo la cabecera. */}
      <Button variant="secondary" size="sm" onClick={onPublish} disabled={running || draft.hasErrors || isPublished} aria-describedby={draft.hasErrors ? 'draft-errors' : undefined}>
        {isPublished ? t('versions.publish.done') : t('versions.publish')}
      </Button>
    </div>
  )
}
