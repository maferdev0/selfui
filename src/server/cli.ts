/**
 * Tareas de quien administra el servidor, fuera de HTTP: nada de esto es alcanzable desde la web.
 * En la imagen: `docker compose exec selfui node dist/src/server/cli.js recovery-key`.
 * En desarrollo: `npm run recovery-key`.
 *
 * `recovery-key`: genera una clave de recuperación del acceso (un uso, 30 minutos) y la imprime. Abre
 * la misma base que el servidor (WAL: es seguro con el servidor en marcha). Generar otra invalida la
 * anterior.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from './config.js'
import { openDb } from './db.js'
import { recoveryBox } from './auth/banner.js'
import { hasUser } from './auth/install.js'
import { issueRecoveryKey } from './auth/recovery.js'

const USAGE = 'Uso: node dist/src/server/cli.js recovery-key'

function main(argv: string[]): number {
  const [command, ...rest] = argv
  if (command !== 'recovery-key' || rest.length > 0) {
    console.error(USAGE)
    return 2
  }
  const config = loadConfig(process.env)
  // Sin base no hay usuario: no se crea una vacía en un DATA_DIR equivocado.
  if (config.dataDir === ':memory:' || !existsSync(join(config.dataDir, 'selfui.db'))) {
    console.error(`No hay una base de selfui en DATA_DIR (${config.dataDir}). Corré este comando donde corre el servidor.`)
    return 1
  }
  const db = openDb(config.dataDir)
  try {
    if (!hasUser(db)) {
      console.error('Todavía no hay usuario: para crearlo usá la clave de instalación que el servidor imprime al arrancar.')
      return 1
    }
    const key = issueRecoveryKey(db)!
    console.log(recoveryBox(key, config.adminHost))
    return 0
  } finally {
    db.close()
  }
}

process.exitCode = main(process.argv.slice(2))
