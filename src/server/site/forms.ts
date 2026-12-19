import { createHash } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { Deps } from '../app.js'
import { clientIp, requireSession, type AuthEnv } from '../auth/routes.js'
import { RateLimiter } from '../auth/ratelimit.js'

export const FORM_NAME = /^[a-z0-9][a-z0-9-]{0,49}$/
export const FORMS_DIR = '_forms/'
const MAX_BODY = 64 * 1024
const PAGE_SIZE = 50

const fieldSchema = z.object({
  name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,49}$/).refine((n) => n !== '_hp'),
  type: z.enum(['text', 'email', 'tel', 'textarea', 'select', 'checkbox']),
  required: z.boolean().optional(),
  maxLength: z.number().int().positive().max(MAX_BODY).optional(),
  options: z.array(z.string()).optional(),
})
const formSchema = z.object({ fields: z.array(fieldSchema).max(50), successMessage: z.string().max(1000).optional() })
export type FormDef = z.infer<typeof formSchema>

/** Parsea una definición `_forms/<nombre>.json`; devuelve el error legible si está mal formada. */
export function parseFormDef(text: string): { def: FormDef } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { error: 'JSON inválido' }
  }
  const r = formSchema.safeParse(raw)
  if (!r.success) return { error: r.error.issues.map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`).join('; ') }
  for (const f of r.data.fields) if (f.type === 'select' && !f.options?.length) return { error: `${f.name}: select sin options` }
  return { def: r.data }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const truthy = (v: unknown) => v === true || (typeof v === 'string' && ['on', 'true', '1', 'yes'].includes(v.toLowerCase()))

function validate(def: FormDef, input: Record<string, unknown>): { data: Record<string, string | boolean> } | { errors: Record<string, string> } {
  const data: Record<string, string | boolean> = {}
  const errors: Record<string, string> = {}
  for (const f of def.fields) {
    const raw = input[f.name]
    if (f.type === 'checkbox') {
      const v = truthy(raw)
      if (f.required && !v) errors[f.name] = 'required'
      else data[f.name] = v
      continue
    }
    const v = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? String(raw) : ''
    if (v === '') {
      if (f.required) errors[f.name] = 'required'
      continue
    }
    if (v.length > (f.maxLength ?? (f.type === 'textarea' ? 5000 : 500))) errors[f.name] = 'too_long'
    else if (f.type === 'email' && !EMAIL.test(v)) errors[f.name] = 'invalid'
    else if (f.type === 'select' && !f.options?.includes(v)) errors[f.name] = 'invalid'
    else data[f.name] = v
  }
  return Object.keys(errors).length ? { errors } : { data }
}

/** Ruta del Referer si es del mismo host; si no, `/`. Sin consulta ni fragmento previos. */
function backPath(c: Context): string {
  try {
    const ref = new URL(c.req.header('referer') ?? '')
    const host = (c.req.header('host') ?? '').toLowerCase()
    if (ref.host.toLowerCase() === host && ref.pathname.startsWith('/') && !ref.pathname.startsWith('//')) return ref.pathname
  } catch {
    /* sin Referer válido */
  }
  return '/'
}

async function readBody(c: Context): Promise<{ body: Record<string, unknown> } | { status: 400 | 413 }> {
  const len = Number(c.req.header('content-length') ?? 0)
  if (len > MAX_BODY) return { status: 413 }
  const buf = new Uint8Array(await c.req.arrayBuffer())
  if (buf.byteLength > MAX_BODY) return { status: 413 }
  const text = new TextDecoder().decode(buf)
  const type = (c.req.header('content-type') ?? '').toLowerCase()
  if (type.includes('application/json')) {
    try {
      const j: unknown = JSON.parse(text)
      if (j === null || typeof j !== 'object' || Array.isArray(j)) return { status: 400 }
      return { body: j as Record<string, unknown> }
    } catch {
      return { status: 400 }
    }
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    const body: Record<string, unknown> = {}
    for (const [k, v] of new URLSearchParams(text)) if (!(k in body)) body[k] = v
    return { body }
  }
  return { status: 400 }
}

/** `POST /_forms/:name` público: valida contra la definición del nodo publicado. Único `_…` accesible, y solo por POST. */
export function formsPublicApp(deps: Deps): Hono {
  const app = new Hono()
  const limiter = new RateLimiter(5, 10 * 60 * 1000)
  const ipHash = (ip: string) => createHash('sha256').update(deps.masterKey).update(ip).digest('hex')

  app.post('/_forms/:name', async (c) => {
    const name = c.req.param('name')
    const node = deps.store.published()
    const hash = node && FORM_NAME.test(name) ? node.manifest[`${FORMS_DIR}${name}.json`] : undefined
    if (!hash) return c.json({ ok: false, error: 'not found' }, 404)
    const parsed = parseFormDef(deps.store.getBlob(hash).toString('utf8'))
    if (!('def' in parsed)) return c.json({ ok: false, error: 'not found' }, 404)
    const def = parsed.def

    const ip = clientIp(c)
    if (!limiter.hit(ip)) return c.json({ ok: false, error: 'too many requests' }, 429, { 'Retry-After': '600' })

    const read = await readBody(c)
    if ('status' in read) return c.json({ ok: false, error: read.status === 413 ? 'too large' : 'bad request' }, read.status)

    const wantsHtml = !(c.req.header('accept') ?? '').includes('application/json') && (c.req.header('content-type') ?? '').includes('application/x-www-form-urlencoded')
    const message = def.successMessage ?? 'OK'
    const success = () => (wantsHtml ? c.redirect(`${backPath(c)}?enviado=1`, 303) : c.json({ ok: true, message }))

    const hp = read.body['_hp']
    if (hp !== undefined && hp !== '' && hp !== false && hp !== null) return success()

    const v = validate(def, read.body)
    if ('errors' in v) return wantsHtml ? c.redirect(`${backPath(c)}?error=1`, 303) : c.json({ ok: false, errors: v.errors }, 422)

    deps.db.prepare('INSERT INTO submissions (form, data, ip_hash, created_at) VALUES (?, ?, ?, ?)').run(name, JSON.stringify(v.data), ipHash(ip), Date.now())
    return success()
  })
  return app
}

type Row = { id: number; form: string; data: string; ip_hash: string; created_at: number; read: number }

/** Bandeja de envíos en el host de admin. */
export function submissionsApp(deps: Deps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>()
  app.use('/api/submissions', requireSession(deps))
  app.use('/api/submissions/*', requireSession(deps))

  app.get('/api/submissions', (c) => {
    const form = c.req.query('form') || null
    const page = Math.max(1, Math.floor(Number(c.req.query('page') ?? 1)) || 1)
    const where = form ? 'WHERE form = ?' : ''
    const args = form ? [form] : []
    const total = (deps.db.prepare(`SELECT COUNT(*) n FROM submissions ${where}`).get(...args) as { n: number }).n
    const unread = (deps.db.prepare(`SELECT COUNT(*) n FROM submissions ${where ? where + ' AND' : 'WHERE'} read = 0`).get(...args) as { n: number }).n
    const rows = deps.db.prepare(`SELECT * FROM submissions ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, PAGE_SIZE, (page - 1) * PAGE_SIZE) as Row[]
    const items = rows.map((r) => ({ id: r.id, form: r.form, data: JSON.parse(r.data) as unknown, createdAt: r.created_at, read: r.read === 1 }))
    return c.json({ items, total, unread })
  })

  app.patch('/api/submissions/:id', async (c) => {
    const id = Number(c.req.param('id'))
    const body = z.object({ read: z.boolean() }).safeParse(await c.req.json().catch(() => null))
    if (!body.success || !Number.isInteger(id)) return c.json({ error: 'invalid' }, 400)
    const r = deps.db.prepare('UPDATE submissions SET read = ? WHERE id = ?').run(body.data.read ? 1 : 0, id)
    return r.changes ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404)
  })

  app.delete('/api/submissions/:id', (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'invalid' }, 400)
    const r = deps.db.prepare('DELETE FROM submissions WHERE id = ?').run(id)
    return r.changes ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404)
  })
  return app
}
