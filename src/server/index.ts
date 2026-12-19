import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { loadConfig } from './config.js'
import { openDb } from './db.js'
import { Settings } from './settings.js'
import { createApp } from './app.js'
import { ensureInstallToken } from './auth/install.js'
import { loadMasterKey } from './secrets.js'
import { ProviderKeys } from './llm/keys.js'
import { VersionStore } from './versions/store.js'
import { LlmRegistry } from './llm/providers.js'
import { Engine } from './chat/engine.js'
import { fakeProviderFromEnv, testRoutesEnabled } from './testRoutes.js'
import { projectRoot, type WebSource } from './console.js'
import { installCrashHandlers } from './crash.js'

const config = loadConfig(process.env)
const db = openDb(config.dataDir)
// Un error que nadie atrapó: se registra y el proceso sale con 1 (el contenedor se reinicia).
installCrashHandlers({ cleanup: () => db.close() })
const masterKey = loadMasterKey(config)
const settings = new Settings(db)
const base = {
  config,
  db,
  settings,
  masterKey,
  keys: new ProviderKeys(db, masterKey),
  store: new VersionStore(db, config.dataDir, settings),
  llm: new LlmRegistry({ fake: fakeProviderFromEnv(process.env, config) }),
}
// Consola: la compilada en dist/web o, con SELFUI_VITE_URL (solo `npm run dev`), el servidor de Vite.
const web: WebSource = process.env.SELFUI_VITE_URL && !config.production
  ? { devServer: process.env.SELFUI_VITE_URL }
  : { dir: join(projectRoot(), 'dist', 'web') }
// Al construirse, el motor marca como detenido cualquier turno que quedó colgado.
// SOLO PRUEBAS: con el proveedor simulado, las pruebas de punta a punta le dictan el guion por HTTP.
const app = createApp({ ...base, engine: new Engine(base) }, { web, testRoutes: testRoutesEnabled(process.env, config) })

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
  // SOLO PRUEBAS: los tests de punta a punta leen la clave de este archivo en vez de los logs.
  // En producción se ignora; `mode` no aplica a un archivo que ya existía, por eso el chmod.
  const tokenFile = config.production ? undefined : process.env.SELFUI_TOKEN_FILE
  if (tokenFile) {
    writeFileSync(tokenFile, token, { mode: 0o600 })
    chmodSync(tokenFile, 0o600)
  }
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
