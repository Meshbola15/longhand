import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { prepareDatabase } from '../../src/store/migrate.js'

const INIT = {
  '001_init': `CREATE TABLE Parent (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE Child (id INTEGER PRIMARY KEY, parent INTEGER REFERENCES Parent(id) ON DELETE CASCADE);`,
}
// The way Prisma changes a column: build a new table and drop the old one.
const UPGRADE = {
  ...INIT,
  '002_rebuild': `CREATE TABLE new_Parent (id INTEGER PRIMARY KEY, name TEXT, extra TEXT);
    INSERT INTO new_Parent (id, name) SELECT id, name FROM Parent;
    DROP TABLE Parent;
    ALTER TABLE new_Parent RENAME TO Parent;`,
}

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'data.db')
  let count = 0
  const migrations = (files) => {
    const at = path.join(dir, `migrations-${count++}`)
    for (const [name, sql] of Object.entries(files)) {
      fs.mkdirSync(path.join(at, name), { recursive: true })
      fs.writeFileSync(path.join(at, name, 'migration.sql'), sql)
    }
    return at
  }
  const others = () => fs.readdirSync(dir).filter((f) => f.startsWith('data.db') && f !== 'data.db')
  return { dir, file, migrations, others }
}

function query(file, sql) {
  const db = new DatabaseSync(file)
  try {
    return db.prepare(sql).all().map((r) => ({ ...r }))
  } finally {
    db.close()
  }
}

const tables = (file) => query(file, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((r) => r.name)
const seed = (file) => query(file, "INSERT INTO Parent (id, name) VALUES (1, 'a')") && query(file, 'INSERT INTO Child VALUES (1, 1)')

test('a fresh database is set up, and running again changes nothing', (t) => {
  const { file, migrations, others } = folder(t)
  const dir = migrations(INIT)
  prepareDatabase(file, dir)
  seed(file)
  const before = fs.readFileSync(file)
  prepareDatabase(file, dir)
  assert.deepEqual(tables(file), ['Child', 'Parent', '_app_migrations'])
  assert.deepEqual(fs.readFileSync(file), before)
  assert.deepEqual(others(), [], 'no backup of an empty or unchanged database')
})

test('an upgrade keeps the rows and leaves a backup of how things were', (t) => {
  const { dir, file, migrations, others } = folder(t)
  prepareDatabase(file, migrations(INIT))
  seed(file)
  prepareDatabase(file, migrations(UPGRADE))

  assert.deepEqual(query(file, 'SELECT * FROM Parent'), [{ id: 1, name: 'a', extra: null }])
  assert.deepEqual(query(file, 'SELECT * FROM Child'), [{ id: 1, parent: 1 }])
  assert.deepEqual(others(), ['data.db-backup-before-002_rebuild'])
  const backup = path.join(dir, others()[0])
  assert.deepEqual(query(backup, 'SELECT * FROM Parent'), [{ id: 1, name: 'a' }])
  assert.equal(query(backup, 'SELECT * FROM Child').length, 1)
})

test('a failing upgrade is rolled back completely', (t) => {
  const { file, migrations, others } = folder(t)
  prepareDatabase(file, migrations(INIT))
  seed(file)
  const bad = migrations({ ...UPGRADE, '003_bad': 'CREATE TABLE Half (a); THIS IS NOT SQL;' })

  assert.throws(() => prepareDatabase(file, bad), /syntax error/)
  assert.deepEqual(tables(file), ['Child', 'Parent', '_app_migrations'])
  assert.deepEqual(query(file, 'SELECT * FROM Parent'), [{ id: 1, name: 'a' }])
  assert.equal(query(file, 'SELECT * FROM _app_migrations').length, 1)
  assert.ok(!others().some((f) => f.includes('broken')))
  // A second try must not trip over the first backup.
  assert.throws(() => prepareDatabase(file, bad), /syntax error/)
  prepareDatabase(file, migrations(UPGRADE))
  assert.equal(query(file, 'SELECT * FROM Child').length, 1)
})

test('a database from a newer app is not touched', (t) => {
  const { file, migrations, others } = folder(t)
  prepareDatabase(file, migrations(UPGRADE))
  const before = fs.readFileSync(file)
  assert.throws(() => prepareDatabase(file, migrations(INIT)), /newer version/)
  assert.deepEqual(fs.readFileSync(file), before)
  assert.deepEqual(others(), [])
})

test('a migration edited after release is refused', (t) => {
  const { file, migrations } = folder(t)
  prepareDatabase(file, migrations(INIT))
  assert.throws(() => prepareDatabase(file, migrations({ '001_init': 'CREATE TABLE Other (a);' })), /edited/)
})

test('a file that is not a database is moved aside, not deleted', (t) => {
  const { dir, file, migrations, others } = folder(t)
  const garbage = Buffer.from('this is not a database '.repeat(500))
  fs.writeFileSync(file, garbage)
  prepareDatabase(file, migrations(INIT))

  assert.deepEqual(tables(file), ['Child', 'Parent', '_app_migrations'])
  const [aside] = others()
  assert.match(aside, /^data\.db\.broken-\d{4}-/)
  assert.deepEqual(fs.readFileSync(path.join(dir, aside)), garbage)
})

test('a database with damaged pages is moved aside', (t) => {
  const { file, migrations, others } = folder(t)
  const dir = migrations(INIT)
  prepareDatabase(file, dir)
  query(file, "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000) INSERT INTO Parent SELECT i, printf('%.200c', 'x') FROM n")
  const bytes = fs.readFileSync(file)
  bytes.fill(0xab, 4096 * 10, 4096 * 14)
  fs.writeFileSync(file, bytes)

  prepareDatabase(file, dir)
  assert.equal(query(file, 'SELECT * FROM Parent').length, 0)
  assert.equal(others().filter((f) => f.includes('.broken-')).length, 1)
})

test('a database that is only busy is left alone', (t) => {
  const { file, migrations, others } = folder(t)
  prepareDatabase(file, migrations(INIT))
  const holder = new DatabaseSync(file)
  holder.exec('BEGIN EXCLUSIVE')
  t.after(() => holder.close())

  assert.throws(() => prepareDatabase(file, migrations(UPGRADE)), /locked/)
  assert.ok(!others().some((f) => f.includes('broken')))
})
