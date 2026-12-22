import { Hono } from 'hono'
import { z } from 'zod'
import type { Deps } from './app.js'
import { requireSession, type AuthEnv } from './auth/routes.js'
import { constructionText } from './site/construction.js'
import { parseModelRef } from './llm/capabilities.js'

/** Corrección de capacidades de un modelo: solo las claves conocidas, cada una de su tipo. */
const capabilityOverride = z
  .object({
    effort: z.boolean(),
    image: z.boolean(),
    pdf: z.boolean(),
    audio: z.boolean(),
    video: z.boolean(),
    webSearch: z.boolean(),
    contextWindow: z.number().int().min(1_000).max(100_000_000),
  })
  .partial()
  .strict()

const patchBody = z
  .object({
    siteName: z.string().trim().max(120),
    locale: z.enum(['es', 'en']),
    historyDepth: z.number().int().min(1).max(100),
    maxBranches: z.number().int().min(1).max(100),
    maxForkDepth: z.number().int().min(1).max(50),
    construction: z.boolean(),
    constructionText: z.string().trim().min(1).max(120),
    constructionNote: z.string().trim().max(200),
    modelOverrides: z
      .record(z.string().max(300).refine((ref) => parseModelRef(ref) !== null, 'ModelRef inválido'), capabilityOverride)
      .refine((o) => Object.keys(o).length <= 500, 'demasiados modelos'),
  })
  .partial()
  .strict()

/**
 * `GET /api/settings` y `PATCH /api/settings`, con sesión: nombre del sitio e idioma, «Sitio en construcción», los límites del historial y las correcciones de capacidades por modelo;
 * `currentModel` dice si la instalación ya eligió modelo. Bajar `maxBranches` o `maxForkDepth` por
 * debajo del árbol actual no toca nada: solo limita las ramas nuevas.
 */
export function createSettingsRoutes(deps: Pick<Deps, 'db' | 'config' | 'settings'>): Hono<AuthEnv> {
  const { settings } = deps
  const routes = new Hono<AuthEnv>()
  routes.use('/api/settings', requireSession(deps))
  const view = () => ({
    siteName: settings.get('siteName'),
    locale: settings.get('locale'),
    currentModel: settings.get('currentModel'),
    historyDepth: settings.get('historyDepth'),
    maxBranches: settings.get('maxBranches'),
    maxForkDepth: settings.get('maxForkDepth'),
    modelOverrides: settings.get('modelOverrides'),
    construction: settings.get('construction'),
    constructionText: constructionText(settings),
    constructionNote: settings.get('constructionNote'),
  })
  routes.get('/api/settings', (c) => c.json(view()))
  routes.patch('/api/settings', async (c) => {
    const body = patchBody.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'invalid input' }, 400)
    deps.db.transaction(() => {
      for (const [key, value] of Object.entries(body.data)) {
        if (value !== undefined) settings.set(key as keyof typeof body.data, value as never)
      }
    })()
    return c.json(view())
  })
  return routes
}
