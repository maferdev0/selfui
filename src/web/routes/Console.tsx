import { lazy, Suspense, useCallback, useEffect, useState, type MouseEvent } from 'react'
import { api, type SettingsView } from '../api'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { RegMark } from '../ui/icons'
import { Slug } from '../ui/Sheet'
import { HeaderActions } from '../chat/HeaderActions'
import { useChat } from '../chat/useChat'
import { BranchLimitDialog, PublishDialog } from '../versions/dialogs'
import { errorKey, useVersions } from '../versions/useVersions'
import { Chat } from './Chat'

/** La pantalla de versiones (SVG, miniaturas) se baja la primera vez que se abre. */
const Versions = lazy(() => import('./Versions').then((m) => ({ default: m.Versions })))

export type Screen = 'chat' | 'versions'
const PATHS: Record<Screen, string> = { chat: '/', versions: '/versions' }
const screenOf = (path: string): Screen => (path === PATHS.versions ? 'versions' : 'chat')

/** Pantalla según la ruta; `go` cambia de pantalla sin recargar (y el botón Atrás vuelve). */
function useScreen(): [Screen, (s: Screen) => void] {
  const [screen, setScreen] = useState<Screen>(() => screenOf(location.pathname))
  useEffect(() => {
    const onPop = () => setScreen(screenOf(location.pathname))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const go = useCallback((s: Screen) => {
    if (location.pathname !== PATHS[s]) history.pushState(null, '', PATHS[s])
    setScreen(s)
  }, [])
  return [screen, go]
}

/** Foco en un campo donde Ctrl/Cmd+Z es del texto, no del sitio. */
function inTextField(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
  return el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(el.type)
}

/**
 * La consola una vez adentro: cabecera con las secciones y deshacer/rehacer/publicar, la pantalla
 * elegida y el pie de imprenta. La conversación y el árbol viven acá, así un turno sigue al pasar
 * de una pantalla a otra y las dos ven el mismo borrador.
 */
export function Console({ settings, onLogout }: { settings: SettingsView; onLogout: () => void }) {
  const t = useT()
  const [screen, go] = useScreen()
  const chat = useChat()
  const versions = useVersions(`${chat.nodeTick}:${chat.running}`, chat.refreshState)
  const [publishId, setPublishId] = useState<string | null>(null)
  const [branchDialog, setBranchDialog] = useState(false)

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
    go(s)
  }
  const publishNode = publishId ? (versions.byId.get(publishId) ?? null) : null

  return (
    <div className="console-shell">
      <div className="console-top">
        <header className="masthead">
          <span className="wordmark">
            <RegMark />
            {t('app.name')}
          </span>
          <span className="masthead-meta">
            {t('app.console')} · {location.host}
          </span>
          <nav className="console-nav" aria-label={t('nav.label')}>
            {(['chat', 'versions'] as const).map((s) => (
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
      </div>
      {/* El chat queda montado (oculto) en las otras pantallas: no se pierde lo que se estaba escribiendo. */}
      <Chat chat={chat} onChooseBranch={() => setBranchDialog(true)} hidden={screen !== 'chat'} />
      {screen === 'versions' ? (
        <Suspense
          fallback={
            <p className="meta p-6" role="status">
              {t('app.loading')}
            </p>
          }
        >
          <Versions
            versions={versions}
            running={chat.running}
            onPublish={(id) => {
              versions.dismissError()
              setPublishId(id)
            }}
          />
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
        onClose={() => setBranchDialog(false)}
        onRetry={
          retry
            ? async () => {
                setBranchDialog(false)
                await retry()
              }
            : null
        }
      />
    </div>
  )
}
