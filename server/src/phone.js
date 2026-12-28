// The server's work on a phone, where Node cannot run: the same engine, cloud and accounts,
// inside the page. It answers the calls the page would otherwise send to /api.
import { createCloud } from './cloud/supabase.js'
import { createAccounts } from './core/accounts.js'
import { createEngine } from './core/engine.js'
import { createScheduleSync } from './core/schedule.js'
import { openBrowserStore } from './store/browser-store.js'

// `storage` keeps the sign-in: getItem, setItem and removeItem, each returning a promise.
export async function startPhone({ storage }) {
  const cloud = createCloud({
    url: process.env.SUPABASE_URL, // both filled in by client/build.mjs
    key: process.env.SUPABASE_PUBLISHABLE_KEY,
    storage,
  })
  const engine = createEngine({ store: await openBrowserStore(), cloud })
  await engine.start()
  const scheduleSync = createScheduleSync(engine)
  const accounts = createAccounts({ engine, cloud })
  const { status } = accounts

  const calls = {
    'GET /status': () => status(),
    'GET /state': (_, query) => engine.getState(Number(query.get('day'))),
    'PUT /state': async ({ base = null, blob }) => {
      const result = await engine.putState({ base, blob })
      scheduleSync()
      return result
    },
    'POST /state/held': ({ base }) => engine.heldState(base),
    'POST /sync': async () => {
      await scheduleSync({ now: true })
      return status()
    },
    'POST /account/sign-up': async ({ email, password, replace = false, keep = false }) => {
      await accounts.signUp(email, password, { replace, keep })
      scheduleSync()
      return status()
    },
    'POST /account/sign-in': async ({ email, password, replace = false, keep = false }) => {
      await accounts.signIn(email, password, { replace, keep })
      scheduleSync()
      return status()
    },
    'POST /account/code': async ({ kind, email }) => {
      await accounts.sendCode(kind, email)
      return status()
    },
    'POST /account/code/finish': async ({ kind, email, code, password, replace = false, keep = false }) => {
      await accounts.finishCode(kind, email, code, password, { replace, keep })
      scheduleSync()
      return status()
    },
    'POST /account/google': async () => ({ url: await cloud.googleUrl() }),
    'POST /account/google/finish': async ({ code, replace = false, keep = false }) => {
      await accounts.finishGoogle(code, { replace, keep })
      scheduleSync()
      return status()
    },
    'POST /account/sign-out': async () => {
      await accounts.signOut()
      return status()
    },
    'DELETE /account': async () => {
      await accounts.remove()
      return status()
    },
  }

  // Not awaited: restoring a sign-in can wait on a slow network.
  accounts
    .resume()
    .then(() => scheduleSync({ now: true }))
    .catch((error) => console.warn('[longhand] First sync failed:', error.message ?? error.code))

  return async (method, path, body = {}) => {
    const { pathname, searchParams } = new URL(path, 'http://phone')
    // A copy, as if it had gone over the network, so the engine and the page never share an object.
    return structuredClone(await calls[`${method} ${pathname}`](structuredClone(body), searchParams))
  }
}
