import { useEffect, useRef, type ReactNode } from 'react'
import { useT, type MessageKey } from '../i18n'
import { Button } from './Button'

/**
 * Pantalla de trabajo de la consola (contenido, envíos, archivos, ajustes): boleta con el nombre y
 * los datos en mono, y una mesa en dos — índice a la izquierda (filete de tinta) y la hoja.
 */
export function WorkScreen({ title, meta, actions, index, children }: { title: string; meta?: ReactNode; actions?: ReactNode; index?: ReactNode; children: ReactNode }) {
  return (
    <div className="work-screen">
      <div className="ticket">
        <span className="ticket-label">{title}</span>
        {meta ? <span className="meta">{meta}</span> : null}
        <span className="slug-spacer" />
        {actions}
      </div>
      <div className="work-desk" data-index={index ? 'yes' : 'no'}>
        {index ? <div className="work-index-col">{index}</div> : null}
        <div className="work-main">
          <div className="work-sheet">{children}</div>
        </div>
      </div>
    </div>
  )
}

export interface WorkIndexItem {
  key: string
  title: string
  meta?: string
  /** Sello o marca a la derecha (p. ej. envíos sin leer). */
  mark?: ReactNode
}

/** Índice de la mesa: renglones con filete, el actual con la barra de acento y `aria-current`. */
export function WorkIndex({ label, items, current, onSelect }: { label: string; items: WorkIndexItem[]; current: string | null; onSelect: (key: string) => void }) {
  // En angosto el índice es una tira que se desplaza a lo ancho: el renglón actual, a la vista.
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('[aria-current="true"]')
    const strip = list.current
    if (!el || !strip || strip.scrollWidth <= strip.clientWidth) return
    strip.scrollLeft += el.getBoundingClientRect().left - strip.getBoundingClientRect().left - 16
  }, [current])
  return (
    <nav aria-label={label}>
      <p className="work-index-label">{label}</p>
      <ul ref={list} className="work-index">
        {items.map((it) => (
          <li key={it.key}>
            <button type="button" aria-current={it.key === current ? 'true' : undefined} onClick={() => onSelect(it.key)}>
              <span className="work-index-title">{it.title}</span>
              {it.meta ? <span className="work-index-meta">{it.meta}</span> : null}
              {it.mark ? <span className="work-index-mark">{it.mark}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

const KNOWN: Record<string, MessageKey> = {
  busy: 'work.error.busy',
  branch_limit: 'problem.branchLimit',
  fork_depth: 'problem.forkDepth',
  draft_moved: 'work.error.draftMoved',
  not_found: 'work.error.notFound',
  invalid_path: 'work.error.invalidPath',
  offline: 'versions.error.offline',
}

/**
 * Aviso de una acción rechazada, con el código conocido en palabras; `fork_depth` lleva al historial
 * de los ajustes, donde se sube el límite.
 */
export function WorkProblem({ code, onDismiss, onOpenHistorySettings }: { code: string; onDismiss: () => void; onOpenHistorySettings?: () => void }) {
  const t = useT()
  return (
    <div className="notice work-problem" data-tone="error" role="alert">
      <span className="notice-mark">{t('problem.mark')}</span>
      <div className="grid gap-2">
        <p>{KNOWN[code] ? t(KNOWN[code]) : t('versions.error.other', { code })}</p>
        {code === 'fork_depth' && onOpenHistorySettings ? (
          <p>
            <Button variant="quiet" onClick={onOpenHistorySettings}>
              {t('settings.history.open')}
            </Button>
          </p>
        ) : null}
      </div>
      <button type="button" className="chat-problem-close" aria-label={t('problem.dismiss')} onClick={onDismiss}>
        ×
      </button>
    </div>
  )
}

/** Tamaño legible en mono: B, KB, MB. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
