import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

export type ToastTone = 'info' | 'error'
interface ToastState {
  id: number
  text: string
  tone: ToastTone
}

/** Cuánto se ve un aviso (ms). */
export const TOAST_MS = 2000

type Show = (text: string, tone?: ToastTone) => void
const Ctx = createContext<Show | null>(null)

/**
 * Avisos breves («Texto copiado»): uno a la vez, arriba al centro, ≈2 s. La región `role="status"`
 * (aria-live polite) existe siempre, así el lector la anuncia; nunca toma el foco. Sin movimiento si
 * se pide menos movimiento (las duraciones salen de los tokens).
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null)
  const seq = useRef(0)
  const show = useCallback<Show>((text, tone = 'info') => setToast({ id: ++seq.current, text, tone }), [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast((t) => (t?.id === toast.id ? null : t)), TOAST_MS)
    return () => clearTimeout(timer)
  }, [toast])
  const value = useMemo(() => show, [show])
  return createElement(
    Ctx.Provider,
    { value },
    children,
    <div key="toast-region" className="toast-region" role="status" aria-live="polite" aria-atomic="true">
      {toast ? (
        <div key={toast.id} className="toast" data-tone={toast.tone}>
          {toast.text}
        </div>
      ) : null}
    </div>,
  )
}

/** Muestra un aviso breve; fuera de un `ToastProvider` no hace nada. */
export function useToast(): Show {
  return useContext(Ctx) ?? noop
}
const noop: Show = () => {}

/** Copia al portapapeles y avisa con un toast (o con uno de error si no se pudo). */
export function useCopy(labels: { ok: string; failed: string }): (text: string) => Promise<boolean> {
  const toast = useToast()
  const { ok, failed } = labels
  return useCallback(
    async (text: string) => {
      try {
        if (!navigator.clipboard) throw new Error('sin portapapeles')
        await navigator.clipboard.writeText(text)
        toast(ok)
        return true
      } catch {
        toast(failed, 'error')
        return false
      }
    },
    [toast, ok, failed],
  )
}
