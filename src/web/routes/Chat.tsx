import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { NARROW, useMedia } from '../ui/breakpoints'
import { ContextMenu, type MenuItem } from '../ui/ContextMenu'
import { CopyIcon, Cross, SearchIcon } from '../ui/icons'
import { Stamp } from '../ui/Stamp'
import { useCopy } from '../ui/Toast'
import { BriefCard, BriefSheet, StageIndex } from '../chat/BriefCard'
import { Composer, useUploads, type ComposerHandle } from '../chat/Composer'
import { MessageList } from '../chat/MessageList'
import { useModels, type Models } from '../chat/ModelPicker'
import { PreviewPane } from '../chat/PreviewPane'
import { ProposalGallery } from '../chat/ProposalGallery'
import { pendingBrief, stageOf, type ChatProblem, type UseChat } from '../chat/useChat'

/** Lo que se ve en angosto: la conversación (por defecto) o el panel de la etapa. */
type ChatView = 'conversation' | 'pane'

const WIDTH_KEY = 'selfui.chatWidth'
const WIDTH_MIN = 28
const WIDTH_MAX = 72
const WIDTH_DEFAULT = 46
/** Mantener apretado (ms) con el dedo abre la búsqueda: el clic derecho no existe en un teléfono. */
export const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP = 10

/** Ancho de la conversación en % de la mesa; se recuerda en este navegador. */
function usePaneWidth(): [number, (w: number) => void] {
  const [width, setWidth] = useState(() => {
    const v = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(v) && v >= WIDTH_MIN && v <= WIDTH_MAX ? v : WIDTH_DEFAULT
  })
  const set = useCallback((w: number) => {
    const clamped = Math.round(Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, w)))
    setWidth(clamped)
    try {
      localStorage.setItem(WIDTH_KEY, String(clamped))
    } catch {
      // sin almacenamiento: vale para esta pestaña
    }
  }, [])
  return [width, set]
}

/** Donde el clic derecho y el dedo sostenido son del navegador: campos, el compositor, la vista previa. */
const NATIVE_MENU = 'input, textarea, select, [contenteditable], .composer, iframe, .chat-search'

/**
 * La pantalla de todos los días: la conversación a la izquierda (etapa, transcripción y compositor)
 * y, a la derecha, lo que corresponde a la etapa: la ficha del brief, la galería de propuestas o la
 * vista previa del borrador. La conversación (`chat`) vive en la consola, así sigue al cambiar de
 * pantalla. Con `hidden` (en otra pantalla) queda montada, así no se pierde lo que se estaba
 * escribiendo ni los adjuntos, pero fuera de la vista y del teclado (`inert`) y sin los iframes
 * del panel.
 *
 * Buscar no tiene botón: clic derecho en la conversación → «Buscar», Ctrl/Cmd+F o, con el dedo,
 * mantener apretado. La barra baja desde arriba de la conversación y la × la esconde.
 */
export function Chat({ chat, onChooseBranch, onOpenHistorySettings, hidden = false }: { chat: UseChat; onChooseBranch: () => void; onOpenHistorySettings?: () => void; hidden?: boolean }) {
  const t = useT()
  const models = useModels()
  const uploads = useUploads(t('composer.untitled'))
  const composer = useRef<ComposerHandle>(null)
  const modelSelect = useRef<HTMLSelectElement>(null)
  const desk = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [dragging, setDragging] = useState(false)
  const [resizing, setResizing] = useState(false)
  const [width, setWidth] = usePaneWidth()
  const stage = stageOf(chat.state)
  const brief = pendingBrief(chat.state)
  // Angosto: conversación o panel, uno por vez (pestañas). Es estado y CSS, no otro árbol: girar o
  // cambiar el ancho no desmonta nada (ni el turno en curso, ni lo escrito, ni los adjuntos).
  const narrow = useMedia(NARROW)
  const [view, setView] = useState<ChatView>('conversation')
  const [searchOpen, setSearchOpen] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; selection: string } | null>(null)
  const copy = useCopy({ ok: t('toast.copied'), failed: t('toast.copyFailed') })
  const pickModel = () => modelSelect.current?.focus()
  const paneLabel = t(stage === 'brief' ? 'chat.view.brief' : stage === 'proposals' ? 'chat.view.proposals' : 'chat.view.preview')
  const tabs: { id: ChatView; label: string }[] = [
    { id: 'conversation', label: t('chat.view.conversation') },
    { id: 'pane', label: paneLabel },
  ]
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = tabs.findIndex((x) => x.id === view)
    const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1
    if (next < 0) return
    e.preventDefault()
    setView(tabs[next]!.id)
    document.getElementById(`chat-tab-${tabs[next]!.id}`)?.focus()
  }
  const panel = (id: ChatView) => (narrow ? { role: 'tabpanel', 'aria-labelledby': `chat-tab-${id}` } : {})

  const send = useCallback(async (text: string, ids: string[]) => {
    const ok = await chat.send(text, ids)
    composer.current?.focus()
    return ok
  }, [chat])

  const regenerate = useCallback((id: string) => void chat.regenerate(id), [chat])

  // ── Búsqueda ──
  const openSearch = useCallback(() => {
    setView('conversation')
    setSearchOpen(true)
    requestAnimationFrame(() => {
      searchInput.current?.focus()
      searchInput.current?.select()
    })
  }, [])
  const closeSearch = () => {
    setSearchOpen(false)
    setQuery('')
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.chat-screen .transcript')?.focus())
  }
  // Ctrl/Cmd+F con el foco en la pantalla del chat (o en ningún lado): la búsqueda propia.
  useEffect(() => {
    if (hidden) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return
      const el = document.activeElement
      const inChat = !el || el === document.body || el.closest('.chat-screen') !== null
      if (!inChat || document.querySelector('dialog[open]')) return
      e.preventDefault()
      openSearch()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hidden, openSearch])

  // Menú contextual propio en la conversación; Shift+clic derecho deja el del navegador.
  const closeMenu = useCallback(() => setMenu(null), [])
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    if (e.shiftKey || (e.target as Element).closest(NATIVE_MENU)) return
    // Con el dedo, mantener apretado ya abre la búsqueda (más abajo): el menú del sistema queda.
    if ((e.nativeEvent as globalThis.PointerEvent).pointerType === 'touch') return
    e.preventDefault()
    const sel = window.getSelection()
    const selection = sel && !sel.isCollapsed && e.currentTarget.contains(sel.anchorNode) ? sel.toString() : ''
    setMenu({ x: e.clientX, y: e.clientY, selection })
  }
  const menuItems: MenuItem[] = [
    ...(menu?.selection ? [{ id: 'copy', label: t('chat.menu.copy'), icon: <CopyIcon />, onSelect: () => void copy(menu.selection) }] : []),
    { id: 'search', label: t('chat.menu.search'), icon: <SearchIcon />, onSelect: openSearch },
  ]
  // Mantener apretado con el dedo (≥ 500 ms, sin moverse) abre la búsqueda.
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null)
  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer)
    press.current = null
  }
  const onPressStart = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'touch' || (e.target as Element).closest(NATIVE_MENU)) return
    cancelPress()
    press.current = { x: e.clientX, y: e.clientY, timer: setTimeout(() => (cancelPress(), openSearch()), LONG_PRESS_MS) }
  }
  const onPressMove = (e: PointerEvent<HTMLElement>) => {
    const p = press.current
    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > LONG_PRESS_SLOP) cancelPress()
  }
  useEffect(() => cancelPress, [])

  // Soltar archivos en cualquier lugar de la columna de la conversación.
  const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files')
  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }
  const onDragLeave = (e: DragEvent) => {
    if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false)
  }
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    setDragging(false)
    uploads.add([...e.dataTransfer.files])
    composer.current?.focus()
  }

  // Separador entre conversación y panel: arrastre con el puntero o flechas del teclado.
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    setResizing(true)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const box = desk.current?.getBoundingClientRect()
    if (!resizing || !box) return
    setWidth(((e.clientX - box.left) / box.width) * 100)
  }
  const onSeparatorKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2
    if (e.key === 'ArrowLeft') setWidth(width - step)
    else if (e.key === 'ArrowRight') setWidth(width + step)
    else if (e.key === 'Home') setWidth(WIDTH_MIN)
    else if (e.key === 'End') setWidth(WIDTH_MAX)
    else return
    e.preventDefault()
  }

  return (
    <div className="chat-screen" hidden={hidden} inert={hidden}>
      <div className="chat-switch">
        <div className="chat-tabs" role="tablist" aria-label={t('chat.view.label')}>
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              id={`chat-tab-${x.id}`}
              className="chat-tab"
              aria-selected={view === x.id}
              aria-controls={`chat-panel-${x.id}`}
              tabIndex={view === x.id ? 0 : -1}
              onClick={() => setView(x.id)}
              onKeyDown={onTabKey}
            >
              {x.label}
            </button>
          ))}
        </div>
        <span className="chat-switch-status" role="status">
          {chat.running ? <Stamp tone="draft">{t('chat.view.running')}</Stamp> : null}
        </span>
      </div>
      <div ref={desk} className="chat-desk" data-view={view} data-resizing={resizing || undefined} style={{ ['--chat-w' as string]: `${width}%` }}>
        <section
          id="chat-panel-conversation"
          className="chat-column"
          {...panel('conversation')}
          aria-label={t('chat.column')}
          data-dragging={dragging || undefined}
          onDragEnter={onDragOver}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onContextMenu={onContextMenu}
          onPointerDown={onPressStart}
          onPointerMove={onPressMove}
          onPointerUp={cancelPress}
          onPointerCancel={cancelPress}
        >
          <div className="chat-stage">
            <StageIndex stage={stage} compact />
            {stage === 'build' ? (
              <Button variant="quiet" size="sm" onClick={() => void chat.redesign()} disabled={chat.running}>
                {t('chat.header.redesign')}
              </Button>
            ) : null}
          </div>
          {searchOpen ? (
            <div className="chat-search" role="search">
              <SearchIcon />
              <label className="sr-only" htmlFor="chat-search">
                {t('chat.search')}
              </label>
              <input
                ref={searchInput}
                id="chat-search"
                className="chat-search-input"
                type="search"
                placeholder={t('chat.search.placeholder')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    closeSearch()
                  }
                }}
              />
              <button type="button" className="icon-btn" aria-label={t('chat.search.close')} title={t('chat.search.close')} onClick={closeSearch}>
                <Cross size={12} />
              </button>
            </div>
          ) : null}
          {chat.loaded ? (
            <MessageList
              messages={chat.messages}
              liveId={chat.liveId}
              nodes={chat.nodes}
              compactedUpto={chat.compactedUpto}
              hasMore={chat.hasMore}
              loadingOlder={chat.loadingOlder}
              canAct={!chat.running}
              query={searchOpen ? query : ''}
              onLoadOlder={() => void chat.loadOlder()}
              onRegenerate={regenerate}
              onEdit={chat.edit}
              footer={
                brief ? (
                  <BriefCard
                    brief={brief}
                    busy={chat.running}
                    onConfirm={() => void chat.confirmBrief(t('brief.ok.reply')).then(() => composer.current?.focus())}
                    onCorrect={() => composer.current?.prefill(t('brief.fix.prefix'))}
                  />
                ) : null
              }
            />
          ) : (
            <p className="meta transcript" role="status">
              {t('chat.loading')}
            </p>
          )}
          {chat.reconnecting ? (
            <p className="chat-reconnecting meta" role="status">
              {t('chat.reconnecting')}
            </p>
          ) : null}
          {chat.problem ? <ProblemNotice problem={chat.problem} chat={chat} models={models} onPickModel={pickModel} onChooseBranch={onChooseBranch} onOpenHistorySettings={onOpenHistorySettings} /> : null}
          <Composer ref={composer} running={chat.running} uploads={uploads} models={models} modelRef={modelSelect} onSend={send} onStop={() => void chat.stop()} />
          {dragging ? (
            <div className="drop-overlay" aria-hidden="true">
              <span>{t('chat.drop')}</span>
            </div>
          ) : null}
        </section>
        <div
          className="chat-separator"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('preview.resize')}
          aria-valuemin={WIDTH_MIN}
          aria-valuemax={WIDTH_MAX}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => setResizing(false)}
          onPointerCancel={() => setResizing(false)}
          onKeyDown={onSeparatorKey}
        />
        <div id="chat-panel-pane" className="chat-pane" {...panel('pane')}>
          {hidden ? null : (
            <>
              {stage === 'brief' ? <BriefSheet brief={chat.state?.brief ?? null} confirmed={chat.state?.briefConfirmed ?? false} /> : null}
              {stage === 'proposals' ? (
                <ProposalGallery
                  rounds={chat.rounds}
                  running={chat.running}
                  onUse={(id) => void chat.useProposal(id)}
                  onMore={chat.moreProposals}
                  onDiscard={(id) => void chat.discardProposal(id)}
                />
              ) : null}
              {stage === 'build' ? <PreviewPane draft={chat.state?.draft ?? null} reloadKey={chat.nodeTick} /> : null}
            </>
          )}
        </div>
      </div>
      <ContextMenu at={menu} items={menuItems} label={t('chat.menu.label')} onClose={closeMenu} />
    </div>
  )
}

/** Avisos del chat con lo que se puede hacer en cada caso. */
function ProblemNotice({
  problem,
  chat,
  models,
  onPickModel,
  onChooseBranch,
  onOpenHistorySettings,
}: {
  problem: ChatProblem
  chat: UseChat
  models: Models
  onPickModel: () => void
  onChooseBranch: () => void
  onOpenHistorySettings?: () => void
}) {
  const t = useT()
  const known = ['image', 'pdf', 'audio', 'video', 'text', 'other'] as const
  const kinds = (list: string[]) => list.map((k) => ((known as readonly string[]).includes(k) ? t(`kind.${k as (typeof known)[number]}`) : k)).join(', ')
  // El aviso de bifurcación lleva a Ajustes → Historial, donde se sube el límite.
  const historyLink = onOpenHistorySettings ? (
    <p>
      <Button size="sm" variant="secondary" onClick={onOpenHistorySettings}>
        {t('settings.history.open')}
      </Button>
    </p>
  ) : null
  const chooseBranch = (
    <Button size="sm" variant="secondary" onClick={onChooseBranch}>
      {t('problem.branchLimit.choose')}
    </Button>
  )
  let body: ReactNode
  switch (problem.kind) {
    case 'busy':
      body = (
        <>
          <p>{t('problem.busy')}</p>
          <Button size="sm" variant="secondary" onClick={() => void chat.attach()}>
            {t('problem.busy.attach')}
          </Button>
        </>
      )
      break
    case 'no_model':
      body = (
        <>
          <p>{t('problem.noModel')}</p>
          <Button size="sm" variant="secondary" onClick={onPickModel}>
            {t('problem.noModel.pick')}
          </Button>
        </>
      )
      break
    case 'unsupported':
      body = (
        <>
          <p>{t('problem.unsupported', { kinds: kinds(problem.unsupported) })}</p>
          {problem.suggestedModels.length > 0 ? (
            <p className="flex flex-wrap items-center gap-3">
              <span className="meta">{t('composer.suggested')}</span>
              {problem.suggestedModels.map((ref) => (
                <Button
                  key={ref}
                  size="sm"
                  variant="secondary"
                  onClick={() => void models.setModel(ref).then((ok) => ok && chat.dismissProblem())}
                >
                  {t('composer.useModel', { model: models.labelOf(ref) })}
                </Button>
              ))}
            </p>
          ) : (
            <p className="meta">{t('composer.noSuggested')}</p>
          )}
        </>
      )
      break
    case 'turn':
      body = (
        <>
          <p>
            {problem.code === 'branch_limit' ? t('problem.branchLimit') : problem.code === 'fork_depth' ? t('problem.forkDepth') : t('problem.turn')}
          </p>
          <p className="problem-verbatim">{problem.message}</p>
          {problem.code === 'branch_limit' ? chooseBranch : null}
          {problem.code === 'fork_depth' ? historyLink : null}
          {problem.messageId && problem.code !== 'branch_limit' && problem.code !== 'fork_depth' ? (
            <Button size="sm" variant="secondary" onClick={() => void chat.regenerate(problem.messageId!)}>
              {t('problem.retry')}
            </Button>
          ) : null}
        </>
      )
      break
    case 'conflict':
      body = (
        <>
          <p>{problem.code === 'branch_limit' ? t('problem.branchLimit') : problem.code === 'fork_depth' ? t('problem.forkDepth') : t('problem.conflict', { code: problem.code })}</p>
          {problem.code === 'branch_limit' ? chooseBranch : null}
          {problem.code === 'fork_depth' ? historyLink : null}
        </>
      )
      break
    case 'offline':
      body = <p>{t('problem.offline')}</p>
      break
    case 'brief_followup':
      // El brief ya está confirmado: solo falta el mensaje que hace seguir al asistente.
      body = (
        <>
          <p>{t('problem.briefFollowup')}</p>
          {problem.cause === 'no_model' ? <p>{t('problem.noModel')}</p> : problem.cause === 'busy' ? <p>{t('problem.busy')}</p> : null}
          <div className="chat-problem-actions">
            <Button size="sm" variant="secondary" onClick={() => void chat.continueBrief(problem.reply)}>
              {t('problem.briefFollowup.continue')}
            </Button>
            {problem.cause === 'no_model' ? (
              <Button size="sm" variant="quiet" onClick={onPickModel}>
                {t('problem.noModel.pick')}
              </Button>
            ) : null}
          </div>
        </>
      )
      break
    case 'reconnect_failed':
      body = (
        <>
          <p>{t('problem.reconnectFailed')}</p>
          <Button size="sm" variant="secondary" onClick={() => void chat.attach()}>
            {t('problem.reconnect')}
          </Button>
        </>
      )
      break
  }
  return (
    <div className="notice chat-problem" data-tone="error" role="alert">
      <span className="notice-mark">{t('problem.mark')}</span>
      <div className="grid gap-2">{body}</div>
      <button type="button" className="chat-problem-close" aria-label={t('problem.dismiss')} onClick={chat.dismissProblem}>
        ×
      </button>
    </div>
  )
}
