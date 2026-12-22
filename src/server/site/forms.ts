import { createHash } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { Deps } from '../app.js'
import { clientIp, requireSession, type AuthEnv } from '../auth/routes.js'
import { RateLimiter } from '../auth/ratelimit.js'
import type { VNode } from '../versions/store.js'
import { FORM_NAME, FORMS_DIR, parseFormDef, type FormDef } from './formDef.js'

const MAX_BODY = 64 * 1024
export const MAX_SUBMISSIONS = 10_000
const PAGE_SIZE = 50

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

/** Lee el cuerpo contando bytes: corta en cuanto supera el máximo, sin acumular el resto. */
async function readCapped(c: Context): Promise<Uint8Array | null> {
  if (Number(c.req.header('content-length') ?? 0) > MAX_BODY) return null
  const stream = c.req.raw.body
  if (!stream) return new Uint8Array()
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

async function readBody(c: Context): Promise<{ body: Record<string, unknown> } | { status: 400 | 413 }> {
  const buf = await readCapped(c)
  if (!buf) return { status: 413 }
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

/** `POST /_forms/:name` público: valida contra la definición del nodo que se sirve (el publicado, salvo que `node` diga otro). Único `_…` accesible, y solo por POST. */
export function formsPublicApp(deps: Deps, opts: { maxRows?: number; node?: (c: Context) => VNode | null } = {}): Hono {
  const maxRows = opts.maxRows ?? MAX_SUBMISSIONS
  const app = new Hono()
  const limiter = new RateLimiter(5, 10 * 60 * 1000)
  const ipHash = (ip: string) => createHash('sha256').update(deps.masterKey).update(ip).digest('hex')

  app.post('/_forms/:name', async (c) => {
    const name = c.req.param('name')
    const node = opts.node ? opts.node(c) : deps.store.published()
    const hash = node && FORM_NAME.test(name) ? node.manifest[`${FORMS_DIR}${name}.json`] : undefined
    if (!hash) return c.json({ ok: false, error: 'not found' }, 404)
    const parsed = parseFormDef(deps.store.getBlob(hash).toString('utf8'))
    if (!('def' in parsed)) return c.json({ ok: false, error: 'not found' }, 404)
    const def = parsed.def

    const wantsHtml = !(c.req.header('accept') ?? '').includes('application/json') && (c.req.header('content-type') ?? '').includes('application/x-www-form-urlencoded')
    const fail = (status: 400 | 413 | 429, error: string, headers: Record<string, string> = {}) =>
      wantsHtml ? c.redirect(`${backPath(c)}?error=1`, 303) : c.json({ ok: false, error }, status, headers)

    const ip = clientIp(c, deps.config.trustProxyHops)
    if (!limiter.hit(ip)) return fail(429, 'too many requests', { 'Retry-After': '600' })

    const read = await readBody(c)
    if ('status' in read) return fail(read.status, read.status === 413 ? 'too large' : 'bad request')

    const message = def.successMessage ?? 'OK'
    const success = () => (wantsHtml ? c.redirect(`${backPath(c)}?enviado=1`, 303) : c.json({ ok: true, message }))

    const hp = read.body['_hp']
    if (hp !== undefined && hp !== '' && hp !== false && hp !== null) return success()

    const v = validate(def, read.body)
    if ('errors' in v) return wantsHtml ? c.redirect(`${backPath(c)}?error=1`, 303) : c.json({ ok: false, errors: v.errors }, 422)

    const insert = deps.db.transaction(() => {
      deps.db.prepare('INSERT INTO submissions (form, data, ip_hash, created_at) VALUES (?, ?, ?, ?)').run(name, JSON.stringify(v.data), ipHash(ip), Date.now())
      const over = (deps.db.prepare('SELECT COUNT(*) n FROM submissions').get() as { n: number }).n - maxRows
      if (over > 0) {
        // primero las leídas más viejas; si no alcanzan, las más viejas sin más
        deps.db.prepare('DELETE FROM submissions WHERE id IN (SELECT id FROM submissions WHERE read = 1 ORDER BY created_at, id LIMIT ?)').run(over)
        const left = (deps.db.prepare('SELECT COUNT(*) n FROM submissions').get() as { n: number }).n - maxRows
        if (left > 0) deps.db.prepare('DELETE FROM submissions WHERE id IN (SELECT id FROM submissions ORDER BY created_at, id LIMIT ?)').run(left)
      }
    })
    insert()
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
    const n = Math.floor(Number(c.req.query('page') ?? 1))
    const page = Number.isFinite(n) ? Math.min(100_000, Math.max(1, n)) : 1
    const where = form ? 'WHERE form = ?' : ''
    const args = form ? [form] : []
    const total = (deps.db.prepare(`SELECT COUNT(*) n FROM submissions ${where}`).get(...args) as { n: number }).n
    const unread = (deps.db.prepare(`SELECT COUNT(*) n FROM submissions ${where ? where + ' AND' : 'WHERE'} read = 0`).get(...args) as { n: number }).n
    const rows = deps.db.prepare(`SELECT * FROM submissions ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, PAGE_SIZE, (page - 1) * PAGE_SIZE) as Row[]
    const items = rows.map((r) => ({ id: r.id, form: r.form, data: JSON.parse(r.data) as unknown, createdAt: r.created_at, read: r.read === 1 }))
    return c.json({ items, total, unread })
  })

  /**
   * Formularios con su bandeja: los que tienen envíos y los definidos en el sitio publicado (aunque
   * no tengan ninguno), con conteos y el orden de campos de la definición publicada, si la hay.
   */
  app.get('/api/submissions/forms', (c) => {
    const counts = deps.db.prepare('SELECT form, COUNT(*) total, SUM(read = 0) unread FROM submissions GROUP BY form').all() as { form: string; total: number; unread: number }[]
    const defs = new Map<string, string[]>()
    const published = deps.store.published()
    for (const [p, h] of Object.entries(published?.manifest ?? {})) {
      const m = /^_forms\/([^/]+)\.json$/.exec(p)
      if (!m || !FORM_NAME.test(m[1]!)) continue
      const parsed = parseFormDef(deps.store.getBlob(h).toString('utf8'))
      if ('def' in parsed) defs.set(m[1]!, parsed.def.fields.map((f) => f.name))
    }
    const byForm = new Map(counts.map((r) => [r.form, r]))
    const names = [...new Set([...byForm.keys(), ...defs.keys()])].sort()
    return c.json(names.map((form) => ({ form, total: byForm.get(form)?.total ?? 0, unread: byForm.get(form)?.unread ?? 0, fields: defs.get(form) ?? [] })))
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
