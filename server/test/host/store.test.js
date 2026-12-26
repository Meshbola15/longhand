import '../helpers/register-shim.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const { openStore } = await import('../../src/store/store.js')
const migrations = fileURLToPath(new URL('../../prisma/device/migrations', import.meta.url))

function tempFile(t) {
  // A space and an accent, like a real "Application Support" folder can have.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store é '))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, 'data.db')
}

async function open(t, database = tempFile(t)) {
  const store = await openStore({ database, migrations })
  t.after(() => store.close().catch(() => {}))
  return store
}

const row = (id, extra = {}) => ({
  key: `item/${id}`,
  collection: 'item',
  id: String(id),
  data: { id },
  deleted: false,
  editedAt: 1_798_000_000_123,
  page: null,
  base: null,
  rev: 0,
  dirty: true,
  problem: null,
  ...extra,
})

const byKey = (rows) => [...rows].sort((a, b) => a.key.localeCompare(b.key))

// Makes SQLite itself refuse one key, part of the way through a write.
function refuse(database, key) {
  const db = new DatabaseSync(database)
  db.exec(`CREATE TRIGGER refuse BEFORE INSERT ON Record WHEN NEW.key = '${key}' BEGIN SELECT RAISE(ABORT, 'refused'); END`)
  db.close()
}

test('a new store is empty', async (t) => {
  const store = await open(t)
  assert.deepEqual(await store.load(), { rows: [], meta: {} })
})

test('rows and meta come back exactly, also after reopening', async (t) => {
  const database = tempFile(t)
  const odd = JSON.parse(`{
    "nothing": null, "nested": { "deep": [null, { "x": null }] }, "empty": {}, "list": [],
    "big": 9007199254740991, "huge": 1e300, "fraction": 0.30000000000000004, "negative": -1797930002715,
    "text": "Ünïcode 漢字 👩‍👩‍👧 \\u0000 \\ud800 '\\"\\\\", "$type": "Json", "__proto__": { "a": 1 }, "false": false, "zero": 0
  }`)
  const rows = [
    row('odd', { data: odd, page: odd, base: {}, rev: 2_000_000_000, problem: 'too big' }),
    row('null-columns', { data: {}, deleted: true, dirty: false }),
    row('empty-values', { page: {}, base: { gone: null }, editedAt: 0 }),
  ]
  const meta = { held: null, next: 7, cursor: 0, owner: { id: 'u', email: null }, adoptFirst: false, lastSync: 1_798_000_000_123 }

  const first = await open(t, database)
  await first.write({ rows, meta })
  await first.close()
  const loaded = await (await open(t, database)).load()

  assert.deepStrictEqual(byKey(loaded.rows), byKey(rows))
  assert.deepStrictEqual(loaded.meta, meta)
})

test('a write replaces rows by key and leaves the others', async (t) => {
  const store = await open(t)
  await store.write({ rows: [row(1), row(2)], meta: { next: 1 } })
  await store.write({ rows: [row(2, { data: { id: 2, n: 'new' } }), row(3), row(3, { rev: 5 })] })
  const { rows, meta } = await store.load()
  assert.deepStrictEqual(byKey(rows), [row(1), row(2, { data: { id: 2, n: 'new' } }), row(3, { rev: 5 })])
  assert.deepStrictEqual(meta, { next: 1 })
})

test('a failing chunk leaves nothing behind', async (t) => {
  const database = tempFile(t)
  const store = await open(t, database)
  await store.write({ rows: [row(0, { rev: 1 })], meta: { next: 1 } })
  refuse(database, 'item/900') // in the second chunk

  const rows = Array.from({ length: 1200 }, (_, i) => row(i, { rev: 2 }))
  await assert.rejects(store.write({ rows, meta: { next: 2 } }))

  assert.deepStrictEqual(await store.load(), { rows: [row(0, { rev: 1 })], meta: { next: 1 } })
})

test('40 writes and reads at once lose nothing', async (t) => {
  const database = tempFile(t)
  const store = await open(t, database)
  const batch = (b, rev) => [0, 1, 2].map((i) => row(`${b}-${i}`, { rev }))
  const batches = [...Array(40).keys()]
  await store.write({ rows: batches.flatMap((b) => batch(b, 1)) })
  refuse(database, 'item/bad') // some writes fail, and must take only themselves with them

  const loads = []
  const results = await Promise.allSettled(
    batches.flatMap((b) => {
      const write = store.write({ rows: b % 4 === 0 ? [...batch(b, 2), row('bad')] : batch(b, 2) })
      loads.push(store.load())
      return [write, loads.at(-1)]
    }),
  )

  for (const [b, { rows }] of (await Promise.all(loads)).entries()) {
    assert.equal(rows.length, 120, 'a read saw half a write')
    // Each call takes its turn: a read asked for after a write sees it.
    assert.equal(rows.find((r) => r.id === `${b}-0`).rev, b % 4 === 0 ? 1 : 2, `read ${b} jumped the queue`)
  }
  assert.equal(results.filter((r) => r.status === 'rejected').length, 10)
  const { rows } = await store.load()
  assert.equal(rows.length, 120)
  for (const r of rows) assert.equal(r.rev, Number(r.id.split('-')[0]) % 4 === 0 ? 1 : 2, r.key)
})

test('6,000 rows are written in well under 2 seconds', async (t) => {
  const data = { name: 'Write the report', note: 'x'.repeat(200), sub: [], d: 20816 }
  const rows = Array.from({ length: 6000 }, (_, i) => row(i, { data, page: data }))
  const timed = async (work) => {
    const started = performance.now()
    await work()
    return performance.now() - started
  }

  // Other work on the machine can only slow a run down, so the best of three is the honest one.
  let first = Infinity
  let again = Infinity
  for (let go = 0; go < 3 && !(first < 2000 && again < 2000); go++) {
    const store = await open(t)
    first = Math.min(first, await timed(() => store.write({ rows, meta: { next: 1 } })))
    again = Math.min(again, await timed(() => store.write({ rows, meta: { next: 2 } })))
    assert.equal((await store.load()).rows.length, 6000)
  }

  t.diagnostic(`first write ${first.toFixed(0)} ms, rewrite ${again.toFixed(0)} ms`)
  assert.ok(first < 2000, `first write took ${first} ms`)
  assert.ok(again < 2000, `rewrite took ${again} ms`)
})

test('closing waits for writes already asked for, and refuses later ones', async (t) => {
  const database = tempFile(t)
  const store = await open(t, database)
  const write = store.write({ rows: [row(1)] })
  await store.close()
  await write
  await assert.rejects(store.write({ rows: [row(2)] }), /closed/)
  assert.equal((await (await open(t, database)).load()).rows.length, 1)
})
