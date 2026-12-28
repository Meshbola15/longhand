// Signing in and out: keeps the account and the data on this device together.
// The Mac's server and the phones both use it.
export function createAccounts({ engine, cloud }) {
  const otherAccount = (pending) =>
    Object.assign(new Error('This device holds the data of another account.'), { code: 'other-account', pending })

  // When this device holds another account's data, the person chooses: `replace` it with the
  // new account's, or `keep` it and move it there (say, because the old account was deleted).
  async function enter(signIn, { replace = false, keep = false }) {
    await signIn()
    const user = cloud.user()
    try {
      const { owner } = engine.status()
      if (keep && owner && owner.id !== user.id) await engine.unlink({ forget: true })
      await engine.link(user, { replace })
    } catch (error) {
      if (error.code === 'other-account') await cloud.signOut()
      throw error
    }
  }

  return {
    status: () => ({ ...engine.status(), user: cloud.user(), configured: cloud.configured !== false }),

    async signUp(email, password, choice) {
      // A new account is never the owner's. Refuse before making one that could not be used here.
      const { owner, pending } = engine.status()
      if (owner && !choice.replace && !choice.keep) throw otherAccount(pending)
      await enter(() => cloud.signUp(email, password), choice)
    },
    signIn: (email, password, choice) => enter(() => cloud.signIn(email, password), choice),
    sendCode: (kind, email) => cloud.sendCode(kind, email),
    finishCode: (kind, email, code, password, choice) => enter(() => cloud.finishCode(kind, email, code, password), choice),
    finishGoogle: (code, choice) => enter(() => cloud.finishGoogle(code), choice),

    async signOut() {
      await cloud.signOut()
      await engine.unlink({ forget: false })
    },

    async remove() {
      await cloud.deleteAccount()
      await engine.unlink({ forget: true })
    },

    // The app may have closed half way through a sign-in: finish it, or undo it if the
    // account is not the one this data belongs to.
    async resume() {
      await cloud.ready()
      const user = cloud.user()
      const { owner } = engine.status()
      if (user && !owner) await engine.link(user)
      else if (user && user.id !== owner.id) await cloud.signOut()
    },
  }
}
