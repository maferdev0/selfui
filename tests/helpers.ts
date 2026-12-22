import { loadConfig } from '../src/server/config.js'
import { openDb } from '../src/server/db.js'
import { Settings } from '../src/server/settings.js'
import type { Deps } from '../src/server/app.js'
import { ProviderKeys } from '../src/server/llm/keys.js'
import { ensureInstallToken } from '../src/server/auth/install.js'
import { VersionStore } from '../src/server/versions/store.js'
import { LlmRegistry } from '../src/server/llm/providers.js'
import { FakeProvider } from '../src/server/llm/fake.js'
import { Engine } from '../src/server/chat/engine.js'

export function makeDeps(overrides: Partial<Deps> = {}): Deps {
  const config = loadConfig({ SITE_HOST: 'mafer.dev', DATA_DIR: ':memory:' })
  const db = openDb(':memory:')
  const masterKey = Buffer.alloc(32, 1)
  const settings = new Settings(db)
  // Un sitio a la vista: «Sitio en construcción» (encendido al instalar) se prueba en site/construction.test.ts.
  settings.set('construction', false)
  const store = new VersionStore(db, ':memory:', settings)
  const base = { config, db, settings, masterKey, keys: new ProviderKeys(db, masterKey), store, llm: new LlmRegistry({ fake: new FakeProvider() }), ...overrides }
  return { ...base, engine: overrides.engine ?? new Engine(base) }
}

/** Instala un usuario en `deps` y devuelve el valor de la cabecera Cookie de su sesión. */
export async function loginAs(app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> }, deps: Deps): Promise<string> {
  const token = ensureInstallToken(deps.db)
  if (!token) throw new Error('ya hay un usuario instalado')
  const res = await app.request('/api/auth/install', {
    method: 'POST',
    headers: { host: deps.config.adminHost, 'content-type': 'application/json' },
    body: JSON.stringify({ token, username: 'tester', password: 'una-clave-larga-123' }),
  })
  if (res.status !== 200) throw new Error(`install falló: ${res.status}`)
  return res.headers.get('set-cookie')!.split(';')[0]!
}
