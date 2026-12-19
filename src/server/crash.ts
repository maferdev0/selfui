/** Lo que hace falta de `process` (en las pruebas, un EventEmitter). */
interface Proc {
  on(event: string, fn: (reason: unknown) => void): unknown
}

/**
 * Un error que nadie atrapó deja el proceso en un estado desconocido: se registra con su pila y el
 * proceso termina con código 1 (el contenedor se reinicia; al arrancar, el motor marca el turno
 * colgado como detenido). `cleanup` cierra lo que se pueda cerrar sin esperar.
 */
export function installCrashHandlers(opts: { proc?: Proc; log?: (msg: string) => void; exit?: (code: number) => void; cleanup?: () => void } = {}): void {
  const proc = opts.proc ?? process
  const log = opts.log ?? ((msg: string) => console.error(msg))
  const exit = opts.exit ?? ((code: number) => process.exit(code))
  const describe = (e: unknown) => (e instanceof Error ? (e.stack ?? `${e.name}: ${e.message}`) : String(e))
  const die = (kind: string, e: unknown) => {
    log(`selfui: ${kind}, el proceso termina\n${describe(e)}`)
    try {
      opts.cleanup?.()
    } catch {
      // Ya se está terminando: lo que no cierra, no cierra.
    }
    exit(1)
  }
  proc.on('unhandledRejection', (reason) => die('promesa rechazada sin atrapar', reason))
  proc.on('uncaughtException', (error) => die('excepción sin atrapar', error))
}
