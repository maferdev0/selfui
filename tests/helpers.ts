import { loadConfig } from '../src/server/config.js'
import { openDb } from '../src/server/db.js'
import { Settings } from '../src/server/settings.js'
import type { Deps } from '../src/server/app.js'

export function makeDeps(overrides: Partial<Deps> = {}): Deps {
  const config = loadConfig({ SITE_HOST: 'mafer.dev', DATA_DIR: ':memory:' })
  const db = openDb(':memory:')
  return { config, db, settings: new Settings(db), ...overrides }
}

import { ensureInstallToken } from '../src/server/auth/install.js'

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
