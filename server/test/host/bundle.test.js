// Builds a copy of the server, with small stand-ins for the engine and the cloud,
// then checks the build's secret guard and runs the bundle as the app would.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const server = fileURLToPath(new URL('../..', import.meta.url))
let root

const ENGINE = `export function createEngine({ store }) {
  return {
    start: () => store.load(),
    async getState() {
      const { rows } = await store.load()
      return rows.length ? { base: 't', blob: rows[0].data } : { base: null, blob: null }
    },
    async putState({ blob }) {
      const row = { key: 'day/x', collection: 'day', id: 'x', data: blob, deleted: false, editedAt: 1, page: null, base: null, rev: 0, dirty: true, problem: null }
      await store.write({ rows: [row], meta: {} })
      return { base: 't', stale: false }
    },
    status: () => ({ error: null, owner: null }),
    sync: async () => {},
    link: async () => {},
  }
}`

// Asks the storage for the session, the way supabase-js does when it starts.
const CLOUD = `export function createCloud({ url, key, storage }) {
  let user = null
  return {
    configured: Boolean(url && key),
    user: () => user,
    async ready() {
      await storage.setItem('k', 'saved')
      user = { id: await storage.getItem('k'), email: null }
      await storage.removeItem('k')
    },
  }
}`

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-'))
  for (const part of ['build.mjs', 'package.json', 'prisma/device', 'generated', 'src/main.js', 'src/http', 'src/store', 'src/core/accounts.js', 'src/core/schedule.js']) {
    fs.cpSync(path.join(server, part), path.join(root, part), { recursive: true })
  }
  fs.symlinkSync(path.join(server, 'node_modules'), path.join(root, 'node_modules'))
  for (const [file, code] of [['src/core/engine.js', ENGINE], ['src/cloud/supabase.js', CLOUD]]) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), code)
  }
})
after(() => fs.rmSync(root, { recursive: true, force: true }))

function build(env = {}) {
  fs.writeFileSync(path.join(root, '.env'), Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(''))
  try {
    return { ok: true, out: execFileSync(process.execPath, [path.join(root, 'build.mjs')], { encoding: 'utf8', stdio: 'pipe' }) }
  } catch (error) {
    return { ok: false, out: error.stderr }
  }
}
const built = () => fs.existsSync(path.join(root, 'dist/server.cjs'))

const jwt = (role) => ['{"alg":"HS256"}', JSON.stringify({ role }), 'signature'].map((part) => Buffer.from(part).toString('base64url')).join('.')
const DATABASE = 'postgresql://postgres.abc:hunter2pass@db.example.com:5432/postgres'

test('builds with no .env values, and with public ones', () => {
  assert.ok(build().ok)
  assert.ok(built())
  assert.ok(fs.readdirSync(path.join(root, 'dist/migrations')).length)
  for (const key of ['sb_publishable_abcdefgh12345678', jwt('anon')]) {
    const result = build({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: key, DIRECT_URL: DATABASE })
    assert.ok(result.ok, result.out)
    const bundle = fs.readFileSync(path.join(root, 'dist/server.cjs'), 'utf8')
    assert.ok(bundle.includes(key) && bundle.includes('https://example.supabase.co'))
    assert.ok(!bundle.includes('hunter2pass'))
  }
})

// Each secret is put where the public address goes, so that it reaches the bundle.
for (const [what, env, message] of [
  ['a service_role key', { SUPABASE_URL: jwt('service_role') }, /service_role/],
  ['a secret key', { SUPABASE_URL: 'sb_secret_abcdefgh12345678' }, /secret key/],
  ['a database URL', { SUPABASE_URL: DATABASE }, /database URL/],
  ['the value of DIRECT_URL', { SUPABASE_URL: 'file:./prod', DIRECT_URL: 'file:./prod' }, /DIRECT_URL/],
  ['a secret as the publishable key', { SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abcdefgh12345678' }, /not a publishable/],
  ['a service_role key as the publishable key', { SUPABASE_PUBLISHABLE_KEY: jwt('service_role') }, /not a publishable/],
  ['nonsense as the publishable key', { SUPABASE_PUBLISHABLE_KEY: 'hello' }, /not a publishable/],
]) {
  test(`the build fails on ${what}, and leaves no bundle`, () => {
    const result = build(env)
    assert.ok(!result.ok, result.out)
    assert.match(result.out, message)
    assert.ok(!built())
  })
}

function get(options, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ ...options, headers: { ...options.headers, ...(body && { 'content-type': 'application/json' }) } }, (res) => {
      let text = ''
      res.on('data', (chunk) => (text += chunk))
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(body && JSON.stringify(body))
  })
}

test('--dev serves on 127.0.0.1:4180 behind a token', async (t) => {
  assert.ok(build().ok)
  const child = spawn(process.execPath, [path.join(root, 'dist/server.cjs'), '--dev'], { stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => child.kill())
  let out = ''
  let err = ''
  child.stderr.on('data', (chunk) => (err += chunk))
  await new Promise((resolve, reject) => {
    child.on('exit', () => reject(new Error(err)))
    child.stdout.on('data', (chunk) => (out += chunk).includes('curl') && resolve())
  })
  const token = out.match(/Bearer ([\w-]+)/)[1]
  const options = { host: '127.0.0.1', port: 4180, path: '/api/health' }
  assert.equal((await get(options)).status, 401)
  const health = await get({ ...options, headers: { authorization: `Bearer ${token}` } })
  assert.deepEqual(health.body, { ok: true, version: '1.0.0', cloud: false })
  assert.ok(fs.existsSync(path.join(root, 'dev.db')))

  // A second one cannot have the port, and must say so instead of seeming to run.
  const second = spawn(process.execPath, [path.join(root, 'dist/server.cjs'), '--dev'], { stdio: 'ignore' })
  assert.deepEqual(await once(second, 'exit'), [1, null])
})

test('started without the app or --dev, it says so and leaves', () => {
  assert.ok(build().ok)
  assert.throws(() => execFileSync(process.execPath, [path.join(root, 'dist/server.cjs')], { stdio: 'pipe' }), /--dev/)
})
