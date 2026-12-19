// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Markdown } from '../../src/web/chat/Markdown'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

function mount(md: string): HTMLElement {
  const el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
  act(() => root!.render(<Markdown text={md} copyLabel="Copiar" copiedLabel="Copiado" loadImageLabel="Cargar imagen" />))
  return el
}

const srcs = (el: HTMLElement) => [...el.querySelectorAll('img')].map((i) => i.getAttribute('src'))

describe('imágenes remotas en el Markdown del asistente', () => {
  it('se cargan solo al activarlas, una por una, sin referrer', () => {
    const el = mount('![uno](https://a.example/1.png) ![dos](https://b.example/2.png) ![adj](/api/attachments/x)')
    expect(srcs(el)).toEqual(['/api/attachments/x'])
    const buttons = [...el.querySelectorAll('button')].filter((b) => b.textContent === 'Cargar imagen')
    expect(buttons).toHaveLength(2)
    act(() => buttons[0]!.click())
    expect(srcs(el)).toEqual(['https://a.example/1.png', '/api/attachments/x'])
    const loaded = el.querySelector('img[src="https://a.example/1.png"]')!
    expect(loaded.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(loaded.getAttribute('alt')).toBe('uno')
  })

  it('al volver a montarse (recargar) vuelve a pedir permiso', () => {
    let el = mount('![uno](https://a.example/1.png)')
    act(() => el.querySelector('button')!.click())
    expect(srcs(el)).toEqual(['https://a.example/1.png'])
    act(() => root!.unmount())
    document.body.innerHTML = ''
    el = mount('![uno](https://a.example/1.png)')
    expect(srcs(el)).toEqual([])
  })
})
