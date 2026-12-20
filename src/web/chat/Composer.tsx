import { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react'
import type { Capabilities, ModelEntry } from '../api'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { Cross } from '../ui/icons'
import { formatBytes, kindOfMime, rememberAttachment } from './Message'
import type { AttachmentKind } from './types'

/** Tope de subida del servidor (`MAX_UPLOAD_BYTES`). */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
/** Tipos que dependen del modelo; texto y "otros" se adjuntan siempre. */
const MODEL_KINDS = ['image', 'pdf', 'audio', 'video'] as const
type ModelKind = (typeof MODEL_KINDS)[number]
const SUGGESTIONS = 3

export interface Upload {
  key: string
  filename: string
  size: number
  progress: number
  status: 'uploading' | 'ready' | 'failed'
  error?: 'tooLarge' | 'failed'
  id?: string
  kind?: AttachmentKind
  xhr?: XMLHttpRequest
}

/**
 * Adjuntos del próximo mensaje: subida con progreso (XHR), quitar, y lo que el modelo no lee.
 * `untitled`: nombre (ya traducido) para un archivo que llega sin nombre.
 */
export function useUploads(untitled: string) {
  const [uploads, setUploads] = useState<Upload[]>([])
  const seq = useRef(0)

  const patch = useCallback((key: string, p: Partial<Upload>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...p } : u))), [])

  const add = useCallback(
    (files: Iterable<File>) => {
      for (const file of files) {
        const key = `u${++seq.current}`
        const name = file.name || untitled
        if (file.size > MAX_UPLOAD_BYTES) {
          setUploads((list) => [...list, { key, filename: name, size: file.size, progress: 0, status: 'failed', error: 'tooLarge' }])
          continue
        }
        const xhr = new XMLHttpRequest()
        setUploads((list) => [...list, { key, filename: name, size: file.size, progress: 0, status: 'uploading', xhr }])
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) patch(key, { progress: Math.round((e.loaded / e.total) * 100) })
        }
        xhr.onload = () => {
          if (xhr.status !== 201) return patch(key, { status: 'failed', error: xhr.status === 413 ? 'tooLarge' : 'failed', xhr: undefined })
          try {
            const a = JSON.parse(xhr.responseText) as { id: string; filename: string; mime: string; size: number; kind: AttachmentKind }
            rememberAttachment(a.id, { filename: a.filename, mime: a.mime, size: a.size, kind: a.kind ?? kindOfMime(a.mime) })
            patch(key, { status: 'ready', progress: 100, id: a.id, kind: a.kind, filename: a.filename, xhr: undefined })
          } catch {
            patch(key, { status: 'failed', error: 'failed', xhr: undefined })
          }
        }
        xhr.onerror = () => patch(key, { status: 'failed', error: 'failed', xhr: undefined })
        const form = new FormData()
        form.append('file', file, name)
        xhr.open('POST', '/api/attachments')
        xhr.withCredentials = true
        xhr.send(form)
      }
    },
    [patch, untitled],
  )

  const remove = useCallback((key: string) => {
    setUploads((list) => {
      list.find((u) => u.key === key)?.xhr?.abort()
      return list.filter((u) => u.key !== key)
    })
  }, [])

  const clear = useCallback(() => setUploads([]), [])
  return { uploads, add, remove, clear }
}
export type Uploads = ReturnType<typeof useUploads>

/** Tipos adjuntos que el modelo actual no lee. */
export function unsupportedKinds(uploads: Upload[], caps: Capabilities | null): ModelKind[] {
  if (!caps) return []
  const kinds = new Set(uploads.flatMap((u) => (u.status === 'ready' && u.kind ? [u.kind] : [])))
  return MODEL_KINDS.filter((k) => kinds.has(k) && !caps[k])
}

/** Modelos visibles que leen todos esos tipos. */
export function modelsReading(kinds: string[], models: ModelEntry[] | null, current: string | null): ModelEntry[] {
  return (models ?? []).filter((m) => m.ref !== current && kinds.every((k) => m.caps[k as ModelKind])).slice(0, SUGGESTIONS)
}

export interface ComposerHandle {
  focus: () => void
  /** Pone `text` en el compositor (si ya había algo, lo deja después) y enfoca. */
  prefill: (text: string) => void
}

export interface ComposerProps {
  running: boolean
  uploads: Uploads
  caps: Capabilities | null
  models: ModelEntry[] | null
  currentModel: string | null
  labelOf: (ref: string) => string
  onSwitchModel: (ref: string) => void
  onSend: (text: string, attachmentIds: string[]) => Promise<boolean>
  onStop: () => void
}

/**
 * Compositor: texto que crece, adjuntos (botón, pegar, soltar en la columna), enviar o detener.
 * Enter envía, Shift+Enter salta de línea y una composición de IME en curso no envía.
 */
export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(props, ref) {
  const { running, uploads, caps, models, currentModel, labelOf, onSwitchModel, onSend, onStop } = props
  const t = useT()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    prefill: (s: string) => {
      setText((cur) => (cur.trim() === '' ? s : `${s}${cur}`))
      requestAnimationFrame(() => {
        const el = area.current
        if (!el) return
        el.focus()
        el.setSelectionRange(el.value.length, el.value.length)
      })
    },
  }))

  // Crece con el texto hasta un tope; después, desplazamiento propio.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.4)}px`
  }, [text])

  const list = uploads.uploads
  const inFlight = list.some((u) => u.status === 'uploading')
  const ready = list.filter((u) => u.status === 'ready' && u.id)
  const unsupported = useMemo(() => unsupportedKinds(list, caps), [list, caps])
  const suggestions = useMemo(() => modelsReading(unsupported, models, currentModel), [unsupported, models, currentModel])
  const empty = text.trim() === '' && ready.length === 0
  const blocked = inFlight || unsupported.length > 0 || empty || sending
  const kindList = unsupported.map((k) => t(`kind.${k}`)).join(', ')

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (running || blocked) return
    setSending(true)
    const ok = await onSend(text.trim(), ready.map((u) => u.id!))
    setSending(false)
    if (ok) {
      setText('')
      uploads.clear()
    }
    area.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // keyCode 229: algunos navegadores marcan así la tecla que cierra una composición de IME.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    void submit()
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...(e.clipboardData?.files ?? [])]
    if (files.length === 0) return
    e.preventDefault()
    uploads.add(files)
  }

  return (
    <form className="composer" onSubmit={(e) => void submit(e)}>
      {list.length > 0 ? (
        <ul className="chips" aria-label={t('composer.attachments')}>
          {list.map((u) => (
            <li key={u.key} className="chip" data-status={u.status} data-unsupported={(u.kind && (unsupported as string[]).includes(u.kind)) || undefined}>
              <span className="chip-name">{u.filename}</span>
              <span className="chip-meta">
                {u.status === 'uploading'
                  ? t('composer.uploading', { pct: u.progress })
                  : u.status === 'ready'
                    ? `${t('composer.ready')} · ${u.kind ? t(`kind.${u.kind}`) : ''} · ${formatBytes(u.size)}`
                    : u.error === 'tooLarge'
                      ? t('composer.tooLarge')
                      : t('composer.failed')}
              </span>
              {u.status === 'uploading' ? <span className="chip-bar" style={{ width: `${u.progress}%` }} aria-hidden="true" /> : null}
              <button type="button" className="chip-remove" aria-label={t('composer.remove', { name: u.filename })} onClick={() => uploads.remove(u.key)}>
                <Cross size={10} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {unsupported.length > 0 ? (
        <div className="notice composer-warning" data-tone="error" role="alert">
          <span className="notice-mark">{t('problem.mark')}</span>
          <div className="grid gap-2">
            <p>{t('composer.unsupported', { kinds: kindList })}</p>
            {suggestions.length > 0 ? (
              <p className="flex flex-wrap items-center gap-3">
                <span className="meta">{t('composer.suggested')}</span>
                {suggestions.map((m) => (
                  <Button key={m.ref} size="sm" variant="secondary" onClick={() => onSwitchModel(m.ref)}>
                    {t('composer.useModel', { model: labelOf(m.ref) })}
                  </Button>
                ))}
              </p>
            ) : (
              <p className="meta">{t('composer.noSuggested')}</p>
            )}
          </div>
        </div>
      ) : null}
      <label className="sr-only" htmlFor="composer-text">
        {t('composer.label')}
      </label>
      <div className="composer-box">
        <textarea
          id="composer-text"
          ref={area}
          className="composer-input"
          rows={2}
          placeholder={t('composer.placeholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className="composer-bar">
          <input
            ref={fileInput}
            id="composer-files"
            type="file"
            multiple
            className="sr-only"
            aria-label={t('composer.attach')}
            onChange={(e) => {
              uploads.add([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
          <Button variant="secondary" size="sm" onClick={() => fileInput.current?.click()}>
            {t('composer.attach.short')}
          </Button>
          <span className="composer-hint" aria-hidden="true">
            {inFlight ? t('composer.waitUploads') : t('composer.hint')}
          </span>
          <span className="slug-spacer" />
          {running ? (
            <Button variant="secondary" onClick={onStop}>
              <span className="stop-square" aria-hidden="true" />
              {t('composer.stop')}
            </Button>
          ) : (
            <Button type="submit" disabled={blocked}>
              {t('composer.send')}
            </Button>
          )}
        </div>
      </div>
    </form>
  )
})
