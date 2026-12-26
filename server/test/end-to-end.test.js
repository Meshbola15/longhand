// Whole devices against one cloud: each has its own SQLite file, engine, Express app on a
// Unix socket and signed-in Supabase client. The cloud is PGlite running the real migration.
import './helpers/register-shim.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCloud } from '../src/cloud/supabase.js';
import { createEngine } from '../src/core/engine.js';
import { createApp } from '../src/http/app.js';
import { startCloudDb } from './helpers/cloud-db.js';

const { openStore } = await import('../src/store/store.js');
const migrations = fileURLToPath(new URL('../prisma/device/migrations', import.meta.url));
const DAY = 20816;
const PASSWORD = 'a long password';

let db, root;
const running = new Set();
before(async () => {
  db = await startCloudDb();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-'));
});
after(async () => {
  for (const device of running) await device.stop();
  await db.stop();
  fs.rmSync(root, { recursive: true, force: true });
});

// A fixture as today's page would send it: today is DAY and every project has a uid
function fixture(name, tag) {
  const blob = JSON.parse(fs.readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8'));
  return { ...blob, rday: DAY, prj: blob.prj.map((p, i) => ({ ...p, uid: `${tag}-${i}` })) };
}

let devices = 0;
async function device(blob) {
  const id = ++devices;
  const database = path.join(root, `${id}.db`);
  const socket = path.join(root, `${id}.sock`);
  const session = new Map(); // outlives a restart, as the app's stored sign-in does
  let server, store;

  const d = {
    offline: false,
    page: { blob: structuredClone(blob), token: null },

    async start() {
      const cloud = createCloud({
        url: 'http://cloud.test',
        key: 'sb_publishable_test',
        storage: { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => void session.set(k, v), removeItem: (k) => void session.delete(k) },
        fetch: async (input, init) => {
          if (d.offline) throw new TypeError('fetch failed');
          return db.fetch(input, init);
        },
      });
      store = await openStore({ database, migrations });
      const engine = createEngine({ store, cloud });
      await engine.start();
      await cloud.ready();
      // No timer: each test says when to sync
      const scheduleSync = ({ now = false } = {}) => (now ? engine.sync() : undefined);
      server = http.createServer(createApp({ engine, cloud, scheduleSync }));
      server.listen(socket);
      await once(server, 'listening');
      running.add(d);
    },

    async stop() {
      running.delete(d);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await store.close();
    },

    call(method, route, body) {
      return new Promise((resolve, reject) => {
        const headers = body ? { 'content-type': 'application/json' } : {};
        const req = http.request({ socketPath: socket, method, path: route, headers, agent: false }, (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(body && JSON.stringify(body));
      });
    },

    async ok(method, route, body) {
      const answer = await d.call(method, route, body);
      assert.equal(answer.status, 200, `${method} ${route}: ${JSON.stringify(answer.body)}`);
      return answer.body;
    },

    // What the page does: save its blob, and take over what the server offers
    async save() {
      const result = await d.ok('PUT', '/api/state', { base: d.page.token, blob: d.page.blob });
      d.page.token = result.base;
      return result;
    },
    async data() {
      return (await d.ok('GET', `/api/state?day=${DAY}`)).blob;
    },
    async adopt() {
      const { base, blob: offered } = await d.ok('GET', `/api/state?day=${DAY}`);
      const own = d.page.blob;
      d.page.blob = { ...own, ...offered, cfg: { ...own.cfg, ...offered.cfg } };
      d.page.token = base;
      await d.ok('POST', '/api/state/held', { base });
    },
    sync: () => d.ok('POST', '/api/sync'),
    account: (action, email, extra) => d.call('POST', `/api/account/${action}`, { email, password: PASSWORD, ...extra }),
    async signIn(action, email, extra) {
      const answer = await d.account(action, email, extra);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      assert.equal(answer.body.user.email, email);
      return answer.body;
    },

    edit(id, change) {
      d.page.blob.items = d.page.blob.items.map((x) => (x.id === id ? { ...x, ...change } : x));
    },
    add(id, name) {
      d.page.blob.items.push({ id, name, proj: -1, kind: 'Design', d: DAY, start: 600, dur: 45, act: null, rep: 0, rem: 1, note: '', sub: [] });
    },
    remove(id) {
      d.page.blob.items = d.page.blob.items.filter((x) => x.id !== id);
    },
  };
  await d.start();
  return d;
}

const names = (blob) => blob.items.map((x) => x.name).sort();
const ids = new Map(); // email -> the cloud's user id
const remember = (email, status) => ids.set(email, status.user.id);
const liveRows = (email) =>
  db.admin('select collection, id, data from records where not deleted and user_id = $1 order by collection, id', [ids.get(email)]);

// Both push, both pull, both show the result. Then they must agree.
async function settle(a, b) {
  for (const d of [a, b]) await d.save();
  for (const d of [a, b, a, b]) await d.sync();
  for (const d of [a, b]) await d.adopt();
  const [left, right] = [await a.data(), await b.data()];
  assert.deepEqual(left, right);
  for (const d of [a, b]) {
    const status = await d.ok('GET', '/api/status');
    assert.deepEqual([status.pending, status.problems, status.error, status.stale], [0, [], null, false]);
  }
  return left;
}

test('the life of two devices and two accounts', async (t) => {
  const typical = fixture('typical', 'one');
  const one = await device(typical);
  const two = await device(fixture('empty', 'two'));
  const routineId = typical.rts[0].id;
  let first;

  await t.test('first import', async () => {
    assert.deepEqual(await one.ok('GET', `/api/state?day=${DAY}`), { base: null, blob: null });
    assert.equal((await one.save()).stale, false);
    first = await one.data();
    assert.deepEqual(first.items, typical.items.map(({ sz, ak, ...x }) => x));
    assert.deepEqual(first.prj.map((p) => p.n), typical.prj.map((p) => p.n));
    assert.deepEqual(first.rts, typical.rts);
    assert.deepEqual(first.inv, typical.inv);
    assert.deepEqual([first.parked, first.days, first.who], [typical.parked, typical.days, typical.who]);
  });

  await t.test('signing up uploads it', async () => {
    remember('a@example.test', await one.signIn('sign-up', 'a@example.test'));
    const status = await one.ok('GET', '/api/status');
    assert.deepEqual([status.pending, status.problems, status.error], [0, [], null]);
    const rows = await liveRows('a@example.test');
    assert.equal(rows.filter((r) => r.collection === 'item').length, typical.items.length);
  });

  await t.test('an almost empty app signs in and shows everything once', async () => {
    await two.save();
    assert.equal((await two.signIn('sign-in', 'a@example.test')).stale, true);
    await two.adopt();
    await two.save();
    await two.sync();
    const shown = await two.data();
    assert.deepEqual(shown, await one.data());
    assert.deepEqual(shown, first);
    assert.equal(shown.prj.filter((p) => p.n === 'My first project').length, 1);
    assert.equal((await liveRows('a@example.test')).filter((r) => r.collection === 'project').length, typical.prj.length);
  });

  await t.test('edits travel both ways', async () => {
    const [x, y] = typical.items;
    one.edit(x.id, { name: 'Renamed on one' });
    two.edit(y.id, { name: 'Renamed on two' });
    two.page.blob.cfg = { ...two.page.blob.cfg, lbrk: 30, cur: '$' };
    const shown = await settle(one, two);
    assert.ok(names(shown).includes('Renamed on one') && names(shown).includes('Renamed on two'));
    assert.deepEqual([shown.cfg.lbrk, shown.cfg.cur], [30, '$']);
    assert.equal(shown.items.length, typical.items.length);
  });

  await t.test('both edit while offline, then sync', async () => {
    const [x, y, z] = typical.items;
    one.offline = two.offline = true;
    one.edit(x.id, { name: 'Offline name' });
    two.edit(x.id, { start: 900 });
    one.add(1, 'Made on one');
    two.add(2, 'Made on two');
    two.remove(z.id);
    one.page.blob.rts[0] = { ...one.page.blob.rts[0], on: true };
    two.page.blob.rts[0] = { ...two.page.blob.rts[0], n: 'New routine name' };
    one.page.blob.parked = [...one.page.blob.parked, 'Thought on one'];
    two.page.blob.parked = [...two.page.blob.parked, 'Thought on two'];
    for (const d of [one, two]) {
      await d.save();
      const status = await d.sync();
      assert.equal(status.error, 'offline');
      assert.ok(status.pending > 0);
    }
    one.offline = two.offline = false;
    const shown = await settle(one, two);
    const merged = shown.items.find((i) => i.id === x.id);
    assert.deepEqual([merged.name, merged.start], ['Offline name', 900]);
    assert.ok(names(shown).includes('Made on one') && names(shown).includes('Made on two'));
    assert.ok(!shown.items.some((i) => i.id === z.id) && shown.items.some((i) => i.id === y.id));
    const routine = shown.rts.find((r) => r.id === routineId);
    assert.deepEqual([routine.n, routine.on], ['New routine name', true]);
    assert.ok(shown.parked.includes('Thought on one') && shown.parked.includes('Thought on two'));
  });

  await t.test('a restart with changes waiting loses nothing, deletions included', async () => {
    one.offline = true;
    one.add(3, 'Waiting');
    one.remove(2);
    await one.save();
    await one.stop();
    await one.start();
    let status = await one.ok('GET', '/api/status');
    assert.ok(status.pending >= 2);
    assert.equal(status.user.email, 'a@example.test');
    // The server still knows what this page holds, so a deletion after the restart counts
    one.remove(1);
    await one.save();
    one.offline = false;
    const shown = await settle(one, two);
    assert.ok(names(shown).includes('Waiting'));
    assert.ok(!names(shown).includes('Made on one') && !names(shown).includes('Made on two'));
  });

  const three = await device(fixture('empty', 'three'));

  await t.test('another user sees nothing of the first', async () => {
    three.add(10, 'Only for B');
    await three.save();
    remember('b@example.test', await three.signIn('sign-up', 'b@example.test'));
    await three.adopt();
    const shown = await three.data();
    assert.deepEqual(names(shown), ['Only for B']);
    assert.deepEqual([shown.rts, shown.rms, shown.inv, shown.parked, shown.who.n], [[], [], [], [], '']);
    assert.ok(!(await liveRows('b@example.test')).some((r) => r.data.name === 'Waiting'));
  });

  await t.test('sign out, edit, sign in again', async () => {
    assert.equal((await one.ok('POST', '/api/account/sign-out')).user, null);
    one.add(4, 'Made while signed out');
    await one.save();
    await one.sync();
    assert.ok(!(await liveRows('a@example.test')).some((r) => r.data.name === 'Made while signed out'));
    await one.signIn('sign-in', 'a@example.test');
    assert.ok(names(await settle(one, two)).includes('Made while signed out'));
  });

  await t.test('another account is refused, and replacing loads it', async () => {
    const mine = await liveRows('a@example.test');
    const theirs = await liveRows('b@example.test');
    one.offline = true;
    one.add(5, 'Never uploaded');
    await one.save();
    one.offline = false;

    const newAccount = await one.account('sign-up', 'c@example.test');
    assert.deepEqual([newAccount.status, newAccount.body.error.code], [409, 'other-account']);
    const refused = await one.account('sign-in', 'b@example.test');
    assert.deepEqual([refused.status, refused.body.error.code, refused.body.error.pending], [409, 'other-account', 1]);
    assert.equal((await one.ok('GET', '/api/status')).user, null);
    assert.ok(names(await one.data()).includes('Never uploaded'));
    assert.deepEqual(await liveRows('b@example.test'), theirs, 'nothing of A reached B');
    // The refused sign-up made no account
    assert.equal((await one.account('sign-in', 'c@example.test')).body.error.code, 'bad-credentials');

    await one.signIn('sign-in', 'b@example.test', { replace: true });
    const early = await one.call('PUT', '/api/state', { base: one.page.token, blob: one.page.blob });
    assert.deepEqual([early.status, early.body.error.code], [409, 'adopt-first']);
    await one.adopt();
    await one.save();
    await one.sync();
    assert.deepEqual(names(await one.data()), ['Only for B']);
    assert.deepEqual(await liveRows('b@example.test'), theirs);
    assert.deepEqual(await liveRows('a@example.test'), mine, 'A keeps what was uploaded');
  });

  await t.test('deleting the account keeps the data on the device', async () => {
    const before = await three.data();
    const answer = await three.ok('DELETE', '/api/account');
    assert.deepEqual([answer.user, answer.owner], [null, null]);
    assert.deepEqual(await three.data(), before);
    assert.deepEqual(await db.admin('select 1 from records where user_id = $1', [ids.get('b@example.test')]), []);
    // And it can go to a new account
    remember('b@example.test', await three.signIn('sign-up', 'b@example.test'));
    assert.ok((await liveRows('b@example.test')).some((r) => r.data.name === 'Only for B'));
    assert.ok((await liveRows('a@example.test')).some((r) => r.data.name === 'Waiting'));
  });

  // Device 1 still holds the data of the account that device 3 deleted
  await t.test('data of an account deleted elsewhere can move to a new one', async () => {
    const before = await one.data();
    assert.ok(names(before).length > 0);
    assert.equal((await one.account('sign-up', 'd@example.test')).body.error.code, 'other-account');
    remember('d@example.test', await one.signIn('sign-up', 'd@example.test', { keep: true }));
    await one.sync();
    assert.deepEqual(await one.data(), before);
    assert.deepEqual((await liveRows('d@example.test')).filter((r) => r.collection === 'item').map((r) => r.data.name).sort(), names(before));
  });
});

test('five thousand tasks reach a second device whole', async (t) => {
  const heavy = fixture('heavy', 'heavy');
  const from = await device(heavy);
  const to = await device(fixture('empty', 'empty'));
  const started = performance.now();
  await from.save();
  await from.signIn('sign-up', 'heavy@example.test');
  const uploaded = performance.now();
  await to.save();
  await to.signIn('sign-in', 'heavy@example.test');
  await to.adopt();
  t.diagnostic(`up ${Math.round(uploaded - started)} ms, down ${Math.round(performance.now() - uploaded)} ms`);
  for (const d of [from, to]) {
    const status = await d.ok('GET', '/api/status');
    assert.deepEqual([status.pending, status.problems, status.error], [0, [], null]);
  }
  const shown = await to.data();
  assert.equal(shown.items.length, heavy.items.length);
  assert.deepEqual(shown, await from.data());
  assert.equal((await to.save()).stale, false);
});
