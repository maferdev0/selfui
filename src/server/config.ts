export interface Config {
  siteHost: string
  adminHost: string
  dataDir: string
  port: number
  secret: string | null
  production: boolean
  /** Proxies de confianza delante del proceso: cuántas entradas de `X-Forwarded-For` contar desde la derecha. */
  trustProxyHops: number
  /**
   * `SELFUI_RECOVERY=1`: al arrancar, si ya hay usuario, imprime en los logs una clave de
   * recuperación nueva (para plataformas sin acceso a una terminal del contenedor). Solo se lee del
   * entorno del proceso; ningún pedido la activa.
   */
  recovery: boolean
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const production = env.NODE_ENV === 'production'
  const rawSite = env.SITE_HOST?.trim()
  if (production && !rawSite) throw new Error('SITE_HOST es obligatoria en producción')
  const siteHost = (rawSite || 'localhost').toLowerCase()
  const adminHost = (env.ADMIN_HOST?.trim() || `admin.${siteHost}`).toLowerCase()
  const port = env.PORT ? Number(env.PORT) : 3000
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT inválido: ${env.PORT}`)
  const rawHops = env.TRUST_PROXY_HOPS?.trim() || '1'
  const trustProxyHops = Number(rawHops)
  if (!/^\d$/.test(rawHops) || trustProxyHops > 5) throw new Error(`TRUST_PROXY_HOPS inválido (0 a 5): ${env.TRUST_PROXY_HOPS}`)
  const rawRecovery = env.SELFUI_RECOVERY?.trim().toLowerCase() ?? ''
  if (!['', '0', '1', 'false', 'true'].includes(rawRecovery)) throw new Error(`SELFUI_RECOVERY inválido (vacío, 0 o 1): ${env.SELFUI_RECOVERY}`)
  return {
    siteHost,
    adminHost,
    dataDir: env.DATA_DIR?.trim() || './data',
    port,
    secret: env.SELFUI_SECRET?.trim() || null,
    production,
    trustProxyHops,
    recovery: rawRecovery === '1' || rawRecovery === 'true',
  }
}
