import { describe, expect, it } from 'vitest'
import { normalizePath, PathError } from '../../src/server/tree/paths.js'

describe('normalizePath', () => {
  it.each(['../x', '/etc/passwd', 'a/../../b', 'a\0b', 'a\\b', '', '_derived/site.css', '_derived', '.', './', 'a/.git/config', '.git', 'a\nb', 'a\x1fb', 'a/', '_derived/../_derived/x'])(
    'rechaza %j',
    (p) => expect(() => normalizePath(p)).toThrow(PathError),
  )
  it('rechaza más de 200 caracteres', () => {
    expect(() => normalizePath('a'.repeat(201))).toThrow(PathError)
    expect(normalizePath('a'.repeat(200))).toBe('a'.repeat(200))
  })
  it.each([
    ['./a//b.html', 'a/b.html'],
    ['a/./b/../c.css', 'a/c.css'],
    ['_derivedx/a', '_derivedx/a'],
    ['a/_derived/b', 'a/_derived/b'],
    ['.gitignore', '.gitignore'],
    ['A/B.html', 'A/B.html'],
  ])('%s → %s', (input, out) => expect(normalizePath(input)).toBe(out))
})
