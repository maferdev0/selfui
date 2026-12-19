import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const E2E_PORT = 3100

/** Compila la consola, arranca un servidor limpio y deja su clave de instalación en el entorno. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  execFileSync('npx', ['vite', 'build', '--logLevel', 'warn'], { stdio: 'inherit' })
  const dataDir = mkdtempSync(join(tmpdir(), 'selfui-e2e-'))
  const tokenFile = join(dataDir, 'install-token.txt')
  // Un solo proceso (node con el cargador de tsx), así detenerlo no deja hijos huérfanos.
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    env: {
      ...process.env,
      PORT: String(E2E_PORT),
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
        const res = await fetch(`http://127.0.0.1:${E2E_PORT}/_health`)
        if (res.ok) break
      } catch {
        // todavía no escucha
      }
    }
    if (Date.now() > deadline) throw new Error(`el servidor de pruebas no arrancó a tiempo:\n${log}`)
    await new Promise((r) => setTimeout(r, 150))
  }
  process.env.TEST_INSTALL_TOKEN = readFileSync(tokenFile, 'utf8').trim()
  process.env.TEST_BASE_PORT = String(E2E_PORT)

  return async () => {
    if (server.exitCode === null) {
      const exited = new Promise((r) => server.once('exit', r))
      server.kill('SIGTERM')
      await exited
    }
    rmSync(dataDir, { recursive: true, force: true })
  }
}
