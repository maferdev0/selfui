export const FIELD_TYPES = ['text', 'richtext', 'number', 'date', 'image', 'url', 'boolean'] as const
export type FieldType = (typeof FIELD_TYPES)[number]

export interface CollectionSchema {
  label: string
  fields: { name: string; type: FieldType; required?: boolean }[]
}

export interface Collection {
  schema: CollectionSchema
  /** Ordenadas por id; cada una lleva `id` (nombre del archivo sin `.json`) y solo los campos del esquema. */
  entries: Record<string, unknown>[]
}

const ROOT = '_collections/'

function parseSchema(raw: unknown): CollectionSchema | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const { label, fields } = raw as { label?: unknown; fields?: unknown }
  if (typeof label !== 'string' || !Array.isArray(fields)) return null
  const out: CollectionSchema['fields'] = []
  for (const f of fields as unknown[]) {
    if (typeof f !== 'object' || f === null) return null
    const { name, type, required } = f as { name?: unknown; type?: unknown; required?: unknown }
    if (typeof name !== 'string' || name === '' || name === 'id' || name === '__proto__') return null
    if (!FIELD_TYPES.includes(type as FieldType)) return null
    out.push({ name, type: type as FieldType, ...(required === true ? { required: true } : {}) })
  }
  return { label, fields: out }
}

function parseJson(buf: Buffer): unknown {
  try {
    return JSON.parse(buf.toString('utf8'))
  } catch {
    return undefined
  }
}

/**
 * Lee `_collections/<nombre>/schema.json` y `entries/<id>.json` de forma tolerante:
 * campo faltante → `''` (o `null` en `number`/`boolean`), campo sobrante ignorado,
 * JSON o esquema inválido → se omite y se avisa por `warn`.
 */
export function loadCollections(
  read: (p: string) => Buffer | null,
  list: (prefix: string) => string[],
  warn: (message: string) => void = () => {},
): Record<string, Collection> {
  const out: Record<string, Collection> = Object.create(null)
  const names = new Set<string>()
  for (const p of list(ROOT)) {
    const m = /^_collections\/([^/]+)\/schema\.json$/.exec(p)
    if (m) names.add(m[1]!)
  }
  for (const name of [...names].sort()) {
    const schemaPath = `${ROOT}${name}/schema.json`
    const schema = parseSchema(parseJson(read(schemaPath) ?? Buffer.alloc(0)))
    if (!schema) {
      warn(`${schemaPath}: esquema inválido; se omite la colección "${name}"`)
      continue
    }
    const entries: Record<string, unknown>[] = []
    const prefix = `${ROOT}${name}/entries/`
    for (const p of list(prefix).sort()) {
      const rest = p.slice(prefix.length)
      if (rest.includes('/') || !rest.endsWith('.json')) continue
      const data = parseJson(read(p) ?? Buffer.alloc(0))
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        warn(`${p}: JSON inválido; se omite la entrada`)
        continue
      }
      const entry: Record<string, unknown> = { id: rest.slice(0, -'.json'.length) }
      for (const f of schema.fields) {
        const v = Object.hasOwn(data, f.name) ? (data as Record<string, unknown>)[f.name] : undefined
        entry[f.name] = v === undefined ? (f.type === 'number' || f.type === 'boolean' ? null : '') : v
      }
      entries.push(entry)
    }
    out[name] = { schema, entries }
  }
  return out
}

export const SCHEMA_FILE = 'schema.json'
export const collectionDir = (name: string) => `${ROOT}${name}/`
export const entryPath = (collection: string, id: string) => `${ROOT}${collection}/entries/${id}.json`

/** Valor vacío de un campo: lo que `loadCollections` pone cuando falta. */
export const emptyValue = (type: FieldType): '' | null => (type === 'number' || type === 'boolean' ? null : '')

const MAX_TEXT: Record<FieldType, number> = { text: 2_000, richtext: 200_000, number: 0, date: 40, image: 2_000, url: 2_000, boolean: 0 }

/** `/ruta`, `ruta/relativa` o `http(s)://…`; nunca otro esquema (`javascript:`, `data:`…). */
function isLink(v: string): boolean {
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) {
    try {
      const u = new URL(v)
      return u.protocol === 'https:' || u.protocol === 'http:'
    } catch {
      return false
    }
  }
  return !v.startsWith('//') && !/[\s<>"]/.test(v)
}

function isDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3])
}

/**
 * Valida los datos de una entrada contra su esquema: tipo de cada campo, requeridos no vacíos y
 * ningún campo ajeno. Devuelve los valores de todos los campos del esquema (los que faltan, vacíos)
 * o, por campo, `required` / `invalid` / `unknown`.
 */
export function validateEntry(
  schema: CollectionSchema,
  data: Record<string, unknown>,
): { values: Record<string, unknown> } | { fields: Record<string, 'required' | 'invalid' | 'unknown'> } {
  const fields: Record<string, 'required' | 'invalid' | 'unknown'> = {}
  const known = new Set(schema.fields.map((f) => f.name))
  for (const k of Object.keys(data)) if (!known.has(k)) fields[k] = 'unknown'
  const values: Record<string, unknown> = {}
  for (const f of schema.fields) {
    const raw = Object.hasOwn(data, f.name) ? data[f.name] : undefined
    let v: unknown = raw === undefined ? emptyValue(f.type) : raw
    let ok: boolean
    switch (f.type) {
      case 'number':
        ok = v === null || (typeof v === 'number' && Number.isFinite(v))
        break
      case 'boolean':
        ok = v === null || typeof v === 'boolean'
        break
      default:
        ok = typeof v === 'string' && v.length <= MAX_TEXT[f.type]
        if (ok && f.type !== 'richtext') v = (v as string).trim()
        if (ok && v !== '') {
          if (f.type === 'date') ok = isDate(v as string)
          if (f.type === 'url' || f.type === 'image') ok = isLink(v as string)
        }
    }
    if (!ok) fields[f.name] = 'invalid'
    else if (f.required && (v === null || (typeof v === 'string' && v.trim() === ''))) fields[f.name] = 'required'
    else values[f.name] = v
  }
  return Object.keys(fields).length > 0 ? { fields } : { values }
}
