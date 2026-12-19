import type { ReactNode } from 'react'

/**
 * Sello de estado. El acento se reserva para `published` (lleno) y `error` (rayado); `draft` va
 * con filete discontinuo. El texto siempre dice el estado: el color nunca es la única señal.
 */
export type StampTone = 'draft' | 'published' | 'error' | 'ok' | 'muted'

export function Stamp({ tone, children }: { tone: StampTone; children: ReactNode }) {
  return (
    <span className="stamp" data-tone={tone}>
      {children}
    </span>
  )
}
