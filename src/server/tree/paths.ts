import { posix } from 'node:path'

export class PathError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PathError'
  }
}

const MAX_PATH = 200

/** Devuelve una ruta relativa POSIX normalizada dentro del árbol o lanza `PathError`. Distingue mayúsculas. */
export function normalizePath(p: string): string {
  if (typeof p !== 'string' || p === '') throw new PathError('la ruta está vacía')
  if (p.length > MAX_PATH) throw new PathError(`la ruta supera ${MAX_PATH} caracteres`)
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f-\x9f]/.test(p)) throw new PathError('la ruta contiene caracteres de control')
  if (/[\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(p)) throw new PathError('la ruta contiene separadores o marcas de dirección invisibles')
  if (p.includes('\\')) throw new PathError('la ruta contiene "\\"')
  if (p.startsWith('/')) throw new PathError('la ruta no puede ser absoluta')
  if (p.endsWith('/')) throw new PathError('la ruta debe ser un archivo, no un directorio')
  const n = posix.normalize(p)
  if (n === '.' || n === '') throw new PathError('la ruta está vacía')
  if (n.length > MAX_PATH) throw new PathError(`la ruta supera ${MAX_PATH} caracteres`)
  const segments = n.split('/')
  if (segments.includes('..')) throw new PathError('la ruta sale del árbol')
  if (segments.includes('.git')) throw new PathError('la ruta contiene ".git"')
  if (segments[0] === '_derived') throw new PathError('"_derived" está reservado')
  return n
}
