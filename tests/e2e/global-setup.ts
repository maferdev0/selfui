import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Servidor de la instalación (`install.spec.ts`). */
export const E2E_PORT = 3100
/** Servidor propio del chat (`chat.spec.ts`): arranca sin mensajes, así "habla primero" no depende del orden. */
export const E2E_CHAT_PORT = 3101
/** Servidor propio del árbol de versiones (`versions.spec.ts`): su sitio público se mira en `http://localhost:3102/`. */
export const E2E_VERSIONS_PORT = 3102
/** Servidor propio de contenido, envíos, archivos y ajustes (`content.spec.ts`): cambia la contraseña y los límites. */
export const E2E_CONTENT_PORT = 3103
/** Servidor propio del recorrido completo (`full.spec.ts`): de la instalación al sitio publicado. */
export const E2E_FULL_PORT = 3104
/** Servidor propio de la prueba responsiva (`responsive.spec.ts`): todas las pantallas a cuatro anchos. */
export const E2E_RESPONSIVE_PORT = 3105
/** Servidor propio de la recuperación del acceso (`recovery.spec.ts`): la prueba corre la CLI contra su DATA_DIR. */
export const E2E_RECOVERY_PORT = 3106

interface Server {
  token: string
  dataDir: string
  stop: () => Promise<void>
}

/** Un servidor limpio (DATA_DIR temporal, proveedor simulado) en `port`, ya escuchando. */
async function startServer(port: number): Promise<Server> {
  const dataDir = mkdtempSync(join(tmpdir(), 'selfui-e2e-'))
  const tokenFile = join(dataDir, 'install-token.txt')
  // Un solo proceso (node con el cargador de tsx), así detenerlo no deja hijos huérfanos.
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      SITE_HOST: 'localhost',
      ADMIN_HOST: 'admin.localhost',
      SELFUI_FAKE_LLM: '1',
      SELFUI_TOKEN_FILE: tokenFile,
      SELFUI_SECRET: 'e2e-secret-e2e-secret-e2e-secret',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let log = ''
  server.stdout!.on('data', (d: Buffer) => (log += d.toString()))

  const deadline = Date.now() + 30_000
  for (;;) {
    if (server.exitCode !== null) throw new Error(`el servidor de pruebas terminó (${server.exitCode}):\n${log}`)
    if (existsSync(tokenFile)) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/_health`)
        if (res.ok) break
      } catch {
        // todavía no escucha
      }
    }
    if (Date.now() > deadline) throw new Error(`el servidor de pruebas no arrancó a tiempo:\n${log}`)
    await new Promise((r) => setTimeout(r, 150))
  }
  return {
    token: readFileSync(tokenFile, 'utf8').trim(),
    dataDir,
    stop: async () => {
      if (server.exitCode === null) {
        const exited = new Promise((r) => server.once('exit', r))
        server.kill('SIGTERM')
        await exited
      }
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}

/** Compila la consola, arranca los servidores y deja sus claves de instalación en el entorno. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  execFileSync('npx', ['vite', 'build', '--logLevel', 'warn'], { stdio: 'inherit' })
  const [install, chat, versions, content, full, responsive, recovery] = await Promise.all([
    startServer(E2E_PORT),
    startServer(E2E_CHAT_PORT),
    startServer(E2E_VERSIONS_PORT),
    startServer(E2E_CONTENT_PORT),
    startServer(E2E_FULL_PORT),
    startServer(E2E_RESPONSIVE_PORT),
    startServer(E2E_RECOVERY_PORT),
  ])
  process.env.TEST_INSTALL_TOKEN = install.token
  process.env.TEST_BASE_PORT = String(E2E_PORT)
  process.env.TEST_CHAT_INSTALL_TOKEN = chat.token
  process.env.TEST_CHAT_PORT = String(E2E_CHAT_PORT)
  process.env.TEST_VERSIONS_INSTALL_TOKEN = versions.token
  process.env.TEST_VERSIONS_PORT = String(E2E_VERSIONS_PORT)
  process.env.TEST_CONTENT_INSTALL_TOKEN = content.token
  process.env.TEST_CONTENT_PORT = String(E2E_CONTENT_PORT)
  process.env.TEST_FULL_INSTALL_TOKEN = full.token
  process.env.TEST_FULL_PORT = String(E2E_FULL_PORT)
  process.env.TEST_RESPONSIVE_INSTALL_TOKEN = responsive.token
  process.env.TEST_RESPONSIVE_PORT = String(E2E_RESPONSIVE_PORT)
  process.env.TEST_RECOVERY_INSTALL_TOKEN = recovery.token
  process.env.TEST_RECOVERY_PORT = String(E2E_RECOVERY_PORT)
  process.env.TEST_RECOVERY_DATA_DIR = recovery.dataDir
  return async () => {
    await Promise.all([install.stop(), chat.stop(), versions.stop(), content.stop(), full.stop(), responsive.stop(), recovery.stop()])
  }
}
