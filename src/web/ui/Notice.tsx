import type { ReactNode } from 'react'

/** Aviso en línea: caja con borde, roja si es un error. `error` se anuncia de inmediato. */
export function Notice({ tone = 'info', mark, children }: { tone?: 'info' | 'error'; mark: string; children: ReactNode }) {
  return (
    <div className="notice" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="notice-mark">{mark}</span>
      <div>{children}</div>
    </div>
  )
}
