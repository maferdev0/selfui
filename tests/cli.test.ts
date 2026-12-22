import { describe, it, expect, afterEach } from 'vitest'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hash } from '@node-rs/argon2'
import { openDb } from '../src/server/db.js'
import { verifyRecoveryKey } from '../src/server/auth/recovery.js'

/**
 * La CLI (`src/server/cli.ts`, en la imagen `node dist/src/server/cli.js`) y `SELFUI_RECOVERY`,
 * como procesos de verdad contra un DATA_DIR temporal.
 */
const dirs: string[] = []
const procs: ChildProcess[] = []
afterEach(async () => {
  for (const p of procs.splice(0)) {
    if (p.exitCode === null) {
      const exited = new Promise((r) => p.once('exit', r))
      p.kill('SIGTERM')
      await exited
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'selfui-cli-'))
  dirs.push(d)
  return d
}
const baseEnv = (dataDir: string) => ({ ...process.env, DATA_DIR: dataDir, SITE_HOST: 'mafer.dev', SELFUI_SECRET: 'cli-test-secret-cli-test-secret-xx', NODE_ENV: 'test' })

async function withUser(dataDir: string, password = 'una-clave-larga-123') {
  const db = openDb(dataDir)
  db.prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)').run('Martin', await hash(password), Date.now())
  db.close()
}

const cli = (dataDir: string, ...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'src/server/cli.ts', ...args], { env: baseEnv(dataDir), encoding: 'utf8', timeout: 30_000 })

const KEY = /([A-Z2-7]{4}-){12}[A-Z2-7]{1,4}/

describe('cli recovery-key', () => {
  it('con usuario: imprime una clave en un recuadro y la URL; la base guarda solo su hash', async () => {
    const dir = tempDir()
    await withUser(dir)
    const r = cli(dir, 'recovery-key')
    expect(r.status, r.stderr).toBe(0)
    const key = r.stdout.match(KEY)![0]
    expect(r.stdout).toMatch(/^\+-+\+$/m)
    expect(r.stdout).toMatch(/CLAVE DE RECUPERACIÓN/)
    expect(r.stdout).toContain('admin.mafer.dev')
    expect(r.stdout).not.toMatch(/https?:\/\//)
    const db = openDb(dir)
    expect(verifyRecoveryKey(db, key)).toBe(true)
    const row = db.prepare('SELECT hash FROM recovery_key').get() as { hash: string }
    expect(row.hash).not.toContain(key)
    db.close()
    // Otra corrida invalida la anterior.
    const second = cli(dir, 'recovery-key').stdout.match(KEY)![0]
    const db2 = openDb(dir)
    expect(verifyRecoveryKey(db2, key)).toBe(false)
    expect(verifyRecoveryKey(db2, second)).toBe(true)
    db2.close()
  }, 60_000)
  it('sin usuario: se niega y remite a la clave de instalación', () => {
    const dir = tempDir()
    openDb(dir).close()
    const r = cli(dir, 'recovery-key')
    expect(r.status).toBe(1)
    expect(r.stdout).not.toMatch(KEY)
    expect(r.stderr).toMatch(/clave de instalación/i)
  }, 30_000)
  it('sin base en DATA_DIR: se niega sin crear nada', () => {
    const dir = join(tempDir(), 'no-existe')
    const r = cli(dir, 'recovery-key')
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/DATA_DIR/)
    expect(existsSync(dir)).toBe(false)
  }, 30_000)
  it('sin comando o con uno desconocido: muestra el uso y sale con 2', () => {
    const dir = tempDir()
    for (const args of [[], ['otra-cosa']]) {
      const r = cli(dir, ...args)
      expect(r.status).toBe(2)
      expect(r.stderr).toMatch(/recovery-key/)
    }
  }, 30_000)
})

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => resolve(port))
    })
  })
}

/** Arranca el servidor de verdad y espera a que escuche; devuelve lo que imprimió hasta entonces. */
async function startServer(dataDir: string, extra: Record<string, string>): Promise<{ port: number; out: () => string }> {
  const port = await freePort()
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts'], {
    env: { ...baseEnv(dataDir), PORT: String(port), ADMIN_HOST: 'admin.localhost', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  procs.push(p)
  let out = ''
  p.stdout!.on('data', (d: Buffer) => (out += d.toString()))
  p.stderr!.on('data', (d: Buffer) => (out += d.toString()))
  const deadline = Date.now() + 30_000
  for (;;) {
    if (p.exitCode !== null) throw new Error(`el servidor terminó:\n${out}`)
    try {
      if ((await fetch(`http://127.0.0.1:${port}/_health`)).ok) break
    } catch {
      // todavía no escucha
    }
    if (Date.now() > deadline) throw new Error(`el servidor no arrancó:\n${out}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  // El recuadro se imprime después de empezar a escuchar.
  await new Promise((r) => setTimeout(r, 300))
  return { port, out: () => out }
}

/** POST al host de admin (fetch no deja fijar `Host`: se usa node:http). */
function recover(port: number, key: string, password: string): Promise<{ status: number; json: () => Promise<unknown> }> {
  const body = JSON.stringify({ key, password })
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/auth/recover', method: 'POST', headers: { host: 'admin.localhost', 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
      let text = ''
      res.on('data', (d: Buffer) => (text += d.toString()))
      res.on('end', () => resolve({ status: res.statusCode!, json: async () => JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

describe('servidor en marcha', () => {
  it('SELFUI_RECOVERY=1 con usuario: la clave sale en los logs y sirve', async () => {
    const dir = tempDir()
    await withUser(dir)
    const s = await startServer(dir, { SELFUI_RECOVERY: '1' })
    const key = s.out().match(KEY)![0]
    expect(s.out()).toMatch(/CLAVE DE RECUPERACIÓN/)
    const res = await recover(s.port, key, 'otra-clave-bien-larga')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, username: 'Martin' })
  }, 60_000)
  it('SELFUI_RECOVERY=1 sin usuario: solo la clave de instalación', async () => {
    const dir = tempDir()
    const s = await startServer(dir, { SELFUI_RECOVERY: '1' })
    expect(s.out()).toMatch(/CLAVE DE INSTALACIÓN/)
    expect(s.out()).not.toMatch(/CLAVE DE RECUPERACIÓN/)
  }, 60_000)
  it('sin la variable no imprime ninguna clave; la CLI genera una mientras el servidor corre (WAL) y el servidor la acepta', async () => {
    const dir = tempDir()
    await withUser(dir)
    const s = await startServer(dir, {})
    expect(s.out()).not.toMatch(KEY)
    const r = cli(dir, 'recovery-key')
    expect(r.status, r.stderr).toBe(0)
    const key = r.stdout.match(KEY)![0]
    expect((await recover(s.port, 'AAAA-BBBB', 'otra-clave-bien-larga')).status).toBe(401)
    expect((await recover(s.port, key, 'otra-clave-bien-larga')).status).toBe(200)
    expect((await recover(s.port, key, 'tercera-clave-larga')).status).toBe(401)
  }, 60_000)
})
