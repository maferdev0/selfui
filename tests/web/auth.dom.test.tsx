// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nProvider } from '../../src/web/i18n'
import { ToastProvider } from '../../src/web/ui/Toast'
import { PasswordField } from '../../src/web/ui/Field'
import { Login, RECOVERY_COMMAND } from '../../src/web/routes/Login'
import { Install } from '../../src/web/routes/Install'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement
beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
})
afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const render = (node: React.ReactNode, locale: 'es' | 'en' = 'es') => {
  root = createRoot(host)
  act(() =>
    root!.render(
      <I18nProvider fallback={locale} ignoreStored>
        <ToastProvider>{node}</ToastProvider>
      </I18nProvider>,
    ),
  )
}
const flush = async () => {
  for (let i = 0; i < 10; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)))
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

const byLabel = (text: string) => {
  const label = [...document.querySelectorAll('label')].find((l) => l.textContent === text)
  if (!label) throw new Error(`sin etiqueta «${text}»`)
  return document.getElementById(label.htmlFor) as HTMLInputElement
}
const button = (name: string | RegExp) => {
  const b = [...document.querySelectorAll('button')].find((x) => {
    const n = x.getAttribute('aria-label') ?? x.textContent ?? ''
    return typeof name === 'string' ? n === name : name.test(n)
  })
  if (!b) throw new Error(`sin botón «${name}»`)
  return b
}
const buttons = (name: string) => [...document.querySelectorAll('button')].filter((x) => x.getAttribute('aria-label') === name)
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
const key = (input: HTMLInputElement, eventType: 'keydown' | 'keyup', capsLock: boolean) =>
  act(() => {
    const e = new KeyboardEvent(eventType, { key: 'a', bubbles: true })
    Object.defineProperty(e, 'getModifierState', { value: (k: string) => k === 'CapsLock' && capsLock })
    input.dispatchEvent(e)
  })
const submit = async (name: string | RegExp) => {
  act(() => button(name).click())
  await flush()
}
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? ''

describe('PasswordField', () => {
  it('mostrar/ocultar: botón accesible con aria-pressed que no envía el formulario', async () => {
    const onSubmit = vi.fn((e: Event) => e.preventDefault())
    render(
      <form onSubmit={(e) => onSubmit(e.nativeEvent)}>
        <PasswordField label="Contraseña" value="secreta" onChange={() => {}} />
      </form>,
    )
    const input = byLabel('Contraseña')
    expect(input.type).toBe('password')
    const toggle = button('Mostrar contraseña')
    expect(toggle.getAttribute('type')).toBe('button')
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(toggle.getAttribute('aria-controls')).toBe(input.id)
    act(() => toggle.click())
    expect(input.type).toBe('text')
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    // Botón de alternar: el nombre no cambia (lo dice aria-pressed); el globo sí.
    expect(toggle.getAttribute('aria-label')).toBe('Mostrar contraseña')
    expect(toggle.getAttribute('title')).toBe('Ocultar contraseña')
    act(() => toggle.click())
    expect(input.type).toBe('password')
    expect(onSubmit).not.toHaveBeenCalled()
  })
  it('Bloq Mayús: aviso en texto enlazado al campo, solo mientras está activado', () => {
    render(<PasswordField label="Contraseña" value="" onChange={() => {}} />)
    const input = byLabel('Contraseña')
    expect(document.body.textContent).not.toMatch(/Bloq Mayús/)
    key(input, 'keydown', true)
    const note = [...document.querySelectorAll('p')].find((p) => /Bloq Mayús está activado/.test(p.textContent ?? ''))!
    expect(note).toBeTruthy()
    expect(input.getAttribute('aria-describedby')).toContain(note.id)
    key(input, 'keyup', false)
    expect(document.body.textContent).not.toMatch(/Bloq Mayús/)
    key(input, 'keydown', true)
    act(() => input.dispatchEvent(new FocusEvent('blur', { bubbles: false })))
    act(() => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    expect(document.body.textContent).not.toMatch(/Bloq Mayús/)
  })
  it('en inglés', () => {
    render(<PasswordField label="Password" value="" onChange={() => {}} />, 'en')
    expect(button('Show password').getAttribute('aria-pressed')).toBe('false')
    key(byLabel('Password'), 'keydown', true)
    expect(document.body.textContent).toMatch(/Caps Lock is on/)
  })
})

describe('Install', () => {
  it('pide repetir la contraseña y no envía si no coincide', async () => {
    const fetchMock = vi.fn(async () => json(200, { ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    const onDone = vi.fn()
    render(<Install onDone={onDone} />)
    type(byLabel('Clave de instalación'), 'AAAA-BBBB')
    type(byLabel('Nombre de usuario'), 'martin')
    type(byLabel('Contraseña'), 'una-clave-larga')
    type(byLabel('Repetir contraseña'), 'una-clave-largo')
    await submit('Crear usuario')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('No coincide con la contraseña.')
    expect(byLabel('Repetir contraseña').getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(byLabel('Repetir contraseña'))
    type(byLabel('Repetir contraseña'), 'una-clave-larga')
    await submit('Crear usuario')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ token: 'AAAA-BBBB', username: 'martin', password: 'una-clave-larga' })
    expect(onDone).toHaveBeenCalled()
  })
  it('cada campo de contraseña tiene su botón de mostrar', () => {
    render(<Install onDone={() => {}} />)
    expect(buttons('Mostrar contraseña')).toHaveLength(2)
  })
})

describe('Login', () => {
  const fill = () => {
    type(byLabel('Usuario'), 'martin')
    type(byLabel('Contraseña'), 'incorrecta-123')
  }
  it('no completa ni revela el usuario', () => {
    vi.stubGlobal('fetch', vi.fn())
    render(<Login onDone={() => {}} />)
    expect(byLabel('Usuario').value).toBe('')
    expect(buttons('Mostrar contraseña')).toHaveLength(1)
  })
  it('401, 429 (con minutos) y sin servidor dan mensajes distintos', async () => {
    const responses = [json(401, { error: 'invalid credentials' }), json(429, { error: 'too many attempts', retryAfter: 601 }, { 'retry-after': '601' })]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const r = responses.shift()
        if (!r) throw new TypeError('Failed to fetch')
        return r
      }),
    )
    render(<Login onDone={() => {}} />)
    fill()
    await submit(/^Entrar/)
    const wrong = alertText()
    expect(wrong).toContain('Usuario o contraseña incorrectos.')
    expect(document.activeElement).toBe(byLabel('Contraseña'))
    await submit(/^Entrar/)
    const rate = alertText()
    expect(rate).toContain('Demasiados intentos. Probá de nuevo en 11 min.')
    await submit(/^Entrar/)
    expect(alertText()).toContain('No se pudo hablar con el servidor.')
    expect(new Set([wrong, rate, alertText()]).size).toBe(3)
  })
  it('«Olvidé mi contraseña» cambia al formulario de recuperación en la misma pantalla y lleva el foco', async () => {
    vi.stubGlobal('fetch', vi.fn())
    render(<Login onDone={() => {}} />)
    act(() => button('Olvidé mi contraseña').click())
    expect(document.querySelector('h1')!.textContent).toBe('Recuperar el acceso')
    expect(document.activeElement).toBe(byLabel('Clave de recuperación'))
    expect(document.querySelector('code')!.textContent).toBe(RECOVERY_COMMAND)
    expect(RECOVERY_COMMAND).toBe('docker compose exec selfui node dist/src/server/cli.js recovery-key')
    expect(buttons('Mostrar contraseña')).toHaveLength(1)
    act(() => button('Volver a entrar').click())
    expect(document.querySelector('h1')!.textContent).toBe('Entrar')
    expect(document.activeElement).toBe(byLabel('Usuario'))
  })
  it('copiar el comando avisa con un toast', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    vi.stubGlobal('fetch', vi.fn())
    render(<Login onDone={() => {}} />)
    act(() => button('Olvidé mi contraseña').click())
    await submit('Copiar el comando')
    expect(writeText).toHaveBeenCalledWith(RECOVERY_COMMAND)
    expect(document.querySelector('[role="status"]')!.textContent).toContain('Texto copiado')
  })
  it('recuperar: clave incorrecta como error del campo; con la clave entra y avisa el usuario', async () => {
    const responses = [json(401, { error: 'invalid key' }), json(200, { ok: true, username: 'Martin' })]
    const fetchMock = vi.fn(async () => responses.shift()!)
    vi.stubGlobal('fetch', fetchMock)
    const onDone = vi.fn()
    render(<Login onDone={onDone} />)
    act(() => button('Olvidé mi contraseña').click())
    await submit('Guardar y entrar')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(byLabel('Clave de recuperación').getAttribute('aria-invalid')).toBe('true')
    type(byLabel('Clave de recuperación'), 'AAAA-BBBB')
    type(byLabel('Contraseña nueva'), 'otra-clave-larga')
    await submit('Guardar y entrar')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).toContain('La clave no es válida o venció.')
    expect(document.activeElement).toBe(byLabel('Clave de recuperación'))
    await submit('Guardar y entrar')
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    expect(url).toBe('/api/auth/recover')
    expect(JSON.parse(init.body as string)).toEqual({ key: 'AAAA-BBBB', password: 'otra-clave-larga' })
    expect(onDone).toHaveBeenCalled()
    expect(document.querySelector('[role="status"]')!.textContent).toContain('Martin')
  })
  it('recuperar con demasiados intentos dice cuándo reintentar', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(429, { error: 'too many attempts', retryAfter: 30 })))
    render(<Login onDone={() => {}} />)
    act(() => button('Olvidé mi contraseña').click())
    type(byLabel('Clave de recuperación'), 'AAAA-BBBB')
    type(byLabel('Contraseña nueva'), 'otra-clave-larga')
    await submit('Guardar y entrar')
    expect(alertText()).toContain('Probá de nuevo en 1 min.')
  })
})

describe('fix 1', () => {
  it('PasswordField vuelve a ocultar la contraseña al enviar el formulario', () => {
    render(
      <form onSubmit={(e) => e.preventDefault()}>
        <PasswordField label="Contraseña" value="secreta" onChange={() => {}} />
        <button type="submit">Enviar</button>
      </form>,
    )
    act(() => button('Mostrar contraseña').click())
    expect(byLabel('Contraseña').type).toBe('text')
    act(() => button('Enviar').click())
    expect(byLabel('Contraseña').type).toBe('password')
    expect(button('Mostrar contraseña').getAttribute('aria-pressed')).toBe('false')
  })
  it('recuperar: un 400 va al campo que dice el servidor y le lleva el foco', async () => {
    const responses = [json(400, { error: 'invalid input', field: 'key' }), json(400, { error: 'invalid input', field: 'password' })]
    vi.stubGlobal('fetch', vi.fn(async () => responses.shift()!))
    render(<Login onDone={() => {}} />)
    act(() => button('Olvidé mi contraseña').click())
    type(byLabel('Clave de recuperación'), 'AAAA')
    type(byLabel('Contraseña nueva'), 'otra-clave-larga')
    await submit('Guardar y entrar')
    expect(byLabel('Clave de recuperación').getAttribute('aria-invalid')).toBe('true')
    expect(byLabel('Contraseña nueva').getAttribute('aria-invalid')).toBeNull()
    expect(document.activeElement).toBe(byLabel('Clave de recuperación'))
    await submit('Guardar y entrar')
    expect(byLabel('Contraseña nueva').getAttribute('aria-invalid')).toBe('true')
    expect(byLabel('Clave de recuperación').getAttribute('aria-invalid')).toBeNull()
    expect(document.activeElement).toBe(byLabel('Contraseña nueva'))
  })
})
