import assert from 'node:assert/strict'
import { once } from 'node:events'
import http from 'node:http'
import { test } from 'node:test'
import { createApp } from '../../src/http/app.js'
import { createScheduleSync } from '../../src/core/schedule.js'

const thrown = (code, message, extra) => Object.assign(new Error(message), { code, ...extra })

// Small stand-ins for the engine and the cloud, following SPEC.md.
function stubs(overrides = {}) {
  const calls = []
  const state = { user: null, owner: null, error: null }
  const note = (name, result) => async (...args) => {
    calls.push([name, ...args])
    return result
  }
  const engine = {
    putState: note('putState', { base: 't2', stale: false }),
    getState: note('getState', { base: 't1', blob: { items: [] } }),
    heldState: note('heldState'),
    status: () => ({ stale: false, pending: 0, problems: [], syncing: false, lastSync: null, error: state.error, owner: state.owner }),
    sync: note('sync'),
    link: async (user, options) => {
      calls.push(['link', user, options])
      state.owner = user
    },
    unlink: note('unlink'),
    ...overrides.engine,
  }
  const signIn = (name) => async (email, password) => {
    calls.push([name, email, password])
    state.user = { id: 'u1', email }
  }
  const cloud = {
    configured: true,
    user: () => state.user,
    signUp: signIn('signUp'),
    signIn: signIn('signIn'),
    sendCode: note('sendCode'),
    finishCode: async (kind, email, code, password) => {
      calls.push(['finishCode', kind, email, code, password])
      state.user = { id: 'u1', email }
    },
    googleUrl: note('googleUrl', 'https://example.supabase.co/auth/v1/authorize?provider=google'),
    finishGoogle: async (code) => {
      calls.push(['finishGoogle', code])
      state.user = { id: 'u1', email: 'a@example.com' }
    },
    signOut: async () => {
      calls.push(['signOut'])
      state.user = null
    },
    deleteAccount: note('deleteAccount'),
    ...overrides.cloud,
  }
  const scheduleSync = async (options) => {
    calls.push(['schedule', options])
  }
  return { engine, cloud, scheduleSync, calls, state }
}

async function serve(t, { token, ...overrides } = {}) {
  const parts = stubs(overrides)
  const server = http.createServer(createApp({ ...parts, token }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const { port } = server.address()

  // http.request, because fetch does not let a test choose the Host header.
  const call = (method, path, { body, raw = body === undefined ? undefined : JSON.stringify(body), headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const type = raw === undefined ? {} : { 'content-type': 'application/json' }
      const req = http.request({ host: '127.0.0.1', port, method, path, headers: { ...type, ...headers } }, (res) => {
        let text = ''
        res.on('data', (chunk) => (text += chunk))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, body: JSON.parse(text) }))
      })
      req.on('error', reject)
      req.end(raw)
    })
  return { ...parts, call, port }
}

const assertError = (answer, status, code) => {
  assert.equal(answer.status, status, answer.text)
  assert.deepEqual(Object.keys(answer.body), ['error'])
  assert.equal(answer.body.error.code, code)
  assert.equal(typeof answer.body.error.message, 'string')
  assert.doesNotMatch(answer.text, /\bat .+:\d+|node_modules|\.js\b/)
}

test('health', async (t) => {
  const { call } = await serve(t)
  const answer = await call('GET', '/api/health')
  assert.deepEqual(answer.body, { ok: true, version: '1.0.0', cloud: true })
  assert.equal(answer.headers['access-control-allow-origin'], undefined)
})

test('reading the state', async (t) => {
  const { call, calls } = await serve(t)
  assert.deepEqual((await call('GET', '/api/state?day=20816')).body, { base: 't1', blob: { items: [] } })
  assert.deepEqual(calls, [['getState', 20816]])
  for (const bad of ['', '?day=', '?day=abc', '?day=-1', '?day=1.5', '?day=1&day=2', '?day=99999999999']) {
    assertError(await call('GET', `/api/state${bad}`), 400, 'bad-request')
  }
  assert.equal(calls.length, 1)
})

test('storing the state asks for a sync', async (t) => {
  const { call, calls } = await serve(t)
  assert.deepEqual((await call('PUT', '/api/state', { body: { base: 't1', blob: { v: 1 } } })).body, { base: 't2', stale: false })
  await call('PUT', '/api/state', { body: { blob: { v: 1 } } })
  assert.deepEqual(calls, [
    ['putState', { base: 't1', blob: { v: 1 } }],
    ['schedule', undefined],
    ['putState', { base: null, blob: { v: 1 } }],
    ['schedule', undefined],
  ])
})

test('bad input is refused before it reaches the engine', async (t) => {
  const { call, calls } = await serve(t)
  const bad = [
    ['PUT', '/api/state', {}],
    ['PUT', '/api/state', { raw: '{"base":' }],
    ['PUT', '/api/state', { raw: '"text"' }],
    ['PUT', '/api/state', { body: [] }],
    ['PUT', '/api/state', { body: { base: null } }],
    ['PUT', '/api/state', { body: { base: 5, blob: {} } }],
    ['PUT', '/api/state', { body: { base: null, blob: 'x' } }],
    ['PUT', '/api/state', { raw: '{"blob":{}}', headers: { 'content-type': 'text/plain' } }],
    ['POST', '/api/state/held', { body: {} }],
    ['POST', '/api/state/held', { body: { base: 7 } }],
    ['POST', '/api/account/sign-in', { body: { email: 'a@example.com' } }],
    ['POST', '/api/account/sign-up', { body: { email: '', password: 'x' } }],
    ['POST', '/api/account/sign-in', {}],
    ['POST', '/api/account/code', { body: { kind: 'other', email: 'a@example.com' } }],
    ['POST', '/api/account/code', { body: { kind: 'reset' } }],
    ['POST', '/api/account/code/finish', { body: { kind: 'reset', email: 'a@example.com', code: '1' } }],
  ]
  for (const [method, path, options] of bad) assertError(await call(method, path, options), 400, 'bad-request')
  assert.deepEqual(calls, [])
})

test('a body over 100 kB is fine, and one over 10 MB is not', async (t) => {
  const { call, calls } = await serve(t)
  const blob = (size) => ({ body: { base: null, blob: { note: 'x'.repeat(size) } } })
  assert.equal((await call('PUT', '/api/state', blob(2_000_000))).status, 200)
  assert.equal(calls[0][1].blob.note.length, 2_000_000)
  assertError(await call('PUT', '/api/state', blob(10_500_000)), 413, 'too-large')
})

test('the page says it holds a state', async (t) => {
  const { call, calls } = await serve(t)
  assert.equal((await call('POST', '/api/state/held', { body: { base: 't1' } })).status, 200)
  assert.deepEqual(calls, [['heldState', 't1']])
})

test('engine errors keep their code and get a fitting status', async (t) => {
  let error
  const fail = async () => {
    throw error
  }
  const { call, calls } = await serve(t, { engine: { putState: fail, heldState: fail } })
  for (const [code, status] of [['bad-state', 400], ['adopt-first', 409], ['unknown-base', 409], ['offline', 503]]) {
    error = { code } // the engine may throw without a message
    assertError(await call('PUT', '/api/state', { body: { blob: {} } }), status, code)
  }
  assert.ok(!calls.some(([name]) => name === 'schedule'))
})

test('an unexpected error gives nothing away', async (t) => {
  t.mock.method(console, 'error', () => {})
  const { call } = await serve(t, {
    engine: {
      status: () => {
        throw new TypeError('secret detail in /Users/someone/store.js')
      },
      putState: async () => {
        throw thrown('P2002', 'Unique constraint failed on the fields')
      },
    },
  })
  for (const answer of [await call('GET', '/api/status'), await call('PUT', '/api/state', { body: { blob: {} } })]) {
    assertError(answer, 500, 'unknown')
    assert.doesNotMatch(answer.text, /secret|Unique|stack/)
  }
})

test('unknown addresses answer in the same shape', async (t) => {
  const { call } = await serve(t)
  assertError(await call('GET', '/api/nothing'), 404, 'not-found')
  assertError(await call('DELETE', '/api/state'), 404, 'not-found')
  assertError(await call('GET', '/api/state/%E0%A4%A'), 404, 'not-found')
})

test('status and sync', async (t) => {
  const { call, calls } = await serve(t)
  const status = (await call('GET', '/api/status')).body
  assert.equal(status.configured, true)
  assert.equal(status.user, null)
  assert.equal(status.pending, 0)
  assert.equal((await call('POST', '/api/sync')).body.pending, 0)
  assert.deepEqual(calls, [['schedule', { now: true }]])
})

test('sign up, sign in, sign out and delete', async (t) => {
  const { call, calls } = await serve(t)
  const body = { email: 'a@example.com', password: 'pw', replace: 'yes' }
  const up = await call('POST', '/api/account/sign-up', { body })
  assert.equal(up.body.user.email, 'a@example.com')
  assert.deepEqual(calls.splice(0), [
    ['signUp', 'a@example.com', 'pw'],
    ['link', { id: 'u1', email: 'a@example.com' }, { replace: false }],
    ['schedule', undefined],
  ])
  await call('POST', '/api/account/sign-in', { body: { ...body, replace: true } })
  assert.deepEqual(calls.splice(0)[1][2], { replace: true })

  assert.equal((await call('POST', '/api/account/sign-out')).body.user, null)
  assert.deepEqual(calls.splice(0), [['signOut'], ['unlink', { forget: false }]])
  assert.equal((await call('DELETE', '/api/account')).status, 200)
  assert.deepEqual(calls.splice(0), [['deleteAccount'], ['unlink', { forget: true }]])
})

test('email: ask for a code, then finish with it', async (t) => {
  const { call, calls } = await serve(t)
  assert.equal((await call('POST', '/api/account/code', { body: { kind: 'reset', email: 'a@example.com' } })).status, 200)
  assert.deepEqual(calls.splice(0), [['sendCode', 'reset', 'a@example.com']])
  const body = { kind: 'sign-up', email: 'a@example.com', code: '12345678', password: 'pw' }
  assert.equal((await call('POST', '/api/account/code/finish', { body })).body.user.email, 'a@example.com')
  assert.deepEqual(calls[0], ['finishCode', 'sign-up', 'a@example.com', '12345678', 'pw'])
  assert.deepEqual(calls.map((c) => c[0]), ['finishCode', 'link', 'schedule'])
})

test('Google: an address to open, then a code to finish with', async (t) => {
  const { call, calls } = await serve(t)
  const start = await call('POST', '/api/account/google')
  assert.match(start.body.url, /^https:/)
  assertError(await call('POST', '/api/account/google/finish', { body: {} }), 400, 'bad-request')
  const done = await call('POST', '/api/account/google/finish', { body: { code: 'c1' } })
  assert.equal(done.status, 200)
  assert.equal(done.body.user.id, 'u1')
  assert.deepEqual(calls.map((c) => c[0]), ['googleUrl', 'finishGoogle', 'link', 'schedule'])
})

test('Google: moving the data of another account to this one', async (t) => {
  const { call, calls, state } = await serve(t)
  state.owner = { id: 'u0', email: 'old@example.com' }
  assert.equal((await call('POST', '/api/account/google/finish', { body: { code: 'c1', keep: true } })).status, 200)
  assert.deepEqual(calls.map((c) => c[0]), ['finishGoogle', 'unlink', 'link', 'schedule'])
})

test('another account is signed out again', async (t) => {
  const { call, calls, cloud } = await serve(t, {
    engine: {
      link: async () => {
        throw thrown('other-account', undefined, { pending: 3 })
      },
    },
  })
  const answer = await call('POST', '/api/account/sign-in', { body: { email: 'b@example.com', password: 'pw' } })
  assertError(answer, 409, 'other-account')
  assert.equal(answer.body.error.pending, 3)
  assert.equal(cloud.user(), null)
  assert.equal(calls.at(-1)[0], 'signOut')
})

test('a device that belongs to someone does not make accounts it would refuse', async (t) => {
  const { call, calls, state } = await serve(t)
  state.owner = { id: 'u1', email: 'a@example.com' }
  const body = { email: 'b@example.com', password: 'pw' }
  assertError(await call('POST', '/api/account/sign-up', { body }), 409, 'other-account')
  assert.deepEqual(calls, [])
  assert.equal((await call('POST', '/api/account/sign-up', { body: { ...body, replace: true } })).status, 200)
  assert.equal(calls[0][0], 'signUp')
})

test('a cloud error keeps its plain message, and nothing is linked', async (t) => {
  const { call, calls } = await serve(t, {
    cloud: {
      signIn: async () => {
        throw thrown('bad-credentials', 'That email or password is not right.')
      },
    },
  })
  const answer = await call('POST', '/api/account/sign-in', { body: { email: 'a@example.com', password: 'no' } })
  assertError(answer, 401, 'bad-credentials')
  assert.equal(answer.body.error.message, 'That email or password is not right.')
  assert.deepEqual(calls, [])
})

test('with a token, both it and the right Host are needed', async (t) => {
  const { call, calls, port } = await serve(t, { token: 'the-token' })
  const good = { authorization: 'Bearer the-token' }
  assert.equal((await call('GET', '/api/health', { headers: good })).status, 200)
  for (const headers of [
    {},
    { authorization: 'Bearer wrong' },
    { authorization: 'the-token' },
    { ...good, host: `evil.example:${port}` },
    { ...good, host: `localhost:${port}` },
    { ...good, host: '127.0.0.1' },
  ]) {
    assertError(await call('GET', '/api/health', { headers }), 401, 'unauthorized')
  }
  // Refused before the body is read.
  assertError(await call('PUT', '/api/state', { raw: '{' }), 401, 'unauthorized')
  assert.deepEqual(calls, [])
})

test('the sync timer: soon after edits, every 5 minutes, and backing off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { engine, state } = stubs()
  let runs = 0
  engine.sync = async () => {
    runs++
  }
  const scheduleSync = createScheduleSync(engine)
  t.after(() => scheduleSync.stop())

  // Lets the awaits inside a run finish.
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  const pass = async (seconds) => {
    for (let i = 0; i < seconds; i++) {
      t.mock.timers.tick(1000)
      await settle()
    }
  }
  const runsAfter = async (seconds, expected) => {
    await pass(seconds - 1)
    assert.equal(runs, expected - 1, `ran before ${seconds} s were up`)
    await pass(1)
    assert.equal(runs, expected, `did not run after ${seconds} s`)
  }

  scheduleSync()
  await pass(2)
  scheduleSync() // typing on does not push the sync back
  await runsAfter(1, 1)
  await runsAfter(300, 2)

  state.error = 'offline'
  await scheduleSync({ now: true })
  assert.equal(runs, 3)
  await runsAfter(30, 4)
  await runsAfter(60, 5)
  scheduleSync() // an edit does not cut the wait short
  await runsAfter(120, 6)
  for (const [i, seconds] of [240, 480, 960, 1800, 1800].entries()) await runsAfter(seconds, 7 + i)

  state.error = 'signed-out' // not worth retrying quickly
  await runsAfter(1800, 12)
  await runsAfter(300, 13)

  scheduleSync.stop()
  scheduleSync()
  await pass(600)
  assert.equal(runs, 13)
})
