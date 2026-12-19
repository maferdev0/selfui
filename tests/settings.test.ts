import { it, expect } from 'vitest'
import { openDb } from '../src/server/db.js'
import { Settings } from '../src/server/settings.js'

it('devuelve defaults y persiste', () => {
  const s = new Settings(openDb(':memory:'))
  expect(s.get('historyDepth')).toBe(10); expect(s.get('maxBranches')).toBe(20)
  s.set('historyDepth', 5); expect(s.get('historyDepth')).toBe(5)
})
it('defaults restantes', () => {
  const s = new Settings(openDb(':memory:'))
  expect([s.get('siteName'), s.get('locale'), s.get('maxForkDepth'), s.get('hiddenModels'), s.get('currentModel'), s.get('currentEffort'), s.get('webSearch'), s.get('modelOverrides')])
    .toEqual(['', 'es', 10, [], null, 'medium', true, {}])
})
it('persiste valores complejos', () => {
  const db = openDb(':memory:')
  const s = new Settings(db)
  s.set('hiddenModels', ['a']); s.set('currentModel', 'x'); s.set('webSearch', false)
  const again = new Settings(db)
  expect([again.get('hiddenModels'), again.get('currentModel'), again.get('webSearch')]).toEqual([['a'], 'x', false])
})
