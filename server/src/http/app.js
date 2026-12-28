// The HTTP face of the server. Phones have no server: src/phone.js answers the same calls there.
import express from 'express'
import pkg from '../../package.json' with { type: 'json' }
import { createAccounts } from '../core/accounts.js'

// code -> [HTTP status, message used when the error brings none]
const ERRORS = {
  'bad-request': [400, 'That request was not understood.'],
  'bad-state': [400, 'The app sent data the server cannot read.'],
  'weak-password': [400, 'Choose a stronger password.'],
  unauthorized: [401, 'Not allowed.'],
  'signed-out': [401, 'You are signed out.'],
  'bad-credentials': [401, 'The email or password is wrong.'],
  'confirm-email': [403, 'Confirm your email first.'],
  'bad-email': [400, 'That email address does not look right.'],
  'bad-code': [400, 'That code is not right, or it has expired.'],
  'link-expired': [401, 'That sign-in has expired. Please try again.'],
  'not-found': [404, 'There is nothing at that address.'],
  'unknown-base': [409, 'That copy of your data is out of date.'],
  'adopt-first': [409, 'Load the data from this account first.'],
  'other-account': [409, 'This device holds the data of another account.'],
  'email-taken': [409, 'There is already an account with that email.'],
  'too-large': [413, 'That is too much data at once.'],
  'rate-limited': [429, 'Too many tries. Wait a moment.'],
  'not-configured': [503, 'Accounts are not set up in this copy of the app.'],
  'email-off': [503, 'Email sign-up is not turned on yet.'],
  'google-off': [503, 'Google sign-in is not turned on yet.'],
  offline: [503, 'You are offline.'],
  unavailable: [503, 'The sync service is not available right now.'],
  unknown: [500, 'Something went wrong.'],
}

const fail = (code) => Object.assign(new Error(ERRORS[code][1]), { code })

function sendError(error, req, res, next) {
  let code = error.code
  if (error.type === 'entity.too.large') code = 'too-large'
  else if (error.status >= 400 && error.status < 500) code = 'bad-request'
  const known = Object.hasOwn(ERRORS, code)
  if (!known || code === 'unknown') {
    console.error(error)
    code = 'unknown'
  }
  if (res.headersSent) return next(error)
  const [status, fallback] = ERRORS[code]
  // Only our own plain sentences go out: never a library's message or a stack.
  const ours = code !== 'unknown' && code !== 'bad-request' && code !== 'too-large'
  const body = { code, message: (ours && error.message) || fallback }
  if (code === 'other-account') body.pending = error.pending
  res.status(status).json({ error: body })
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

function bodyOf(req) {
  if (!isObject(req.body)) throw fail('bad-request')
  return req.body
}

const isToken = (value) => typeof value === 'string' && value !== ''

export function createApp({ engine, cloud, scheduleSync, token }) {
  const app = express()
  app.disable('x-powered-by')
  app.disable('etag')

  // Only for --dev over TCP, where other programs and web pages can reach the port.
  if (token) {
    app.use((req, res, next) => {
      const host = `127.0.0.1:${req.socket.localPort}`
      if (req.headers.host !== host || req.headers.authorization !== `Bearer ${token}`) throw fail('unauthorized')
      next()
    })
  }
  app.use(express.json({ limit: '10mb' }))

  const accounts = createAccounts({ engine, cloud })
  const { status } = accounts

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, version: pkg.version, cloud: cloud.configured !== false })
  })

  app.get('/api/state', async (req, res) => {
    const { day } = req.query
    if (typeof day !== 'string' || !/^\d{1,7}$/.test(day)) throw fail('bad-request')
    res.json(await engine.getState(Number(day)))
  })

  app.put('/api/state', async (req, res) => {
    const { base = null, blob } = bodyOf(req)
    if ((base !== null && !isToken(base)) || !isObject(blob)) throw fail('bad-request')
    const result = await engine.putState({ base, blob })
    scheduleSync()
    res.json(result)
  })

  app.post('/api/state/held', async (req, res) => {
    const { base } = bodyOf(req)
    if (!isToken(base)) throw fail('bad-request')
    await engine.heldState(base)
    res.json({ ok: true })
  })

  app.get('/api/status', async (req, res) => {
    res.json(status())
  })

  app.post('/api/sync', async (req, res) => {
    await scheduleSync({ now: true })
    res.json(status())
  })

  for (const [route, action] of [['sign-up', 'signUp'], ['sign-in', 'signIn']]) {
    app.post(`/api/account/${route}`, async (req, res) => {
      const { email, password, replace, keep } = bodyOf(req)
      if (!isToken(email) || !isToken(password)) throw fail('bad-request')
      await accounts[action](email, password, { replace: replace === true, keep: keep === true })
      scheduleSync()
      res.json(status())
    })
  }

  // The code in an email: for a new account, or for a forgotten password.
  const isKind = (kind) => kind === 'sign-up' || kind === 'reset'
  app.post('/api/account/code', async (req, res) => {
    const { kind, email } = bodyOf(req)
    if (!isKind(kind) || !isToken(email)) throw fail('bad-request')
    await accounts.sendCode(kind, email)
    res.json(status())
  })

  app.post('/api/account/code/finish', async (req, res) => {
    const { kind, email, code, password, replace, keep } = bodyOf(req)
    if (!isKind(kind) || !isToken(email) || !isToken(code) || !isToken(password)) throw fail('bad-request')
    await accounts.finishCode(kind, email, code, password, { replace: replace === true, keep: keep === true })
    scheduleSync()
    res.json(status())
  })

  // Google opens in the browser, which comes back to the app with a code.
  app.post('/api/account/google', async (req, res) => {
    res.json({ url: await cloud.googleUrl() })
  })

  app.post('/api/account/google/finish', async (req, res) => {
    const { code, replace, keep } = bodyOf(req)
    if (!isToken(code)) throw fail('bad-request')
    await accounts.finishGoogle(code, { replace: replace === true, keep: keep === true })
    scheduleSync()
    res.json(status())
  })

  app.post('/api/account/sign-out', async (req, res) => {
    await accounts.signOut()
    res.json(status())
  })

  app.delete('/api/account', async (req, res) => {
    await accounts.remove()
    res.json(status())
  })

  app.use(() => {
    throw fail('not-found')
  })
  app.use(sendError)
  return app
}
