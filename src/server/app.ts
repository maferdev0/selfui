import { Hono } from 'hono'
import type { Config } from './config.js'
import type { Db } from './db.js'
import type { Settings } from './settings.js'
import { hostKind } from './host.js'
import { createAuthRoutes, originGuard } from './auth/routes.js'
import { createProviderRoutes, type ProviderKeys } from './llm/keys.js'
import type { VersionStore } from './versions/store.js'
import { createModelRoutes, type LlmRegistry } from './llm/providers.js'
import { previewApp, siteApp } from './site/serve.js'
import { createOwnerRoutes } from './site/ownerAccess.js'
import { submissionsApp } from './site/forms.js'
import type { Engine } from './chat/engine.js'
import { createChatRoutes } from './chat/routes.js'
import { createProposalRoutes } from './proposals/routes.js'
import { createAttachmentRoutes } from './attachments/routes.js'
import { createSettingsRoutes } from './settingsRoutes.js'
import { createVersionRoutes } from './versions/routes.js'
import { createContentRoutes } from './site/contentRoutes.js'
import { createFileRoutes } from './site/fileRoutes.js'
import { consoleApp, type WebSource } from './console.js'
import { createTestRoutes } from './testRoutes.js'

export type Deps = { config: Config; db: Db; settings: Settings; masterKey: Buffer; keys: ProviderKeys; store: VersionStore; llm: LlmRegistry; engine: Engine }

export interface AppOptions {
  /** De dónde sale la consola en el host de admin; sin él, solo la API. Nunca en el host público. */
  web?: WebSource
  /** SOLO PRUEBAS: rutas `/api/_test/*` para guionar el proveedor simulado desde el navegador. */
  testRoutes?: boolean
}

function createAdmin(deps: Deps, { web, testRoutes = false }: AppOptions): Hono {
  const admin = new Hono()
  admin.use('*', originGuard(deps.config))
  admin.route('/', createAuthRoutes(deps))
  admin.route('/', createProviderRoutes(deps))
  admin.route('/', createModelRoutes(deps))
  admin.route('/', previewApp(deps))
  admin.route('/', createOwnerRoutes(deps))
  admin.route('/', submissionsApp(deps))
  admin.route('/', createChatRoutes(deps))
  admin.route('/', createProposalRoutes(deps))
  admin.route('/', createAttachmentRoutes(deps))
  admin.route('/', createSettingsRoutes(deps))
  admin.route('/', createVersionRoutes(deps))
  admin.route('/', createContentRoutes(deps))
  admin.route('/', createFileRoutes(deps))
  if (testRoutes) admin.route('/', createTestRoutes(deps))
  admin.get('/api/health', (c) => c.json({ ok: true }))
  // Lo último: la consola responde lo que ninguna ruta del servidor tomó.
  if (web) admin.route('/', consoleApp(web))
  return admin
}

export function createApp(deps: Deps, opts: AppOptions = {}): Hono {
  const admin = createAdmin(deps, opts)
  const site = siteApp(deps)
  const app = new Hono()
  app.get('/_health', (c) => c.text('ok'))
  app.all('*', (c) => {
    const target = hostKind(c.req.header('host'), deps.config) === 'admin' ? admin : site
    return target.fetch(c.req.raw, c.env)
  })
  return app
}
