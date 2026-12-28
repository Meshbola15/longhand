// src/cloud/supabase.js against a small local server that imitates Supabase's auth and RPC endpoints.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { createCloud } from '../../src/cloud/supabase.js';
import { CODE, startCloudDb } from '../helpers/cloud-db.js';

const KEY = 'sb_publishable_test';
const NOWHERE = 'http://127.0.0.1:1'; // nothing listens here, so it behaves like being offline
const USER = { id: '11111111-1111-1111-1111-111111111111', email: 'a@example.com' };

// Realtime is not used: notice any socket the library might try to open.
let sockets = 0;
globalThis.WebSocket = class {
  constructor() {
    sockets++;
  }
};

let url, server, requests, issued, answer;

// The auth server's usual behaviour. A test replaces parts of it through answer[path].
const session = () => {
  issued++;
  return { access_token: `access-${issued}`, refresh_token: `refresh-${issued}`, token_type: 'bearer', expires_in: 3600, user: USER };
};
const authError = (status, code) => [status, { code, message: code }];
const usual = () => ({
  '/auth/v1/signup': () => [200, session()],
  '/auth/v1/token?grant_type=password': (body) =>
    body.password === 'right password' ? [200, session()] : authError(400, 'invalid_credentials'),
  '/auth/v1/token?grant_type=refresh_token': () => [200, session()],
  '/auth/v1/logout?scope=local': () => [204],
  '/rest/v1/rpc/pull_changes': () => [200, { rev: 0, rows: [], more: false }],
  '/rest/v1/rpc/delete_my_account': () => [204],
});

before(async () => {
  server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : {};
    requests.push({ path: req.url, body, headers: req.headers });
    const [status, reply] = answer[req.url]?.(body) ?? [404, { message: 'no such route' }];
    res.writeHead(status, { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' });
    res.end(reply === undefined ? undefined : typeof reply === 'string' ? reply : JSON.stringify(reply));
  });
  server.on('upgrade', () => sockets++);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  requests = [];
  issued = 0;
  answer = usual();
});

const memory = () => {
  const saved = new Map();
  return {
    saved,
    getItem: async (name) => saved.get(name) ?? null,
    setItem: async (name, value) => void saved.set(name, value),
    removeItem: async (name) => void saved.delete(name),
  };
};
const open = async (storage = memory(), at = url) => {
  const cloud = createCloud({ url: at, key: KEY, storage });
  await cloud.ready();
  return cloud;
};
const signedIn = async () => {
  const storage = memory();
  const cloud = await open(storage);
  await cloud.signIn(USER.email, 'right password');
  requests = [];
  return { storage, cloud };
};
const expire = (storage) => {
  for (const [name, value] of storage.saved) {
    storage.saved.set(name, JSON.stringify({ ...JSON.parse(value), expires_at: 1000 }));
  }
};
const fails = (code) => (error) => {
  assert.equal(error.code, code, error.message);
  assert.match(error.message, /^[A-Z].*\.$/);
  return true;
};
const paths = () => requests.map((r) => r.path);

test('without a project URL and key nothing works and nobody is signed in', async () => {
  for (const settings of [{}, { url: 'http://x.test' }, { key: KEY }]) {
    const cloud = createCloud({ ...settings, storage: memory() });
    await cloud.ready();
    assert.equal(cloud.configured, false);
    assert.equal(cloud.user(), null);
    for (const action of ['signUp', 'signIn', 'sendCode', 'finishCode', 'signOut', 'deleteAccount', 'push', 'pull']) {
      await assert.rejects(cloud[action](), fails('not-configured'), action);
    }
  }
});

test('sign-up and sign-in give a user and keep the session', async () => {
  for (const method of ['signUp', 'signIn']) {
    const storage = memory();
    const cloud = await open(storage);
    assert.equal(cloud.user(), null);
    await cloud[method](USER.email, 'right password');
    assert.deepEqual(cloud.user(), USER);
    assert.equal(JSON.parse(storage.saved.get('longhand-auth')).user.id, USER.id);
  }
});

test('sign-in and sign-up errors have plain codes', async () => {
  const cloud = await open();
  await assert.rejects(cloud.signIn(USER.email, 'wrong'), fails('bad-credentials'));

  const cases = [
    [authError(422, 'user_already_exists'), 'email-taken'],
    [[422, { code: 422, error_code: 'weak_password', msg: 'weak', weak_password: { reasons: ['length'] } }], 'weak-password'],
    [authError(429, 'over_request_rate_limit'), 'rate-limited'],
    [authError(400, 'email_address_invalid'), 'bad-email'],
    [authError(400, 'email_address_not_authorized'), 'email-off'],
    [authError(500, 'unexpected_failure'), 'unavailable'],
    [[540, { message: 'project paused' }], 'unavailable'],
    [authError(400, 'something_new'), 'unknown'],
  ];
  for (const [reply, code] of cases) {
    answer['/auth/v1/signup'] = () => reply;
    await assert.rejects(cloud.signUp(USER.email, 'long enough'), fails(code), code);
  }
  requests = [];
  await assert.rejects(cloud.signUp(USER.email, 'short'), fails('weak-password'));
  assert.deepEqual(paths(), []);
  assert.equal(cloud.user(), null);
});

test('Google: the browser gets an address, and its code only works on this device', async () => {
  answer['/auth/v1/settings'] = () => [200, { external: { google: true } }];
  let sent;
  answer['/auth/v1/token?grant_type=pkce'] = (body) => {
    sent = body;
    return [200, session()];
  };
  const storage = memory();
  const address = new URL(await (await open(storage)).googleUrl());
  assert.equal(address.pathname, '/auth/v1/authorize');
  assert.equal(address.searchParams.get('provider'), 'google');
  assert.equal(address.searchParams.get('redirect_to'), 'longhand://auth');
  assert.equal(address.searchParams.get('code_challenge_method'), 's256');

  // The app may be closed while the browser is open, so a new copy has to be able to finish.
  const cloud = await open(storage);
  await cloud.finishGoogle('the-code');
  assert.deepEqual(cloud.user(), USER);
  assert.equal(sent.auth_code, 'the-code');
  assert.equal(createHash('sha256').update(sent.code_verifier).digest('base64url'), address.searchParams.get('code_challenge'));
});

test('Google: a code this device did not ask for is refused', async () => {
  const cloud = await open(memory());
  await assert.rejects(cloud.finishGoogle('forged'), { code: 'link-expired' });
  assert.equal(cloud.user(), null);
  assert.deepEqual(requests.map((r) => r.path), []);
});

test('Google: when it is off, busy or offline, the app says so instead of opening the browser', async () => {
  answer['/auth/v1/settings'] = () => [200, { external: { google: false } }];
  await assert.rejects((await open(memory())).googleUrl(), { code: 'google-off' });
  answer['/auth/v1/settings'] = () => [503, {}];
  await assert.rejects((await open(memory())).googleUrl(), { code: 'unavailable' });
  await assert.rejects(createCloud({ url: NOWHERE, key: KEY, storage: memory() }).googleUrl(), { code: 'offline' });
});

test('when the project asks for email confirmation, sign-up says so', async () => {
  answer['/auth/v1/signup'] = () => [200, { ...USER, confirmation_sent_at: '2026-12-25T00:00:00Z' }];
  const cloud = await open();
  await assert.rejects(cloud.signUp(USER.email, 'right password'), fails('confirm-email'));
  assert.equal(cloud.user(), null);

  // Signing in before entering the code sends another one, but not twice in a minute.
  answer['/auth/v1/token?grant_type=password'] = () => authError(400, 'email_not_confirmed');
  answer['/auth/v1/resend'] = () => [200, {}];
  await assert.rejects(cloud.signIn(USER.email, 'right password'), fails('confirm-email'));
  assert.equal(requests.at(-1).path, '/auth/v1/resend');
  assert.deepEqual([requests.at(-1).body.type, requests.at(-1).body.email], ['signup', USER.email]);
  answer['/auth/v1/resend'] = () => authError(429, 'over_email_send_rate_limit');
  await assert.rejects(cloud.signIn(USER.email, 'right password'), fails('confirm-email'));
  answer['/auth/v1/resend'] = () => authError(400, 'email_address_not_authorized');
  await assert.rejects(cloud.signIn(USER.email, 'right password'), fails('email-off'));
});

const withCodes = async (t) => {
  const db = await startCloudDb({ codes: true });
  t.after(() => db.stop());
  const device = async () => {
    const cloud = createCloud({ url: 'http://cloud.test', key: KEY, storage: memory(), fetch: db.fetch });
    await cloud.ready();
    return cloud;
  };
  return { db, device };
};

test('email: the code finishes a sign-up, and the password then works on another device', async (t) => {
  const { db, device } = await withCodes(t);
  const cloud = await device();
  await assert.rejects(cloud.signUp('new@example.com', 'my password'), fails('confirm-email'));
  assert.deepEqual(db.mail, [{ to: 'new@example.com', kind: 'signup' }]);
  await assert.rejects(cloud.finishCode('sign-up', 'new@example.com', '00000000', 'my password'), fails('bad-code'));
  assert.equal(cloud.user(), null);
  await cloud.finishCode('sign-up', 'new@example.com', CODE, 'my password');
  assert.equal(cloud.user().email, 'new@example.com');

  const other = await device();
  await other.signIn('new@example.com', 'my password');
  assert.equal(other.user().id, cloud.user().id);
  await assert.rejects(other.signUp('new@example.com', 'my password'), fails('email-taken'));
});

test('email: whoever used the address first does not get in once its owner confirms it', async (t) => {
  const { device } = await withCodes(t);
  const stranger = await device();
  await assert.rejects(stranger.signUp('owner@example.com', 'stranger password'), fails('confirm-email'));
  const owner = await device();
  await assert.rejects(owner.signUp('owner@example.com', 'owner password'), fails('confirm-email'));
  await owner.finishCode('sign-up', 'owner@example.com', CODE, 'owner password');
  await assert.rejects(stranger.signIn('owner@example.com', 'stranger password'), fails('bad-credentials'));
  await (await device()).signIn('owner@example.com', 'owner password');
});

test('email: a forgotten password is replaced with a code', async (t) => {
  const { db, device } = await withCodes(t);
  const cloud = await device();
  await assert.rejects(cloud.signUp('me@example.com', 'old password'), fails('confirm-email'));
  await cloud.finishCode('sign-up', 'me@example.com', CODE, 'old password');
  await cloud.signOut();
  await cloud.sendCode('reset', 'me@example.com');
  assert.equal(db.mail.at(-1).kind, 'recover');
  await cloud.sendCode('reset', 'nobody@example.com'); // does not tell that there is no such account
  await assert.rejects(cloud.finishCode('reset', 'me@example.com', CODE, 'short'), fails('weak-password'));
  await cloud.finishCode('reset', 'me@example.com', CODE, 'new password');
  assert.equal(cloud.user().email, 'me@example.com');
  await assert.rejects((await device()).signIn('me@example.com', 'old password'), fails('bad-credentials'));
});

test('email: if the password cannot be set, nobody is left signed in', async () => {
  answer['/auth/v1/verify'] = () => [200, session()];
  answer['/auth/v1/user'] = () => [422, { code: 'weak_password', message: 'weak', weak_password: { reasons: ['pwned'] } }];
  const storage = memory();
  const cloud = await open(storage);
  await assert.rejects(cloud.finishCode('reset', USER.email, CODE, 'password'), fails('weak-password'));
  assert.equal(cloud.user(), null);
  assert.equal(storage.saved.has('longhand-auth'), false);
});

test('signing in while offline says offline', async () => {
  const cloud = await open(memory(), NOWHERE);
  await assert.rejects(cloud.signIn(USER.email, 'right password'), fails('offline'));
});

test('the session comes back from storage, even offline', async () => {
  const { storage } = await signedIn();
  const cloud = await open(storage, NOWHERE);
  assert.deepEqual(cloud.user(), USER);
  await assert.rejects(cloud.pull(0), fails('offline'));
  assert.deepEqual(cloud.user(), USER);
  assert.deepEqual(requests, []);
});

test('requests carry the public key and the user\'s own token', async () => {
  const { cloud } = await signedIn();
  answer['/rest/v1/rpc/push_changes'] = () => [200, [{
    collection: 'item', id: '1', status: 'conflict', reason: null,
    row: { collection: 'item', id: '1', data: { n: 1 }, deleted: false, edited_at: '2026-12-25T10:00:00.5+00:00', rev: 4 },
  }]];
  const answers = await cloud.push([{ collection: 'item', id: '1', data: { n: 2 }, deleted: false, editedAt: 5000, baseRev: 3 }]);

  assert.deepEqual(answers, [{
    key: 'item/1', status: 'conflict', rev: 4, reason: null,
    row: { collection: 'item', id: '1', data: { n: 1 }, deleted: false, editedAt: Date.UTC(2026, 11, 25, 10, 0, 0, 500), rev: 4 },
  }]);
  assert.deepEqual(requests[0].body.changes, [
    { collection: 'item', id: '1', data: { n: 2 }, deleted: false, edited_at: '1970-01-01T00:00:05.000Z', base_rev: 3 },
  ]);
  assert.equal(requests[0].headers.apikey, KEY);
  assert.equal(requests[0].headers.authorization, 'Bearer access-1');

  await cloud.pull(7);
  assert.deepEqual(requests[1].body, { after: 7, max: 500 });
});

test('an expired token is renewed before the request', async () => {
  const { storage } = await signedIn();
  expire(storage);
  const cloud = await open(storage);
  await cloud.pull(0);
  const last = requests.at(-1);
  assert.equal(last.path, '/rest/v1/rpc/pull_changes');
  assert.equal(last.headers.authorization, 'Bearer access-2');
  assert.match([...storage.saved.values()][0], /refresh-2/);
});

test('a refused refresh signs the user out, and nothing is sent as a stranger', async () => {
  const { storage } = await signedIn();
  expire(storage);
  answer['/auth/v1/token?grant_type=refresh_token'] = () => authError(400, 'refresh_token_not_found');
  const cloud = await open(storage);
  await assert.rejects(cloud.pull(0), fails('signed-out'));
  assert.equal(cloud.user(), null);
  assert.equal(storage.saved.size, 0);
  await assert.rejects(cloud.push([]), fails('signed-out'));
  assert.ok(!paths().some((p) => p.startsWith('/rest/')));
});

test('a paused project or a rate limit does not sign anyone out', async () => {
  for (const [status, body] of [[540, { message: 'paused' }], [429, { code: 'over_request_rate_limit' }]]) {
    const { storage } = await signedIn();
    expire(storage);
    answer['/auth/v1/token?grant_type=refresh_token'] = () => [status, body];
    // The library retries for a long while; after one refusal let the rest fail fast.
    const realNow = Date.now;
    let skew = 0;
    Date.now = () => realNow() + (skew += 5000);
    try {
      const cloud = await open(storage);
      await assert.rejects(cloud.pull(0), fails('unavailable'));
      assert.deepEqual(cloud.user(), USER, String(status));
      assert.equal(storage.saved.size, 1);
    } finally {
      Date.now = realNow;
    }
  }
});

test('an expired token while offline keeps the session', async () => {
  const { storage } = await signedIn();
  expire(storage);
  const cloud = await open(storage, NOWHERE);
  await assert.rejects(cloud.pull(0), fails('offline'));
  assert.deepEqual(cloud.user(), USER);
  assert.equal(storage.saved.size, 1);
});

test('failed requests have plain codes', async () => {
  const { cloud } = await signedIn();
  const cases = [
    [[500, { code: 'XX000', message: 'boom' }], 'unavailable'],
    [[503, 'gateway'], 'unavailable'],
    [[540, { message: 'paused' }], 'unavailable'],
    [[200, '<html>Please log in to this Wi-Fi</html>'], 'unavailable'],
    [[401, { code: 'PGRST301', message: 'JWT expired' }], 'signed-out'],
    [[409, { code: '23503', message: 'violates foreign key constraint' }], 'signed-out'],
    [[429, { message: 'slow down' }], 'rate-limited'],
    [[404, { code: 'PGRST202', message: 'function not found' }], 'unknown'],
  ];
  for (const [reply, code] of cases) {
    answer['/rest/v1/rpc/pull_changes'] = () => reply;
    await assert.rejects(cloud.pull(0), fails(code), `${reply[0]}`);
  }
});

test('sign-out forgets this device only', async () => {
  const { cloud, storage } = await signedIn();
  await cloud.signOut();
  assert.equal(cloud.user(), null);
  assert.equal(storage.saved.size, 0);
  assert.deepEqual(paths(), ['/auth/v1/logout?scope=local']);
  assert.equal(requests[0].headers.authorization, 'Bearer access-1');
});

test('sign-out works offline and at once, even with an expired token', async () => {
  for (const expired of [false, true]) {
    const { storage } = await signedIn();
    if (expired) expire(storage);
    const cloud = await open(storage, NOWHERE);
    const started = performance.now();
    await cloud.signOut();
    assert.ok(performance.now() - started < 5000);
    assert.equal(cloud.user(), null);
    assert.equal(storage.saved.size, 0);
  }
});

test('deleting the account calls the RPC and then signs out', async () => {
  const { cloud, storage } = await signedIn();
  await cloud.deleteAccount();
  assert.deepEqual(paths(), ['/rest/v1/rpc/delete_my_account', '/auth/v1/logout?scope=local']);
  assert.equal(cloud.user(), null);
  assert.equal(storage.saved.size, 0);
});

test('if deleting the account fails, the user stays signed in', async () => {
  const { cloud } = await signedIn();
  answer['/rest/v1/rpc/delete_my_account'] = () => [500, { message: 'boom' }];
  await assert.rejects(cloud.deleteAccount(), fails('unavailable'));
  assert.deepEqual(cloud.user(), USER);
});

test('no realtime socket is ever opened', () => {
  assert.equal(sockets, 0);
});
