import Database from 'better-sqlite3'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Db = Database.Database

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations')

export function openDb(dataDir: string): Db {
  let db: Db
  if (dataDir === ':memory:') {
    db = new Database(':memory:')
  } else {
    mkdirSync(dataDir, { recursive: true })
    db = new Database(join(dataDir, 'selfui.db'))
    db.pragma('journal_mode = WAL')
  }
  db.pragma('foreign_keys = ON')
  migrate(db)
  return db
}

function migrate(db: Db): void {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d+_.+\.sql$/.test(f)).sort()
  const applied = new Set<number>()
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'migrations'").get()
  if (hasTable) for (const r of db.prepare('SELECT id FROM migrations').all() as { id: number }[]) applied.add(r.id)
  for (const f of files) {
    const id = parseInt(f, 10)
    if (applied.has(id)) continue
    const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8')
    db.transaction(() => {
      db.exec(sql)
      db.prepare('INSERT INTO migrations (id) VALUES (?)').run(id)
    })()
  }
}
