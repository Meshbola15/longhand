// Just enough of better-sqlite3, on Node's own SQLite, for @prisma/adapter-better-sqlite3@7.10.1.
// It means no native code to compile. Check it again before changing that version.
const { DatabaseSync } = require('node:sqlite')
const CODES = { 2067: 'SQLITE_CONSTRAINT_UNIQUE', 1555: 'SQLITE_CONSTRAINT_PRIMARYKEY', 1299: 'SQLITE_CONSTRAINT_NOTNULL', 787: 'SQLITE_CONSTRAINT_FOREIGNKEY', 1811: 'SQLITE_CONSTRAINT_TRIGGER', 5: 'SQLITE_BUSY' }
function wrap(fn) {
  try { return fn() } catch (e) {
    if (typeof e.errcode === 'number') e.code = CODES[e.errcode] ?? 'UNKNOWN_SQLITE_ERROR_' + e.errcode
    throw e
  }
}
class Statement {
  constructor(s) { this.s = s; this.args = []; this.reader = s.columns().length > 0 }
  bind(args) { this.args = args.map((a) => (a === undefined ? null : a)); return this }
  run() { return wrap(() => { const r = this.s.run(...this.args); return { changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid } }) }
  columns() { return this.s.columns() }
  raw() { this.s.setReturnArrays(true); return this }
  all() {
    // node:sqlite returns Uint8Array for blobs; the adapter expects Buffer-like values
    return wrap(() => this.s.all(...this.args).map((row) => row.map((v) => (v instanceof Uint8Array ? Buffer.from(v) : v))))
  }
}
module.exports = class Database {
  constructor(path, opts = {}) { this.db = new DatabaseSync(path, { timeout: opts.timeout ?? 5000 }); this.big = false }
  defaultSafeIntegers(v) { this.big = v }
  prepare(sql) { return wrap(() => { const s = this.db.prepare(sql); s.setReadBigInts(this.big); return new Statement(s) }) }
  exec(sql) { wrap(() => this.db.exec(sql)) }
  close() { this.db.close() }
}
