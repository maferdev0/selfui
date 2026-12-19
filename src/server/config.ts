export interface Config {
  siteHost: string
  adminHost: string
  dataDir: string
  port: number
  secret: string | null
  production: boolean
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const production = env.NODE_ENV === 'production'
  const rawSite = env.SITE_HOST?.trim()
  if (production && !rawSite) throw new Error('SITE_HOST es obligatoria en producción')
  const siteHost = (rawSite || 'localhost').toLowerCase()
  const adminHost = (env.ADMIN_HOST?.trim() || `admin.${siteHost}`).toLowerCase()
  const port = env.PORT ? Number(env.PORT) : 3000
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT inválido: ${env.PORT}`)
  return {
    siteHost,
    adminHost,
    dataDir: env.DATA_DIR?.trim() || './data',
    port,
    secret: env.SELFUI_SECRET?.trim() || null,
    production,
  }
}
