import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '../db.js'

export const SESSION_COOKIE = 'selfui_session'
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

export interface SessionUser {
  id: number
  username: string
}

// En la base se guarda el hash del token, no el token.
function sessionId(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function createSession(db: Db, userId: number, now = Date.now()): string {
  const token = randomBytes(32).toString('base64url')
  db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(
    sessionId(token),
    userId,
    now + SESSION_TTL_MS,
  )
  return token
}

/** Devuelve el usuario de la sesión; si venció la borra y devuelve null. */
export function getSessionUser(db: Db, token: string | undefined, now = Date.now()): SessionUser | null {
  if (!token) return null
  const id = sessionId(token)
  const row = db
    .prepare('SELECT s.expires_at AS expiresAt, u.id AS id, u.username AS username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?')
    .get(id) as { expiresAt: number; id: number; username: string } | undefined
  if (!row) return null
  if (row.expiresAt <= now) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
    return null
  }
  return { id: row.id, username: row.username }
}

export function destroySession(db: Db, token: string | undefined): void {
  if (token) db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId(token))
}

/** Borra todas las sesiones del usuario salvo la de `keepToken`. */
export function destroyOtherSessions(db: Db, userId: number, keepToken: string): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(userId, sessionId(keepToken))
}
