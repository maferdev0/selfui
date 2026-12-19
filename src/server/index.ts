import { serve } from '@hono/node-server'
import { loadConfig } from './config.js'
import { openDb } from './db.js'
import { Settings } from './settings.js'
import { createApp } from './app.js'

const config = loadConfig(process.env)
const db = openDb(config.dataDir)
const app = createApp({ config, db, settings: new Settings(db) })

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`selfui escuchando en :${info.port} (sitio ${config.siteHost}, admin ${config.adminHost})`)
})
