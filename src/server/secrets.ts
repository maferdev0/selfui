import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from './config.js'

const KEY_BYTES = 32
const TAG_BYTES = 16

/** Clave maestra: sha256(SELFUI_SECRET) o `DATA_DIR/secret.key` (se crea al vuelo, modo 0600). */
export function loadMasterKey(config: Config): Buffer {
  if (config.secret) return createHash('sha256').update(config.secret).digest()
  if (config.dataDir === ':memory:') return randomBytes(KEY_BYTES)
  const file = join(config.dataDir, 'secret.key')
  if (existsSync(file)) {
    const key = readFileSync(file)
    if (key.length !== KEY_BYTES) throw new Error(`${file} debe tener ${KEY_BYTES} bytes`)
    return key
  }
  mkdirSync(config.dataDir, { recursive: true })
  const key = randomBytes(KEY_BYTES)
  writeFileSync(file, key, { mode: 0o600, flag: 'wx' })
  return key
}

/** AES-256-GCM; formato `iv.tag.ct` en base64url. */
export function encrypt(key: Buffer, plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES })
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.')
}

export function decrypt(key: Buffer, boxed: string): string {
  const parts = boxed.split('.')
  if (parts.length !== 3) throw new Error('formato de secreto inválido')
  const [iv, tag, ct] = parts.map((p) => Buffer.from(p, 'base64url')) as [Buffer, Buffer, Buffer]
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES })
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
}
