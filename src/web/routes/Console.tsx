import { lazy, Suspense, useCallback, useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { api, ApiError, type SettingsView } from '../api'
import { useT } from '../i18n'
import { openSite } from '../openSite'
import { PHONE, useMedia } from '../ui/breakpoints'
import { ChatIcon, ContentIcon, FilesIcon, InboxIcon, Logo, MenuIcon, VersionsIcon } from '../ui/icons'
import { Sidebar } from '../ui/Sidebar'
import { useToast } from '../ui/Toast'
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
/** Las secciones de la barra lateral; Ajustes va aparte, en el engranaje del pie. */
const NAV: { screen: Exclude<Screen, 'settings'>; icon: ReactNode }[] = [
  { screen: 'chat', icon: <ChatIcon /> },
  { screen: 'versions', icon: <VersionsIcon /> },
  { screen: 'content', icon: <ContentIcon /> },
  { screen: 'submissions', icon: <InboxIcon /> },
  { screen: 'files', icon: <FilesIcon /> },
]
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
 * La consola una vez adentro: barra lateral con las secciones, «Ver el sitio» y Ajustes (cajón en un
 * teléfono), una barra arriba con deshacer/rehacer/borrador/publicar y la pantalla elegida. Mientras
 * no hay versiones esa barra no tiene nada que mostrar y no existe, salvo en un teléfono, donde lleva
 * el botón del menú y el nombre del sitio. La conversación y el árbol viven acá, así un turno sigue al pasar de una pantalla a otra
 * y las dos ven el mismo borrador; ningún cambio de diseño los desmonta.
 */
export function Console({ settings, onLogout, onSettingsChanged }: { settings: SettingsView; onLogout: () => void; onSettingsChanged: () => void }) {
  const t = useT()
  const [screen, anchor, go] = useScreen()
  const chat = useChat()
  const versions = useVersions(`${chat.nodeTick}:${chat.running}`, chat.refreshState)
  const [publishId, setPublishId] = useState<string | null>(null)
  const [modeError, setModeError] = useState<string | null>(null)
  const phone = useMedia(PHONE)
  const toast = useToast()
  const [branchDialog, setBranchDialog] = useState(false)
  // Reintento de un cambio de contenido rechazado por el máximo de ramas (gana al del chat).
  const [contentRetry, setContentRetry] = useState<(() => Promise<void>) | null>(null)
  const openHistorySettings = useCallback(() => go('settings', HISTORY_ANCHOR), [go])
  // Versión a mostrar abierta al entrar a Versiones (desde el aviso de errores del borrador).
  const [versionsSelect, setVersionsSelect] = useState<string | null>(null)
  // En un teléfono la barra lateral es un cajón que abre el botón de menú.
  const [drawerOpen, setDrawerOpen] = useState(false)
  useEffect(() => setDrawerOpen(false), [screen])
  const closeDrawer = useCallback(() => setDrawerOpen(false), [])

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
    setDrawerOpen(false)
    setVersionsSelect(null)
    go(s)
  }
  const viewSite = async () => {
    if (!(await openSite())) toast(t('nav.viewSite.failed'), 'error')
  }

  /** Publica y deja el modo como se eligió. Se enciende antes de publicar y se apaga después: así nadie ve lo que no corresponde. */
  const publish = async (construction: boolean) => {
    if (!publishId) return
    setModeError(null)
    const setMode = async () => {
      try {
        await api('/api/settings', { method: 'PATCH', json: { construction } })
        onSettingsChanged()
        return true
      } catch (e) {
        setModeError(e instanceof ApiError ? (e.code ?? `HTTP ${e.status}`) : 'offline')
        return false
      }
    }
    const change = construction !== settings.construction
    if (change && construction && !(await setMode())) return
    if (!(await versions.publish(publishId))) return
    if (change && !construction && !(await setMode())) return
    setPublishId(null)
  }
  const publishNode = publishId ? (versions.byId.get(publishId) ?? null) : null

  const siteName = settings.siteName || t('chat.title')
  return (
    <div className="console-shell">
      <Sidebar
        siteName={siteName}
        items={NAV.map(({ screen: s, icon }) => ({ key: s, href: PATHS[s], label: t(`nav.${s}`), icon, current: screen === s, onClick: link(s) }))}
        settings={{ href: PATHS.settings, label: t('nav.settings'), current: screen === 'settings', onClick: link('settings') }}
        onViewSite={versions.draft || versions.published ? () => void viewSite() : null}
        onSignOut={() => void logout()}
        drawerOpen={drawerOpen}
        onCloseDrawer={closeDrawer}
        menuButtonId="console-menu-toggle"
      />
      <div className="console-main">
        {phone || versions.draft ? (
        <header className="console-top">
          <button
            type="button"
            id="console-menu-toggle"
            className="icon-btn console-menu-toggle"
            aria-label={t('nav.open')}
            aria-expanded={drawerOpen}
            aria-controls="console-sidebar"
            onClick={() => setDrawerOpen(true)}
          >
            <MenuIcon />
          </button>
          <div className="console-top-brand">
            <Logo size={20} />
            <h1 className="console-top-site">{siteName}</h1>
          </div>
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
        </header>
        ) : null}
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
        <div className="console-screen">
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
        </div>
      </div>
      <PublishDialog
        node={publishNode}
        published={versions.published}
        construction={settings.construction}
        error={versions.error ?? modeError}
        onClose={() => {
          setPublishId(null)
          setModeError(null)
          versions.dismissError()
        }}
        onConfirm={publish}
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
