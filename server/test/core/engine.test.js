import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEngine } from '../../src/core/engine.js';
import { createMemoryStore } from '../helpers/memory-store.js';
import { createFakeCloud } from '../helpers/fake-cloud.js';

const DAY = 20816;
const USER = { id: 'u1', email: 'u1@example.test' };
const OTHER = { id: 'u2', email: 'u2@example.test' };
const newProject = uid => ({ uid, n: 'My first project', c: '', b: 20, h: 0, r: 0, bl: 0 });
const fresh = (extra = {}) => ({
  v: 1, items: [], prj: [], rts: [], rms: [], inv: [], parked: [], days: {}, rday: DAY, clr: true,
  who: { n: '', e: '' }, cfg: { goal: 240, pomo: 25, brk: 5, rem: 1, pad: false, quiet: true, clock: 'auto' }, ...extra,
});
const item = (id, extra = {}) => ({ id, name: `Item ${id}`, proj: -1, kind: 'Design', d: DAY, start: 600, dur: 45, act: null, rep: 0, rem: 1, note: '', sub: [], ...extra });
const routine = (id, extra = {}) => ({ id, n: id, at: 540, days: [1, 1, 1, 1, 1, 1, 1], steps: [{ t: 'a', m: 1 }], rem: 0, h: Array(800).fill(null), on: false, ...extra });

// The page's own rollover
function roll(blob, day) {
  const n = day - blob.rday, was = blob.rday;
  if (n <= 0) return;
  blob.rts = blob.rts.map(q => {
    const h = q.h.concat(q.on ? 1 : q.days[was % 7] ? 0 : null);
    for (let i = 1; i < Math.min(n, 800); i++) h.push(q.days[(was + i) % 7] ? 0 : null);
    return { ...q, h: h.slice(-800), on: false };
  });
  blob.rms = blob.rms.filter(q => q.rep || q.d >= day).map(q => (q.dn ? { ...q, dn: false } : q));
  blob.rday = day;
}

// A device: its page (blob and token), its engine and its link to the cloud
async function device(server, blob = fresh(), user = USER) {
  const store = createMemoryStore();
  const cloud = server.device(user);
  let clock = Date.parse('2026-12-25T09:00:00Z');
  const d = {
    store, cloud, blob: structuredClone(blob), token: null,
    engine: createEngine({ store, cloud, now: () => clock++ }),
    at(time) { clock = time; },
    async put() {
      const result = await d.engine.putState({ base: d.token, blob: d.blob });
      d.token = result.base;
      return result;
    },
    async offer() { return d.engine.getState(d.blob.rday); },
    async take(offer) {
      if (!offer.base) return;
      // Local-only things stay with the page
      d.blob = { ...d.blob, ...structuredClone(offer.blob) };
      d.token = offer.base;
      await d.engine.heldState(offer.base);
    },
    async adopt() { await d.take(await d.offer()); },
    async sync() {
      const status = await d.engine.sync();
      return status;
    },
    // Send what the page has, sync, and take what came back
    async refresh() { await d.put(); await d.sync(); await d.adopt(); },
    edit(id, extra) { d.blob.items = d.blob.items.map(x => (x.id === id ? { ...x, ...extra } : x)); },
    remove(id) { d.blob.items = d.blob.items.filter(x => x.id !== id); },
    names: () => d.blob.items.map(x => x.name).sort(),
  };
  await d.engine.start();
  return d;
}

// Two devices of one account that both hold `blob`
async function pair(blob) {
  const server = createFakeCloud();
  const a = await device(server, blob);
  await a.put();
  await a.engine.link(USER);
  await a.adopt();
  const b = await device(server, fresh({ prj: [newProject('b-default')] }));
  await b.put();
  await b.engine.link(USER);
  await b.adopt();
  return { server, a, b };
}

const cloudRows = (server, id = USER.id) => [...server.account(id).rows.values()];
const liveRow = (server, key) => cloudRows(server).find(r => `${r.collection}/${r.id}` === key && !r.deleted);

test('a new store has nothing to offer', async () => {
  const a = await device(createFakeCloud());
  assert.deepEqual(await a.engine.getState(DAY), { base: null, blob: null });
});

test('a second device gets the data, and the empty project does not join', async () => {
  const { a, b } = await pair(fresh({ prj: [{ ...newProject('p1'), n: 'Real' }], items: [item(1, { proj: 0 })] }));
  assert.deepEqual(b.blob.prj.map(p => p.n), ['Real']);
  assert.deepEqual(b.names(), ['Item 1']);
  assert.equal((await b.put()).stale, false);
  await b.sync();
  await a.sync();
  assert.equal(a.engine.status().stale, false);
});

for (const linkFirst of [false, true]) test(`an unadopted empty project is not added by sending it again (${linkFirst ? 'put after' : 'put before'} linking)`, async () => {
  const server = createFakeCloud();
  const a = await device(server, fresh({ prj: [{ ...newProject('p1'), n: 'Real' }] }));
  await a.put();
  await a.engine.link(USER);
  const b = await device(server, fresh({ prj: [newProject('b-default')] }));
  if (!linkFirst) await b.put();
  await b.engine.link(USER);
  assert.equal((await b.put()).stale, true);
  await b.put();
  await b.sync();
  assert.equal(liveRow(server, 'project/b-default'), undefined);
});

test('an old blob sent after remote changes neither undoes nor deletes them', async () => {
  const { a, b } = await pair(fresh({ items: [item(1), item(2), item(3)] }));
  a.edit(1, { name: 'Renamed' });
  a.remove(2);
  a.blob.items.push(item(4));
  await a.put();
  await a.sync();
  await b.sync();
  assert.equal((await b.put()).stale, true); // b still shows the old blob
  b.edit(1, { start: 700 }); // and edits another field of the same item
  await b.put();
  await b.sync();
  await b.adopt();
  assert.deepEqual(b.names(), ['Item 3', 'Item 4', 'Renamed']);
  assert.equal(b.blob.items.find(x => x.id === 1).start, 700);
});

test('a tick survives a device that slept a week, in either order', async () => {
  for (const sleeperFirst of [false, true]) {
    const { a, b } = await pair(fresh({ rts: [routine('r1')] }));
    a.blob.rts[0].on = true;
    await a.put();
    roll(b.blob, DAY + 7); // guesses that day and six more were missed
    const order = sleeperFirst ? [b, a, b, a] : [a, b, a, b];
    for (const d of order) { await d.put(); await d.sync(); }
    for (const d of [a, b]) {
      roll(d.blob, DAY + 7);
      await d.refresh();
      assert.equal(d.blob.rts[0].h[800 - 7], 1, `sleeper first: ${sleeperFirst}`);
      assert.equal(d.blob.rts[0].h[800 - 6], 0);
    }
  }
});

test('a tick from a device on a later day survives a page that could not see it yet', async () => {
  const { a, b } = await pair(fresh({ rts: [routine('r1')], rms: [{ id: 'm1', n: 'Water', at: 1, d: DAY, rep: 1, on: true, dn: false, sn: null }] }));
  roll(a.blob, DAY + 1);
  a.blob.rts[0].on = true;
  a.blob.rms[0].dn = true;
  await a.put();
  await a.sync();
  await b.sync();
  await b.adopt(); // b is still on the day before
  roll(b.blob, DAY + 1);
  await b.put(); // guesses a miss for nothing it has seen
  roll(b.blob, DAY + 2);
  await b.refresh();
  assert.equal(b.blob.rts[0].h[799], 1);
  await a.sync();
  roll(a.blob, DAY + 2);
  await a.refresh();
  assert.equal(a.blob.rts[0].h[799], 1);
});

for (const deleterFirst of [true, false]) {
  test(`delete then later edit keeps the item (deleter syncs ${deleterFirst ? 'first' : 'last'})`, async () => {
    const { a, b } = await pair(fresh({ items: [item(1)] }));
    a.at(Date.parse('2026-12-26T00:00:00Z'));
    a.remove(1);
    await a.put();
    b.at(Date.parse('2026-12-27T00:00:00Z'));
    b.edit(1, { name: 'Edited' });
    await b.put();
    for (const d of deleterFirst ? [a, b, a] : [b, a, b]) await d.sync();
    for (const d of [a, b]) { await d.sync(); await d.adopt(); assert.deepEqual(d.names(), ['Edited']); }
  });

  test(`edit then later delete removes the item (deleter syncs ${deleterFirst ? 'first' : 'last'})`, async () => {
    const { a, b } = await pair(fresh({ items: [item(1)] }));
    b.at(Date.parse('2026-12-26T00:00:00Z'));
    b.edit(1, { name: 'Edited' });
    await b.put();
    a.at(Date.parse('2026-12-27T00:00:00Z'));
    a.remove(1);
    await a.put();
    for (const d of deleterFirst ? [a, b, a] : [b, a, b]) await d.sync();
    for (const d of [a, b]) { await d.sync(); await d.adopt(); assert.deepEqual(d.names(), []); }
  });
}

test('undoing a delete brings the item back everywhere', async () => {
  const { a, b } = await pair(fresh({ items: [item(1)] }));
  const before = structuredClone(a.blob.items);
  a.remove(1);
  await a.put();
  await a.sync();
  await b.sync();
  a.blob.items = before;
  await a.put();
  await a.sync();
  await b.sync();
  await b.adopt();
  assert.deepEqual(b.names(), ['Item 1']);
});

test('a deleted routine keeps its history for an undo or a later edit', async () => {
  const h = Array(800).fill(null);
  h[799] = 1;
  const { a, b } = await pair(fresh({ rts: [routine('r1', { h })] }));
  a.at(Date.parse('2026-12-26T00:00:00Z'));
  a.blob.rts = [];
  await a.put();
  await a.sync();
  b.at(Date.parse('2026-12-27T00:00:00Z'));
  b.blob.rts[0] = { ...b.blob.rts[0], n: 'Renamed' };
  await b.put();
  await b.sync();
  await a.sync();
  await a.adopt();
  assert.deepEqual([a.blob.rts[0].n, a.blob.rts[0].h[799]], ['Renamed', 1]);
});

test('an item added to a project deleted elsewhere is kept, without a project', async () => {
  const { a, b } = await pair(fresh({ prj: [{ ...newProject('p1'), n: 'Site' }] }));
  a.blob.prj = [];
  await a.put();
  b.blob.items.push(item(9, { proj: 0 }));
  await b.put();
  for (const d of [a, b, a]) await d.sync();
  for (const d of [a, b]) {
    await d.adopt();
    assert.deepEqual(d.blob.prj, []);
    assert.deepEqual(d.blob.items.map(x => [x.id, x.proj]), [[9, -1]]);
  }
});

test('an unknown base never deletes', async () => {
  const { a, server } = await pair(fresh({ items: [item(1), item(2)] }));
  a.token = 'from-another-life';
  a.blob.items = [item(3)];
  assert.equal((await a.put()).stale, true);
  await a.sync();
  assert.ok(liveRow(server, 'item/1') && liveRow(server, 'item/2') && liveRow(server, 'item/3'));
});

test('a page that lost its data deletes nothing and keeps the settings', async () => {
  const items = Array.from({ length: 30 }, (_, i) => item(i + 1));
  const prj = [{ ...newProject('p1'), n: 'Real' }];
  const { a, server } = await pair(fresh({ items, prj, who: { n: 'Sam', e: '' }, cfg: { goal: 300 } }));
  a.blob = fresh({ prj: [newProject('lost')] });
  assert.equal((await a.put()).stale, true);
  await a.sync();
  assert.equal(cloudRows(server).filter(r => r.collection === 'item' && !r.deleted).length, 30);
  assert.equal(liveRow(server, 'project/lost'), undefined);
  assert.equal(liveRow(server, 'settings/main').data.goal, 300);
  assert.equal(liveRow(server, 'profile/me').data.n, 'Sam');
  await a.adopt();
  assert.equal(a.blob.items.length, 30);
});

test('a page that forgot its token does not add its empty project', async () => {
  const server = createFakeCloud();
  const a = await device(server, fresh({ prj: [{ ...newProject('p1'), n: 'Real' }] }));
  await a.put();
  const b = await device(server, fresh({ prj: [newProject('b-default')] }));
  await a.engine.link(USER);
  await b.engine.link(USER);
  await b.put();
  b.token = null;
  await b.put();
  await b.sync();
  assert.equal(liveRow(server, 'project/b-default'), undefined);
});

test('25 deletions, or less than half, are taken at their word', async () => {
  for (const [total, drop] of [[25, 25], [80, 30]]) {
    const a = await device(createFakeCloud(), fresh({ items: Array.from({ length: total }, (_, i) => item(i + 1)) }));
    await a.put();
    a.blob.items = a.blob.items.slice(drop);
    assert.equal((await a.put()).stale, false);
    assert.equal((await a.offer()).blob.items.length, total - drop);
  }
});

test('another account is refused, and replacing needs the page to adopt first', async () => {
  const { a, server } = await pair(fresh({ items: [item(1)] }));
  a.cloud.signOut();
  await a.engine.unlink();
  a.blob.items.push(item(2));
  a.blob.who = { n: 'Sam', e: '' };
  a.blob.cfg = { ...a.blob.cfg, goal: 300 };
  await a.put();
  await a.cloud.signIn(OTHER.email);
  const other = { id: 'u2', email: OTHER.email };
  await assert.rejects(a.engine.link(other), { code: 'other-account', pending: 3 });
  await a.sync();
  assert.equal(cloudRows(server, 'u2').length, 0, 'nothing may reach the other account');

  const early = await a.offer();
  await a.engine.link(other, { replace: true });
  await assert.rejects(a.put(), { code: 'adopt-first' });
  await assert.rejects(a.engine.heldState(early.base), { code: 'unknown-base' });
  await a.adopt();
  assert.deepEqual(a.names(), []);
  assert.deepEqual([a.blob.who.n, a.blob.cfg.goal], ['', 240], 'the first account\u2019s name and settings leave the page');
  await a.put();
  await a.sync();
  assert.equal(cloudRows(server, 'u2').filter(r => !r.deleted).length, 0, 'nothing of the first account follows');
  assert.ok(liveRow(server, 'item/1'), 'the first account keeps its data');
});

test('a reset project is filled again from the device', async () => {
  const { a, server } = await pair(fresh({ items: [item(1), item(2)] }));
  a.remove(2);
  await a.put();
  await a.sync();
  server.reset(USER.id);
  await a.sync();
  assert.ok(liveRow(server, 'item/1'));
  await a.adopt();
  assert.deepEqual(a.names(), ['Item 1']);
  assert.equal(a.engine.status().pending, 0);
});

test('after forgetting a deleted account, old deletions do not reach the next one', async () => {
  const { a, b } = await pair(fresh({ items: [item(1)] }));
  b.remove(1);
  await b.put(); // never synced
  await b.engine.unlink({ forget: true });
  await b.engine.link(USER);
  await a.sync();
  assert.ok((await a.offer()).blob.items.length === 1);
});

test('an edit made while a push is in flight is not lost', async () => {
  const { a, b, server } = await pair(fresh({ items: [item(1)] }));
  a.edit(1, { name: 'First' });
  await a.put();
  a.cloud.beforePush = async () => {
    a.cloud.beforePush = null;
    a.edit(1, { name: 'Second' });
    await a.put();
  };
  await a.sync();
  assert.equal(a.engine.status().pending, 1);
  await a.sync();
  assert.equal(liveRow(server, 'item/1').data.name, 'Second');
  await b.sync();
  await b.adopt();
  assert.deepEqual(b.names(), ['Second']);
});

test('a conflict is merged and sent again in the same run', async () => {
  const { a, b, server } = await pair(fresh({ items: [item(1)] }));
  a.edit(1, { name: 'From a' });
  await a.put();
  b.edit(1, { start: 900 });
  await b.put();
  a.cloud.beforePush = async () => { a.cloud.beforePush = null; await b.sync(); };
  await a.sync();
  const row = liveRow(server, 'item/1');
  assert.deepEqual([row.data.name, row.data.start], ['From a', 900]);
  assert.equal(a.engine.status().pending, 0);
});

test('our own rows are not downloaded again', async () => {
  const { a } = await pair(fresh({ items: [item(1)] }));
  a.edit(1, { name: 'x' });
  await a.put();
  await a.sync();
  const pulled = [];
  const pull = a.cloud.pull;
  a.cloud.pull = async after => { const page = await pull(after); pulled.push(...page.rows); return page; };
  await a.sync();
  assert.deepEqual(pulled, []);
});

test('a pull in several pages is applied whole', async () => {
  const server = createFakeCloud({ pageSize: 3 });
  const a = await device(server, fresh({ items: Array.from({ length: 10 }, (_, i) => item(i + 1)) }));
  await a.put();
  await a.engine.link(USER);
  const b = await device(server);
  await b.engine.link(USER);
  await b.adopt();
  assert.equal(b.blob.items.length, 10);
});

test('a refused record is reported and not sent again until it changes', async () => {
  const { a, server } = await pair(fresh({ items: [item(1)] }));
  server.reject = change => (change.data.name === 'Too big' ? 'This is too big to sync.' : null);
  a.edit(1, { name: 'Too big' });
  a.blob.items.push(item(2));
  await a.put();
  await a.sync();
  assert.deepEqual(a.engine.status().problems, [{ key: 'item/1', problem: 'This is too big to sync.' }]);
  assert.ok(liveRow(server, 'item/2'));
  const sent = a.cloud.pushed;
  await a.sync();
  assert.equal(a.cloud.pushed, sent);
  a.edit(1, { name: 'Fine' });
  await a.put();
  await a.sync();
  assert.equal(liveRow(server, 'item/1').data.name, 'Fine');
  assert.deepEqual(a.engine.status().problems, []);
});

test('offline is reported, nothing is lost, and the next run catches up', async () => {
  const { a, server } = await pair(fresh({ items: [item(1)] }));
  a.cloud.offline = true;
  a.edit(1, { name: 'Offline edit' });
  await a.put();
  const status = await a.sync();
  assert.deepEqual([status.error, status.pending, status.syncing], ['offline', 1, false]);
  a.cloud.offline = false;
  assert.equal((await a.sync()).error, null);
  assert.equal(liveRow(server, 'item/1').data.name, 'Offline edit');
});

test('a call during a run makes it run once more', async () => {
  const { a, server } = await pair(fresh({ items: [item(1)] }));
  a.edit(1, { name: 'First' });
  await a.put();
  let during;
  a.cloud.beforePush = async () => {
    a.cloud.beforePush = null;
    a.blob.items.push(item(2));
    await a.put();
    during = a.sync();
  };
  await a.sync();
  await during;
  assert.ok(liveRow(server, 'item/2'));
});

test('a failed write leaves memory unchanged', async () => {
  const a = await device(createFakeCloud(), fresh({ items: [item(1)] }));
  await a.put();
  const before = [a.engine.status(), await a.offer()];
  a.store.fail = true;
  a.edit(1, { name: 'Not saved' });
  await assert.rejects(a.put(), { code: 'disk-full' });
  a.store.fail = false;
  assert.deepEqual(a.engine.status(), before[0]);
  assert.deepEqual((await a.offer()).blob, before[1].blob);
  await a.put();
  assert.equal((await a.offer()).blob.items[0].name, 'Not saved');
});

test('a restart keeps what the page holds', async () => {
  const { a, server } = await pair(fresh({ items: [item(1), item(2)] }));
  a.engine = createEngine({ store: a.store, cloud: a.cloud });
  await a.engine.start();
  a.remove(2);
  assert.equal((await a.put()).stale, false);
  await a.sync();
  assert.equal(liveRow(server, 'item/2'), undefined);
});

// Random use of two or three devices. The seed makes a failure repeatable.
function random(seed) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = n => Math.floor(next() * n);
  return { next, int, pick: list => list[int(list.length)] };
}

async function play(seed) {
  const R = random(seed);
  const server = createFakeCloud({ pageSize: 1 + R.int(30) });
  const devices = [];
  for (let i = 0; i < 2 + R.int(2); i++) devices.push(await device(server, fresh({ prj: [newProject(`default${i}`)] })));
  const linked = new Set();
  const added = new Set();  // keys of records somebody made
  const gone = new Set();   // keys somebody deleted
  const ticks = new Set();  // "routine day" somebody ticked
  const unticked = new Set();
  const deleted = new Set(); // routines somebody deleted
  let day = DAY, now = Date.parse('2026-12-25T09:00:00Z'), id = 1;
  const make = key => { added.add(key); return key.split('/')[1]; };

  const link = async d => {
    if (linked.has(d) || d.cloud.offline) return;
    linked.add(d);
    await d.put();
    await d.engine.link(USER);
  };

  const edits = [
    d => { const i = id++; make(`item/${i}`); d.blob.items.push(item(i, { proj: R.int(d.blob.prj.length + 1) - 1, d: day })); },
    d => { const x = R.pick(d.blob.items); if (x) d.edit(x.id, { name: `Name ${id++}` }); },
    d => { const x = R.pick(d.blob.items); if (x) d.edit(x.id, { start: 360 + R.int(900), dur: 5 + R.int(90) }); },
    d => { const x = R.pick(d.blob.items); if (x) { d.remove(x.id); gone.add(`item/${x.id}`); } },
    d => { const rid = make(`routine/r${id++}`); d.blob.rts.push(routine(rid, { at: R.int(1440), days: Array.from({ length: 7 }, () => R.int(2)) })); },
    d => {
      const q = R.pick(d.blob.rts);
      if (!q) return;
      q.on = !q.on;
      (q.on ? ticks : unticked).add(`${q.id} ${d.blob.rday}`);
    },
    d => {
      const rid = `m${id++}`, rep = R.int(2);
      if (rep) make(`reminder/${rid}`); // the page may drop a one-off before it is ever saved
      d.blob.rms.push({ id: rid, n: 'r', at: R.int(1440), d: day + R.int(3), rep, on: true, dn: false, sn: null });
    },
    d => { const r = R.pick(d.blob.rms); if (r) r.dn = !r.dn; },
    d => { const uid = make(`project/p${id++}`); d.blob.prj.push({ uid, n: uid, c: '', b: 1, h: 0, r: 0, bl: 0 }); },
    d => {
      const i = R.int(d.blob.prj.length);
      const [p] = d.blob.prj.splice(i, 1);
      if (!p) return;
      gone.add(`project/${p.uid}`);
      d.blob.items = d.blob.items.map(x => ({ ...x, proj: x.proj === i ? -1 : x.proj > i ? x.proj - 1 : x.proj }));
    },
    d => { d.blob.parked.push(`Thought ${id++}`); },
    d => { const n = id++; make(`invoice/${n}`); d.blob.inv.unshift({ id: n, c: 'x', n: `No. ${n}`, a: 1, st: 'Draft', dt: '' }); },
    d => {
      if (R.next() > 0.2) return;
      const [q] = d.blob.rts.splice(R.int(d.blob.rts.length), 1);
      if (!q) return;
      gone.add(`routine/${q.id}`);
      deleted.add(q.id);
    },
    d => { d.blob.days[`2026-12-${20 + R.int(9)}`] = { mood: R.int(5), line: 'ok' }; },
    d => { d.blob.cfg.goal = 30 + 15 * R.int(30); },
  ];

  for (let step = 0; step < 60; step++) {
    const d = R.pick(devices);
    now += 1000 + R.int(100000);
    d.at(now);
    const what = R.int(20);
    if (what < 8) {
      roll(d.blob, day);
      for (let n = R.int(3); n >= 0; n--) R.pick(edits)(d);
      if (R.next() < 0.7) await d.put();
    } else if (what < 10) await d.put();
    else if (what < 13) {
      // Sometimes the page saves while the push is in flight
      if (R.next() < 0.3) {
        d.cloud.beforePush = async () => {
          d.cloud.beforePush = null;
          R.pick(edits)(d);
          await d.put();
        };
      }
      await d.sync();
      d.cloud.beforePush = null;
    } else if (what < 15) {
      await d.put();
      const offer = await d.offer();
      if (R.next() < 0.3) await d.sync(); // newer data may arrive before the page takes the offer
      if (R.next() < 0.8) await d.take(offer);
    } else if (what === 15) d.cloud.offline = !d.cloud.offline;
    else if (what === 16) day += 1 + R.int(R.next() < 0.1 ? 40 : 2);
    else if (what === 17) await link(d);
    else if (what === 18 && R.next() < 0.2) d.token = null; // the page forgot its token
    else if (what === 19) {
      // Another device pushes between this one's pull and push
      const other = R.pick(devices.filter(x => x !== d));
      d.cloud.beforePush = async () => { d.cloud.beforePush = null; await other.sync(); };
      await d.sync();
      d.cloud.beforePush = null;
    }
  }

  // Everyone comes online and syncs until quiet
  for (const d of devices) {
    d.cloud.offline = false;
    roll(d.blob, day);
    await link(d);
  }
  for (let round = 0; round < 3; round++) {
    for (const d of devices) {
      d.at(now += 1000);
      await d.refresh();
      assert.equal((await d.sync()).error, null);
    }
  }
  for (const d of devices) await d.refresh();

  const offers = [];
  for (const d of devices) {
    const status = d.engine.status();
    assert.equal(status.pending, 0, 'still waiting to upload');
    offers.push((await d.offer()).blob);
  }
  const shown = ({ items, prj, rts, rms, inv, parked, who, days, cfg }) => ({ items, prj, rts, rms, inv, parked, who, days, cfg });
  for (const d of devices) assert.deepEqual(shown(d.blob), offers[0]);
  for (const offer of offers) assert.deepEqual(offer, offers[0]);

  const rows = new Map(cloudRows(server).map(r => [`${r.collection}/${r.id}`, r]));
  for (const key of added) if (!gone.has(key)) assert.ok(rows.get(key) && !rows.get(key).deleted, `${key} disappeared`);
  for (const tick of ticks) {
    const [rid, at] = tick.split(' ');
    if (unticked.has(tick) || deleted.has(rid)) continue;
    const date = new Date((at - 4) * 864e5).toISOString().slice(0, 10);
    assert.equal(rows.get(`routine_month/${rid}.${date.slice(0, 7)}`)?.data[date.slice(8)], 1, `tick ${rid} ${date} disappeared`);
  }
}

test('random use on several devices ends the same everywhere and loses nothing', async () => {
  for (let seed = 1; seed <= 400; seed++) {
    try {
      await play(seed);
    } catch (e) {
      throw new Error(`seed ${seed}: ${e.message}`, { cause: e });
    }
  }
});

test('the heavy data set is quick to save', async t => {
  const blob = JSON.parse(readFileSync(new URL('../fixtures/heavy.json', import.meta.url), 'utf8'));
  blob.prj = blob.prj.map((p, i) => ({ ...p, uid: `uid${i}` }));
  const a = await device(createFakeCloud(), blob);
  const time = async work => { const from = performance.now(); const result = await work(); return [Math.round(performance.now() - from), result]; };
  const [first] = await time(() => a.put());
  const [second, result] = await time(() => a.put());
  const [offer] = await time(() => a.offer());
  const [status] = await time(async () => a.engine.status());
  t.diagnostic(`first put ${first} ms, unchanged put ${second} ms, getState ${offer} ms, status ${status} ms`);
  assert.equal(result.stale, false);
  assert.ok(first < 2000 && second < 1000);
});
