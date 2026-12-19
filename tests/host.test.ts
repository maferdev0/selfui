import { it, expect } from 'vitest'
import { hostKind } from '../src/server/host.js'
import { loadConfig } from '../src/server/config.js'

const cfg = loadConfig({ SITE_HOST: 'mafer.dev' })

it.each([
  ['admin.mafer.dev', 'admin'],
  ['ADMIN.mafer.dev:443', 'admin'],
  ['mafer.dev', 'site'],
  ['www.mafer.dev', 'site'],
  ['otro.com', 'site'],
  [undefined, 'site'],
  ['', 'site'],
])('%s → %s', (h, k) => expect(hostKind(h, cfg)).toBe(k))
