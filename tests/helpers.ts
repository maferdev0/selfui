import { loadConfig } from '../src/server/config.js'
import { openDb } from '../src/server/db.js'
import { Settings } from '../src/server/settings.js'
import type { Deps } from '../src/server/app.js'

export function makeDeps(overrides: Partial<Deps> = {}): Deps {
  const config = loadConfig({ SITE_HOST: 'mafer.dev', DATA_DIR: ':memory:' })
  const db = openDb(':memory:')
  return { config, db, settings: new Settings(db), ...overrides }
}
