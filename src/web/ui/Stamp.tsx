import type { ReactNode } from 'react'

/**
 * Pill de estado: un punto de color y el estado escrito (`published` azul, `error` rojo, `draft`
 * ámbar, `ok` verde, `muted` hueco). El texto siempre dice el estado: el color nunca es la única señal.
 */
export type StampTone = 'draft' | 'published' | 'error' | 'ok' | 'muted'

export function Stamp({ tone, children }: { tone: StampTone; children: ReactNode }) {
  return (
    <span className="stamp" data-tone={tone}>
      {children}
    </span>
  )
}
