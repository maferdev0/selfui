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
  expect(c).toEqual({ siteHost: 'a.com', adminHost: 'panel.a.com', dataDir: '/data', port: 8080, secret: 's', production: true })
})
it('rechaza un PORT inválido', () => {
  expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/)
})
