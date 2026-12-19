import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { Message } from './Message'
import type { Message as ChatMessage, VNode } from './types'

/** Distancia al fondo (px) que todavía cuenta como "estar abajo". */
const STICK_PX = 48
/** Distancia al principio (px) desde la que se piden los mensajes anteriores. */
const LOAD_OLDER_PX = 160

export function messageText(m: ChatMessage): string {
  return m.parts.map((p) => (p.type === 'text' || p.type === 'reasoning' ? p.text : p.type === 'tool' ? p.name : '')).join(' ')
}

export interface MessageListProps {
  messages: ChatMessage[]
  liveId: string | null
  nodes: Record<string, VNode>
  compactedUpto: number | null
  hasMore: boolean
  loadingOlder: boolean
  canAct: boolean
  query: string
  onLoadOlder: () => void
  onRegenerate: (id: string) => void
  onEdit: (id: string, text: string) => Promise<boolean>
  /** Lo que va al pie de la transcripción (la tarjeta del brief). */
  footer?: ReactNode
}

/**
 * La transcripción. Se pega al fondo mientras la persona está abajo; al subir hasta arriba pide
 * la página anterior y conserva la posición. La búsqueda filtra lo cargado.
 */
export function MessageList(props: MessageListProps) {
  const { messages, liveId, nodes, compactedUpto, hasMore, loadingOlder, canAct, query, onLoadOlder, onRegenerate, onEdit, footer } = props
  const t = useT()
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const anchor = useRef<{ height: number; top: number; firstId: string | null } | null>(null)

  const visible = useMemo(() => messages.filter((m) => !m.superseded), [messages])
  const q = query.trim().toLowerCase()
  const shown = useMemo(() => (q === '' ? visible : visible.filter((m) => messageText(m).toLowerCase().includes(q))), [visible, q])
  const firstId = visible[0]?.id ?? null
  // El nodo llega en el evento antes de que el mensaje lo tenga anotado: se busca por los dos lados.
  const nodeFor = useMemo(() => {
    const byMessage = new Map(Object.values(nodes).flatMap((n) => (n.messageId ? [[n.messageId, n] as const] : [])))
    return (m: ChatMessage) => (m.nodeId ? nodes[m.nodeId] : undefined) ?? byMessage.get(m.id) ?? null
  }, [nodes])

  const toBottom = useCallback(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  const loadOlder = useCallback(() => {
    const el = scroller.current
    if (!el || loadingOlder || !hasMore) return
    anchor.current = { height: el.scrollHeight, top: el.scrollTop, firstId }
    onLoadOlder()
  }, [firstId, hasMore, loadingOlder, onLoadOlder])

  // Al anteponer una página, la vista queda donde estaba.
  useLayoutEffect(() => {
    const el = scroller.current
    const a = anchor.current
    if (!el || !a || a.firstId === firstId) return
    el.scrollTop = el.scrollHeight - a.height + a.top
    anchor.current = null
  }, [firstId])

  // Cualquier cambio de alto (texto que llega, imágenes que cargan) baja solo si se estaba abajo.
  useEffect(() => {
    const el = content.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (stick.current && !anchor.current) toBottom()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [toBottom])

  useLayoutEffect(() => {
    if (stick.current) toBottom()
  }, [shown, toBottom])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX
    if (el.scrollTop < LOAD_OLDER_PX && q === '') loadOlder()
  }

  let dividerPlaced = false
  return (
    <div ref={scroller} className="transcript" role="log" aria-live="off" aria-label={t('chat.transcript')} onScroll={onScroll} tabIndex={0}>
      <div ref={content} className="transcript-inner">
        <div className="transcript-head">
          {hasMore ? (
            <Button variant="quiet" busy={loadingOlder} onClick={loadOlder}>
              {loadingOlder ? t('chat.older.loading') : q === '' ? t('chat.older') : t('chat.search.more')}
            </Button>
          ) : (
            <span className="meta">{t('chat.older.none')}</span>
          )}
        </div>
        {q !== '' ? (
          <p className="meta transcript-count" role="status">
            {shown.length === 0 ? t('chat.search.none') : t('chat.search.count', { n: shown.length, total: visible.length })}
          </p>
        ) : null}
        {shown.map((m) => {
          const divider = compactedUpto !== null && !dividerPlaced && m.seq > compactedUpto && m.seq !== Number.MAX_SAFE_INTEGER
          if (divider) dividerPlaced = true
          return (
            <div key={m.id}>
              {divider && shown[0] !== m ? (
                <p className="compacted" role="note">
                  {t('chat.compacted')}
                </p>
              ) : null}
              <Message
                message={m}
                live={m.id === liveId}
                node={nodeFor(m)}
                canAct={canAct && !m.id.startsWith('local:')}
                onRegenerate={onRegenerate}
                onEdit={onEdit}
              />
            </div>
          )
        })}
        {footer}
      </div>
    </div>
  )
}
