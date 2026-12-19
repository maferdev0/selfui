// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useChat, type UseChat } from '../../src/web/chat/useChat'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** Respuesta mínima con lo que usan `api()` y `useChat` (status, headers, json/text, body). */
function res(status: number, body?: unknown, stream?: ReadableStream<Uint8Array>) {
  const text = body === undefined ? '' : JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(body === undefined ? {} : { 'content-type': 'application/json' }),
    body: stream ?? null,
    text: async () => text,
    json: async () => (body === undefined ? {} : body),
  }
}

/** Stream SSE con estos eventos; si `cut`, se corta con error (red caída) en lugar de cerrar. */
function sse(events: unknown[], cut: boolean): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
      // `error()` descarta lo encolado: el corte llega después de que se lean los eventos.
      if (cut) setTimeout(() => c.error(new TypeError('network')), 5)
      else c.close()
    },
  })
}

const STATE = { stage: 'brief', brief: { goal: 'x' }, briefConfirmed: false, styleGuide: null, running: null, draft: null }
const HELLO = { id: 'm1', seq: 1, role: 'assistant', parts: [{ type: 'text', text: 'hola' }], status: 'complete', nodeId: null, model: null, createdAt: 1, superseded: false }

type Handler = (path: string, init?: RequestInit) => ReturnType<typeof res> | undefined

function stubFetch(handler: Handler, state: Record<string, unknown> = STATE) {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const path = String(input)
    calls.push(`${init?.method ?? 'GET'} ${path}`)
    const custom = handler(path, init)
    if (custom) return custom
    if (path === '/api/chat/state') return res(200, state)
    if (path.startsWith('/api/chat/messages')) return res(200, { messages: [HELLO], hasMore: false })
    if (path === '/api/proposals') return res(200, { round: 0, rounds: [] })
    return res(404, { error: 'not_found' })
  })
  return calls
}

let root: Root | null = null
afterEach(() => {
  act(() => root?.unmount())
  root = null
  vi.unstubAllGlobals()
})

async function mount(opts?: Parameters<typeof useChat>[0]): Promise<{ current: UseChat }> {
  const ref = { current: null as unknown as UseChat }
  function Probe() {
    ref.current = useChat(opts)
    return null
  }
  const el = document.createElement('div')
  root = createRoot(el)
  await act(async () => root!.render(<Probe />))
  await vi.waitFor(() => expect(ref.current.loaded).toBe(true))
  return ref
}

describe('useChat: volver a engancharse tras cortes de red', () => {
  it('el límite es de cortes seguidos: un stream que trajo eventos reinicia la cuenta', async () => {
    let streams = 0
    stubFetch((path, init) => {
      if (path === '/api/chat/send' && init?.method === 'POST') return res(200, undefined, sse([], true))
      if (path === '/api/chat/stream') {
        streams++
        // Muchos más enganches que el límite, cada uno con eventos antes de cortarse.
        if (streams < 9) return res(200, undefined, sse([{ type: 'resync' }, { type: 'text-delta', text: '.' }], true))
        return res(200, undefined, sse([{ type: 'resync' }, { type: 'done', messageId: 'm1' }], false))
      }
      return undefined
    })
    const chat = await mount({ reconnectDelaysMs: [1, 1, 1, 1, 1] })
    await act(async () => void (await chat.current.send('hola', [])))
    await vi.waitFor(() => expect(chat.current.running).toBe(false), { timeout: 3000 })
    expect(streams).toBe(9)
    expect(chat.current.problem).toBeNull()
  })

  it('tras el límite de fallos seguidos (sin eventos) avisa reconnect_failed', async () => {
    let streams = 0
    stubFetch((path, init) => {
      if (path === '/api/chat/send' && init?.method === 'POST') return res(200, undefined, sse([], true))
      if (path === '/api/chat/stream') {
        streams++
        return res(503, { error: 'unavailable' })
      }
      return undefined
    })
    const chat = await mount({ reconnectDelaysMs: [1, 1, 1] })
    await act(async () => void (await chat.current.send('hola', [])))
    await vi.waitFor(() => expect(chat.current.problem).toEqual({ kind: 'reconnect_failed' }), { timeout: 3000 })
    expect(streams).toBe(4)
  })

  it('un enganche con eventos devuelve el presupuesto entero: tantos intentos como al principio', async () => {
    let streams = 0
    stubFetch((path, init) => {
      if (path === '/api/chat/send' && init?.method === 'POST') return res(200, undefined, sse([], true))
      if (path === '/api/chat/stream') {
        streams++
        // El primero trae eventos y se corta; después, solo fallos.
        if (streams === 1) return res(200, undefined, sse([{ type: 'resync' }, { type: 'text-delta', text: '.' }], true))
        return res(503, { error: 'unavailable' })
      }
      return undefined
    })
    const chat = await mount({ reconnectDelaysMs: [1, 1, 1] })
    await act(async () => void (await chat.current.send('hola', [])))
    await vi.waitFor(() => expect(chat.current.problem).toEqual({ kind: 'reconnect_failed' }), { timeout: 3000 })
    // 1 con eventos + 4 fallidos (el mismo presupuesto que sin cortes previos: 1 intento + 3 reintentos).
    expect(streams).toBe(5)
  })
})

describe('useChat: confirmar el brief', () => {
  it('si el seguimiento no se acepta, deja una acción para continuar que lo reintenta', async () => {
    let sends = 0
    let confirmed = false
    const calls = stubFetch((path, init) => {
      if (path === '/api/chat/brief/confirm') {
        confirmed = true
        return res(200, { ok: true })
      }
      if (path === '/api/chat/state') return res(200, { ...STATE, briefConfirmed: confirmed, stage: confirmed ? 'proposals' : 'brief' })
      if (path === '/api/chat/send' && init?.method === 'POST') {
        sends++
        if (sends === 1) return res(409, { error: 'no_model' })
        return res(200, undefined, sse([{ type: 'done', messageId: 'm1' }], false))
      }
      return undefined
    })
    const chat = await mount()
    let ok: boolean | undefined
    await act(async () => {
      ok = await chat.current.confirmBrief('Dale, seguí')
    })
    expect(ok).toBe(false)
    expect(chat.current.problem).toEqual({ kind: 'brief_followup', reply: 'Dale, seguí', cause: 'no_model' })
    await act(async () => {
      ok = await chat.current.continueBrief('Dale, seguí')
    })
    expect(ok).toBe(true)
    expect(sends).toBe(2)
    expect(calls.filter((c) => c === 'POST /api/chat/brief/confirm')).toHaveLength(1)
    await vi.waitFor(() => expect(chat.current.running).toBe(false))
    expect(chat.current.problem).toBeNull()
  })

  it('si confirmar falla, no se manda el seguimiento', async () => {
    const calls = stubFetch((path) => (path === '/api/chat/brief/confirm' ? res(409, { error: 'busy' }) : undefined))
    const chat = await mount()
    await act(async () => void (await chat.current.confirmBrief('Dale')))
    expect(chat.current.problem).toEqual({ kind: 'busy' })
    expect(calls.some((c) => c.includes('/api/chat/send'))).toBe(false)
  })
})
