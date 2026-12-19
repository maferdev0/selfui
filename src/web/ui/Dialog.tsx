import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Button } from './Button'

export interface DialogProps {
  open: boolean
  title: string
  onClose: () => void
  closeLabel: string
  children: ReactNode
  /** Acciones al pie (a la derecha). */
  actions?: ReactNode
}

/**
 * Diálogo modal sobre `<dialog>` nativo: atrapa el foco, Esc cierra y el foco vuelve a donde
 * estaba. Sin sombra: un filete de tinta y el papel atenuado detrás.
 */
export function Dialog({ open, title, onClose, closeLabel, children, actions }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className="dialog-head">
        <h2 id={titleId} className="caps">
          {title}
        </h2>
        <Button variant="quiet" onClick={onClose}>
          {closeLabel}
        </Button>
      </div>
      <div className="dialog-body">{children}</div>
      {actions ? <div className="dialog-foot">{actions}</div> : null}
    </dialog>
  )
}
