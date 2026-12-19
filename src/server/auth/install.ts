import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Db } from '../db.js'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function base32(buf: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

function normalize(token: string): string {
  return token.replace(/[\s-]/g, '').toUpperCase()
}

function sha256(s: string): Buffer {
  return createHash('sha256').update(s).digest()
}

export function hasUser(db: Db): boolean {
  return db.prepare('SELECT 1 FROM users LIMIT 1').get() !== undefined
}

/** Genera una clave de instalación nueva si todavía no hay usuario; si lo hay devuelve null. */
export function ensureInstallToken(db: Db): string | null {
  if (hasUser(db)) return null
  const raw = base32(randomBytes(32))
  db.prepare(
    'INSERT INTO install_token (id, hash) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET hash = excluded.hash',
  ).run(sha256(raw).toString('hex'))
  return raw.match(/.{1,4}/g)!.join('-')
}

/** Comparación en tiempo constante contra el hash guardado. */
export function verifyInstallToken(db: Db, token: string): boolean {
  const row = db.prepare('SELECT hash FROM install_token WHERE id = 1').get() as { hash: string } | undefined
  if (!row) return false
  return timingSafeEqual(sha256(normalize(token)), Buffer.from(row.hash, 'hex'))
}
