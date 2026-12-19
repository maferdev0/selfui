import { lazy, Suspense, useCallback, useEffect, useState, type MouseEvent } from 'react'
import { api, type SettingsView } from '../api'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { RegMark } from '../ui/icons'
import { Slug } from '../ui/Sheet'
import { HeaderActions } from '../chat/HeaderActions'
import { useChat } from '../chat/useChat'
import { BranchLimitDialog, PublishDialog } from '../versions/dialogs'
import { errorKey, shortId, useVersionDetail, useVersions, type UseVersions } from '../versions/useVersions'
import { Chat } from './Chat'

/** La pantalla de versiones (SVG, miniaturas) se baja la primera vez que se abre. */
const Versions = lazy(() => import('./Versions').then((m) => ({ default: m.Versions })))
const Content = lazy(() => import('./Content').then((m) => ({ default: m.Content })))
const Submissions = lazy(() => import('./Submissions').then((m) => ({ default: m.Submissions })))
const Files = lazy(() => import('./Files').then((m) => ({ default: m.Files })))
const Settings = lazy(() => import('./Settings').then((m) => ({ default: m.Settings })))

export type Screen = 'chat' | 'versions' | 'content' | 'submissions' | 'files' | 'settings'
const SCREENS: Screen[] = ['chat', 'versions', 'content', 'submissions', 'files', 'settings']
const PATHS: Record<Screen, string> = { chat: '/', versions: '/versions', content: '/content', submissions: '/submissions', files: '/files', settings: '/settings' }
const screenOf = (path: string): Screen => SCREENS.find((s) => s !== 'chat' && PATHS[s] === path) ?? 'chat'
/** Destino dentro de la pantalla (`#…`): p. ej. el historial de los ajustes. */
const anchorOf = () => (location.hash.length > 1 ? decodeURIComponent(location.hash.slice(1)) : null)
/** Id de la sección de historial en Ajustes (ver `Settings.HISTORY_SECTION`). */
const HISTORY_ANCHOR = 'settings-history'

/** Pantalla según la ruta; `go` cambia de pantalla sin recargar (y el botón Atrás vuelve). */
function useScreen(): [Screen, string | null, (s: Screen, anchor?: string) => void] {
  const [place, setPlace] = useState<{ screen: Screen; anchor: string | null }>(() => ({ screen: screenOf(location.pathname), anchor: anchorOf() }))
  useEffect(() => {
    const onPop = () => setPlace({ screen: screenOf(location.pathname), anchor: anchorOf() })
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const go = useCallback((s: Screen, anchor?: string) => {
    const url = anchor ? `${PATHS[s]}#${anchor}` : PATHS[s]
    if (location.pathname + location.hash !== url) history.pushState(null, '', url)
    setPlace({ screen: s, anchor: anchor ?? null })
  }, [])
  return [place.screen, place.anchor, go]
}

/** Foco en un campo donde Ctrl/Cmd+Z es del texto, no del sitio. */
function inTextField(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
  return el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(el.type)
}

/**
 * El borrador tiene errores (p. ej. una página sin meta viewport): se dice en todas las pantallas,
 * con el primero y cuántos son, por qué Publicar está apagado y dónde se arregla. Texto, no solo color.
 */
function DraftErrors({ versions, screen, onChat, onVersions }: { versions: UseVersions; screen: Screen; onChat: () => void; onVersions: () => void }) {
  const t = useT()
  const draft = versions.draft
  const detail = useVersionDetail(draft?.hasErrors ? draft.id : null, versions.tree)
  if (!draft?.hasErrors) return null
  const errors = detail?.errors ?? []
  return (
    <div id="draft-errors" className="notice console-notice draft-errors" data-tone="error" role="status">
      <span className="notice-mark">{t('versions.mark.errors')}</span>
      <div className="draft-errors-text">
        <p>{t('draft.errors.summary', { id: shortId(draft.id), n: errors.length || '…' })}</p>
        {errors[0] ? <p className="draft-errors-first">{errors[0]}</p> : null}
        <p className="draft-errors-links">
          {t('draft.errors.fix')}{' '}
          {screen !== 'chat' ? (
            <>
              <a href="/" onClick={(e) => (e.preventDefault(), onChat())}>
                {t('draft.errors.chat')}
              </a>{' '}
              ·{' '}
            </>
          ) : null}
          <a href="/versions" onClick={(e) => (e.preventDefault(), onVersions())}>
            {t('draft.errors.versions')}
          </a>
        </p>
      </div>
    </div>
  )
}

/**
 * La consola una vez adentro: cabecera con las secciones y deshacer/rehacer/publicar, la pantalla
 * elegida y el pie de imprenta. La conversación y el árbol viven acá, así un turno sigue al pasar
 * de una pantalla a otra y las dos ven el mismo borrador.
 */
export function Console({ settings, onLogout, onSettingsChanged }: { settings: SettingsView; onLogout: () => void; onSettingsChanged: () => void }) {
  const t = useT()
  const [screen, anchor, go] = useScreen()
  const chat = useChat()
  const versions = useVersions(`${chat.nodeTick}:${chat.running}`, chat.refreshState)
  const [publishId, setPublishId] = useState<string | null>(null)
  const [branchDialog, setBranchDialog] = useState(false)
  // Reintento de un cambio de contenido rechazado por el máximo de ramas (gana al del chat).
  const [contentRetry, setContentRetry] = useState<(() => Promise<void>) | null>(null)
  const openHistorySettings = useCallback(() => go('settings', HISTORY_ANCHOR), [go])
  // Versión a mostrar abierta al entrar a Versiones (desde el aviso de errores del borrador).
  const [versionsSelect, setVersionsSelect] = useState<string | null>(null)
  // En un teléfono las secciones van en un menú que se abre con un botón (en ancho, siempre a la vista).
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => setMenuOpen(false), [screen])
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMenuOpen(false)
      document.getElementById('console-menu-toggle')?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {})
    onLogout()
  }

  // Ctrl/Cmd+Z y Shift+Ctrl/Cmd+Z deshacen y rehacen el sitio, salvo escribiendo en un campo.
  const { undo, redo, canUndo, canRedo } = versions
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'z') return
      if (inTextField(document.activeElement) || document.querySelector('dialog[open]')) return
      e.preventDefault()
      if (chat.running) return
      if (e.shiftKey ? canRedo : canUndo) void (e.shiftKey ? redo() : undo())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo, canUndo, canRedo, chat.running])

  // Al máximo de ramas (turno o "Usar esta"): el diálogo para elegir cuál archivar se abre solo.
  const problem = chat.problem
  const branchLimit = (problem?.kind === 'turn' || problem?.kind === 'conflict') && problem.code === 'branch_limit'
  useEffect(() => {
    if (branchLimit) setBranchDialog(true)
  }, [branchLimit, problem])

  const retry =
    problem?.kind === 'turn' && problem.code === 'branch_limit' && problem.messageId
      ? () => chat.regenerate(problem.messageId!)
      : problem?.kind === 'conflict' && problem.retry
        ? () => chat.useProposal(problem.retry!.id)
        : null

  const link = (s: Screen) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    setMenuOpen(false)
    setVersionsSelect(null)
    go(s)
  }
  const publishNode = publishId ? (versions.byId.get(publishId) ?? null) : null

  return (
    <div className="console-shell">
      <div className="console-top">
        <header className="masthead console-masthead" data-menu={menuOpen ? 'open' : undefined}>
          <span className="wordmark">
            <RegMark />
            <span className="wordmark-text">{t('app.name')}</span>
          </span>
          <span className="masthead-meta">
            {t('app.console')} · {location.host}
          </span>
          <button
            type="button"
            id="console-menu-toggle"
            className="console-menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="console-nav"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span className="sr-only">{t('nav.label')}: </span>
            {t(`nav.${screen}`)}
            <span className="console-menu-caret" aria-hidden="true">
              {menuOpen ? '▴' : '▾'}
            </span>
          </button>
          <nav id="console-nav" className="console-nav" aria-label={t('nav.label')}>
            {SCREENS.map((s) => (
              <a key={s} href={PATHS[s]} aria-current={screen === s ? 'page' : undefined} onClick={link(s)}>
                {t(`nav.${s}`)}
              </a>
            ))}
          </nav>
          <h1 className="chat-site">{settings.siteName || t('chat.title')}</h1>
          <span className="slug-spacer" />
          <HeaderActions
            versions={versions}
            running={chat.running}
            onPublish={() => {
              if (!versions.draft) return
              versions.dismissError()
              setPublishId(versions.draft.id)
            }}
            treeHref={screen === 'chat' ? PATHS.versions : null}
            onOpenTree={link('versions')}
          />
          <Button variant="quiet" onClick={() => void logout()}>
            {t('chat.logout')}
          </Button>
        </header>
        {versions.error && !publishId ? (
          <div className="notice console-notice" data-tone="error" role="alert">
            <span className="notice-mark">{t('problem.mark')}</span>
            <p>{t(`versions.error.${errorKey(versions.error)}`, { code: versions.error })}</p>
            <button type="button" className="chat-problem-close" aria-label={t('problem.dismiss')} onClick={versions.dismissError}>
              ×
            </button>
          </div>
        ) : null}
        <DraftErrors
          versions={versions}
          screen={screen}
          onChat={() => go('chat')}
          onVersions={() => {
            setVersionsSelect(versions.draft?.id ?? null)
            go('versions')
          }}
        />
      </div>
      {/* El chat queda montado (oculto) en las otras pantallas: no se pierde lo que se estaba escribiendo. */}
      <Chat chat={chat} onChooseBranch={() => setBranchDialog(true)} onOpenHistorySettings={openHistorySettings} hidden={screen !== 'chat'} />
      {screen !== 'chat' ? (
        <Suspense
          fallback={
            <p className="meta p-6" role="status">
              {t('app.loading')}
            </p>
          }
        >
          {screen === 'versions' ? (
            <Versions
              key={versionsSelect ?? ''}
              initialSelected={versionsSelect}
              versions={versions}
              running={chat.running}
              onPublish={(id) => {
                versions.dismissError()
                setPublishId(id)
              }}
            />
          ) : screen === 'content' ? (
            <Content
              versions={versions}
              running={chat.running}
              onSaved={async () => {
                // Versión nueva: el árbol y la vista previa del chat siguen al borrador.
                await Promise.all([versions.refresh(), chat.refreshState()])
              }}
              limits={{
                onBranchLimit: (retryContent) => {
                  setContentRetry(() => retryContent)
                  setBranchDialog(true)
                },
                onOpenHistorySettings: openHistorySettings,
              }}
            />
          ) : screen === 'submissions' ? (
            <Submissions />
          ) : screen === 'files' ? (
            <Files versions={versions} />
          ) : (
            <Settings
              focus={anchor}
              onSaved={() => {
                onSettingsChanged()
                void versions.refresh()
              }}
            />
          )}
        </Suspense>
      ) : null}
      <Slug />
      <PublishDialog
        node={publishNode}
        published={versions.published}
        error={versions.error}
        onClose={() => {
          setPublishId(null)
          versions.dismissError()
        }}
        onConfirm={async () => {
          if (publishId && (await versions.publish(publishId))) setPublishId(null)
        }}
      />
      <BranchLimitDialog
        open={branchDialog}
        versions={versions}
        onClose={() => {
          setBranchDialog(false)
          setContentRetry(null)
        }}
        onRetry={
          contentRetry || retry
            ? async () => {
                const again = contentRetry ?? retry!
                setBranchDialog(false)
                setContentRetry(null)
                await again()
              }
            : null
        }
      />
    </div>
  )
}
