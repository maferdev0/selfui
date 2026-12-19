import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, posix } from 'node:path'
import { compile } from 'tailwindcss'
import { optimize } from '@tailwindcss/node'
import { normalizePath } from '../tree/paths.js'
import { isPrivate } from './render.js'

const DEFAULT_INPUT = '@import "tailwindcss";'
/** Base virtual de los archivos del árbol: nunca se toca el disco con ella. */
const TREE_BASE = '/__selfui_tree__'
const TAILWIND_DIR = dirname(createRequire(import.meta.url).resolve('tailwindcss/package.json'))
/** Únicas hojas de estilo que se leen del disco: las del paquete `tailwindcss`. */
const TAILWIND_FILES: Record<string, string> = {
  tailwindcss: 'index.css',
  'tailwindcss/index.css': 'index.css',
  'tailwindcss/preflight': 'preflight.css',
  'tailwindcss/preflight.css': 'preflight.css',
  'tailwindcss/theme': 'theme.css',
  'tailwindcss/theme.css': 'theme.css',
  'tailwindcss/utilities': 'utilities.css',
  'tailwindcss/utilities.css': 'utilities.css',
}
const PACKAGE_FILES = new Set(Object.values(TAILWIND_FILES))
const SCANNED = /\.(html|js|mjs|liquid|json|md|txt|svg)$/i
export const MAX_CANDIDATES = 50_000
export const MAX_SCANNED_BYTES = 20 * 1024 * 1024

/**
 * Tokens candidatos a clase de los archivos de texto del árbol; los inválidos Tailwind los descarta.
 * Lanza si se escanean más de `MAX_SCANNED_BYTES` o salen más de `MAX_CANDIDATES` tokens distintos.
 */
export function extractCandidates(files: Map<string, Buffer>): string[] {
  const out = new Set<string>()
  let scanned = 0
  for (const [path, data] of files) {
    if (!SCANNED.test(path)) continue
    scanned += data.length
    if (scanned > MAX_SCANNED_BYTES) throw new Error(`hay más de ${MAX_SCANNED_BYTES} bytes de fuentes para buscar clases`)
    for (const token of data.toString('utf8').split(/[\s"'`<>=]+/)) {
      if (token.length > 0 && token.length < 200) out.add(token)
    }
    if (out.size > MAX_CANDIDATES) throw new Error(`hay más de ${MAX_CANDIDATES} clases candidatas`)
  }
  return [...out]
}

async function loadStylesheet(files: Map<string, Buffer>, id: string, base: string): Promise<{ path: string; base: string; content: string }> {
  const pkgFile = base === TAILWIND_DIR && id.startsWith('./') ? id.slice(2) : TAILWIND_FILES[id]
  if (pkgFile !== undefined && PACKAGE_FILES.has(pkgFile)) {
    const path = join(TAILWIND_DIR, pkgFile)
    return { path, base: TAILWIND_DIR, content: await readFile(path, 'utf8') }
  }
  if (base === TREE_BASE || base.startsWith(`${TREE_BASE}/`)) {
    const rel = posix.join(base.slice(TREE_BASE.length + 1), id)
    const path = normalizePath(rel)
    const data = path.endsWith('.css') && !isPrivate(path) ? files.get(path) : undefined
    if (data) return { path: `${TREE_BASE}/${path}`, base: posix.dirname(`${TREE_BASE}/${path}`), content: data.toString('utf8') }
  }
  throw new Error(`no se puede importar "${id}": solo se admiten "tailwindcss" y hojas .css del árbol fuera de carpetas _…`)
}

/**
 * Compila `styles.css` del árbol (o `@import "tailwindcss";` si no existe) con las clases
 * usadas en los archivos de texto. No admite plugins ni `@config`. Lanza si no compila.
 */
export async function compileTailwind(files: Map<string, Buffer>): Promise<string> {
  const input = files.get('styles.css')?.toString('utf8') ?? DEFAULT_INPUT
  const candidates = extractCandidates(files)
  const compiler = await compile(input, {
    base: TREE_BASE,
    from: `${TREE_BASE}/styles.css`,
    loadStylesheet: (id, base) => loadStylesheet(files, id, base),
    loadModule: async (id) => {
      throw new Error(`no se admiten plugins ni configuración JS ("${id}")`)
    },
  })
  return optimize(compiler.build(candidates)).code
}
