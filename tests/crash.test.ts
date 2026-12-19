import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { installCrashHandlers } from '../src/server/crash.js'

describe('installCrashHandlers', () => {
  it('una promesa rechazada sin atrapar se registra con su pila y el proceso sale con 1', () => {
    const proc = new EventEmitter()
    const log = vi.fn()
    const exit = vi.fn()
    const cleanup = vi.fn()
    installCrashHandlers({ proc, log, exit, cleanup })
    proc.emit('unhandledRejection', new Error('se cayó la base'))
    expect(log.mock.calls[0]![0]).toMatch(/promesa rechazada sin atrapar[\s\S]*Error: se cayó la base[\s\S]*at /)
    expect(cleanup).toHaveBeenCalledOnce()
    expect(exit).toHaveBeenCalledWith(1)
  })
  it('una excepción sin atrapar también, aunque cerrar falle; un motivo que no es Error se registra igual', () => {
    const proc = new EventEmitter()
    const log = vi.fn()
    const exit = vi.fn()
    installCrashHandlers({
      proc,
      log,
      exit,
      cleanup: () => {
        throw new Error('ya cerrada')
      },
    })
    proc.emit('uncaughtException', new TypeError('x is undefined'))
    expect(log.mock.calls[0]![0]).toMatch(/excepción sin atrapar[\s\S]*TypeError: x is undefined/)
    expect(exit).toHaveBeenCalledWith(1)
    proc.emit('unhandledRejection', 'texto')
    expect(log.mock.calls[1]![0]).toMatch(/texto/)
  })
})
