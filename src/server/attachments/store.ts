import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FilePart, TextPart } from 'ai'
import type { Db } from '../db.js'
import type { Capabilities } from '../llm/capabilities.js'

export type AttachmentKind = 'image' | 'pdf' | 'audio' | 'video' | 'text' | 'other'

export interface Attachment {
  id: string
  /** Nombre saneado, solo para mostrar: nunca se usa como ruta. */
  filename: string
  /** Detectado por contenido; nunca el declarado por el cliente. */
  mime: string
  size: number
  sha256: string
  createdAt: number
  kind: AttachmentKind
}

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
/** Un adjunto de texto viaja incrustado hasta este tamaño. */
export const MAX_EMBED_TEXT_BYTES = 200 * 1024
const MAX_FILENAME = 200
const TEXT_MIME = 'text/plain; charset=utf-8'
const BINARY_MIME = 'application/octet-stream'

/** Un id de `attachmentIds` no existe (400 `unknown_attachment`). */
export class UnknownAttachmentError extends Error {
  constructor(readonly id: string) {
    super(`adjunto inexistente: ${id}`)
    this.name = 'UnknownAttachmentError'
  }
}

/** El modelo actual no lee alguno de los tipos adjuntos (422 con sugerencias). */
export class UnsupportedAttachmentsError extends Error {
  constructor(
    readonly unsupported: AttachmentKind[],
    readonly kinds: AttachmentKind[],
  ) {
    super(`el modelo no admite: ${unsupported.join(', ')}`)
    this.name = 'UnsupportedAttachmentsError'
  }
}

// ---------------------------------------------------------------------------
// Tipo por contenido

const startsWith = (b: Buffer, sig: number[] | string, at = 0) => {
  const bytes = typeof sig === 'string' ? Buffer.from(sig, 'latin1') : Buffer.from(sig)
  return b.length >= at + bytes.length && b.subarray(at, at + bytes.length).equals(bytes)
}

const MP4_VIDEO_BRANDS = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'M4V ', 'M4VP', 'mmp4', '3gp4', '3gp5', '3g2a', 'f4v '])

function isUtf8Text(b: Buffer): boolean {
  if (b.includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b)
    return true
  } catch {
    return false
  }
}

/** MIME por los primeros bytes; si no coincide ninguno, texto (UTF-8 sin NUL) u octet-stream. SVG cuenta como texto. */
export function detectMime(b: Buffer): string {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(b, 'GIF87a') || startsWith(b, 'GIF89a')) return 'image/gif'
  if (startsWith(b, 'RIFF') && startsWith(b, 'WEBP', 8)) return 'image/webp'
  if (startsWith(b, 'RIFF') && startsWith(b, 'WAVE', 8)) return 'audio/wav'
  if (startsWith(b, '%PDF-')) return 'application/pdf'
  if (startsWith(b, 'ID3')) return 'audio/mpeg'
  // Cuadro MPEG de audio: sincronía de 11 bits, versión y capa no reservadas.
  if (b.length >= 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x18) !== 0x08 && (b[1]! & 0x06) !== 0) return 'audio/mpeg'
  if (startsWith(b, 'OggS')) return 'audio/ogg'
  if (startsWith(b, 'ftyp', 4) && b.length >= 12) {
    const brand = b.subarray(8, 12).toString('latin1')
    if (brand === 'qt  ') return 'video/quicktime'
    if (brand === 'M4A ' || brand === 'M4B ') return 'audio/mp4'
    if (MP4_VIDEO_BRANDS.has(brand)) return 'video/mp4'
    return BINARY_MIME
  }
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) return b.subarray(0, 64).includes('webm') ? 'video/webm' : BINARY_MIME
  return isUtf8Text(b) ? TEXT_MIME : BINARY_MIME
}

export function kindOf(mime: string): AttachmentKind {
  if (mime.startsWith('image/')) return 'image'
  if (mime === 'application/pdf') return 'pdf'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('text/')) return 'text'
  return 'other'
}

/** Nombre para mostrar: sin carpetas, controles ni marcas de dirección; nunca se usa como ruta. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '').trim()
  if (clean === '' || /^\.+$/.test(clean)) return 'archivo'
  return clean.slice(0, MAX_FILENAME)
}

/** Texto y "otros" siempre se pueden adjuntar (van como texto o marcador); el resto según el modelo. */
export function checkAttachments(kinds: string[], caps: Capabilities): { ok: boolean; unsupported: string[] } {
  const unsupported: string[] = []
  for (const k of kinds) {
    if ((k === 'image' || k === 'pdf' || k === 'audio' || k === 'video') && !caps[k] && !unsupported.includes(k)) unsupported.push(k)
  }
  return { ok: unsupported.length === 0, unsupported }
}

// ---------------------------------------------------------------------------
// Almacenamiento

interface Row {
  id: string
  filename: string
  mime: string
  size: number
  sha256: string
  created_at: number
}

const toAttachment = (r: Row): Attachment => ({
  id: r.id,
  filename: r.filename,
  mime: r.mime,
  size: r.size,
  sha256: r.sha256,
  createdAt: r.created_at,
  kind: kindOf(r.mime),
})

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Tabla `attachments` y bytes en `DATA_DIR/uploads/<id>` (en memoria con DATA_DIR ':memory:'). */
export class AttachmentStore {
  private mem: Map<string, Buffer> | null
  private dir: string

  constructor(
    private db: Db,
    dataDir: string,
  ) {
    this.mem = dataDir === ':memory:' ? new Map() : null
    this.dir = join(dataDir, 'uploads')
  }

  save(data: Buffer, filename: string): Attachment {
    const id = randomUUID()
    const mime = detectMime(data)
    const sha256 = createHash('sha256').update(data).digest('hex')
    if (this.mem) this.mem.set(id, Buffer.from(data))
    else {
      mkdirSync(this.dir, { recursive: true })
      const tmp = join(this.dir, `.${id}.${randomBytes(6).toString('hex')}.tmp`)
      writeFileSync(tmp, data)
      renameSync(tmp, join(this.dir, id))
    }
    try {
      this.db
        .prepare('INSERT INTO attachments (id, filename, mime, size, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, sanitizeFilename(filename), mime, data.length, sha256, Date.now())
    } catch (e) {
      if (this.mem) this.mem.delete(id)
      else rmSync(join(this.dir, id), { force: true })
      throw e
    }
    return this.get(id)!
  }

  get(id: string): Attachment | null {
    if (!ID_RE.test(id)) return null
    const r = this.db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as Row | undefined
    return r ? toAttachment(r) : null
  }

  /** Bytes del adjunto, o null si no existe o su archivo desapareció. */
  read(id: string): Buffer | null {
    if (!this.get(id)) return null
    if (this.mem) {
      const data = this.mem.get(id)
      return data ? Buffer.from(data) : null
    }
    const file = join(this.dir, id)
    if (!existsSync(file)) return null
    try {
      return readFileSync(file)
    } catch {
      return null
    }
  }
}

// ---------------------------------------------------------------------------
// Partes para el modelo

export type AttachmentModelPart = TextPart | FilePart
export type Locale = 'es' | 'en'

const OMITTED: Record<Locale, { old: string; unsupported: string; missing: string; other: string; truncated: string }> = {
  es: {
    old: 'mensaje anterior: el contenido no se reenvía',
    unsupported: 'el modelo actual no lee este tipo',
    missing: 'el archivo ya no está disponible',
    other: 'tipo que no se puede leer; se puede copiar al sitio con use_attachment',
    truncated: 'cortado a 200 KB',
  },
  en: {
    old: 'earlier message: content not resent',
    unsupported: 'the current model cannot read this kind',
    missing: 'the file is no longer available',
    other: 'unreadable kind; it can be copied into the site with use_attachment',
    truncated: 'truncated to 200 KB',
  },
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function tag(a: Attachment, extra: Record<string, string> = {}, close = true): string {
  const attrs = { id: a.id, filename: a.filename, kind: a.kind, mime: a.mime, bytes: String(a.size), ...extra }
  return `<attachment ${Object.entries(attrs)
    .map(([k, v]) => `${k}="${attr(v)}"`)
    .join(' ')}${close ? '/>' : '>'}`
}

/**
 * Cómo ve el modelo un adjunto: siempre una etiqueta con id, nombre y tipo (el id sirve para
 * `use_attachment`); con `full`, además el contenido: archivo del AI SDK si el modelo lee ese tipo,
 * texto incrustado (≤ 200 KB) para `text`. Sin `full`, sin soporte o sin archivo: solo el marcador.
 */
export function attachmentRenderer(store: AttachmentStore, caps: Capabilities, locale: Locale): (id: string, full: boolean) => AttachmentModelPart[] {
  const t = OMITTED[locale]
  return (id, full) => {
    const a = store.get(id)
    if (!a) return [{ type: 'text', text: `<attachment id="${attr(id)}" omitted="${attr(t.missing)}"/>` }]
    if (!full) return [{ type: 'text', text: tag(a, { omitted: t.old }) }]
    if (a.kind === 'other') return [{ type: 'text', text: tag(a, { omitted: t.other }) }]
    if (a.kind !== 'text' && !caps[a.kind]) return [{ type: 'text', text: tag(a, { omitted: t.unsupported }) }]
    const data = store.read(id)
    if (!data) return [{ type: 'text', text: tag(a, { omitted: t.missing }) }]
    if (a.kind === 'text') {
      const cut = data.length > MAX_EMBED_TEXT_BYTES
      const text = new TextDecoder('utf-8').decode(cut ? data.subarray(0, MAX_EMBED_TEXT_BYTES) : data).replace(/<\/attachment/gi, '<\\/attachment')
      return [{ type: 'text', text: `${tag(a, cut ? { note: t.truncated } : {}, false)}\n${text}\n</attachment>` }]
    }
    return [
      { type: 'text', text: tag(a) },
      { type: 'file', mediaType: a.mime, filename: a.filename, data: { type: 'data', data } },
    ]
  }
}
