import { normalizePath } from './paths.js'
import type { Manifest, VersionStore, VNode } from '../versions/store.js'

export class LimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LimitError'
  }
}

export const MAX_FILE_BYTES = 2 * 1024 * 1024
export const MAX_FILES = 2000

const active = new Set<Staging>()

/** Áreas temporales con un turno en curso; la poda trata sus blobs como vivos. */
export function activeStagings(): Staging[] {
  return [...active]
}

const isDerived = (path: string) => path === '_derived' || path.startsWith('_derived/')

/**
 * Área temporal de un turno: parte del manifiesto del nodo base y acumula cambios.
 * Los blobs se escriben al instante, pero el árbol de versiones no se toca hasta que
 * alguien llama `store.commit` con `manifest()`.
 */
export class Staging {
  private files = new Map<string, string>()
  private changed = false

  constructor(
    private store: VersionStore,
    base: VNode | null,
  ) {
    if (base) for (const [path, hash] of Object.entries(base.manifest)) this.files.set(path, hash)
    active.add(this)
  }

  /** Archivos visibles: sin las entradas `_derived/…` heredadas. */
  private visible(): string[] {
    return [...this.files.keys()].filter((p) => !isDerived(p))
  }

  read(path: string): Buffer | null {
    const hash = this.files.get(normalizePath(path))
    return hash === undefined ? null : this.store.getBlob(hash)
  }

  write(path: string, data: Buffer, opts: { maxBytes?: number } = {}): void {
    const p = normalizePath(path)
    const max = opts.maxBytes ?? MAX_FILE_BYTES
    if (data.length > max) throw new LimitError(`el archivo ${p} pesa ${data.length} bytes; el máximo es ${max}`)
    if (!this.files.has(p) && this.visible().length >= MAX_FILES) {
      throw new LimitError(`el árbol ya tiene ${MAX_FILES} archivos`)
    }
    this.files.set(p, this.store.putBlob(data))
    this.changed = true
  }

  remove(path: string): boolean {
    const removed = this.files.delete(normalizePath(path))
    if (removed) this.changed = true
    return removed
  }

  /** Rutas ordenadas; `prefix` es un directorio (con o sin `/` final). */
  list(prefix?: string): string[] {
    let all = this.visible()
    if (prefix !== undefined && prefix !== '' && prefix !== '/') {
      const trimmed = prefix.replace(/\/+$/, '')
      if (isDerived(trimmed)) return []
      const dir = normalizePath(trimmed) + '/'
      all = all.filter((p) => p.startsWith(dir))
    }
    return all.sort()
  }

  dirty(): boolean {
    return this.changed
  }

  /** Manifiesto a confirmar; excluye `_derived/…`, que se regenera después. */
  manifest(): Manifest {
    const out: Manifest = {}
    for (const p of this.visible().sort()) out[p] = this.files.get(p)!
    return out
  }

  pendingManifest(): Manifest {
    return this.manifest()
  }

  /** Descarta los cambios y da de baja el área. */
  discard(): void {
    this.files.clear()
    this.changed = false
    active.delete(this)
  }

  /** Da de baja el área sin tocar su contenido (tras un commit). */
  release(): void {
    active.delete(this)
  }
}
