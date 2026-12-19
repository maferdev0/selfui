import type { Config } from './config.js'

export function hostKind(hostHeader: string | undefined, c: Config): 'admin' | 'site' {
  const host = (hostHeader ?? '').trim().toLowerCase().replace(/:\d+$/, '')
  return host !== '' && host === c.adminHost.replace(/:\d+$/, '') ? 'admin' : 'site'
}
