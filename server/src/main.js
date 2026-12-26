// Starts the server: inside the app (an Electron utility process), or with --dev.
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { createCloud } from './cloud/supabase.js'
import { createAccounts } from './core/accounts.js'
import { createEngine } from './core/engine.js'
import { createScheduleSync } from './core/schedule.js'
import { createApp } from './http/app.js'
import { openStore } from './store/store.js'

const DEV_PORT = 4180
// The longest Unix socket path macOS takes (104 bytes with the closing zero).
const SOCKET_PATH_LIMIT = 103

const dev = process.argv.includes('--dev')
const parent = process.parentPort // only inside Electron

let server
let store
let scheduleSync

// The app keeps the sign-in (encrypted, in its main process). We ask for it by message.
function appStorage() {
  const waiting = new Map()
  let lastId = 0
  parent.on('message', ({ data }) => {
    if (data?.type === 'session') waiting.get(data.id)?.(data.value)
  })
  const ask = (op, key, value) =>
    new Promise((resolve, reject) => {
      const id = ++lastId
      const timer = setTimeout(() => {
        waiting.delete(id)
        reject(new Error('The app did not answer about the sign-in.'))
      }, 10_000)
      waiting.set(id, (answer) => {
        clearTimeout(timer)
        waiting.delete(id)
        resolve(answer ?? null)
      })
      parent.postMessage({ type: 'session', id, op, key, value })
    })
  return {
    getItem: (key) => ask('get', key),
    setItem: (key, value) => ask('set', key, value),
    removeItem: (key) => ask('remove', key),
  }
}

function memoryStorage() {
  const items = new Map()
  return {
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => void items.set(key, value),
    removeItem: async (key) => void items.delete(key),
  }
}

// A socket file left by a run that was killed would block the new one.
function removeStaleSocket(socket) {
  const bytes = Buffer.byteLength(socket)
  if (bytes > SOCKET_PATH_LIMIT) {
    throw new Error(`The socket path is too long (${bytes} bytes, the limit is ${SOCKET_PATH_LIMIT}): ${socket}`)
  }
  const found = fs.lstatSync(socket, { throwIfNoEntry: false })
  if (!found) return
  if (!found.isSocket()) throw new Error(`Something that is not a socket is in the way: ${socket}`)
  fs.unlinkSync(socket)
}

async function start() {
  const options = dev
    ? {
        database: fileURLToPath(new URL('../dev.db', import.meta.url)),
        migrations: fileURLToPath(new URL('./migrations', import.meta.url)),
      }
    : JSON.parse(process.argv[2])
  const token = dev ? randomBytes(24).toString('base64url') : undefined
  if (!dev) removeStaleSocket(options.socket)

  const cloud = createCloud({
    url: process.env.SUPABASE_URL, // both filled in by build.mjs
    key: process.env.SUPABASE_PUBLISHABLE_KEY,
    storage: dev ? memoryStorage() : appStorage(),
  })
  store = await openStore(options)
  const engine = createEngine({ store, cloud })
  await engine.start()
  scheduleSync = createScheduleSync(engine)

  const app = createApp({ engine, cloud, scheduleSync, token })
  // Not app.listen: in Express 5 that also calls back when listening fails.
  server = createServer(app)
  if (dev) server.listen(DEV_PORT, '127.0.0.1')
  else server.listen(options.socket)
  await once(server, 'listening')

  if (dev) {
    const url = `http://127.0.0.1:${DEV_PORT}`
    console.log(`Server on ${url}\n\n  curl -H 'Authorization: Bearer ${token}' ${url}/api/health\n`)
  } else {
    fs.chmodSync(options.socket, 0o600)
    parent.postMessage({ type: 'ready' })
  }

  // After "ready": restoring a sign-in can wait on a slow network.
  firstSync(engine, cloud).catch((error) => console.error('First sync failed:', error.message ?? error.code))
}

async function firstSync(engine, cloud) {
  await createAccounts({ engine, cloud }).resume()
  await scheduleSync({ now: true })
}

async function stop() {
  scheduleSync.stop()
  const closed = new Promise((resolve) => server.close(resolve))
  // A request stuck on the network must not keep the app from closing.
  const impatient = setTimeout(() => server.closeAllConnections(), 3000)
  await closed
  clearTimeout(impatient)
  await store.close()
  process.exit(0)
}

function failed(error) {
  console.error(error)
  if (!parent) process.exit(1)
  parent.postMessage({ type: 'failed', message: error.message })
  // Leaving at once can lose the message.
  setTimeout(() => process.exit(1), 100)
}

if (!dev && !parent) {
  console.error('Start this from the app, or with --dev.')
  process.exit(1)
}

const started = start()
started.catch(failed)
parent?.on('message', ({ data }) => {
  if (data?.type === 'stop') started.then(stop, () => {})
})
