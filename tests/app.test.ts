import { it, expect } from 'vitest'
import { createApp } from '../src/server/app.js'
import { makeDeps } from './helpers.js'

const app = createApp(makeDeps())

it('la API de admin no existe en el host público', async () => {
  const r = await app.request('/api/health', { headers: { host: 'mafer.dev' } })
  expect(r.status).toBe(404)
})
it('la API de admin responde en su host', async () => {
  const r = await app.request('/api/health', { headers: { host: 'admin.mafer.dev' } })
  expect(await r.json()).toEqual({ ok: true })
})
it('/_health responde 200 en cualquier host', async () => {
  for (const host of ['mafer.dev', 'admin.mafer.dev', 'otro.com']) {
    const r = await app.request('/_health', { headers: { host } })
    expect(r.status).toBe(200)
  }
})
it('el sitio público responde con la página en construcción', async () => {
  const r = await app.request('/', { headers: { host: 'mafer.dev' } })
  expect(r.status).toBe(200)
  expect(r.headers.get('content-type')).toContain('text/html')
})
