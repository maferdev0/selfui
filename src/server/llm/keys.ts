import { Hono } from 'hono'
import { z } from 'zod'
import type { Db } from '../db.js'
import type { Deps } from '../app.js'
import { requireSession, type AuthEnv } from '../auth/routes.js'
import { decrypt, encrypt } from '../secrets.js'

export const PROVIDER_IDS = ['anthropic', 'openai', 'google'] as const
export type ProviderId = (typeof PROVIDER_IDS)[number]

export const isProviderId = (s: string): s is ProviderId => (PROVIDER_IDS as readonly string[]).includes(s)

export class ProviderKeys {
  constructor(
    private db: Db,
    private masterKey: Buffer,
  ) {}

  set(id: ProviderId, apiKey: string): void {
    this.db
      .prepare(
        `INSERT INTO provider_keys (id, ciphertext, last4, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET ciphertext = excluded.ciphertext, last4 = excluded.last4, updated_at = excluded.updated_at`,
      )
      .run(id, encrypt(this.masterKey, apiKey), apiKey.slice(-4), Date.now())
  }

  /** La clave en claro; null si no hay o si no se puede descifrar (se cifró con otra `SELFUI_SECRET`). */
  get(id: ProviderId): string | null {
    const row = this.db.prepare('SELECT ciphertext FROM provider_keys WHERE id = ?').get(id) as { ciphertext: string } | undefined
    return row ? this.open(row.ciphertext) : null
  }

  private open(ciphertext: string): string | null {
    try {
      return decrypt(this.masterKey, ciphertext)
    } catch {
      return null
    }
  }

  remove(id: ProviderId): void {
    this.db.prepare('DELETE FROM provider_keys WHERE id = ?').run(id)
  }

  /** Estado de cada proveedor, sin la clave. `unreadable`: guardada pero no se descifra; hay que cargarla de nuevo. */
  list(): { id: ProviderId; configured: boolean; last4: string | null; unreadable: boolean }[] {
    const rows = this.db.prepare('SELECT id, last4, ciphertext FROM provider_keys').all() as { id: string; last4: string; ciphertext: string }[]
    const byId = new Map(rows.map((r) => [r.id, r]))
    return PROVIDER_IDS.map((id) => {
      const r = byId.get(id)
      return { id, configured: r !== undefined, last4: r?.last4 ?? null, unreadable: r !== undefined && this.open(r.ciphertext) === null }
    })
  }
}

const putBody = z.object({ apiKey: z.string().trim().min(8).max(512) })

export function createProviderRoutes(deps: Pick<Deps, 'db' | 'config' | 'keys'>): Hono<AuthEnv> {
  const routes = new Hono<AuthEnv>()
  routes.use('/api/providers', requireSession(deps))
  routes.use('/api/providers/*', requireSession(deps))
  routes.get('/api/providers', (c) => c.json(deps.keys.list()))
  routes.put('/api/providers/:id', async (c) => {
    const id = c.req.param('id')
    if (!isProviderId(id)) return c.json({ error: 'unknown provider' }, 400)
    const body = putBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    deps.keys.set(id, body.data.apiKey)
    return c.json({ ok: true })
  })
  routes.delete('/api/providers/:id', (c) => {
    const id = c.req.param('id')
    if (!isProviderId(id)) return c.json({ error: 'unknown provider' }, 400)
    deps.keys.remove(id)
    return c.json({ ok: true })
  })
  return routes
}
