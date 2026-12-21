import { it, expect } from 'vitest'
import { openDb } from '../src/server/db.js'
import { Settings } from '../src/server/settings.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

it('devuelve defaults y persiste', () => {
  const s = new Settings(openDb(':memory:'))
  expect(s.get('historyDepth')).toBe(10); expect(s.get('maxBranches')).toBe(20)
  s.set('historyDepth', 5); expect(s.get('historyDepth')).toBe(5)
})
it('defaults restantes', () => {
  const s = new Settings(openDb(':memory:'))
  expect([s.get('siteName'), s.get('locale'), s.get('maxForkDepth'), s.get('hiddenModels'), s.get('currentModel'), s.get('currentEffort'), s.get('modelOverrides')])
    .toEqual(['', 'es', 10, [], null, 'medium', {}])
})
it('persiste valores complejos', () => {
  const db = openDb(':memory:')
  const s = new Settings(db)
  s.set('hiddenModels', ['a']); s.set('currentModel', 'x')
  const again = new Settings(db)
  expect([again.get('hiddenModels'), again.get('currentModel')]).toEqual([['a'], 'x'])
})
it('la búsqueda web ya no es un ajuste: una clave guardada de antes se borra al migrar', () => {
  const dir = mkdtempSync(join(tmpdir(), 'selfui-settings-'))
  const db = openDb(dir)
  // Una base de antes de la migración 9, con la búsqueda web apagada.
  db.prepare("INSERT INTO settings (key, value) VALUES ('webSearch', 'false')").run()
  db.prepare('DELETE FROM migrations WHERE id = 9').run()
  db.close()
  const again = openDb(dir)
  expect(again.prepare("SELECT 1 FROM settings WHERE key = 'webSearch'").get()).toBeUndefined()
  again.close()
  rmSync(dir, { recursive: true, force: true })
})
