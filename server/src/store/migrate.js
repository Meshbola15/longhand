// Gets the database file ready before Prisma opens it, by running the SQL in
// prisma/device/migrations. The Prisma CLI cannot run on a user's device.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export function prepareDatabase(file, migrationsDir) {
  const migrations = readMigrations(migrationsDir)
  try {
    migrate(file, migrations)
  } catch (error) {
    if (!isDamaged(error)) throw error
    moveAside(file)
    migrate(file, migrations)
  }
}

// The folder names start with a timestamp, which gives the order.
function readMigrations(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => {
      const sql = fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8').replace(/\r\n/g, '\n')
      return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') }
    })
}

function migrate(file, migrations) {
  const db = new DatabaseSync(file, { timeout: 5000 })
  try {
    // Outside a transaction, or SQLite ignores it. With it on, a migration that
    // rebuilds a table would silently delete the rows that point at it.
    db.exec('PRAGMA foreign_keys = OFF')
    const done = appliedMigrations(db)
    const known = new Set(migrations.map((m) => m.name))
    // Checked first, so that a database from a newer app is left exactly as it is.
    for (const name of done.keys()) {
      if (!known.has(name)) throw new Error(`The data on this device was saved by a newer version of the app (${name}). Update the app.`)
    }
    for (const m of migrations) {
      if (done.has(m.name) && done.get(m.name) !== m.checksum) throw new Error(`Migration ${m.name} was edited after release.`)
    }
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') {
      throw Object.assign(new Error('The database is damaged.'), { damaged: true })
    }

    const pending = migrations.filter((m) => !done.has(m.name))
    if (!pending.length) return
    if (done.size) backUp(db, `${file}-backup-before-${pending[0].name}`)

    db.exec('BEGIN IMMEDIATE') // all pending migrations succeed, or none do
    try {
      db.exec('CREATE TABLE IF NOT EXISTS _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)')
      for (const m of pending) {
        db.exec(m.sql)
        db.prepare('INSERT INTO _app_migrations VALUES (?, ?, ?)').run(m.name, m.checksum, new Date().toISOString())
      }
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('A migration broke a link between tables.')
      db.exec('COMMIT')
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.close()
  }
}

// name -> checksum
function appliedMigrations(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = '_app_migrations'").get()) return new Map()
  return new Map(db.prepare('SELECT name, checksum FROM _app_migrations').all().map((r) => [r.name, r.checksum]))
}

// VACUUM INTO will not write over a file. A half-written one from an earlier try is
// replaced only once the new copy is complete.
function backUp(db, backup) {
  fs.rmSync(`${backup}.part`, { force: true })
  db.prepare('VACUUM INTO ?').run(`${backup}.part`)
  fs.renameSync(`${backup}.part`, backup)
}

// Only "this is not a database" and "it is broken". A full disk, a lock or a
// permission problem must never cause a good file to be replaced.
function isDamaged(error) {
  const SQLITE_CORRUPT = 11
  const SQLITE_NOTADB = 26
  return error.damaged === true || [SQLITE_CORRUPT, SQLITE_NOTADB].includes(error.errcode & 0xff)
}

// Nothing is deleted. The journal files go along, under matching names, so that
// SQLite still pairs them with the file if someone tries to recover it.
function moveAside(file) {
  const aside = `${file}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`
  for (const suffix of ['-wal', '-shm', '-journal', '']) {
    if (fs.existsSync(file + suffix)) fs.renameSync(file + suffix, aside + suffix)
  }
}
