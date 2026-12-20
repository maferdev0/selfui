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
 * estaba. Superficie redondeada con sombra sobre un velo; las acciones en una franja al pie.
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
        <h2 id={titleId} className="dialog-title">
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
