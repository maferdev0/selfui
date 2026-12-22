import { it, expect } from 'vitest'
import { loadConfig } from '../src/server/config.js'

it('deriva adminHost de siteHost', () => {
  expect(loadConfig({ SITE_HOST: 'mafer.dev' }).adminHost).toBe('admin.mafer.dev')
})
it('en desarrollo usa localhost', () => {
  const c = loadConfig({})
  expect([c.siteHost, c.adminHost, c.port]).toEqual(['localhost', 'admin.localhost', 3000])
})
it('en producción exige SITE_HOST', () => {
  expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/SITE_HOST/)
})
it('respeta ADMIN_HOST, PORT, DATA_DIR y SELFUI_SECRET', () => {
  const c = loadConfig({ SITE_HOST: 'A.com', ADMIN_HOST: 'Panel.A.com', PORT: '8080', DATA_DIR: '/data', SELFUI_SECRET: 's', NODE_ENV: 'production' })
  expect(c).toEqual({ siteHost: 'a.com', adminHost: 'panel.a.com', dataDir: '/data', port: 8080, secret: 's', production: true, trustProxyHops: 1, recovery: false })
})
it('rechaza un PORT inválido', () => {
  expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/)
})
it('TRUST_PROXY_HOPS: por defecto 1, acepta de 0 a 5', () => {
  expect(loadConfig({}).trustProxyHops).toBe(1)
  expect(loadConfig({ TRUST_PROXY_HOPS: '0' }).trustProxyHops).toBe(0)
  expect(loadConfig({ TRUST_PROXY_HOPS: ' 5 ' }).trustProxyHops).toBe(5)
  expect(loadConfig({ TRUST_PROXY_HOPS: '' }).trustProxyHops).toBe(1)
})
it('rechaza un TRUST_PROXY_HOPS inválido', () => {
  for (const v of ['6', '-1', '1.5', 'abc']) expect(() => loadConfig({ TRUST_PROXY_HOPS: v })).toThrow(/TRUST_PROXY_HOPS/)
})
it('SELFUI_RECOVERY: vacía o 0 apagada, 1 o true encendida', () => {
  for (const v of [undefined, '', ' ', '0', 'false']) expect(loadConfig({ SELFUI_RECOVERY: v }).recovery, String(v)).toBe(false)
  for (const v of ['1', ' 1 ', 'true', 'TRUE']) expect(loadConfig({ SELFUI_RECOVERY: v }).recovery, v).toBe(true)
})
it('rechaza un SELFUI_RECOVERY inválido', () => {
  for (const v of ['yes', '2', 'si']) expect(() => loadConfig({ SELFUI_RECOVERY: v })).toThrow(/SELFUI_RECOVERY/)
})
