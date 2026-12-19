import { Hono } from 'hono'
import { z } from 'zod'
import type { Deps } from './app.js'
import { requireSession, type AuthEnv } from './auth/routes.js'
import type { Config } from './config.js'
import { FakeProvider } from './llm/fake.js'

const step = z.union([z.object({ text: z.string() }), z.object({ tool: z.string(), input: z.unknown() }), z.object({ error: z.string() })])
const scriptBody = z.object({ steps: z.array(step).min(1).max(100), delayMs: z.number().int().min(0).max(2000).optional() })

/**
 * Si se montan las rutas de prueba: solo con `SELFUI_FAKE_LLM=1` y nunca en producción.
 */
export function testRoutesEnabled(env: NodeJS.ProcessEnv, config: Pick<Config, 'production'>): boolean {
  return env.SELFUI_FAKE_LLM === '1' && !config.production
}

/** Proveedor simulado de `index.ts`: con el mismo interruptor que las rutas de prueba, nunca en producción. */
export function fakeProviderFromEnv(env: NodeJS.ProcessEnv, config: Pick<Config, 'production'>): FakeProvider | null {
  return testRoutesEnabled(env, config) ? new FakeProvider() : null
}

/**
 * SOLO PRUEBAS DE PUNTA A PUNTA. Guion del proveedor simulado desde el navegador:
 * `POST /api/_test/fake-script` encola un turno y `DELETE` vacía la cola. `createApp` las monta
 * solo con `testRoutes` (index.ts: `SELFUI_FAKE_LLM=1` fuera de producción) y proveedor simulado.
 */
export function createTestRoutes(deps: Pick<Deps, 'db' | 'config' | 'llm'>): Hono<AuthEnv> {
  const fake = deps.llm.fake
  const routes = new Hono<AuthEnv>()
  if (!fake) return routes
  routes.use('/api/_test/*', requireSession(deps))
  routes.post('/api/_test/fake-script', async (c) => {
    const body = scriptBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    fake.script(body.data.steps as Parameters<typeof fake.script>[0], { delayMs: body.data.delayMs })
    return c.json({ ok: true })
  })
  routes.delete('/api/_test/fake-script', (c) => {
    fake.reset()
    return c.json({ ok: true })
  })
  return routes
}
