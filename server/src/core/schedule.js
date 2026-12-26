// The timer that decides when to sync.
const SOON = 3_000
const REGULAR = 5 * 60_000
const FIRST_RETRY = 30_000
const LAST_RETRY = 30 * 60_000

// scheduleSync() asks for a sync shortly. scheduleSync({ now: true }) runs one and
// waits for it. scheduleSync.stop() ends the timer.
export function createScheduleSync(engine) {
  let timer
  let due = Infinity
  let failures = 0
  let stopped = false

  function disarm() {
    clearTimeout(timer)
    due = Infinity
  }

  // An earlier timer wins, so that steady typing cannot put the sync off for ever.
  function arm(wait) {
    if (stopped || Date.now() + wait >= due) return
    disarm()
    due = Date.now() + wait
    timer = setTimeout(run, wait)
  }

  // engine.sync() does not throw. It does nothing when signed out, and says in the
  // status what went wrong.
  async function run() {
    disarm()
    await engine.sync()
    const { error } = engine.status()
    if (error === 'offline' || error === 'unavailable') {
      disarm()
      arm(Math.min(FIRST_RETRY * 2 ** failures++, LAST_RETRY))
    } else {
      failures = 0
      arm(REGULAR)
    }
  }

  // While backing off, new edits wait for the retry that is already planned.
  const scheduleSync = ({ now = false } = {}) => (now ? run() : failures === 0 && arm(SOON))
  scheduleSync.stop = () => {
    stopped = true
    disarm()
  }
  return scheduleSync
}
