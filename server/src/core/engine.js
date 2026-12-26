// Keeps the records, takes what the page sends, hands back blobs and syncs with the cloud.
// The meaning of a row's fields:
//   data, deleted, editedAt  the record as it is now
//   page                     what the page last held (null: it does not have it)
//   base, rev                the last copy agreed with the cloud (rev 0: never uploaded)
//   dirty, problem           still to upload, and why the cloud refused it
import { checkBlob, toRecords, missing, toBlob, visible } from './shape.js';
import { merge, same, DEFAULTS } from './merge.js';

const BATCH = 200;
const COUNTED = ['item', 'project', 'routine', 'reminder', 'invoice']; // what the mass-delete guard counts
const NEW_PROJECT = { n: 'My first project', c: '', b: 20, h: 0, r: 0, bl: 0 };
const NO_META = { held: null, next: 0, cursor: 0, owner: null, adoptFirst: false, lastSync: null };

const fail = (code, message, extra) => Object.assign(new Error(message), { code }, extra);
const blankRow = (key, collection, id) =>
  ({ key, collection, id, data: {}, deleted: true, editedAt: 0, page: null, base: null, rev: 0, dirty: false, problem: null });
const isNewProject = data => Object.entries(NEW_PROJECT).every(([k, v]) => data[k] === v);

// What a row becomes when the cloud's copy `R` arrives
function receive(row, R) {
  const L = row ?? blankRow(`${R.collection}/${R.id}`, R.collection, R.id);
  const agreed = { ...L, base: R.data, rev: R.rev };
  const theirs = { ...agreed, data: R.data, deleted: R.deleted, editedAt: R.editedAt, dirty: false, problem: null };
  if (!L.dirty || (L.deleted && R.deleted)) return theirs;
  if (L.deleted !== R.deleted) {
    // Delete against edit: the later one wins, and a tie goes to the edit
    const mine = L.editedAt > R.editedAt || (L.editedAt === R.editedAt && R.deleted);
    return mine ? agreed : theirs;
  }
  const data = merge(L.collection, L.base, L.data, R.data, L.editedAt, R.editedAt);
  if (same(data, R.data)) return theirs;
  return { ...agreed, data, editedAt: Math.max(L.editedAt, R.editedAt), problem: same(data, L.data) ? L.problem : null };
}

export function createEngine({ store, cloud, now = Date.now }) {
  let rows = new Map();
  let meta = { ...NO_META };
  let offer = null;    // the last blob handed to the page: { token, records }
  let error = null;
  let running = null;  // the sync in progress
  let again = false;
  let epoch = 0;       // goes up when the account changes, so a sync in flight drops its answers
  let queue = Promise.resolve();

  // One read-then-write at a time
  const locked = work => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };

  // Memory follows the store, never the other way round
  async function write(changes, patch) {
    const next = { ...meta, ...patch };
    await store.write({ rows: [...changes.values()], meta: next });
    for (const row of changes.values()) rows.set(row.key, row);
    meta = next;
  }

  const rewrite = change => new Map([...rows.values()].map(row => [row.key, change(row)]));
  const newToken = () => `${meta.next + 1}-${Math.random().toString(36).slice(2, 8)}`;
  const recordsOf = (list, field) => new Map(list.filter(r => field === 'page' ? r.page : !r.deleted)
    .map(r => [r.key, { collection: r.collection, id: r.id, data: r[field] }]));
  const dirtyCount = () => [...rows.values()].filter(r => r.dirty).length;
  const today = () => Math.floor((now() - new Date(now()).getTimezoneOffset() * 6e4) / 864e5) + 4;
  const differs = (page, all, rday) => !same(toBlob(page, rday), toBlob(recordsOf(all, 'data'), rday));

  const start = () => locked(async () => {
    const saved = await store.load();
    rows = new Map(saved.rows.map(r => [r.key, r]));
    meta = { ...NO_META, ...saved.meta };
  });

  const putState = ({ base, blob }) => locked(async () => {
    checkBlob(blob);
    if (meta.adoptFirst) throw fail('adopt-first', 'Load the account\u2019s data before saving.');
    const offered = offer !== null && base === offer.token;
    const known = offered || (base != null && base === meta.held);
    const held = offered ? offer.records : known ? recordsOf([...rows.values()], 'page') : new Map();
    const records = toRecords(blob, held);
    const at = now();

    let gone = missing(held, records, blob.rday);
    const live = [...rows.values()].filter(r => !r.deleted && COUNTED.includes(r.collection));
    const lost = gone.filter(k => COUNTED.includes(rows.get(k)?.collection) && !rows.get(k).deleted);
    // A page that lost this much did not mean it. Delete nothing, and trust its blanks no further.
    const wiped = lost.length > 25 && lost.length > live.length / 2;
    if (wiped) gone = [];

    const used = new Set(blob.items.map(x => blob.prj[x.proj]?.uid));
    const otherProject = key => live.some(r => r.collection === 'project' && r.key !== key);

    const changes = new Map();
    const set = row => changes.set(row.key, row);

    for (const [key, { collection, id, data }] of records) {
      const row = rows.get(key);
      const before = held.get(key)?.data;
      if (row && before && same(before, data)) {
        // Not touched by the page: the row may hold something newer
        if (!same(row.page, data)) set({ ...row, page: data });
        continue;
      }
      // A fresh install's empty project does not join the user's real ones. The row is only
      // a note that the page holds it, so sending it again does not add it either.
      if ((!known || wiped) && (!row || (row.deleted && row.rev === 0)) && collection === 'project' && isNewProject(data) && !used.has(id) && otherProject(key)) {
        set({ ...blankRow(key, collection, id), page: data });
        continue;
      }
      let merged = data;
      if (row && !row.deleted) {
        merged = merge(collection, wiped ? null : before ?? null, data, row.data, 1, 0);
        // With no base, an order number is a guess. The stored one stays.
        if (!before && row.data.o !== undefined) merged.o = row.data.o;
        if (same(merged, row.data)) {
          if (!same(row.page, data)) set({ ...row, page: data });
          continue;
        }
      }
      set({ ...(row ?? blankRow(key, collection, id)), data: merged, deleted: false, editedAt: at, page: data, dirty: true, problem: null });
    }

    for (const key of gone) {
      const row = rows.get(key);
      if (row && !row.deleted) set({ ...row, data: {}, deleted: true, editedAt: at, page: null, dirty: true, problem: null });
    }
    for (const row of rows.values()) {
      if (row.page && !records.has(row.key)) set({ ...(changes.get(row.key) ?? row), page: null });
    }

    const token = newToken();
    const stale = wiped || differs(records, [...new Map([...rows, ...changes]).values()], blob.rday);
    await write(changes, { held: token, next: meta.next + 1 });
    return { base: token, stale };
  });

  const getState = rday => locked(async () => {
    if (!Number.isInteger(rday)) throw fail('bad-state', 'The day is missing.');
    // After a change of account the page must have something to adopt, even if it is empty
    if (!rows.size && !meta.adoptFirst) return { base: null, blob: null };
    const live = recordsOf([...rows.values()], 'data');
    const blob = structuredClone(toBlob(live, rday));
    // After a change of account, every name and setting must be given, even the blank ones:
    // the page keeps what it is not told about, and would pass the last account's on to this one
    if (meta.adoptFirst) {
      blob.who = { n: '', e: '', ...blob.who };
      blob.cfg = { ...DEFAULTS, ...blob.cfg };
    }
    const token = newToken();
    await write(new Map(), { next: meta.next + 1 });
    offer = { token, records: toRecords({ ...blob, rday }, visible(live, rday)) };
    return { base: token, blob };
  });

  const heldState = base => locked(async () => {
    if (!offer || base !== offer.token) throw fail('unknown-base', 'That copy is out of date.');
    const changes = new Map();
    for (const row of rows.values()) {
      const page = offer.records.get(row.key)?.data ?? null;
      if (!same(row.page, page)) changes.set(row.key, { ...row, page });
    }
    await write(changes, { held: base, adoptFirst: false });
  });

  const status = () => ({
    stale: meta.adoptFirst || differs(recordsOf([...rows.values()], 'page'), [...rows.values()], today()),
    pending: dirtyCount(),
    problems: [...rows.values()].filter(r => r.problem).map(r => ({ key: r.key, problem: r.problem })),
    syncing: running !== null,
    lastSync: meta.lastSync,
    error,
    owner: meta.owner,
  });

  // Forget what was agreed with the cloud, so everything is compared and sent again
  const unagreed = row => ({ ...row, rev: 0, base: null, dirty: true, problem: null });

  // An empty project that was never uploaded gives way to the account's own projects
  function dropNewProject(changes) {
    const all = [...new Map([...rows, ...changes]).values()].filter(r => !r.deleted);
    const projects = all.filter(r => r.collection === 'project');
    if (!projects.some(p => p.rev > 0)) return;
    const used = new Set(all.filter(r => r.collection === 'item').map(r => r.data.project));
    for (const p of projects) {
      if (p.rev === 0 && isNewProject(p.data) && !used.has(p.id)) {
        changes.set(p.key, { ...p, data: {}, deleted: true, dirty: false });
      }
    }
  }

  async function syncOnce() {
    const owner = meta.owner?.id;
    const began = epoch;
    // Never move data while the signed-in account is not the one it belongs to
    const mine = () => !!owner && epoch === began && cloud.user()?.id === owner;
    if (!mine()) return;

    const after = meta.cursor;
    const pulled = [];
    let cursor = after, more = true;
    while (more) {
      const page = await cloud.pull(cursor);
      if (!mine()) return;
      if (page.rev < after) {
        // The cloud was reset or restored
        await locked(async () => { if (mine()) await write(rewrite(unagreed), { cursor: 0 }); });
        return syncOnce();
      }
      pulled.push(...page.rows);
      more = page.more;
      cursor = more ? page.rows.at(-1).rev : page.rev;
    }
    await locked(async () => {
      if (!mine()) return;
      const changes = new Map();
      for (const R of pulled) {
        const key = `${R.collection}/${R.id}`;
        const row = changes.get(key) ?? rows.get(key);
        if (!row || R.rev > row.rev) changes.set(key, receive(row, R));
      }
      if (after === 0) dropNewProject(changes);
      await write(changes, { cursor });
    });

    let conflicts = true;
    for (let round = 0; conflicts && round <= 3; round++) {
      conflicts = false;
      await locked(async () => {
        const unsent = [...rows.values()].filter(r => r.dirty && r.deleted && r.rev === 0);
        if (mine() && unsent.length) await write(new Map(unsent.map(r => [r.key, { ...r, dirty: false }])));
      });
      const waiting = [...rows.values()].filter(r => r.dirty && !r.problem).map(r => r.key);
      for (let i = 0; i < waiting.length; i += BATCH) {
        if (!mine()) return;
        const sent = new Map(waiting.slice(i, i + BATCH).map(k => [k, rows.get(k)])
          .filter(([, r]) => r.dirty && !r.problem && !(r.deleted && r.rev === 0)));
        if (!sent.size) continue;
        const results = await cloud.push([...sent.values()].map(r =>
          ({ collection: r.collection, id: r.id, data: r.data, deleted: r.deleted, editedAt: r.editedAt, baseRev: r.rev })));
        await locked(async () => {
          if (!mine()) return;
          const changes = new Map();
          let seen = meta.cursor;
          for (const result of results) {
            const row = rows.get(result.key), was = sent.get(result.key);
            const untouched = row.deleted === was.deleted && same(row.data, was.data);
            if (result.status === 'ok') {
              changes.set(row.key, { ...row, base: was.data, rev: result.rev, dirty: !untouched, problem: null });
              if (result.rev === seen + 1) seen = result.rev; // our own row: no need to pull it
            } else if (result.status === 'rejected') {
              if (untouched) changes.set(row.key, { ...row, problem: result.reason });
            } else {
              conflicts = true;
              changes.set(row.key, receive(row, result.row));
            }
          }
          await write(changes, { cursor: seen });
        });
      }
    }

    await locked(async () => { if (mine()) await write(new Map(), { lastSync: now() }); });
    error = null;
  }

  // One run at a time. A call during a run asks for one more. Failures are reported in status.
  function sync() {
    again = true;
    running ??= (async () => {
      await null; // so that `running` is set before the first run can end
      while (again) {
        again = false;
        try {
          await syncOnce();
        } catch (e) {
          error = e.code ?? 'unknown';
        }
      }
      running = null;
      return status();
    })();
    return running;
  }

  async function link(user, { replace = false } = {}) {
    await locked(async () => {
      const owner = { id: user.id, email: user.email };
      if (!meta.owner) {
        // Deletions made before there was an account must not delete anything in it
        await write(rewrite(r => unagreed(r.deleted ? { ...r, editedAt: 0 } : r)), { owner, cursor: 0 });
      } else if (meta.owner.id !== user.id) {
        if (!replace) throw fail('other-account', 'This device holds another account\u2019s data.', { pending: dirtyCount() });
        // The other account's data is emptied out, not deleted anywhere
        await write(rewrite(r => blankRow(r.key, r.collection, r.id)), { owner, cursor: 0, held: null, adoptFirst: true });
        offer = null;
      } else {
        return;
      }
      epoch++;
      error = null;
    });
    return sync();
  }

  const unlink = ({ forget = false } = {}) => locked(async () => {
    if (forget) await write(rewrite(unagreed), { owner: null, cursor: 0 });
    epoch++;
    error = null;
  });

  return { start, putState, getState, heldState, status, sync, link, unlink };
}
