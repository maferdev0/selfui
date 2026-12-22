import type { Config } from '../config.js'
import type { Db } from '../db.js'
import { ensureInstallToken } from './install.js'
import { issueRecoveryKey } from './recovery.js'

// Las URLs van solo con el host: el esquema y el puerto dependen de cómo se publicó el contenedor
// (proxy con HTTPS, `docker-compose.ports.yml` con otro SELFUI_PORT…) y el proceso no lo sabe.

/** Recuadro de texto para los logs: se distingue entre muchas líneas y se copia entero. */
export function box(lines: string[]): string {
  const width = Math.max(...lines.map((l) => l.length))
  const bar = '+' + '-'.repeat(width + 2) + '+'
  return [bar, ...lines.map((l) => `| ${l.padEnd(width)} |`), bar].join('\n')
}

export function recoveryBox(key: string, adminHost: string): string {
  return box([
    'CLAVE DE RECUPERACIÓN (sirve una sola vez, vence en 30 minutos)',
    '',
    key,
    '',
    `Abrí la consola (${adminHost}), elegí «Olvidé mi contraseña»`,
    'y poné una contraseña nueva. Se cierran todas las sesiones.',
  ])
}

/**
 * Lo que el servidor imprime al arrancar: la clave de instalación mientras no haya usuario y, con
 * `SELFUI_RECOVERY=1` y usuario, una clave de recuperación nueva (que invalida la anterior).
 */
export function startupBanners(db: Db, config: Pick<Config, 'adminHost' | 'recovery'>): { installToken: string | null; recoveryKey: string | null; text: string } {
  const out: string[] = []
  const installToken = ensureInstallToken(db)
  if (installToken) {
    out.push(box(['CLAVE DE INSTALACIÓN (sirve una sola vez)', '', installToken, '', `Abrí la consola (${config.adminHost}) para crear tu usuario.`]))
    if (config.recovery) out.push('SELFUI_RECOVERY se ignora: todavía no hay usuario. Usá la clave de instalación.')
  }
  const recoveryKey = config.recovery ? issueRecoveryKey(db) : null
  if (recoveryKey) {
    out.push(recoveryBox(recoveryKey, config.adminHost))
    out.push('SELFUI_RECOVERY está activada: cada reinicio genera otra clave. Sacala cuando vuelvas a entrar.')
  }
  return { installToken, recoveryKey, text: out.join('\n') }
}
