import type { Locator, Page } from '@playwright/test'

/** Anchos que se revisan: dos teléfonos, una tableta en vertical y un escritorio. */
export const SIZES = [
  { name: '320×640', width: 320, height: 640, touch: true, phone: true },
  { name: '390×844', width: 390, height: 844, touch: true, phone: true },
  { name: '768×1024', width: 768, height: 1024, touch: true, phone: false },
  { name: '1280×800', width: 1280, height: 800, touch: false, phone: false },
] as const
export type Size = (typeof SIZES)[number]

/** Opciones de contexto para un tamaño: los táctiles emulan un teléfono (puntero grueso, sin hover). */
export const contextFor = (s: Size) => ({ viewport: { width: s.width, height: s.height }, hasTouch: s.touch, isMobile: s.touch })

/**
 * Lo que se ve mal a este ancho, como lista legible (vacía si está todo bien):
 * - la página se desplaza a lo ancho (`scrollingElement.scrollWidth > innerWidth`);
 * - una columna principal se desplaza a lo ancho (`scrollWidth > clientWidth`);
 * - algo visible se sale del ancho sin estar dentro de un desplazador horizontal pensado como tal;
 * - con puntero grueso: objetivos de menos de 44×44 o controles que solo aparecen con hover;
 * - en teléfonos: campos con letra de menos de 16 px (iOS hace zoom al enfocarlos).
 */
export async function audit(page: Page, size: Size): Promise<string[]> {
  // tsx (esbuild con keepNames) envuelve las funciones internas en `__name`, que la página no tiene.
  await page.evaluate('globalThis.__name ??= (f) => f')
  // Lo que está entrando (un diálogo que aparece) se mide ya quieto; las animaciones infinitas no se esperan.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))))
  return page.evaluate(
    ([touch, phone]) => {
      const out: string[] = []
      const vw = window.innerWidth
      const se = document.scrollingElement!
      if (se.scrollWidth > vw) out.push(`la página se desplaza a lo ancho: ${se.scrollWidth} > ${vw}`)
      const hidden = (el: Element) => el.closest('[hidden], [inert], .sr-only, dialog:not([open])') !== null
      const shown = (el: Element, opacity = true) => {
        const r = el.getBoundingClientRect()
        return r.width > 0 && r.height > 0 && !hidden(el) && el.checkVisibility({ opacityProperty: opacity, visibilityProperty: true })
      }
      const name = (el: Element) => {
        const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).join('.')}` : ''
        const text = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 32)
        return `${el.tagName.toLowerCase()}${cls}${text ? ` «${text}»` : ''}`
      }
      // Solo los desplazadores horizontales pensados como tales justifican que algo se salga del ancho.
      // Una columna principal con scroll (`.work-main`, `.chat-pane`, …) no: si se desplaza a lo ancho,
      // en la práctica es la página la que se desplaza (la `.console-shell` recorta, así que el
      // `scrollingElement` nunca lo nota).
      const SCROLLERS = '.table-scroll, .md-code pre, .tool-body pre, .file-text, .chat-screen .ticket, .work-index, .console-nav, .thumb, .vthumb, .preview-fit'
      const contained = (el: Element) => {
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
          // Recortar a propósito (overflow hidden/clip, como el «…» de un resumen) no desplaza nada; la
          // `.console-shell` recorta todo, así que no cuenta: lo que ella corta se pierde.
          const ox = getComputedStyle(a).overflowX
          const clips = (ox === 'hidden' || ox === 'clip') && !a.classList.contains('console-shell')
          if (!clips && !a.matches(SCROLLERS)) continue
          const r = a.getBoundingClientRect()
          if (r.left >= -1 && r.right <= vw + 1) return true
        }
        return false
      }
      for (const col of document.querySelectorAll('.work-main, .chat-pane, div.transcript, .versions-side, .versions-tree-col, .dialog-body')) {
        if (!shown(col, false)) continue
        if (col.scrollWidth > col.clientWidth + 1) out.push(`la columna se desplaza a lo ancho: ${name(col).slice(0, 48)} ${col.scrollWidth} > ${col.clientWidth}`)
      }
      const outside = new Set<Element>()
      for (const el of document.body.querySelectorAll('*')) {
        if (!shown(el, false)) continue
        const r = el.getBoundingClientRect()
        if (r.right <= vw + 1 && r.left >= -1) continue
        if (contained(el)) continue
        outside.add(el)
        if (el.parentElement && outside.has(el.parentElement)) continue
        out.push(`se sale del ancho: ${name(el)} (${Math.round(r.left)}…${Math.round(r.right)})`)
      }
      if (touch) {
        const targets = document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, [role=tab], [role=separator][tabindex]')
        for (const el of targets) {
          if (el.closest('.md')) continue // enlaces dentro de un párrafo: exentos (WCAG 2.5.8)
          const box = el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox') ? (el.closest('label') ?? el) : el
          if (!shown(box, false)) continue
          if (!shown(box)) {
            out.push(`solo aparece con hover: ${name(box)}`)
            continue
          }
          const r = box.getBoundingClientRect()
          if (r.width < 43.5 || r.height < 43.5) out.push(`objetivo chico: ${name(box)} ${Math.round(r.width)}×${Math.round(r.height)}`)
        }
      }
      if (phone) {
        for (const el of document.querySelectorAll('input, select, textarea')) {
          if (el instanceof HTMLInputElement && ['radio', 'checkbox', 'file', 'hidden'].includes(el.type)) continue
          if (!shown(el)) continue
          const px = parseFloat(getComputedStyle(el).fontSize)
          if (px < 16) out.push(`letra del campo < 16 px: ${name(el)} ${px}px`)
        }
      }
      return out
    },
    [size.touch, size.phone] as const,
  )
}

/** El control principal se puede traer a la vista y entra entero en el viewport. */
export async function inViewport(page: Page, control: Locator): Promise<string | null> {
  await control.scrollIntoViewIfNeeded()
  const box = await control.boundingBox()
  const vp = page.viewportSize()!
  if (!box) return 'sin caja (no se ve)'
  const fits = box.x >= -1 && box.y >= -1 && box.x + box.width <= vp.width + 1 && box.y + box.height <= vp.height + 1
  return fits ? null : `fuera del viewport: ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}×${Math.round(box.height)} en ${vp.width}×${vp.height}`
}
