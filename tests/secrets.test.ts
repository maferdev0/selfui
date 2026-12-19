import { describe, it, expect } from 'vitest'
import { mkdtempSync, statSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { loadConfig } from '../src/server/config.js'
import { decrypt, encrypt, loadMasterKey } from '../src/server/secrets.js'

const key = Buffer.alloc(32, 7)

describe('cifrado', () => {
  it('ida y vuelta', () => {
    const boxed = encrypt(key, 'sk-secreto')
    expect(boxed).not.toContain('sk-secreto')
    expect(boxed.split('.')).toHaveLength(3)
    expect(decrypt(key, boxed)).toBe('sk-secreto')
  })
  it('cada cifrado usa un iv distinto', () => {
    expect(encrypt(key, 'x')).not.toBe(encrypt(key, 'x'))
  })
  it('texto alterado lanza', () => {
    const [iv, tag, ct] = encrypt(key, 'sk-secreto').split('.')
    const flipped = Buffer.from(ct!, 'base64url')
    flipped[0] = flipped[0]! ^ 1
    expect(() => decrypt(key, `${iv}.${tag}.${flipped.toString('base64url')}`)).toThrow()
    expect(() => decrypt(key, 'basura')).toThrow()
  })
  it('tag alterado o truncado lanza', () => {
    const [iv, tag, ct] = encrypt(key, 'sk-secreto').split('.')
    const flipped = Buffer.from(tag!, 'base64url')
    flipped[0] = flipped[0]! ^ 1
    expect(() => decrypt(key, `${iv}.${flipped.toString('base64url')}.${ct}`)).toThrow()
    const short = Buffer.from(tag!, 'base64url').subarray(0, 4).toString('base64url')
    expect(() => decrypt(key, `${iv}.${short}.${ct}`)).toThrow()
  })
  it('otra clave lanza', () => {
    expect(() => decrypt(Buffer.alloc(32, 8), encrypt(key, 'x'))).toThrow()
  })
})

describe('loadMasterKey', () => {
  it('usa sha256 de SELFUI_SECRET', () => {
    const cfg = loadConfig({ SITE_HOST: 'a.dev', DATA_DIR: ':memory:', SELFUI_SECRET: 'hola' })
    expect(loadMasterKey(cfg).equals(createHash('sha256').update('hola').digest())).toBe(true)
  })
  it('crea secret.key con modo 0600 y la reutiliza', () => {
    const dir = mkdtempSync(join(tmpdir(), 'selfui-'))
    try {
      const cfg = loadConfig({ SITE_HOST: 'a.dev', DATA_DIR: dir })
      const k1 = loadMasterKey(cfg)
      expect(k1).toHaveLength(32)
      expect(statSync(join(dir, 'secret.key')).mode & 0o777).toBe(0o600)
      expect(loadMasterKey(cfg).equals(k1)).toBe(true)
      expect(readFileSync(join(dir, 'secret.key'))).toHaveLength(32)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('rechaza un secret.key de tamaño incorrecto', () => {
    const dir = mkdtempSync(join(tmpdir(), 'selfui-'))
    try {
      writeFileSync(join(dir, 'secret.key'), 'corta')
      expect(() => loadMasterKey(loadConfig({ SITE_HOST: 'a.dev', DATA_DIR: dir }))).toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('en memoria sin secreto devuelve clave aleatoria sin archivo', () => {
    const cfg = loadConfig({ SITE_HOST: 'a.dev', DATA_DIR: ':memory:' })
    const k = loadMasterKey(cfg)
    expect(k).toHaveLength(32)
    expect(loadMasterKey(cfg).equals(k)).toBe(false)
  })
})
