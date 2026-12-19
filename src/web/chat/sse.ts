import type { ChatEvent } from './types'

/**
 * Eventos del chat desde un cuerpo `text/event-stream`: un evento por bloque `data:` (varias
 * líneas `data:` se unen con salto de línea), comentarios (`: ping`) ignorados, CRLF aceptado.
 * Un bloque que no es JSON se salta. Cortar la iteración cancela el stream.
 */
export async function* parseSse(stream: ReadableStream<Uint8Array>): AsyncIterable<ChatEvent> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finished = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      // Un \r al final puede ser la mitad de un \r\n: se normaliza cuando llega lo que sigue.
      const held = !done && buffer.endsWith('\r') ? '\r' : ''
      buffer = buffer.slice(0, buffer.length - held.length).replace(/\r\n?/g, '\n')
      let end: number
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const event = parseBlock(buffer.slice(0, end))
        buffer = buffer.slice(end + 2)
        if (event) yield event
      }
      buffer += held
      if (done) {
        finished = true
        const event = parseBlock(buffer)
        if (event) yield event
        return
      }
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function parseBlock(block: string): ChatEvent | null {
  const data = block
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(line.startsWith('data: ') ? 6 : 5))
  if (data.length === 0) return null
  try {
    const value = JSON.parse(data.join('\n')) as unknown
    return value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string' ? (value as ChatEvent) : null
  } catch {
    return null
  }
}
