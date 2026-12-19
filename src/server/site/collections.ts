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
