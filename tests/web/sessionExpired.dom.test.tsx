// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { api, onSessionExpired } from '../../src/web/api'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// La consola de verdad no hace falta: un campo sin controlar (pierde el texto si se desmonta) y un
// botón que pide algo con sesión.
vi.mock('../../src/web/routes/Console', () => ({
  Console: () => (
    <div>
      <textarea aria-label="Mensaje" defaultValue="" />
      <button type="button" onClick={() => void api('/api/versions').catch(() => undefined)}>
        pedir
      </button>
    </div>
  ),
}))

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const flush = async () => {
  for (let i = 0; i < 10; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)))
}

describe('sesión vencida a mitad de uso', () => {
  it('api avisa solo con el 401 de las rutas con sesión, no con el de credenciales', async () => {
    const seen = vi.fn()
    const off = onSessionExpired(seen)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/a' ? json(401, { error: 'unauthorized' }) : json(401, { error: 'invalid credentials' }))))
    await expect(api('/b')).rejects.toMatchObject({ status: 401 })
    expect(seen).not.toHaveBeenCalled()
    await expect(api('/a')).rejects.toMatchObject({ status: 401 })
    expect(seen).toHaveBeenCalledTimes(1)
    off()
  })

  it('un 401 lleva al acceso sin desmontar la consola; al volver a entrar sigue el texto', async () => {
    let authenticated = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/state') return json(200, { installed: true, authenticated, locale: 'es' })
        if (url === '/api/settings') return json(200, { siteName: 'x', locale: 'es', currentModel: 'fake:basic', historyDepth: 10, maxBranches: 20, maxForkDepth: 10, modelOverrides: {}, construction: false, constructionText: 'x', constructionNote: '' })
        if (url === '/api/versions') {
          authenticated = false
          return json(401, { error: 'unauthorized' })
        }
        if (url === '/api/auth/login') {
          authenticated = true
          return json(200, { ok: true })
        }
        return json(404, { error: 'not_found' })
      }),
    )
    const { App } = await import('../../src/web/app')
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root!.render(<App />))
    await flush()
    const box = document.querySelector('textarea[aria-label="Mensaje"]') as HTMLTextAreaElement
    expect(box).not.toBeNull()
    box.value = 'a medio escribir'

    act(() => (document.querySelector('button') as HTMLButtonElement).click())
    await flush()
    const password = document.querySelector('input[type="password"]')
    expect(password).not.toBeNull()
    expect(document.body.textContent).not.toContain('unauthorized')
    // La consola sigue montada, fuera de la vista y del teclado.
    expect(box.isConnected).toBe(true)
    expect((box.closest('[inert]') as HTMLElement | null)?.style.display).toBe('none')

    await act(async () => {
      ;(password!.closest('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await flush()
    expect(document.querySelector('input[type="password"]')).toBeNull()
    const after = document.querySelector('textarea[aria-label="Mensaje"]') as HTMLTextAreaElement
    expect(after).toBe(box)
    expect(after.value).toBe('a medio escribir')
    expect(after.closest('[inert]')).toBeNull()
  })
})
