import { describe, it, expect } from 'vitest'
import { parseSse } from '../../src/web/chat/sse'
import type { ChatEvent } from '../../src/web/chat/types'

/** Stream con los trozos dados, tal como los entrega `fetch` (bytes, cortados en cualquier lugar). */
function streamOf(chunks: (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(typeof c === 'string' ? enc.encode(c) : c)
      controller.close()
    },
  })
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = []
  for await (const e of parseSse(stream)) out.push(e)
  return out
}

describe('parseSse', () => {
  it('lee un evento por bloque `data:`', async () => {
    const events = await collect(streamOf(['data: {"type":"text-delta","text":"Hola"}\n\n', 'data: {"type":"done","messageId":"m1"}\n\n']))
    expect(events).toEqual([
      { type: 'text-delta', text: 'Hola' },
      { type: 'done', messageId: 'm1' },
    ])
  })

  it('parseSse recompone eventos partidos entre chunks', async () => {
    const raw = 'data: {"type":"text-delta","text":"uno"}\n\ndata: {"type":"tool-start","id":"t1","name":"write_file","input":{"path":"index.html"}}\n\n'
    // Cortes en todos los lugares posibles, incluso dentro de "data:" y entre los dos saltos de línea.
    for (let cut = 1; cut < raw.length; cut++) {
      const events = await collect(streamOf([raw.slice(0, cut), raw.slice(cut)]))
      expect(events, `corte en ${cut}`).toEqual([
        { type: 'text-delta', text: 'uno' },
        { type: 'tool-start', id: 't1', name: 'write_file', input: { path: 'index.html' } },
      ])
    }
  })

  it('un carácter de varios bytes partido entre trozos llega entero', async () => {
    const bytes = new TextEncoder().encode('data: {"type":"text-delta","text":"año ⊕"}\n\n')
    const at = bytes.indexOf(0xc3) + 1 // dentro de la ñ
    const events = await collect(streamOf([bytes.slice(0, at), bytes.slice(at)]))
    expect(events).toEqual([{ type: 'text-delta', text: 'año ⊕' }])
  })

  it('ignora comentarios (ping), acepta CRLF y bloques de varias líneas data', async () => {
    const events = await collect(streamOf([': ping\n\n', 'data: {"type":\r\ndata: "resync"}\r\n\r\n', ': ping\n\n']))
    expect(events).toEqual([{ type: 'resync' }])
  })

  it('un CRLF partido entre trozos no corta el evento', async () => {
    const raw = 'data: {"type":\r\ndata: "resync"}\r\n\r\n'
    for (let cut = 1; cut < raw.length; cut++) {
      expect(await collect(streamOf([raw.slice(0, cut), raw.slice(cut)])), `corte en ${cut}`).toEqual([{ type: 'resync' }])
    }
  })

  it('un último bloque sin la línea en blanco final igual se entrega', async () => {
    expect(await collect(streamOf(['data: {"type":"stage","stage":"build"}']))).toEqual([{ type: 'stage', stage: 'build' }])
  })

  it('un bloque que no es JSON se salta sin cortar el stream', async () => {
    const events = await collect(streamOf(['data: {roto\n\n', 'data: {"type":"done","messageId":"m"}\n\n']))
    expect(events).toEqual([{ type: 'done', messageId: 'm' }])
  })

  it('cortar la iteración cancela el stream', async () => {
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"type":"text-delta","text":"x"}\n\n'))
      },
      cancel() {
        cancelled = true
      },
    })
    for await (const e of parseSse(stream)) {
      expect(e.type).toBe('text-delta')
      break
    }
    expect(cancelled).toBe(true)
  })
})
