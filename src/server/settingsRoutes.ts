import { Hono } from 'hono'
import { z } from 'zod'
import type { Deps } from './app.js'
import { requireSession, type AuthEnv } from './auth/routes.js'

const patchBody = z
  .object({
    siteName: z.string().trim().max(120),
    locale: z.enum(['es', 'en']),
    webSearch: z.boolean(),
  })
  .partial()
  .strict()

/**
 * `GET /api/settings` y `PATCH /api/settings`, con sesión: nombre del sitio e idioma (asistente de
 * instalación) y la búsqueda web del chat; `currentModel` dice si la instalación ya eligió modelo.
 */
export function createSettingsRoutes(deps: Pick<Deps, 'db' | 'settings'>): Hono<AuthEnv> {
  const { settings } = deps
  const routes = new Hono<AuthEnv>()
  routes.use('/api/settings', requireSession(deps))
  const view = () => ({
    siteName: settings.get('siteName'),
    locale: settings.get('locale'),
    currentModel: settings.get('currentModel'),
    webSearch: settings.get('webSearch'),
  })
  routes.get('/api/settings', (c) => c.json(view()))
  routes.patch('/api/settings', async (c) => {
    const body = patchBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    if (body.data.siteName !== undefined) settings.set('siteName', body.data.siteName)
    if (body.data.locale !== undefined) settings.set('locale', body.data.locale)
    if (body.data.webSearch !== undefined) settings.set('webSearch', body.data.webSearch)
    return c.json(view())
  })
  return routes
}
