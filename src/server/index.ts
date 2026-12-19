import { serve } from '@hono/node-server'
import { loadConfig } from './config.js'
import { openDb } from './db.js'
import { Settings } from './settings.js'
import { createApp } from './app.js'
import { ensureInstallToken } from './auth/install.js'
import { loadMasterKey } from './secrets.js'
import { ProviderKeys } from './llm/keys.js'

const config = loadConfig(process.env)
const db = openDb(config.dataDir)
const masterKey = loadMasterKey(config)
const app = createApp({ config, db, settings: new Settings(db), masterKey, keys: new ProviderKeys(db, masterKey) })

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`selfui escuchando en :${info.port} (sitio ${config.siteHost}, admin ${config.adminHost})`)
})

const token = ensureInstallToken(db)
if (token) {
  const lines = [
    'CLAVE DE INSTALACIÓN (sirve una sola vez)',
    '',
    token,
    '',
    `Abrí https://${config.adminHost} para crear tu usuario.`,
  ]
  const width = Math.max(...lines.map((l) => l.length))
  const bar = '+' + '-'.repeat(width + 2) + '+'
  console.log([bar, ...lines.map((l) => `| ${l.padEnd(width)} |`), bar].join('\n'))
}

let closing = false
function shutdown(): void {
  if (closing) return
  closing = true
  server.close(() => {
    db.close()
    process.exit(0)
  })
  ;(server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.()
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
