// Turns the page's saved blob into records, and records back into a blob.
// A record is { collection, id, data }, kept in a Map under `collection/id`.

import { DEFAULTS } from './merge.js';

const HN = 800; // days of routine history the page keeps

// Day numbers are the page's own: unix days + 4
const dateOf = day => new Date((day - 4) * 864e5).toISOString().slice(0, 10);
const dayOf = date => Date.parse(date) / 864e5 + 4;

// A copy without undefined values, so a record never shares an object with the page
const copy = x => JSON.parse(JSON.stringify(x));
const without = (o, ...keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const ofKind = (records, collection) => [...records.values()].filter(r => r.collection === collection);
// Not Map.groupBy: older phones do not have it
function monthsByRoutine(records) {
  const groups = new Map();
  for (const m of ofKind(records, 'routine_month')) groups.set(m.data.r, [...(groups.get(m.data.r) ?? []), m]);
  return groups;
}
// The page drops a one-off reminder by itself once its day has passed
const expired = (r, rday) => !r.rep && r.d < rday;

// A short, stable name for a parked thought, which has no id of its own (cyrb53)
function hash(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export function checkBlob(blob) {
  const ok = blob && blob.v === 1 && blob.clr !== false && Number.isInteger(blob.rday)
    && ['items', 'prj', 'rts', 'rms', 'inv', 'parked'].every(k => Array.isArray(blob[k]))
    && blob.days && typeof blob.days === 'object' && !Array.isArray(blob.days)
    && blob.prj.every(p => typeof p?.uid === 'string' && p.uid);
  if (!ok) throw Object.assign(new Error('This is not data the app can save.'), { code: 'bad-state' });
}

// `held` is what the page held before this blob. It fills in what a blob cannot say.
export function toRecords(blob, held) {
  const records = new Map();
  const { rday } = blob;

  // Two things in one blob can share an id. Each still gets its own record (`5`, `5#2`),
  // and the keys the page already holds are used first so they stay with the same thing.
  const twins = new Map();
  for (const key of [...held.keys()].sort()) {
    const plain = key.replace(/#\d+$/, '');
    if (!twins.has(plain)) twins.set(plain, []);
    twins.get(plain).push(key);
  }
  const claim = (collection, natural) => {
    const plain = `${collection}/${natural}`;
    let key = twins.get(plain)?.find(k => !records.has(k));
    for (let n = 1; !key; n++) {
      const next = n === 1 ? plain : `${plain}#${n}`;
      if (!records.has(next)) key = next;
    }
    return key;
  };
  const put = (collection, key, data) => records.set(key, { collection, id: key.slice(collection.length + 1), data: copy(data) });
  const add = (collection, natural, data) => put(collection, claim(collection, natural), data);

  // Order numbers: keep the one a thing had, or go after the last
  const numbering = collection => {
    let top = ofKind(held, collection).reduce((a, r) => Math.max(a, r.data.o ?? -1), -1);
    return key => held.get(key)?.data.o ?? ++top;
  };

  const projectOrder = numbering('project');
  for (const p of blob.prj) {
    const key = claim('project', p.uid);
    put('project', key, { ...without(p, 'uid'), o: projectOrder(key) });
  }

  for (const x of blob.items) {
    const key = claim('item', x.id);
    let project = blob.prj[x.proj]?.uid ?? null;
    // "No project" for an item whose project the page never saw is not a change
    const before = held.get(key)?.data.project;
    if (project === null && before && !held.has(`project/${before}`)) project = before;
    put('item', key, { ...without(x, 'sz', 'ak', 'proj'), project });
  }

  const months = monthsByRoutine(held);
  for (const routine of blob.rts) {
    const key = claim('routine', routine.id);
    const rid = key.slice('routine/'.length);
    put('routine', key, without(routine, 'h', 'on'));

    const next = new Map(); // yyyy-mm -> data
    const month = ym => next.get(ym) ?? next.set(ym, { r: rid }).get(ym);
    const set = (day, value) => { const d = dateOf(day); month(d.slice(0, 7))[d.slice(8)] = value; };

    // The blob only covers [rday - HN, rday]. Other days stay as they were.
    for (const old of months.get(rid) ?? []) {
      const ym = old.id.slice(-7), data = month(ym);
      for (const [dd, value] of Object.entries(without(old.data, 'r'))) {
        const day = dayOf(`${ym}-${dd}`);
        if (day < rday - HN || day > rday) data[dd] = value;
      }
    }
    const h = (routine.h ?? []).slice(-HN);
    h.forEach((v, i) => { if (v === 0 || v === 1) set(rday - h.length + i, v); });

    // `on` only says "done". Not done keeps a miss that was marked, and clears a tick.
    const today = dateOf(rday);
    const was = held.get(`routine_month/${rid}.${today.slice(0, 7)}`)?.data[today.slice(8)];
    if (routine.on) set(rday, 1);
    else if (was === 0) set(rday, 0);

    for (const [ym, data] of next) add('routine_month', `${rid}.${ym}`, data);
  }

  for (const r of blob.rms) {
    const key = claim('reminder', r.id);
    const before = held.get(key)?.data.doneDay;
    put('reminder', key, {
      ...without(r, 'dn', 'sn'),
      sn: r.sn ?? undefined,
      doneDay: r.dn ? rday : before === rday ? undefined : before,
    });
  }

  for (const x of blob.inv) add('invoice', x.id, x);

  const thoughtOrder = numbering('thought');
  for (const t of blob.parked) {
    const key = claim('thought', hash(t));
    put('thought', key, { t, o: thoughtOrder(key) });
  }

  for (const [date, review] of Object.entries(blob.days)) add('day', date, review);
  if (blob.who) add('profile', 'me', blob.who);
  if (blob.cfg) add('settings', 'main', Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, blob.cfg[k]])));
  return records;
}

// What a page showing day `rday` can actually see. History outside its window, and ticks from
// a device that is already on a later day, must not count as something this page holds.
export function visible(records, rday) {
  const seen = (ym, dd) => { const day = dayOf(`${ym}-${dd}`); return day >= rday - HN && day <= rday; };
  return new Map([...records].map(([key, r]) => {
    let { data } = r;
    if (r.collection === 'routine_month') {
      data = Object.fromEntries(Object.entries(data).filter(([k]) => k === 'r' || seen(r.id.slice(-7), k)));
    } else if (r.collection === 'reminder' && data.doneDay > rday) {
      data = without(data, 'doneDay');
    }
    return [key, { ...r, data }];
  }));
}

// The keys the page really deleted. A routine's months are never among them: they stay hidden
// while the routine is gone, so bringing it back (undo, or an edit elsewhere) keeps its history.
export function missing(held, records, rday) {
  return [...held].filter(([key, r]) => !records.has(key) && r.collection !== 'routine_month'
    && !(r.collection === 'reminder' && expired(r.data, rday))).map(([key]) => key);
}

// `records` holds live records only
export function toBlob(records, rday) {
  const sorted = (collection, compare) => ofKind(records, collection).sort(compare);
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  // Numbers in order, then any ids that are not numbers
  const number = r => (Number.isFinite(Number(r.data.id)) ? Number(r.data.id) : Infinity);
  const byNumber = (a, b) => (number(a) === number(b) ? byText(a.id, b.id) : number(a) < number(b) ? -1 : 1);
  const byOrder = (a, b) => (a.data.o ?? 0) - (b.data.o ?? 0) || byText(a.id, b.id);

  const projects = sorted('project', byOrder);
  const index = new Map(projects.map((p, i) => [p.id, i]));

  const months = monthsByRoutine(records);
  const routines = sorted('routine', (a, b) => a.data.at - b.data.at || byText(a.id, b.id)).map(({ id, data }) => {
    const h = Array(HN).fill(null);
    let on = false;
    for (const m of months.get(id) ?? []) {
      for (const [dd, value] of Object.entries(without(m.data, 'r'))) {
        const day = dayOf(`${m.id.slice(-7)}-${dd}`), i = day - (rday - HN);
        if (day === rday) on = value === 1;
        else if (i >= 0 && i < HN) h[i] = value;
      }
    }
    return { ...data, h, on };
  });

  const blob = {
    items: sorted('item', byNumber).map(({ data }) => ({
      sub: [], note: '', rep: 0, rem: 1, act: null,
      ...without(data, 'project'),
      proj: index.get(data.project) ?? -1,
    })),
    prj: projects.map(p => ({ ...without(p.data, 'o'), uid: p.id })),
    rts: routines,
    rms: sorted('reminder', byNumber).filter(r => !expired(r.data, rday))
      .map(({ data }) => ({ ...without(data, 'doneDay'), sn: data.sn ?? null, dn: data.doneDay === rday })),
    inv: sorted('invoice', (a, b) => byNumber(b, a)).map(r => r.data),
    parked: sorted('thought', byOrder).map(r => r.data.t),
    days: Object.fromEntries(sorted('day', (a, b) => byText(a.id, b.id)).map(r => [r.id, r.data])),
  };
  const who = records.get('profile/me'), cfg = records.get('settings/main');
  if (who) blob.who = who.data;
  if (cfg) blob.cfg = cfg.data;
  return blob;
}
