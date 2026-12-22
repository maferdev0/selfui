import type { Db } from '../db.js'
import { hasUser, keyMatches, newKey } from './install.js'

/** Cuánto sirve una clave de recuperación desde que se genera. */
export const RECOVERY_TTL_MS = 30 * 60 * 1000

/**
 * Clave de recuperación del acceso: la genera quien tiene el servidor (la CLI dentro del contenedor
 * o `SELFUI_RECOVERY=1` en los logs), con la misma forma y fuerza que la de instalación. Una sola a
 * la vez: generar otra reemplaza la anterior. Se guarda solo el hash. Sin usuario devuelve null (para
 * eso está la clave de instalación).
 */
export function issueRecoveryKey(db: Db, now = Date.now()): string | null {
  if (!hasUser(db)) return null
  const key = newKey()
  db.prepare(
    'INSERT INTO recovery_key (id, hash, expires_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET hash = excluded.hash, expires_at = excluded.expires_at',
  ).run(key.hash, now + RECOVERY_TTL_MS)
  return key.display
}

// Hash de relleno: sin clave pendiente se compara igual, así el tiempo no dice si la hay.
const NO_KEY = '0'.repeat(64)

/** ¿`key` es la clave pendiente y no venció? Comparación en tiempo constante. No la consume. */
export function verifyRecoveryKey(db: Db, key: string, now = Date.now()): boolean {
  const row = db.prepare('SELECT hash, expires_at AS expiresAt FROM recovery_key WHERE id = 1').get() as { hash: string; expiresAt: number } | undefined
  const matches = keyMatches(key, row?.hash ?? NO_KEY)
  return row !== undefined && matches && now < row.expiresAt
}

/** Borra la clave pendiente (al usarla). */
export function deleteRecoveryKey(db: Db): void {
  db.prepare('DELETE FROM recovery_key').run()
}
