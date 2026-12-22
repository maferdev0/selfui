import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useT } from '../i18n'
import { PHONE, useMedia } from './breakpoints'
import { Cross, ExternalIcon, GearIcon, Logo, SidebarIcon, SignOutIcon } from './icons'

const COLLAPSED_KEY = 'selfui.sidebar'

/** Barra plegada a la columna de íconos: se recuerda en este navegador. */
export function useSidebarCollapsed(): [boolean, (v: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) === 'collapsed'
    } catch {
      return false
    }
  })
  const set = useCallback((v: boolean) => {
    setCollapsed(v)
    try {
      if (v) localStorage.setItem(COLLAPSED_KEY, 'collapsed')
      else localStorage.removeItem(COLLAPSED_KEY)
    } catch {
      // Sin almacenamiento: vale para esta pestaña.
    }
  }, [])
  return [collapsed, set]
}

export interface NavItem {
  key: string
  href: string
  label: string
  icon: ReactNode
  current: boolean
  onClick: (e: MouseEvent<HTMLAnchorElement>) => void
}

/** El engranaje de Ajustes, al pie junto a «Cerrar sesión». */
export interface SettingsLink {
  href: string
  label: string
  current: boolean
  onClick: (e: MouseEvent<HTMLAnchorElement>) => void
}

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Barra lateral de la consola: logo y nombre del sitio, las secciones con ícono y rótulo, y al pie
 * «Ver el sitio» (en otra pestaña) y «Cerrar sesión» con el engranaje de Ajustes a su derecha (plegada, uno sobre otro). En ancho se pliega a una columna de íconos (con `aria-label` y `title`);
 * en un teléfono es un cajón que abre el botón de menú: foco atrapado, Escape o el velo lo cierran
 * y la página no se desplaza detrás.
 */
export function Sidebar({
  siteName,
  items,
  settings,
  onViewSite,
  onSignOut,
  drawerOpen,
  onCloseDrawer,
  menuButtonId,
}: {
  siteName: string
  items: NavItem[]
  settings: SettingsLink
  /** «Ver el sitio»; null si todavía no hay ninguna versión. */
  onViewSite: (() => void) | null
  onSignOut: () => void
  drawerOpen: boolean
  onCloseDrawer: () => void
  /** Botón que abre el cajón: recibe el foco al cerrarlo. */
  menuButtonId: string
}) {
  const t = useT()
  const phone = useMedia(PHONE)
  const [collapsedPref, setCollapsed] = useSidebarCollapsed()
  const collapsed = collapsedPref && !phone
  const ref = useRef<HTMLElement>(null)
  const drawer = phone && drawerOpen
  const offCanvas = phone && !drawerOpen

  const close = useCallback(() => {
    onCloseDrawer()
    requestAnimationFrame(() => document.getElementById(menuButtonId)?.focus())
  }, [onCloseDrawer, menuButtonId])

  // Cajón abierto: el foco entra, Escape cierra y el fondo no se desplaza.
  useEffect(() => {
    if (!drawer) return
    ref.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [drawer, close])

  const trap = (e: KeyboardEvent<HTMLElement>) => {
    if (!drawer || e.key !== 'Tab') return
    const list = [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
    if (list.length === 0) return
    const first = list[0]!
    const last = list.at(-1)!
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <>
      {drawer ? <div className="sidebar-backdrop" aria-hidden="true" onClick={close} /> : null}
      <aside
        ref={ref}
        id="console-sidebar"
        className="sidebar"
        data-collapsed={collapsed || undefined}
        data-drawer={phone ? (drawerOpen ? 'open' : 'closed') : undefined}
        inert={offCanvas}
        aria-label={t('nav.sidebar')}
        {...(drawer ? { role: 'dialog', 'aria-modal': true } : {})}
        onKeyDown={trap}
      >
        <div className="sidebar-head">
          <div className="sidebar-brand" title={collapsed ? siteName : undefined}>
            <Logo size={24} />
            <h1 className="sidebar-label sidebar-site">{siteName}</h1>
          </div>
          {phone ? (
            <button type="button" className="icon-btn" aria-label={t('nav.close')} onClick={close}>
              <Cross size={14} />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn sidebar-toggle"
              aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
              title={collapsed ? t('nav.expand') : t('nav.collapse')}
              aria-expanded={!collapsed}
              aria-controls="console-nav"
              onClick={() => setCollapsed(!collapsed)}
            >
              <SidebarIcon />
            </button>
          )}
        </div>
        <nav id="console-nav" className="sidebar-nav" aria-label={t('nav.label')}>
          {items.map((it) => (
            <a
              key={it.key}
              href={it.href}
              className="sidebar-link"
              aria-current={it.current ? 'page' : undefined}
              aria-label={collapsed ? it.label : undefined}
              title={collapsed ? it.label : undefined}
              onClick={it.onClick}
            >
              <span className="sidebar-icon">{it.icon}</span>
              <span className="sidebar-label">{it.label}</span>
            </a>
          ))}
        </nav>
        <div className="sidebar-foot">
          {onViewSite ? (
            <button type="button" className="sidebar-link" aria-label={collapsed ? t('nav.viewSite') : undefined} title={collapsed ? t('nav.viewSite') : undefined} onClick={onViewSite}>
              <span className="sidebar-icon">
                <ExternalIcon />
              </span>
              <span className="sidebar-label">{t('nav.viewSite')}</span>
            </button>
          ) : null}
          <div className="sidebar-foot-row">
            <button type="button" className="sidebar-link" aria-label={collapsed ? t('nav.signOut') : undefined} title={collapsed ? t('nav.signOut') : undefined} onClick={onSignOut}>
              <span className="sidebar-icon">
                <SignOutIcon />
              </span>
              <span className="sidebar-label">{t('nav.signOut')}</span>
            </button>
            <a
              href={settings.href}
              className="icon-btn sidebar-gear"
              aria-label={settings.label}
              title={settings.label}
              aria-current={settings.current ? 'page' : undefined}
              onClick={settings.onClick}
            >
              <GearIcon size={18} />
            </a>
          </div>
        </div>
      </aside>
    </>
  )
}
