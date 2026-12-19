import { it, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/server/db.js'

it('aplica migraciones una sola vez', () => {
  const db = openDb(':memory:')
  expect((db.prepare('select count(*) c from migrations').get() as { c: number }).c).toBeGreaterThan(0)
})
it('crea la tabla settings', () => {
  const db = openDb(':memory:')
  expect(db.prepare("select name from sqlite_master where name='settings'").get()).toBeTruthy()
})
it('abrir dos veces una base en archivo no repite migraciones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'selfui-db-'))
  try {
    const count = (db: ReturnType<typeof openDb>) =>
      (db.prepare('select count(*) c from migrations').get() as { c: number }).c
    const a = openDb(dir)
    const n = count(a)
    a.close()
    const b = openDb(dir)
    expect(count(b)).toBe(n)
    b.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
