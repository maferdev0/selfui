import { memo, useEffect, useState, type KeyboardEvent } from 'react'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { Stamp } from '../ui/Stamp'
import { useCopy } from '../ui/Toast'
import { Markdown } from './Markdown'
import { ToolCall } from './ToolCall'
import type { AttachmentKind, Message as ChatMessage, VNode } from './types'

export interface AttachmentMeta {
  filename: string
  mime: string
  size: number
  kind: AttachmentKind
}

export function kindOfMime(mime: string): AttachmentKind {
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'application/pdf') return 'pdf'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('text/')) return 'text'
  return 'other'
}

/** Datos de los adjuntos ya vistos (al subirlos o por HEAD), para no pedirlos de nuevo. */
const metaCache = new Map<string, Promise<AttachmentMeta | null>>()

export function rememberAttachment(id: string, meta: AttachmentMeta): void {
  metaCache.set(id, Promise.resolve(meta))
}

function filenameFrom(disposition: string | null): string {
  if (!disposition) return ''
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  if (star) {
    try {
      return decodeURIComponent(star[1]!)
    } catch {
      // cae al nombre ASCII
    }
  }
  return /filename="([^"]*)"/i.exec(disposition)?.[1] ?? ''
}

function attachmentMeta(id: string): Promise<AttachmentMeta | null> {
  let p = metaCache.get(id)
  if (!p) {
    p = fetch(`/api/attachments/${encodeURIComponent(id)}`, { method: 'HEAD', credentials: 'same-origin' }).then(
      (r) => {
        if (!r.ok) return null
        const mime = (r.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]!.trim()
        return { filename: filenameFrom(r.headers.get('content-disposition')) || id, mime, size: Number(r.headers.get('content-length') ?? 0), kind: kindOfMime(mime) }
      },
      () => null,
    )
    metaCache.set(id, p)
  }
  return p
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** Adjunto dentro de un mensaje: las imágenes se ven; el resto, como ficha con enlace. */
function AttachmentView({ id }: { id: string }) {
  const t = useT()
  const [meta, setMeta] = useState<AttachmentMeta | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void attachmentMeta(id).then((m) => live && setMeta(m))
    return () => {
      live = false
    }
  }, [id])
  const href = `/api/attachments/${encodeURIComponent(id)}`
  if (meta?.kind === 'image') {
    return (
      <a className="msg-image" href={href} target="_blank" rel="noopener noreferrer">
        <img src={href} alt={meta.filename} loading="lazy" />
      </a>
    )
  }
  return (
    <a className="msg-file" href={href} target="_blank" rel="noopener noreferrer">
      <span className="msg-file-kind">{meta ? t(`kind.${meta.kind}`) : '…'}</span>
      <span>{meta?.filename ?? id}</span>
      {meta ? <span className="meta">{formatBytes(meta.size)}</span> : null}
    </a>
  )
}

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const modelId = (ref: string | null) => (ref ? ref.slice(ref.indexOf(':') + 1) : '')

export interface MessageProps {
  message: ChatMessage
  /** Se está transmitiendo ahora (la región anuncia el texto a lectores de pantalla). */
  live: boolean
  /** El nodo de este mensaje, si llegó en un evento de esta sesión. */
  node: VNode | null
  /** Se puede regenerar o editar (no hay turno en curso y el mensaje está vigente). */
  canAct: boolean
  onRegenerate: (id: string) => void
  onEdit: (id: string, text: string) => Promise<boolean>
}

/**
 * Un mensaje como entrada de transcripción: número y hablante al margen en mono, el texto en la
 * columna, sin burbujas. Las notas del sistema van plegadas.
 */
export const Message = memo(function Message({ message, live, node, canAct, onRegenerate, onEdit }: MessageProps) {
  const t = useT()
  const copy = useCopy({ ok: t('toast.copied'), failed: t('toast.copyFailed') })
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [open, setOpen] = useState(false)
  const text = message.parts
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text)
    .join('')
  const speaker = t(message.role === 'user' ? 'chat.speaker.user' : message.role === 'assistant' ? 'chat.speaker.assistant' : 'chat.speaker.system')
  const labelId = `msg-${message.id}-who`

  // Las notas del sistema son anotaciones al margen de la transcripción, no turnos de habla.
  if (message.role === 'system') {
    return (
      <div className="msg" data-role="system" role="note" aria-labelledby={labelId}>
        <div className="msg-margin">
          <span className="msg-seq">{String(message.seq).padStart(3, '0')}</span>
          <span className="msg-who" id={labelId}>
            {speaker}
          </span>
        </div>
        <div className="msg-body">
          <button type="button" className="msg-note-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? t('chat.system.hide') : t('chat.system.show')}
          </button>
          {open ? <p className="msg-note">{text}</p> : null}
        </div>
      </div>
    )
  }

  const save = async () => {
    if (draft.trim() === '') return
    if (await onEdit(message.id, draft.trim())) setEditing(false)
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') setEditing(false)
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void save()
    }
  }

  return (
    <article className="msg" data-role={message.role} data-status={message.status} data-live={live || undefined} data-id={message.id} aria-labelledby={labelId}>
      <div className="msg-margin">
        <span className="msg-seq">{message.id.startsWith('local:') ? '···' : String(message.seq).padStart(3, '0')}</span>
        <span className="msg-who" id={labelId}>
          {speaker}
        </span>
        <span className="msg-meta">
          {time(message.createdAt)}
          {message.role === 'assistant' && message.model ? <span className="msg-model">{modelId(message.model)}</span> : null}
        </span>
      </div>
      <div className="msg-body" aria-live={live ? 'polite' : undefined} aria-busy={live || undefined}>
        {editing ? (
          <div className="msg-edit">
            <label className="sr-only" htmlFor={`edit-${message.id}`}>
              {t('chat.edit.label')}
            </label>
            <textarea id={`edit-${message.id}`} className="input msg-edit-input" value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} />
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void save()}>
                {t('chat.action.save')}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setEditing(false)}>
                {t('chat.action.cancel')}
              </Button>
            </div>
          </div>
        ) : (
          message.parts.map((p, i) => {
            switch (p.type) {
              case 'text':
                return p.text ? <Markdown key={i} text={p.text} copyLabel={t('chat.copy')} copiedLabel={t('toast.copied')} copyFailedLabel={t('toast.copyFailed')} loadImageLabel={t('chat.loadImage')} /> : null
              case 'reasoning':
                return p.text ? (
                  <details key={i} className="msg-reasoning">
                    <summary>{t('chat.reasoning')}</summary>
                    <p>{p.text}</p>
                  </details>
                ) : null
              case 'tool':
                return <ToolCall key={p.id} part={p} live={live} />
              case 'attachment':
                return <AttachmentView key={p.id} id={p.id} />
            }
          })
        )}
        {live && message.parts.length === 0 ? <span className="msg-caret" aria-hidden="true" /> : null}
        {node || message.nodeId ? <NodeLine id={(node?.id ?? message.nodeId)!} node={node} /> : null}
        <div className="msg-foot">
          {live ? <Stamp tone="draft">{t('chat.status.streaming')}</Stamp> : null}
          {message.status === 'aborted' ? <Stamp tone="muted">{t('chat.status.aborted')}</Stamp> : null}
          {message.status === 'error' ? <Stamp tone="error">{t('chat.status.error')}</Stamp> : null}
          {canAct && !editing && message.role === 'assistant' ? (
            <Button variant="quiet" onClick={() => onRegenerate(message.id)}>
              {message.status === 'error' ? t('problem.retry') : t('chat.action.regenerate')}
            </Button>
          ) : null}
          {canAct && !editing && message.role === 'user' ? (
            <Button
              variant="quiet"
              onClick={() => {
                setDraft(text)
                setEditing(true)
              }}
            >
              {t('chat.action.edit')}
            </Button>
          ) : null}
          {!live && text !== '' && !editing ? (
            <Button variant="quiet" onClick={() => void copy(text)}>
              {t('chat.action.copy')}
            </Button>
          ) : null}
        </div>
      </div>
    </article>
  )
})

/** Versión que dejó el mensaje; si tiene errores (y la conocemos), la lista. */
function NodeLine({ id, node }: { id: string; node: VNode | null }) {
  const t = useT()
  if (node?.hasErrors) {
    return (
      <div className="notice msg-node" data-tone="error" role="alert">
        <span className="notice-mark">{t('chat.version', { id: id.slice(0, 7) })}</span>
        <div>
          <p>{t('chat.version.errors', { id: id.slice(0, 7) })}</p>
          <ul className="msg-node-errors">
            {node.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      </div>
    )
  }
  return (
    <p className="msg-node-line">
      <Stamp tone="ok">
        {t('chat.version.label')} <span className="id">{id.slice(0, 7)}</span>
      </Stamp>
      {node?.summary ? <span>{node.summary}</span> : null}
    </p>
  )
}
