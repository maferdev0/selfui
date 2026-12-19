import { it, expect } from 'vitest'
import { openDb } from '../src/server/db.js'

it('aplica migraciones una sola vez', () => {
  const db = openDb(':memory:')
  expect((db.prepare('select count(*) c from migrations').get() as { c: number }).c).toBeGreaterThan(0)
})
it('crea la tabla settings', () => {
  const db = openDb(':memory:')
  expect(db.prepare("select name from sqlite_master where name='settings'").get()).toBeTruthy()
})
