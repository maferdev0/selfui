import { useEffect, useId, useRef, useState } from 'react'
import { api } from '../api'
import { useT } from '../i18n'
import { PHONE } from '../ui/breakpoints'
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

export type Device = 'desktop' | 'tablet' | 'mobile'
/** Ancho al que se dibuja cada dispositivo; el escritorio llena el panel si es más ancho. */
export const DEVICE_WIDTH: Record<Device, number> = { desktop: 1280, tablet: 768, mobile: 390 }
/** Alto de pantalla de los dispositivos de mano (el escritorio usa todo el alto del panel). */
const DEVICE_HEIGHT: Record<Device, number | null> = { desktop: null, tablet: 1024, mobile: 844 }

/** Selector de dispositivo de la vista previa (también en la propuesta agrandada). */
export function DeviceChoice({ value, onChange, name }: { value: Device; onChange: (d: Device) => void; name: string }) {
  const t = useT()
  return (
    <Choice<Device>
      legend={t('preview.device')}
      legendHidden
      name={name}
      size="sm"
      value={value}
      onChange={onChange}
      options={[
        { value: 'desktop', label: t('preview.desktop') },
        { value: 'tablet', label: t('preview.tablet') },
        { value: 'mobile', label: t('preview.mobile') },
      ]}
    />
  )
}

/** Dispositivo inicial de una vista previa: en un teléfono, móvil (lo que más se va a mirar ahí); si no, escritorio. */
export const initialDevice = (): Device => (typeof matchMedia === 'function' && matchMedia(PHONE).matches ? 'mobile' : 'desktop')

/**
 * El sitio en un iframe al ancho del dispositivo. Si el lugar es más angosto, se reduce a escala
 * (como una prueba achicada, con la escala anotada debajo) en vez de desbordar; nunca se agranda.
 */
export function DeviceFrame({ device, src, title, frameKey }: { device: Device; src: string | undefined; title: string; frameKey: string }) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = box.current
    if (!el) return
    // Menos el filete del cuadro (1 px por lado), que va por fuera del iframe. Oculto (la otra pestaña
    // del chat, otra sección) mide 0: se guarda el último tamaño, así el iframe no se desmonta ni recarga.
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === 0 || el.clientHeight === 0) return
      setSize({ w: Math.max(0, el.clientWidth - 2), h: Math.max(0, el.clientHeight - 2) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const width = device === 'desktop' ? Math.max(DEVICE_WIDTH.desktop, size.w) : DEVICE_WIDTH[device]
  const scale = size.w > 0 ? Math.min(1, size.w / width) : 0
  const cap = DEVICE_HEIGHT[device]
  const height = scale > 0 ? Math.floor(cap ? Math.min(cap, size.h / scale) : size.h / scale) : 0
  return (
    <div ref={box} className="preview-fit" data-device={device}>
      {scale > 0 ? (
        <div className="preview-frame" style={{ width: Math.floor(width * scale), height: Math.floor(height * scale) }}>
          {src ? (
            <iframe
              key={frameKey}
              src={src}
              title={title}
              style={{ width, height, transform: scale < 1 ? `scale(${scale})` : undefined }}
              {...PREVIEW_FRAME}
            />
          ) : null}
          <span className="preview-scale" aria-hidden="true">
            {width} px{scale < 1 ? ` · ${t('preview.scale', { pct: Math.round(scale * 100) })}` : ''}
          </span>
        </div>
      ) : null}
    </div>
  )
}

/**
 * El borrador actual en un iframe aislado, con selector de página y de dispositivo. Se recarga
 * con cada evento `node` (`reloadKey`).
 */
export function PreviewPane({ draft, reloadKey }: { draft: DraftView | null; reloadKey: number }) {
  const t = useT()
  const pageId = useId()
  const [page, setPage] = useState('/')
  const [device, setDevice] = useState<Device>(initialDevice)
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
        <DeviceChoice name="preview-device" value={device} onChange={setDevice} />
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
      <div className="preview-stage">
        <DeviceFrame device={device} src={src} title={t('preview.frame')} frameKey={`${draft.id}:${reloadKey}`} />
      </div>
    </section>
  )
}
