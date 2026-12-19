import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import type { ChatEvent } from '../chat/messages.js'
import { PING_MS, sseResponse, startFailure } from '../chat/routes.js'
import { summarize, type ProposalSummary } from './store.js'

const moreBody = z.object({ note: z.string().trim().max(4000).optional() })

/**
 * Galería de propuestas. `use` y `more` responden con el stream SSE del turno que disparan,
 * igual que `/api/chat/send`; con un turno en curso, 409 `busy`.
 */
export function createProposalRoutes(deps: Pick<Deps, 'db' | 'config' | 'engine'>, opts: { pingMs?: number } = {}): Hono<AuthEnv> {
  const { engine } = deps
  const pingMs = opts.pingMs ?? PING_MS
  const routes = new Hono<AuthEnv>()
  routes.use('/api/proposals', requireSession(deps))
  routes.use('/api/proposals/*', requireSession(deps))

  const stream = (c: Context, open: () => AsyncIterable<ChatEvent>): Response => {
    try {
      return sseResponse(open(), pingMs)
    } catch (e) {
      return startFailure(c, e)
    }
  }

  routes.get('/api/proposals', (c) => {
    const rounds = new Map<number, ProposalSummary[]>()
    for (const p of engine.proposals.list()) {
      const list = rounds.get(p.round) ?? []
      list.push(summarize(p))
      rounds.set(p.round, list)
    }
    return c.json({
      round: engine.proposals.currentRound(),
      rounds: [...rounds].sort(([a], [b]) => a - b).map(([round, proposals]) => ({ round, proposals })),
    })
  })

  routes.post('/api/proposals/more', async (c) => {
    const raw = await c.req.json().catch(() => ({}))
    const body = moreBody.safeParse(raw ?? {})
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    return stream(c, () => engine.moreProposals(body.data.note || undefined))
  })

  routes.delete('/api/proposals/:id', (c) => {
    try {
      engine.discardProposal(c.req.param('id'))
      return c.json({ deleted: true })
    } catch (e) {
      return startFailure(c, e)
    }
  })

  routes.post('/api/proposals/:id/use', (c) => stream(c, () => engine.useProposal(c.req.param('id'))))

  return routes
}
