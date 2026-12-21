import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

export interface MenuItem {
  id: string
  label: string
  icon?: ReactNode
  onSelect: () => void
}

const MARGIN = 8

/**
 * Menú contextual propio: `role="menu"` con sus `menuitem`, el primero con foco al abrir, flechas
 * (y Inicio/Fin) para recorrerlo, Enter o Espacio para elegir, Escape para cerrar. Se cierra al
 * tocar afuera, al desplazar o al cambiar el tamaño, y siempre queda dentro del viewport. Al cerrar,
 * el foco vuelve a donde estaba.
 */
export function ContextMenu({ at, items, label, onClose }: { at: { x: number; y: number } | null; items: MenuItem[]; label: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  // Dentro del viewport: se mide ya dibujado y se corre hacia adentro antes de pintar (sin estado,
  // así el menú es visible cuando recibe el foco).
  useLayoutEffect(() => {
    const el = ref.current
    if (!at || !el) return
    el.style.left = `${Math.max(MARGIN, Math.min(at.x, window.innerWidth - el.offsetWidth - MARGIN))}px`
    el.style.top = `${Math.max(MARGIN, Math.min(at.y, window.innerHeight - el.offsetHeight - MARGIN))}px`
  }, [at])

  useEffect(() => {
    if (!at) return
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
    const close = () => onClose()
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [at, onClose])

  if (!at) return null

  const choose = (item: MenuItem) => {
    onClose()
    item.onSelect()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const i = list.indexOf(document.activeElement as HTMLElement)
    let next = -1
    if (e.key === 'ArrowDown') next = (i + 1) % list.length
    else if (e.key === 'ArrowUp') next = (i - 1 + list.length) % list.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = list.length - 1
    else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      onClose()
      returnTo.current?.focus({ preventScroll: true })
      return
    } else return
    e.preventDefault()
    list[next]?.focus()
  }

  return (
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      aria-label={label}
      style={{ left: at.x, top: at.y }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item) => (
        <button key={item.id} type="button" role="menuitem" tabIndex={-1} className="context-menu-item" onClick={() => choose(item)}>
          {item.icon ? <span className="context-menu-icon">{item.icon}</span> : null}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  )
}
