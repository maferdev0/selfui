import { useEffect, useId, useState } from 'react'
import { api } from '../api'
import { useT } from '../i18n'
import { Choice } from '../ui/Field'
import { Stamp } from '../ui/Stamp'
import type { DraftView } from './types'

/** Se pide un token nuevo este tiempo antes de que venza el actual (duran una hora). */
const REFRESH_BEFORE_MS = 5 * 60 * 1000

/**
 * Token de vista previa propio de un nodo o una propuesta, renovado antes de vencer. Cada iframe
 * usa el suyo: un token abre un solo id.
 */
export function usePreviewToken(kind: 'node' | 'proposal', id: string | null): string | null {
  const [token, setToken] = useState<{ id: string; token: string } | null>(null)
  useEffect(() => {
    if (!id) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      try {
        const r = await api<{ token: string; expiresAt: number }>(`/api/preview-token?${kind}=${encodeURIComponent(id)}`)
        if (!live) return
        setToken({ id, token: r.token })
        timer = setTimeout(() => void load(), Math.max(r.expiresAt - Date.now() - REFRESH_BEFORE_MS, 30_000))
      } catch {
        if (live) timer = setTimeout(() => void load(), 30_000)
      }
    }
    void load()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [kind, id])
  return token && token.id === id ? token.token : null
}

/** Atributos de todo iframe de vista previa: aislado (nunca `allow-same-origin`) y sin referrer. */
export const PREVIEW_FRAME = { sandbox: 'allow-scripts allow-forms', referrerPolicy: 'no-referrer' } as const

type Device = 'desktop' | 'mobile'

/**
 * El borrador actual en un iframe aislado, con selector de página y de dispositivo. Se recarga
 * con cada evento `node` (`reloadKey`).
 */
export function PreviewPane({ draft, reloadKey }: { draft: DraftView | null; reloadKey: number }) {
  const t = useT()
  const pageId = useId()
  const [page, setPage] = useState('/')
  const [device, setDevice] = useState<Device>('desktop')
  const token = usePreviewToken('node', draft?.id ?? null)
  const pages = draft?.pages ?? []
  const current = pages.includes(page) ? page : (pages[0] ?? '/')

  if (!draft) {
    return (
      <div className="pane-sheet">
        <p className="kicker">03 — {t('chat.stage.build')}</p>
        <p className="lead">{t('preview.empty')}</p>
      </div>
    )
  }
  const src = token ? `/preview/${token}/${encodeURIComponent(draft.id)}${current === '/' ? '/' : current}` : undefined
  return (
    <section className="preview" aria-label={t('preview.region')}>
      <div className="preview-bar">
        <Stamp tone={draft.hasErrors ? 'error' : 'draft'}>{draft.hasErrors ? t('chat.status.error') : t('preview.draft')}</Stamp>
        <span className="meta" title={draft.summary}>
          {draft.id.slice(0, 7)} · {draft.summary}
        </span>
        <span className="slug-spacer" />
        <label className="ticket-field" htmlFor={pageId}>
          <span className="ticket-label">{t('preview.page')}</span>
          <select id={pageId} className="ticket-select" value={current} onChange={(e) => setPage(e.target.value)} disabled={pages.length < 2}>
            {(pages.length > 0 ? pages : ['/']).map((p) => (
              <option key={p} value={p}>
                {decodeURIComponent(p)}
              </option>
            ))}
          </select>
        </label>
        <Choice<Device>
          legend={t('preview.device')}
          legendHidden
          name="preview-device"
          size="sm"
          value={device}
          onChange={setDevice}
          options={[
            { value: 'desktop', label: t('preview.desktop') },
            { value: 'mobile', label: t('preview.mobile') },
          ]}
        />
      </div>
      {draft.hasErrors ? (
        <div className="notice preview-errors" data-tone="error" role="alert">
          <span className="notice-mark">{t('chat.status.error')}</span>
          <div>
            <p>{t('preview.errors')}</p>
            <ul className="msg-node-errors">
              {draft.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      <div className="preview-stage" data-device={device}>
        <div className="preview-frame">
          {src ? <iframe key={`${draft.id}:${reloadKey}`} src={src} title={t('preview.frame')} {...PREVIEW_FRAME} /> : null}
        </div>
      </div>
    </section>
  )
}
