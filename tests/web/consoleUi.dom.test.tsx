// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nProvider, browserLocale } from '../../src/web/i18n'
import { ToastProvider, TOAST_MS, useCopy } from '../../src/web/ui/Toast'
import { ContextMenu, type MenuItem } from '../../src/web/ui/ContextMenu'
import { Sidebar, type NavItem } from '../../src/web/ui/Sidebar'
import { Composer, useUploads, type Uploads } from '../../src/web/chat/Composer'
import type { Models } from '../../src/web/chat/ModelPicker'
import { AppearanceSection } from '../../src/web/routes/Settings'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement
beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  localStorage.clear()
})
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  document.body.style.overflow = ''
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const render = (node: React.ReactNode) => {
  root = createRoot(host)
  act(() =>
    root!.render(
      <I18nProvider fallback="es">
        <ToastProvider>{node}</ToastProvider>
      </I18nProvider>,
    ),
  )
}
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T & HTMLElement>(sel)
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)]
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })))
const click = (el: Element) => act(() => void (el as HTMLElement).click())
const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)))
}

describe('Toast', () => {
  function Copier({ text = 'hola' }: { text?: string }) {
    const copy = useCopy({ ok: 'Texto copiado', failed: 'No se pudo copiar' })
    return (
      <button type="button" onClick={() => void copy(text)}>
        copiar
      </button>
    )
  }

  it('al copiar avisa «Texto copiado» en una región role=status polite, sin tomar el foco, y se va a los 2 s', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    render(<Copier />)
    const region = $('.toast-region')!
    expect(region.getAttribute('role')).toBe('status')
    expect(region.getAttribute('aria-live')).toBe('polite')
    expect(region.textContent).toBe('')
    const button = $('button')!
    button.focus()
    vi.useFakeTimers()
    await act(async () => button.click())
    expect(writeText).toHaveBeenCalledWith('hola')
    expect(region.textContent).toBe('Texto copiado')
    expect($('.toast')!.dataset.tone).toBe('info')
    expect(document.activeElement).toBe(button)
    act(() => void vi.advanceTimersByTime(TOAST_MS - 50))
    expect(region.textContent).toBe('Texto copiado')
    act(() => void vi.advanceTimersByTime(100))
    expect(region.textContent).toBe('')
    expect(TOAST_MS).toBe(2000)
  })

  it('si el portapapeles falla, el aviso es de error', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => Promise.reject(new Error('no'))) } })
    render(<Copier />)
    await act(async () => $('button')!.click())
    expect($('.toast')!.textContent).toBe('No se pudo copiar')
    expect($('.toast')!.dataset.tone).toBe('error')
  })
})

describe('ContextMenu', () => {
  function Harness({ items }: { items: MenuItem[] }) {
    const [at, setAt] = useState<{ x: number; y: number } | null>(null)
    return (
      <>
        <button type="button" id="opener" onClick={() => setAt({ x: 5000, y: 5000 })}>
          abrir
        </button>
        <p id="outside">afuera</p>
        <ContextMenu at={at} items={items} label="Acciones" onClose={() => setAt(null)} />
      </>
    )
  }
  const setup = () => {
    const copy = vi.fn()
    const search = vi.fn()
    render(
      <Harness
        items={[
          { id: 'copy', label: 'Copiar', onSelect: copy },
          { id: 'search', label: 'Buscar', onSelect: search },
        ]}
      />,
    )
    const opener = $('#opener')!
    opener.focus()
    click(opener)
    return { copy, search, opener }
  }

  it('es role=menu con menuitems, enfoca el primero y queda dentro del viewport', () => {
    setup()
    const menu = $('[role="menu"]')!
    expect(menu.getAttribute('aria-label')).toBe('Acciones')
    expect($$('[role="menuitem"]').map((b) => b.textContent)).toEqual(['Copiar', 'Buscar'])
    expect(document.activeElement?.textContent).toBe('Copiar')
    const left = parseFloat(menu.style.left)
    const top = parseFloat(menu.style.top)
    expect(left).toBeLessThanOrEqual(window.innerWidth - 8)
    expect(top).toBeLessThanOrEqual(window.innerHeight - 8)
  })

  it('flechas, Inicio y Fin recorren; Enter elige y cierra', () => {
    const { search, copy } = setup()
    key(document.activeElement!, 'ArrowDown')
    expect(document.activeElement?.textContent).toBe('Buscar')
    key(document.activeElement!, 'ArrowDown')
    expect(document.activeElement?.textContent).toBe('Copiar')
    key(document.activeElement!, 'ArrowUp')
    expect(document.activeElement?.textContent).toBe('Buscar')
    key(document.activeElement!, 'Home')
    expect(document.activeElement?.textContent).toBe('Copiar')
    key(document.activeElement!, 'End')
    expect(document.activeElement?.textContent).toBe('Buscar')
    click(document.activeElement!)
    expect(search).toHaveBeenCalledTimes(1)
    expect(copy).not.toHaveBeenCalled()
    expect($('[role="menu"]')).toBeNull()
  })

  it('Escape cierra y devuelve el foco', () => {
    const { opener } = setup()
    key(document.activeElement!, 'Escape')
    expect($('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('tocar afuera o desplazar cierra', () => {
    setup()
    act(() => void $('#outside')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })))
    expect($('[role="menu"]')).toBeNull()
    click($('#opener')!)
    expect($('[role="menu"]')).not.toBeNull()
    act(() => void window.dispatchEvent(new Event('scroll')))
    expect($('[role="menu"]')).toBeNull()
  })
})

describe('Sidebar', () => {
  const items = (): NavItem[] =>
    ['Chat', 'Versiones', 'Contenido', 'Envíos', 'Archivos'].map((label, i) => ({ key: label, href: `/${i}`, label, icon: null, current: i === 0, onClick: (e) => e.preventDefault() }))
  const phone = (matches: boolean) =>
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: matches && q.includes('640'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))

  function Shell({ initial = false, settingsCurrent = false }: { initial?: boolean; settingsCurrent?: boolean }) {
    const [open, setOpen] = useState(initial)
    return (
      <>
        <button type="button" id="menu-toggle" onClick={() => setOpen(true)}>
          menú
        </button>
        <Sidebar
          siteName="Taller"
          items={items()}
          settings={{ href: '/settings', label: 'Ajustes', current: settingsCurrent, onClick: (e) => e.preventDefault() }}
          onSignOut={() => {}}
          drawerOpen={open} onCloseDrawer={() => setOpen(false)} menuButtonId="menu-toggle" />
      </>
    )
  }

  it('cinco secciones con la actual marcada y «Cerrar sesión» al pie', () => {
    phone(false)
    render(<Shell />)
    const links = $$('nav[aria-label="Secciones"] a')
    expect(links.map((a) => a.textContent)).toEqual(['Chat', 'Versiones', 'Contenido', 'Envíos', 'Archivos'])
    expect(links[0]!.getAttribute('aria-current')).toBe('page')
    expect($$('button').some((b) => b.textContent === 'Cerrar sesión')).toBe(true)
    expect($('h1')!.textContent).toBe('Taller')
  })

  it('plegarla se recuerda; plegada, cada sección tiene nombre accesible', () => {
    phone(false)
    render(<Shell />)
    const toggle = $('button[aria-label="Plegar la barra lateral"]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    click(toggle)
    expect($('#console-sidebar')!.hasAttribute('data-collapsed')).toBe(true)
    expect(localStorage.getItem('selfui.sidebar')).toBe('collapsed')
    expect($$('nav a').map((a) => a.getAttribute('aria-label'))).toEqual(['Chat', 'Versiones', 'Contenido', 'Envíos', 'Archivos'])
    act(() => root!.unmount())
    render(<Shell />)
    expect($('#console-sidebar')!.hasAttribute('data-collapsed')).toBe(true)
    click($('button[aria-label="Desplegar la barra lateral"]')!)
    expect(localStorage.getItem('selfui.sidebar')).toBeNull()
  })

  it('en el teléfono es un cajón: inerte cerrado; abierto atrapa el foco, bloquea el scroll y Escape lo cierra', async () => {
    phone(true)
    render(<Shell />)
    const aside = $('#console-sidebar')!
    expect(aside.dataset.drawer).toBe('closed')
    expect(aside.inert).toBe(true)
    click($('#menu-toggle')!)
    expect(aside.dataset.drawer).toBe('open')
    expect(aside.inert).toBe(false)
    expect(aside.getAttribute('role')).toBe('dialog')
    expect(aside.getAttribute('aria-modal')).toBe('true')
    expect(document.body.style.overflow).toBe('hidden')
    const focusable = [...aside.querySelectorAll<HTMLElement>('a[href], button')]
    expect(document.activeElement).toBe(focusable[0])
    // Tab desde el último vuelve al primero; Shift+Tab desde el primero va al último.
    focusable.at(-1)!.focus()
    key(focusable.at(-1)!, 'Tab')
    expect(document.activeElement).toBe(focusable[0])
    key(focusable[0]!, 'Tab', { shiftKey: true })
    expect(document.activeElement).toBe(focusable.at(-1))
    key(document.activeElement!, 'Escape')
    await flush()
    expect(aside.dataset.drawer).toBe('closed')
    expect(document.body.style.overflow).toBe('')
    expect(document.activeElement).toBe($('#menu-toggle'))
  })

  it('el engranaje de Ajustes está al pie, en la misma fila que «Cerrar sesión»; marcado cuando es la pantalla actual', () => {
    phone(false)
    render(<Shell settingsCurrent />)
    const foot = $('.sidebar-foot')!
    const gear = foot.querySelector<HTMLAnchorElement>('a[aria-label="Ajustes"]')!
    expect(gear).toBeTruthy()
    expect(gear.getAttribute('href')).toBe('/settings')
    expect(gear.getAttribute('title')).toBe('Ajustes')
    expect(gear.getAttribute('aria-current')).toBe('page')
    const signOut = [...foot.querySelectorAll('button')].find((b) => b.textContent === 'Cerrar sesión')!
    // La misma fila: comparten el contenedor.
    expect(gear.parentElement).toBe(signOut.parentElement)
    expect(foot.querySelector('.sidebar-foot-row')).toBe(gear.parentElement)
    act(() => root!.unmount())
    render(<Shell />)
    expect($('a[aria-label="Ajustes"]')!.hasAttribute('aria-current')).toBe(false)
  })

  it('el velo cierra el cajón', () => {
    phone(true)
    render(<Shell initial />)
    click($('.sidebar-backdrop')!)
    expect($('#console-sidebar')!.dataset.drawer).toBe('closed')
  })
})

describe('Compositor: adjuntos', () => {
  const models: Models = { list: [], current: null, effort: 'medium', caps: null, labelOf: (r) => r, setModel: async () => true, error: false }
  class FakeXHR {
    upload = { onprogress: null }
    status = 0
    responseText = ''
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    open() {}
    send() {}
    abort = vi.fn()
    withCredentials = false
  }

  function Harness({ onUploads }: { onUploads: (u: Uploads) => void }) {
    const uploads = useUploads('archivo')
    onUploads(uploads)
    const ref = useRef(null)
    return <Composer ref={ref} running={false} uploads={uploads} models={models} onSend={async () => true} onStop={() => {}} />
  }

  it('una imagen muestra su miniatura (blob:) y quitarla por teclado revoca la URL', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR)
    const created: string[] = []
    const createObjectURL = vi.fn(() => (created.push(`blob:x/${created.length}`), created.at(-1)!))
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }))
    let uploads!: Uploads
    render(<Harness onUploads={(u) => (uploads = u)} />)
    act(() => uploads.add([new File(['png'], 'foto.png', { type: 'image/png' }), new File(['txt'], 'notas.txt', { type: 'text/plain' })]))
    const thumb = $<HTMLImageElement>('.chip-thumb')!
    expect(thumb.getAttribute('src')).toBe('blob:x/0')
    expect(createObjectURL).toHaveBeenCalledTimes(1) // solo la imagen
    const fileChip = $$('.chip').find((c) => c.dataset.kind === 'file')!
    expect(fileChip.querySelector('.chip-name')!.textContent).toBe('notas.txt')
    // Progreso visible mientras sube.
    expect($('.chip-bar')).not.toBeNull()
    const remove = $('button[aria-label="Quitar foto.png"]')!
    expect(remove.tagName).toBe('BUTTON')
    remove.focus()
    click(remove)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:x/0')
    expect($('.chip-thumb')).toBeNull()
    expect($$('.chip')).toHaveLength(1)
  })

  it('al desmontar, ninguna miniatura queda viva; una falla se ve en el adjunto', () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR)
    const createObjectURL = vi.fn(() => 'blob:y')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }))
    let uploads!: Uploads
    render(<Harness onUploads={(u) => (uploads = u)} />)
    act(() => uploads.add([{ name: 'enorme.png', type: 'image/png', size: 10 ** 10 } as File]))
    expect($('.chip')!.dataset.status).toBe('failed')
    expect($('.chip')!.textContent).toContain('Supera 50 MB')
    act(() => root!.unmount())
    root = null
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:y')
  })
})

describe('Ajustes: apariencia', () => {
  it('tema e idioma se eligen ahí, se aplican al instante y se recuerdan', () => {
    render(<AppearanceSection />)
    const radio = (name: string) => $$('input[type="radio"]').find((r) => r.closest('label')?.textContent === name) as HTMLInputElement
    expect(radio('Auto').checked).toBe(true)
    click(radio('Oscuro'))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('selfui.theme')).toBe('dark')
    click(radio('English'))
    expect(document.documentElement.lang).toBe('en')
    expect(localStorage.getItem('selfui.locale')).toBe('en')
    expect($('h2')!.textContent).toBe('Appearance')
    click(radio('Auto'))
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })

  it('antes de entrar, el idioma sale del navegador', () => {
    vi.stubGlobal('navigator', { ...navigator, language: 'es-UY', languages: ['es-UY'] })
    expect(browserLocale()).toBe('es')
    vi.stubGlobal('navigator', { ...navigator, language: 'de-DE', languages: ['de-DE'] })
    expect(browserLocale()).toBe('en')
  })
})
