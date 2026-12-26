// Keeps the engine's rows and sync state in the SQLite file on this device.
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '../../generated/device/client.ts'
import { prepareDatabase } from './migrate.js'

const CHUNK = 500

export async function openStore({ database, migrations }) {
  prepareDatabase(database, migrations)
  const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${database}` }) })
  await prisma.$connect()

  // Every database call takes its turn here. The adapter has one connection, so a
  // call made while a transaction is open would join it: it could read half a write,
  // or report success and then be rolled back with it.
  let last = Promise.resolve()
  let closed = false
  function inTurn(job) {
    const result = last.then(() => {
      if (closed) throw new Error('The database is closed.')
      return job()
    })
    last = result.catch(() => {})
    return result
  }

  return {
    load: () =>
      inTurn(async () => {
        const rows = await prisma.record.findMany()
        const meta = await prisma.meta.findUnique({ where: { one: 1 } })
        return { rows: rows.map(fromDatabase), meta: meta ? JSON.parse(meta.value) : {} }
      }),

    // All or nothing.
    write: ({ rows = [], meta }) =>
      inTurn(async () => {
        const latest = [...new Map(rows.map((row) => [row.key, row])).values()]
        const steps = []
        // Delete then insert: far quicker than 6,000 separate upserts.
        for (let i = 0; i < latest.length; i += CHUNK) {
          const chunk = latest.slice(i, i + CHUNK)
          steps.push(prisma.record.deleteMany({ where: { key: { in: chunk.map((row) => row.key) } } }))
          steps.push(prisma.record.createMany({ data: chunk.map(toDatabase) }))
        }
        if (meta) {
          const value = JSON.stringify(meta)
          steps.push(prisma.meta.upsert({ where: { one: 1 }, create: { one: 1, value }, update: { value } }))
        }
        if (steps.length) await prisma.$transaction(steps)
      }),

    // Waits for the writes already asked for.
    close: () =>
      inTurn(async () => {
        closed = true
        await prisma.$disconnect()
      }),
  }
}

const toText = (value) => (value === null || value === undefined ? null : JSON.stringify(value))
const fromText = (text) => (text === null ? null : JSON.parse(text))

function toDatabase({ key, collection, id, data, deleted, editedAt, page, base, rev, dirty, problem }) {
  return { key, collection, id, data: JSON.stringify(data), deleted, editedAt, page: toText(page), base: toText(base), rev, dirty, problem }
}

function fromDatabase(row) {
  return { ...row, data: JSON.parse(row.data), page: fromText(row.page), base: fromText(row.base) }
}
