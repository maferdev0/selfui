import type { ChatEvent } from './messages.js'

interface Sub {
  queue: ChatEvent[]
  wake: (() => void) | null
  cancelled: boolean
}

/** Difusión de los eventos de un turno: cada suscriptor tiene su cola; cortar uno no corta el turno. */
export class Channel {
  private subs = new Set<Sub>()
  private closed = false

  push(event: ChatEvent): void {
    for (const s of this.subs) {
      s.queue.push(event)
      s.wake?.()
    }
  }

  close(): void {
    this.closed = true
    for (const s of this.subs) s.wake?.()
  }

  /** Se registra al llamar, no al iterar: ningún evento posterior se pierde. */
  subscribe(initial: ChatEvent[] = []): AsyncIterable<ChatEvent> {
    const sub: Sub = { queue: [...initial], wake: null, cancelled: false }
    this.subs.add(sub)
    const subs = this.subs
    const isClosed = () => this.closed
    return {
      [Symbol.asyncIterator]: () => ({
        async next(): Promise<IteratorResult<ChatEvent>> {
          for (;;) {
            if (sub.cancelled) return { value: undefined, done: true }
            const event = sub.queue.shift()
            if (event !== undefined) return { value: event, done: false }
            if (isClosed()) {
              subs.delete(sub)
              return { value: undefined, done: true }
            }
            await new Promise<void>((resolve) => (sub.wake = resolve))
            sub.wake = null
          }
        },
        async return(): Promise<IteratorResult<ChatEvent>> {
          sub.cancelled = true
          subs.delete(sub)
          sub.wake?.()
          return { value: undefined, done: true }
        },
      }),
    }
  }
}
