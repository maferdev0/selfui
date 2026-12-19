import { createHmac, timingSafeEqual } from 'node:crypto'

export const PREVIEW_TOKEN_TTL_MS = 60 * 60 * 1000
const CONTEXT = 'selfui/preview-token/v2'

/** Lo que abre un token: un nodo del árbol o una propuesta de diseño. Uno nunca abre el otro. */
export interface PreviewTarget {
  kind: 'node' | 'proposal'
  id: string
}

function sign(masterKey: Buffer, expiresAt: number, target: PreviewTarget): string {
  const key = createHmac('sha256', masterKey).update(CONTEXT).digest()
  return createHmac('sha256', key).update(`${expiresAt}.${target.kind}.${target.id}`).digest('base64url')
}

/** Token de vista previa: `<expiresAt>.<HMAC-SHA256("<expiresAt>.<kind>.<id>")>` en base64url, válido una hora. */
export function createPreviewToken(masterKey: Buffer, target: PreviewTarget, now = Date.now()): { token: string; expiresAt: number } {
  const expiresAt = now + PREVIEW_TOKEN_TTL_MS
  return { token: `${expiresAt}.${sign(masterKey, expiresAt, target)}`, expiresAt }
}

export function verifyPreviewToken(masterKey: Buffer, token: string, target: PreviewTarget, now = Date.now()): boolean {
  const m = /^(\d{1,15})\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!m) return false
  const expiresAt = Number(m[1])
  const given = Buffer.from(m[2]!)
  const expected = Buffer.from(sign(masterKey, expiresAt, target))
  const valid = given.length === expected.length && timingSafeEqual(given, expected)
  return valid && expiresAt > now
}
