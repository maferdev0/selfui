import { Hono } from 'hono'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import { MAX_UPLOAD_BYTES, type Attachment } from './store.js'

/** Margen para los bordes y cabeceras del multipart por encima del archivo. */
const MULTIPART_OVERHEAD = 64 * 1024
const INLINE_KINDS = new Set(['image', 'pdf', 'audio', 'video'])

const view = (a: Attachment) => ({ id: a.id, filename: a.filename, mime: a.mime, size: a.size, kind: a.kind })

/** El cliente cortó la subida antes de terminar de mandar el cuerpo. */
class AbortedUploadError extends Error {}

/**
 * Lee el cuerpo contando bytes; null apenas pasa `limit` (no se guarda un cuerpo de más). Un
 * cuerpo que se corta a mitad lanza `AbortedUploadError`.
 */
async function readLimited(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Buffer | null> {
  if (!body) return Buffer.alloc(0)
  const reader = body.getReader()
  let chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>
    try {
      step = await reader.read()
    } catch {
      throw new AbortedUploadError()
    }
    if (step.done) break
    size += step.value.length
    if (size > limit) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(step.value)
  }
  const whole = Buffer.concat(chunks, size)
  chunks = [] // que los trozos no sigan vivos mientras se parsea el multipart
  return whole
}

/** RFC 6266: nombre ASCII de respaldo más `filename*` en UTF-8. */
function contentDisposition(a: Attachment): string {
  const type = INLINE_KINDS.has(a.kind) ? 'inline' : 'attachment'
  const ascii = a.filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  const utf8 = encodeURIComponent(a.filename).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
  return `${type}; filename="${ascii}"; filename*=UTF-8''${utf8}`
}

/**
 * `POST /api/attachments` (multipart, campo `file`, ≤ 50 MB) y `GET /api/attachments/:id`, con sesión
 * y solo en el host de admin. Se sirven con `nosniff`, CSP `sandbox` y como descarga salvo
 * imagen, PDF, audio y video.
 */
export function createAttachmentRoutes(deps: Pick<Deps, 'db' | 'engine'>): Hono<AuthEnv> {
  const store = deps.engine.attachments
  const routes = new Hono<AuthEnv>()
  routes.use('/api/attachments', requireSession(deps))
  routes.use('/api/attachments/*', requireSession(deps))

  routes.post('/api/attachments', async (c) => {
    const contentType = c.req.header('content-type') ?? ''
    if (!/^multipart\/form-data/i.test(contentType)) return c.json({ error: 'se espera multipart/form-data' }, 400)
    const limit = MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD
    const declared = Number(c.req.header('content-length'))
    if (Number.isFinite(declared) && declared > limit) return c.json({ error: 'too_large', maxBytes: MAX_UPLOAD_BYTES }, 413)
    let body: Buffer | null
    try {
      body = await readLimited(c.req.raw.body, limit)
    } catch (e) {
      if (e instanceof AbortedUploadError) return c.json({ error: 'subida interrumpida' }, 400)
      throw e
    }
    if (!body) return c.json({ error: 'too_large', maxBytes: MAX_UPLOAD_BYTES }, 413)
    let form: FormData
    try {
      // Vista sobre el mismo buffer (sin copiarlo) con el tipo que espera `Response`.
      const bytes = new Uint8Array(body.buffer as ArrayBuffer, body.byteOffset, body.length)
      form = await new Response(bytes, { headers: { 'content-type': contentType } }).formData()
    } catch {
      return c.json({ error: 'multipart inválido' }, 400)
    }
    const file = form.get('file')
    if (!(file instanceof File) || file.size === 0) return c.json({ error: 'falta el archivo (campo "file")' }, 400)
    if (file.size > MAX_UPLOAD_BYTES) return c.json({ error: 'too_large', maxBytes: MAX_UPLOAD_BYTES }, 413)
    const attachment = store.save(Buffer.from(await file.arrayBuffer()), file.name)
    return c.json(view(attachment), 201)
  })

  routes.get('/api/attachments/:id', (c) => {
    const attachment = store.get(c.req.param('id'))
    const data = attachment ? store.read(attachment.id) : null
    if (!attachment || !data) return c.json({ error: 'not found' }, 404)
    return new Response(new Uint8Array(data), {
      headers: {
        'Content-Type': attachment.mime,
        'Content-Length': String(data.length),
        'Content-Disposition': contentDisposition(attachment),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'sandbox',
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    })
  })

  return routes
}
