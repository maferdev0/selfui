const SWEEP_EVERY_MS = 60_000
const MAX_KEYS = 10_000

export class RateLimiter {
  private hits = new Map<string, number[]>()
  private lastSweep: number

  constructor(
    private max: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {
    this.lastSweep = now()
  }

  get size(): number {
    return this.hits.size
  }

  /** Registra un intento. Devuelve false si la clave ya superó el máximo en la ventana. */
  hit(key: string): boolean {
    const t = this.now()
    if (t - this.lastSweep >= SWEEP_EVERY_MS) this.sweep(t)
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs)
    const allowed = recent.length < this.max
    if (allowed) recent.push(t)
    // delete + set mantiene el orden de inserción por último uso: el primero es el más viejo
    this.hits.delete(key)
    this.hits.set(key, recent)
    while (this.hits.size > MAX_KEYS) this.hits.delete(this.hits.keys().next().value as string)
    return allowed
  }

  /**
   * Cuánto falta (ms) para que la clave tenga un intento libre: 0 si ya lo tiene. La ventana es
   * deslizante y los intentos rechazados no se anotan, así que insistir no alarga la espera.
   */
  retryAfterMs(key: string): number {
    const t = this.now()
    const recent = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs)
    if (recent.length < this.max) return 0
    return recent[recent.length - this.max]! + this.windowMs - t
  }

  /** Olvida los intentos de una clave (p. ej. tras un login correcto). */
  reset(key: string): void {
    this.hits.delete(key)
  }

  private sweep(t: number): void {
    this.lastSweep = t
    for (const [k, v] of this.hits) if (v.every((x) => t - x >= this.windowMs)) this.hits.delete(k)
  }
}
