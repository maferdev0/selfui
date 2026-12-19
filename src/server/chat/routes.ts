import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import { BusyError, ConflictError, NoModelError } from './engine.js'
import type { ChatEvent } from './messages.js'
import { BranchLimitError, ForkDepthError } from '../versions/store.js'
import { StageError } from './stages.js'
import { checkAttachments, UnknownAttachmentError, UnsupportedAttachmentsError } from '../attachments/store.js'
import { listAllModels } from '../llm/providers.js'
import type { ModelRef } from '../llm/capabilities.js'
import { isPage, pageUrl } from '../site/render.js'
import type { VNode } from '../versions/store.js'

/** Modelos sugeridos cuando el actual no lee un adjunto: visibles y que leen todos los tipos del mensaje. */
export const MAX_SUGGESTED_MODELS = 3

export const PING_MS = 15_000

const sendBody = z
  .object({
    text: z.string().trim().max(100_000),
    attachmentIds: z.array(z.string().max(100)).max(20).default([]),
  })
  .refine((b) => b.text !== '' || b.attachmentIds.length > 0, 'hace falta texto o un adjunto')
const editBody = z.object({ text: z.string().trim().min(1).max(100_000) })
const pageQuery = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

/**
 * Un bloque `data: <json>` por evento y un comentario `: ping` cada `pingMs`. Si el cliente
 * se va, se deja de leer la suscripción; el turno sigue hasta el final.
 */
export function sseResponse(events: AsyncIterable<ChatEvent>, pingMs = PING_MS): Response {
  const it = events[Symbol.asyncIterator]()
  const encoder = new TextEncoder()
  let ping: ReturnType<typeof setInterval> | undefined
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      ping = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': ping\n\n'))
        } catch {
          clearInterval(ping)
        }
      }, pingMs)
    },
    async pull(controller) {
      const r = await it.next()
      if (r.done) {
        clearInterval(ping)
        controller.close()
        return
      }
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(r.value)}\n\n`))
    },
    async cancel() {
      clearInterval(ping)
      await it.return?.()
    },
  })
  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
  })
}

/** Errores que se conocen antes de abrir el stream: 409/404 en JSON. */
export function startFailure(c: Context, e: unknown): Response {
  if (e instanceof BusyError) return c.json({ error: 'busy' }, 409)
  if (e instanceof BranchLimitError) return c.json({ error: 'branch_limit' }, 409)
  if (e instanceof ForkDepthError) return c.json({ error: 'fork_depth' }, 409)
  if (e instanceof NoModelError) return c.json({ error: 'no_model' }, 409)
  if (e instanceof ConflictError) return c.json({ error: e.code }, e.code === 'not_found' ? 404 : 409)
  throw e
}

/** Lo que la consola necesita del borrador: qué mostrar en la vista previa y si tiene errores. */
export function draftView(node: VNode | null) {
  if (!node) return null
  const pages = [...new Set(Object.keys(node.manifest).filter(isPage).map(pageUrl))].sort()
  return { id: node.id, summary: node.summary, createdAt: node.createdAt, hasErrors: node.hasErrors, errors: node.errors, pages }
}

export function createChatRoutes(deps: Pick<Deps, 'db' | 'engine' | 'keys' | 'settings' | 'llm' | 'store'>, opts: { pingMs?: number } = {}): Hono<AuthEnv> {
  const { engine } = deps
  const pingMs = opts.pingMs ?? PING_MS
  const routes = new Hono<AuthEnv>()
  routes.use('/api/chat/*', requireSession(deps))

  const stream = (c: Context, open: () => AsyncIterable<ChatEvent>): Response => {
    try {
      return sseResponse(open(), pingMs)
    } catch (e) {
      return startFailure(c, e)
    }
  }

  routes.post('/api/chat/send', async (c) => {
    const body = sendBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    try {
      return sseResponse(engine.send(body.data), pingMs)
    } catch (e) {
      if (e instanceof UnknownAttachmentError) return c.json({ error: 'unknown_attachment' }, 400)
      if (e instanceof UnsupportedAttachmentsError) {
        // Sin la lista de modelos el 422 sigue siendo la respuesta útil, solo que sin sugerencias.
        const models = await listAllModels(deps).catch((err: unknown) => {
          console.warn(`[chat] no se pudo listar modelos para sugerir: ${err instanceof Error ? err.message : String(err)}`)
          return []
        })
        const suggestedModels: ModelRef[] = models
          .filter((m) => !m.hidden && checkAttachments(e.kinds, m.caps).ok)
          .slice(0, MAX_SUGGESTED_MODELS)
          .map((m) => m.ref)
        return c.json({ error: 'unsupported_attachments', unsupported: e.unsupported, suggestedModels }, 422)
      }
      return startFailure(c, e)
    }
  })

  routes.post('/api/chat/start', (c) => stream(c, () => engine.start()))

  routes.post('/api/chat/stop', (c) => c.json({ stopped: engine.stop() }))

  routes.post('/api/chat/regenerate/:id', (c) => stream(c, () => engine.regenerate(c.req.param('id'))))

  routes.post('/api/chat/edit/:id', async (c) => {
    const body = editBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    return stream(c, () => engine.editAndResend(c.req.param('id'), body.data.text))
  })

  routes.post('/api/chat/brief/confirm', (c) => {
    try {
      const s = engine.confirmBrief()
      return c.json({ stage: s.stage, briefConfirmed: s.briefConfirmed })
    } catch (e) {
      if (e instanceof StageError) return c.json({ error: e.message }, 409)
      throw e
    }
  })

  routes.post('/api/chat/redesign', (c) => {
    try {
      const s = engine.redesign()
      return c.json({ stage: s.stage })
    } catch (e) {
      return startFailure(c, e)
    }
  })

  routes.post('/api/chat/compact', async (c) => {
    try {
      return c.json({ uptoSeq: await engine.compact() })
    } catch (e) {
      if (e instanceof BusyError || e instanceof ConflictError || e instanceof NoModelError) return startFailure(c, e)
      console.warn(`[chat] la compactación manual falló: ${e instanceof Error ? e.message : String(e)}`)
      return c.json({ error: 'compaction_failed' }, 502)
    }
  })

  routes.get('/api/chat/state', (c) => {
    const s = engine.state()
    return c.json({
      stage: s.stage,
      brief: s.brief,
      briefConfirmed: s.briefConfirmed,
      styleGuide: s.styleGuide,
      running: engine.running,
      draft: draftView(deps.store.draft()),
    })
  })

  routes.get('/api/chat/messages', (c) => {
    const q = pageQuery.safeParse({ before: c.req.query('before'), limit: c.req.query('limit') })
    if (!q.success) return c.json({ error: 'invalid input' }, 400)
    return c.json(engine.messages.page(q.data))
  })

  routes.get('/api/chat/stream', (c) => {
    const events = engine.subscribe()
    return events ? sseResponse(events, pingMs) : c.body(null, 204)
  })

  return routes
}
