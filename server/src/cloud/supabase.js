// The app's only door to Supabase: sign in, then push and pull records as that user.
// Only the public URL and publishable key are used here; the database's own rules
// (row level security) decide what a user may touch.
import { createClient } from '@supabase/supabase-js';

const SESSION_KEY = 'longhand-auth';
// Where the browser goes after Google. It opens the app; supabase/config.toml allows it.
export const RETURN_URL = 'longhand://auth';

const MIN_PASSWORD = 8;

const MESSAGES = {
  'not-configured': 'Cloud sync is not set up in this copy of the app.',
  offline: 'You seem to be offline.',
  'signed-out': 'You are signed out. Please sign in again.',
  'bad-credentials': 'That email or password is not right.',
  'email-taken': 'There is already an account with that email.',
  'confirm-email': 'Enter the code we sent to your email.',
  'bad-email': 'That email address does not look right.',
  'bad-code': 'That code is not right, or it has expired.',
  'email-off': 'Email sign-up is not turned on yet.',
  'weak-password': 'Use a password of at least 8 characters.',
  'link-expired': 'That sign-in has expired. Please try again.',
  'google-off': 'Google sign-in is not turned on yet.',
  'rate-limited': 'Too many tries. Wait a minute and try again.',
  unavailable: 'The cloud is not answering right now. Try again later.',
  unknown: 'Something went wrong. Please try again.',
};

const AUTH_CODES = {
  invalid_credentials: 'bad-credentials',
  user_already_exists: 'email-taken',
  email_exists: 'email-taken',
  email_not_confirmed: 'confirm-email',
  email_address_invalid: 'bad-email',
  validation_failed: 'bad-email',
  otp_expired: 'bad-code', // also what a wrong code gets
  // Supabase's own mail service only writes to the project's team. Others need our own, set in the dashboard.
  email_address_not_authorized: 'email-off',
  email_provider_disabled: 'email-off',
  signup_disabled: 'email-off',
  weak_password: 'weak-password',
  over_request_rate_limit: 'rate-limited',
  over_email_send_rate_limit: 'rate-limited',
  bad_jwt: 'signed-out',
  user_not_found: 'signed-out',
  session_not_found: 'signed-out',
  session_expired: 'signed-out',
  refresh_token_not_found: 'signed-out',
  refresh_token_already_used: 'signed-out',
  pkce_code_verifier_not_found: 'link-expired',
  bad_code_verifier: 'link-expired',
  flow_state_not_found: 'link-expired',
  flow_state_expired: 'link-expired',
};

const failure = (code) => Object.assign(new Error(MESSAGES[code]), { code });

function authFailure(error) {
  if (error.name === 'AuthRetryableFetchError') return failure(error.status ? 'unavailable' : 'offline');
  if (error.name === 'AuthSessionMissingError' || error.name === 'AuthRefreshDiscardedError') return failure('signed-out');
  return failure(AUTH_CODES[error.code] ?? (error.status === 429 ? 'rate-limited' : 'unknown'));
}

function rpcFailure(error, status) {
  if (status === 0) return failure('offline');
  // 23503: the account was deleted on another device while this token was still valid.
  if (status === 401 || error.code === '23503') return failure('signed-out');
  if (status === 429) return failure('rate-limited');
  // A success status with an unreadable body is usually a Wi-Fi login page.
  return failure(status >= 500 || status < 300 ? 'unavailable' : 'unknown');
}

// Postgres cannot store a zero byte or half an emoji, and one would fail the whole batch.
function storable(value) {
  if (typeof value === 'string') return value.isWellFormed() && !value.includes('\0');
  if (!value || typeof value !== 'object') return true;
  return Object.entries(value).every(([key, item]) => storable(key) && storable(item));
}

const fromCloud = ({ edited_at, ...row }) => ({ ...row, editedAt: Date.parse(edited_at) });

export function createCloud({ url, key, storage, fetch = globalThis.fetch }) {
  if (!url || !key) {
    const refuse = async () => {
      throw failure('not-configured');
    };
    return {
      configured: false,
      user: () => null,
      ready: async () => {},
      signUp: refuse,
      signIn: refuse,
      sendCode: refuse,
      finishCode: refuse,
      googleUrl: refuse,
      finishGoogle: refuse,
      signOut: refuse,
      deleteAccount: refuse,
      push: refuse,
      pull: refuse,
    };
  }

  // user() has to answer at once and offline, so it follows what is in session storage:
  // there is a session until the library removes it (sign-out, or a refused refresh).
  let user = null;
  const note = (name, value) => {
    if (name !== SESSION_KEY) return;
    try {
      const { id, email } = JSON.parse(value).user;
      user = { id, email };
    } catch {
      user = null;
    }
  };
  const watched = {
    async getItem(name) {
      const value = await storage.getItem(name);
      note(name, value);
      return value;
    },
    async setItem(name, value) {
      await storage.setItem(name, value);
      note(name, value);
    },
    async removeItem(name) {
      await storage.removeItem(name);
      note(name, null);
    },
  };

  async function send(input, init) {
    // Without a time limit, one hanging request would stop sync until the app restarts.
    const response = await fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) });
    // The library signs the user out when a token refresh fails with a status it does not
    // know. A paused project (540) or a rate limit must not do that, so call those "busy".
    const limited = response.status === 429 && String(input).includes('grant_type=refresh_token');
    return response.status > 530 || limited ? new Response(null, { status: 503 }) : response;
  }

  const client = createClient(url, key, {
    // No refresh timer: an expired token is renewed when the next request needs it.
    auth: { storage: watched, storageKey: SESSION_KEY, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'pkce' },
    global: { fetch: send },
  });

  const ready = async () => {
    await client.auth.initialize();
  };

  async function rpc(name, args) {
    await ready();
    // Ask first: without a session the library would quietly send the request as a stranger.
    const { data: auth, error: authError } = await client.auth.getSession();
    if (authError) throw authFailure(authError);
    if (!auth.session) throw failure('signed-out');
    const { data, error, status } = await client.rpc(name, args);
    if (error) throw rpcFailure(error, status);
    return data;
  }

  // A new account waits for the code in the email, which `confirm-email` tells the app to ask for.
  async function signUp(email, password) {
    if (password.length < MIN_PASSWORD) throw failure('weak-password');
    await ready();
    const { data, error } = await client.auth.signUp({ email, password });
    if (error) throw authFailure(error);
    if (data.session) return;
    // When the address already has an account no email goes out, and only this empty list tells.
    throw failure(data.user?.identities?.length === 0 ? 'email-taken' : 'confirm-email');
  }

  async function signIn(email, password) {
    await ready();
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (!error) return;
    const refused = authFailure(error);
    // They never entered the code. Send another, unless one went out a moment ago.
    if (refused.code === 'confirm-email') {
      await sendCode('sign-up', email).catch((problem) => {
        if (problem.code !== 'rate-limited') throw problem;
      });
    }
    throw refused;
  }

  // Emails a code: `sign-up` confirms a new account, `reset` is for a forgotten password.
  async function sendCode(kind, email) {
    await ready();
    const { error } = kind === 'reset'
      ? await client.auth.resetPasswordForEmail(email)
      : await client.auth.resend({ type: 'signup', email });
    if (error) throw authFailure(error);
  }

  async function finishCode(kind, email, code, password) {
    if (password.length < MIN_PASSWORD) throw failure('weak-password'); // before the code is used up
    await ready();
    const { error } = await client.auth.verifyOtp({ email, token: code, type: kind === 'reset' ? 'recovery' : 'email' });
    if (error) throw authFailure(error);
    // Set the password for a new account too. Supabase keeps the one from the first sign-up with
    // this address, and that may have been someone else hoping its owner would confirm it.
    const { error: refused } = await client.auth.updateUser({ password });
    if (refused && refused.code !== 'same_password') {
      await signOut();
      throw authFailure(refused);
    }
  }

  // The address to open in the person's own browser: Google refuses windows inside apps.
  async function googleUrl() {
    // Ask first. If Google is off or we are offline, the browser would only show an error nobody can read.
    let settings;
    try {
      settings = await send(`${url}/auth/v1/settings`, { headers: { apikey: key } });
    } catch {
      throw failure('offline');
    }
    if (!settings.ok) throw failure('unavailable');
    const { external } = await settings.json().catch(() => ({}));
    if (!external) throw failure('unavailable');
    if (!external.google) throw failure('google-off');
    await ready();
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: RETURN_URL, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
    });
    if (error) throw authFailure(error);
    return data.url;
  }

  // The code only works together with a secret this device kept, so a stolen or forged one is useless.
  async function finishGoogle(code) {
    await ready();
    const { error } = await client.auth.exchangeCodeForSession(code);
    if (error) throw authFailure(error);
  }

  async function signOut() {
    await ready();
    let token;
    try {
      token = JSON.parse(await storage.getItem(SESSION_KEY)).access_token;
    } catch {
      // No readable session: there is nothing to revoke.
    }
    // Forget first, so signing out never waits for the network (the library's own
    // signOut tries to renew an expired token for about half a minute when offline).
    await watched.removeItem(SESSION_KEY);
    if (token) await client.auth.admin.signOut(token, 'local').catch(() => {});
  }

  return {
    configured: true,
    user: () => user,
    ready,
    signUp,
    signIn,
    sendCode,
    finishCode,
    googleUrl,
    finishGoogle,
    signOut,

    async deleteAccount() {
      await rpc('delete_my_account');
      await signOut();
    },

    async push(changes) {
      const sendable = changes.filter(storable);
      const answers = await rpc('push_changes', {
        changes: sendable.map(({ collection, id, data, deleted, editedAt, baseRev }) => ({
          collection, id, data, deleted, edited_at: new Date(editedAt).toISOString(), base_rev: baseRev,
        })),
      });
      let next = 0;
      return changes.map((change) => {
        const key = `${change.collection}/${change.id}`;
        if (!storable(change)) {
          return { key, status: 'rejected', rev: null, reason: 'This text contains a broken character.', row: null };
        }
        const { status, reason, row } = answers[next++];
        return { key, status, rev: row?.rev ?? null, reason, row: row && fromCloud(row) };
      });
    },

    async pull(after) {
      const { rev, rows, more } = await rpc('pull_changes', { after, max: 500 });
      return { rev, rows: rows.map(fromCloud), more };
    },
  };
}
