import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkBlob, toRecords, missing, toBlob } from '../../src/core/shape.js';
import { merge, same } from '../../src/core/merge.js';

const fixture = name => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));
const withUids = blob => ({ ...blob, prj: blob.prj.map((p, i) => ({ ...p, uid: `uid${i}` })) });
const SETTINGS = ['goal', 'pomo', 'brk', 'lbrk', 'free', 'cur', 'rem', 'pad', 'quiet', 'clock'];
const sorted = list => list.map(x => JSON.stringify(x, Object.keys(flat(x)).sort())).sort();
const flat = (x, keys = {}) => {
  if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { keys[k] = v; flat(v, keys); }
  return keys;
};

// The parts of a blob the server keeps, with the page's defaults filled in
function shared(blob) {
  return {
    items: sorted(blob.items.map(({ sz, ak, ...x }) => ({
      sub: [], note: '', rep: 0, rem: 1, act: null, ...x, proj: blob.prj[x.proj] ? x.proj : -1,
    }))),
    prj: blob.prj,
    rts: sorted(blob.rts),
    rms: sorted(blob.rms.filter(r => r.rep || r.d >= blob.rday).map(r => ({ ...r, sn: r.sn ?? null, dn: !!r.dn }))),
    inv: sorted(blob.inv),
    parked: blob.parked,
    days: blob.days,
    who: blob.who,
    cfg: Object.fromEntries(SETTINGS.filter(k => k in blob.cfg).map(k => [k, blob.cfg[k]])),
  };
}

const roundTrip = blob => {
  const out = toBlob(toRecords(blob, new Map()), blob.rday);
  return { ...out, rday: blob.rday, cfg: out.cfg ?? {} };
};

for (const name of ['empty', 'typical', 'heavy', 'odd-normalized']) {
  test(`round trip: ${name}`, () => {
    const blob = withUids(fixture(name));
    checkBlob(blob);
    const records = toRecords(blob, new Map());
    assert.deepEqual(shared(roundTrip(blob)), shared(blob));
    // Sending it again changes nothing
    const unchanged = (next, held) => {
      assert.deepEqual(missing(held, next, blob.rday), []);
      for (const [key, r] of next) assert.ok(same(r.data, held.get(key)?.data), key);
    };
    unchanged(toRecords(blob, records), records);
    // Nor does sending back what was handed out. Odd data gets the page's defaults once, then settles.
    const back = held => toRecords({ ...toBlob(held, blob.rday), rday: blob.rday }, held);
    const handed = back(records);
    unchanged(handed, name === 'odd-normalized' ? handed : records);
    unchanged(back(handed), handed);
  });
}

test('the settings that follow the person travel, and the rest of cfg stays on the device', () => {
  const cfg = { goal: 300, pomo: 50, brk: 10, lbrk: 30, free: 45, cur: '$', rem: 0, pad: true, quiet: false, clock: '12' };
  const blob = { ...withUids(fixture('empty')), cfg: { ...cfg, dst: true, chime: true } };
  assert.deepEqual(toBlob(toRecords(blob, new Map()), blob.rday).cfg, cfg);
  // A device that never changed them loses to one that did
  assert.deepEqual(merge('settings', null, { lbrk: 15, free: 25, cur: '\u20ac' }, { lbrk: 30, free: 45, cur: '$' }, 2, 1), { lbrk: 30, free: 45, cur: '$' });
});

test('things that share an id or a text all survive', () => {
  const blob = withUids(fixture('odd-normalized'));
  const records = toRecords(blob, new Map());
  assert.equal([...records.values()].filter(r => r.collection === 'item').length, blob.items.length);
  assert.deepEqual(toBlob(records, blob.rday).parked, blob.parked);
});

test('checkBlob turns away anything that is not the person\u2019s own data', () => {
  const good = withUids(fixture('typical'));
  for (const bad of [null, { ...good, v: 2 }, { ...good, clr: false }, { ...good, rday: '1' },
    { ...good, items: null }, { ...good, days: [] }, fixture('typical')]) {
    assert.throws(() => checkBlob(bad), { code: 'bad-state' });
  }
});

const routine = { id: 'r1', n: 'Stretch', at: 540, days: [1, 1, 1, 1, 1, 1, 1], steps: [], rem: 0 };
const base = { v: 1, items: [], prj: [], rms: [], inv: [], parked: [], days: {}, rts: [], rday: 20816 };
const h = entries => { const a = Array(800).fill(null); for (const [ago, v] of entries) a[800 - ago] = v; return a; };
const month = records => records.get('routine_month/r1.2026-12')?.data;

test('unticking today clears a tick but keeps a marked miss', () => {
  const blob = on => ({ ...base, rts: [{ ...routine, h: h([]), on }] });
  const ticked = toRecords(blob(true), new Map());
  assert.equal(month(ticked)['25'], 1);
  assert.deepEqual(month(toRecords(blob(false), ticked)), { r: 'r1' });
  const missed = new Map([['routine_month/r1.2026-12', { collection: 'routine_month', id: 'r1.2026-12', data: { r: 'r1', 25: 0 } }]]);
  assert.equal(month(toRecords(blob(false), missed))['25'], 0);
});

test('history older than the page keeps is carried over', () => {
  const held = new Map([['routine_month/r1.2020-01', { collection: 'routine_month', id: 'r1.2020-01', data: { r: 'r1', '01': 1 } }]]);
  const records = toRecords({ ...base, rts: [{ ...routine, h: h([[1, 1]]), on: false }] }, held);
  assert.deepEqual(records.get('routine_month/r1.2020-01').data, { r: 'r1', '01': 1 });
});

test('a reminder remembers the last day it was done', () => {
  const blob = (dn, rday) => ({ ...base, rday, rms: [{ id: 'm1', n: 'Water', at: 1, d: 20000, rep: 1, on: true, dn, sn: null }] });
  const done = toRecords(blob(true, 20816), new Map());
  assert.equal(done.get('reminder/m1').data.doneDay, 20816);
  assert.equal(toRecords(blob(false, 20817), done).get('reminder/m1').data.doneDay, 20816);
  assert.equal(toRecords(blob(false, 20816), done).get('reminder/m1').data.doneDay, undefined);
});

test('a project the page never saw is not dropped from its item', () => {
  const held = new Map([['item/1', { collection: 'item', id: '1', data: { id: 1, project: 'far' } }]]);
  const blob = { ...base, items: [{ id: 1, proj: -1 }] };
  assert.equal(toRecords(blob, held).get('item/1').data.project, 'far');
  held.set('project/far', { collection: 'project', id: 'far', data: { n: 'Far' } });
  assert.equal(toRecords(blob, held).get('item/1').data.project, null);
});

test('an expired one-off reminder is not a deletion', () => {
  const rms = [{ id: 'm1', rep: 0, d: 20815 }, { id: 'm2', rep: 0, d: 20816 }, { id: 'm3', rep: 1, d: 20000 }];
  const held = toRecords({ ...base, rms }, new Map());
  assert.deepEqual(missing(held, new Map(), 20816), ['reminder/m2', 'reminder/m3']);
});

test('the months of a deleted routine are kept', () => {
  const held = toRecords({ ...base, rts: [{ ...routine, h: h([[1, 1]]), on: false }] }, new Map());
  assert.deepEqual(missing(held, new Map(), 20816), ['routine/r1']);
});

test('merge: one side, both sides, months and defaults', () => {
  const m = (collection, b, mine, theirs, a = 2, t = 1) => merge(collection, b, mine, theirs, a, t);
  assert.deepEqual(m('item', { a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 3 }), { a: 2, b: 3 });
  assert.deepEqual(m('item', { a: 1 }, { a: 2 }, { a: 3 }, 1, 2), { a: 3 });
  assert.deepEqual(m('item', { a: 1 }, { a: 2 }, { a: 3 }, 1, 1), { a: 3 });
  assert.deepEqual(m('item', { a: 1, x: 1 }, { a: 1 }, { a: 1, x: 1 }), { a: 1 });
  assert.deepEqual(m('routine_month', {}, { '01': 0 }, { '01': 1 }, 9, 1), { '01': 1 });
  assert.deepEqual(m('routine_month', { '01': 1 }, { '01': 0 }, { '01': 1 }), { '01': 0 });
  assert.deepEqual(m('settings', null, { goal: 240, pomo: 30 }, { goal: 300, pomo: 25 }), { goal: 300, pomo: 30 });
  assert.deepEqual(m('profile', null, { n: '' }, { n: 'Sam' }), { n: 'Sam' });
});
