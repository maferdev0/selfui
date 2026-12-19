import { Hono } from 'hono'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Config } from './config.js'
import type { Db } from './db.js'
import type { Settings } from './settings.js'
import { hostKind } from './host.js'
import { createAuthRoutes, originGuard } from './auth/routes.js'
import { createProviderRoutes, type ProviderKeys } from './llm/keys.js'
import type { VersionStore } from './versions/store.js'

export type Deps = { config: Config; db: Db; settings: Settings; masterKey: Buffer; keys: ProviderKeys; store: VersionStore }

const PLACEHOLDER = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'site', 'placeholder.html'), 'utf8')

function createAdmin(deps: Deps): Hono {
  const admin = new Hono()
  admin.use('*', originGuard(deps.config))
  admin.route('/', createAuthRoutes(deps))
  admin.route('/', createProviderRoutes(deps))
  admin.get('/api/health', (c) => c.json({ ok: true }))
  return admin
}

function createSite(_deps: Deps): Hono {
  const site = new Hono()
  site.get('/', (c) => c.html(PLACEHOLDER))
  return site
}

export function createApp(deps: Deps): Hono {
  const admin = createAdmin(deps)
  const site = createSite(deps)
  const app = new Hono()
  app.get('/_health', (c) => c.text('ok'))
  app.all('*', (c) => {
    const target = hostKind(c.req.header('host'), deps.config) === 'admin' ? admin : site
    return target.fetch(c.req.raw, c.env)
  })
  return app
}
