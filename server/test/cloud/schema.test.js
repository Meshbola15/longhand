// The database rules, on PGlite: who may touch what, and what push and pull answer.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startCloudDb } from '../helpers/cloud-db.js';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

let db, a, b;
before(async () => {
  db = await startCloudDb();
  a = await db.client(A);
  b = await db.client(B);
});
after(() => db.stop());

let users = 0;
const freshUser = async () => {
  const id = `00000000-0000-0000-0000-${String(++users).padStart(12, '0')}`;
  return { id, cloud: await db.client(id) };
};

const change = (id, data, rest) => ({
  collection: 'item', id, data, deleted: false, editedAt: Date.now(), baseRev: 0, ...rest,
});
const pushOne = async (cloud, c) => (await cloud.push([c]))[0];
const code = (expected) => (error) => error.code === expected;
const recordsOf = (user) => db.admin('select id, data, rev::int from records where user_id = $1 order by id', [user]);
const head = async (user) =>
  (await db.admin('select rev::int, row_count, bytes::int from sync_heads where user_id = $1', [user]))[0];

test('one user cannot see, change, insert as, or take over another user\'s rows', async () => {
  const first = await pushOne(a, change('t1', { name: 'A secret' }));
  assert.equal(first.status, 'ok');
  const mine = await recordsOf(A);

  assert.deepEqual((await b.pull(0)).rows, []);
  assert.deepEqual(await db.as(B, 'select * from records where user_id = $1', [A]), []);
  assert.deepEqual(await db.as(B, 'select * from sync_heads where user_id = $1', [A]), []);
  assert.deepEqual(await db.as(B, `update records set data = '{}' returning *`), []);
  await assert.rejects(db.as(B, 'delete from records'), code('42501'));
  await assert.rejects(db.as(B, `insert into records (user_id, collection, id) values ($1, 'item', 'evil')`, [A]), code('42501'));
  await assert.rejects(db.as(A, 'update records set user_id = $1', [B]), code('42501'));

  // The same id from B is simply B's own record, even when B names A's revision.
  const theirs = await pushOne(b, change('t1', { name: 'B own' }, { baseRev: first.rev }));
  assert.equal(theirs.status, 'ok');
  assert.deepEqual(await recordsOf(A), mine);
});

test('the rules still hold if someone grants too much by mistake', async () => {
  await db.admin('grant insert, update, delete on records to authenticated');
  try {
    assert.deepEqual(await db.as(B, 'delete from records where user_id = $1 returning *', [A]), []);
    await assert.rejects(db.as(B, `insert into records (user_id, collection, id) values ($1, 'item', 'evil')`, [A]), /row-level security/);
    await assert.rejects(db.as(A, 'update records set user_id = $1', [B]), code('42501'));
    // The trigger overwrites forged server values.
    await db.as(A, `update records set rev = 999, updated_at = '2000-01-01' where id = 't1'`);
    const [row] = await db.as(A, `select rev::int, updated_at from records where id = 't1'`);
    assert.notEqual(row.rev, 999);
    assert.ok(row.updated_at.getFullYear() > 2020);
  } finally {
    await db.admin('revoke insert, update, delete on records from authenticated');
    await db.admin('grant insert (collection, id, data, deleted, edited_at), update (data, deleted, edited_at) on records to authenticated');
  }
});

test('a user cannot forge rev, updated_at or user_id, or touch the counter', async () => {
  await assert.rejects(db.as(A, 'update records set rev = 999'), code('42501'));
  await assert.rejects(db.as(A, `update records set updated_at = '2000-01-01'`), code('42501'));
  await assert.rejects(db.as(A, `insert into records (collection, id, rev) values ('item', 'f', 9)`), code('42501'));
  await assert.rejects(db.as(A, 'update sync_heads set rev = 0, bytes = 0'), code('42501'));
  await assert.rejects(db.as(A, 'delete from sync_heads'), code('42501'));
});

test('someone who is not signed in can do nothing', async () => {
  for (const sql of [
    'select * from records',
    'select * from sync_heads',
    `insert into records (collection, id) values ('item', 'x')`,
    `select public.push_changes('[]')`,
    'select public.pull_changes(0, 10)',
    'select public.delete_my_account()',
  ]) {
    await assert.rejects(db.as(null, sql), code('42501'), sql);
  }
});

test('a stale base is a conflict and returns the cloud row', async () => {
  const { cloud } = await freshUser();
  const v1 = await pushOne(cloud, change('t', { n: 1 }, { editedAt: 1000 }));
  const v2 = await pushOne(cloud, change('t', { n: 2 }, { baseRev: v1.rev, editedAt: 2000 }));
  assert.equal(v2.status, 'ok');
  assert.ok(v2.rev > v1.rev);
  const stale = await pushOne(cloud, change('t', { n: 3 }, { baseRev: v1.rev }));
  assert.equal(stale.status, 'conflict');
  assert.deepEqual(stale.row, {
    collection: 'item', id: 't', data: { n: 2 }, deleted: false, editedAt: 2000, rev: v2.rev,
  });
  assert.equal((await pushOne(cloud, change('t', { n: 9 }))).status, 'conflict', 'never seen, but it exists');
});

test('sending a change again after a lost reply is ok, not a conflict', async () => {
  const { cloud } = await freshUser();
  const c = change('t', { b: 2, a: 1 });
  const first = await pushOne(cloud, c);
  const again = await pushOne(cloud, c);
  assert.equal(again.status, 'ok');
  assert.equal(again.rev, first.rev);
  const del = change('t', {}, { deleted: true, baseRev: first.rev });
  const gone = await pushOne(cloud, del);
  assert.deepEqual([(await pushOne(cloud, del)).status, (await pushOne(cloud, del)).rev], ['ok', gone.rev]);
});

test('a record the cloud does not have is stored whatever its base says', async () => {
  const { cloud } = await freshUser();
  const answer = await pushOne(cloud, change('lost', { n: 1 }, { baseRev: 50 }));
  assert.equal(answer.status, 'ok');
  assert.deepEqual(answer.row.data, { n: 1 });
});

test('a bad record is rejected alone and the others are stored', async () => {
  const { id, cloud } = await freshUser();
  const answers = await cloud.push([
    change('good1', { n: 1 }),
    change('huge', { text: 'x'.repeat(40_000) }),
    change('x'.repeat(201), {}),
    change('bad-collection', {}, { collection: 'No Spaces' }),
    change('no-data', null),
    change('array', [1]),
    change('half-emoji', { t: 'hi \ud83d' }),
    change('zero', { t: 'a\0b' }),
    change('x'.repeat(200), { t: 'whole emoji \ud83d\ude00' }),
    change('good2', { n: 2 }),
  ]);
  assert.deepEqual(answers.map((r) => r.status),
    ['ok', 'rejected', 'rejected', 'rejected', 'rejected', 'rejected', 'rejected', 'rejected', 'ok', 'ok']);
  assert.equal(answers[1].reason, 'This record is larger than 32 KB.');
  assert.equal(answers[1].key, 'item/huge');
  for (const r of answers.filter((r) => r.status === 'rejected')) assert.ok(r.reason && r.row === null);
  assert.equal((await recordsOf(id)).length, 3);
  assert.equal((await head(id)).row_count, 3);

  // A bad update leaves the stored copy as it was.
  const bad = await pushOne(cloud, change('good1', { text: 'x'.repeat(40_000) }, { baseRev: answers[0].rev }));
  assert.equal(bad.status, 'rejected');
  assert.deepEqual((await recordsOf(id)).find((r) => r.id === 'good1').data, { n: 1 });
});

test('an edit time in the future is cut back to the server\'s clock', async () => {
  const { cloud } = await freshUser();
  const year9999 = Date.UTC(9999, 0, 1);
  const { row, rev } = await pushOne(cloud, change('t', {}, { editedAt: year9999 }));
  assert.ok(row.editedAt <= Date.now() + 1000);
  const next = await pushOne(cloud, change('t', { n: 1 }, { editedAt: year9999, baseRev: rev }));
  assert.ok(next.row.editedAt <= Date.now() + 1000);
});

test('20,000 records at most, and changing one still works when full', async () => {
  const { id, cloud } = await freshUser();
  const first = await pushOne(cloud, change('t', {}));
  await db.admin('update sync_heads set row_count = 19999 where user_id = $1', [id]);
  const [last, over] = await cloud.push([change('last', {}), change('over', {})]);
  assert.equal(last.status, 'ok');
  assert.deepEqual([over.status, over.reason], ['rejected', 'Your cloud storage is full (20,000 records).']);
  assert.equal((await pushOne(cloud, change('t', { n: 1 }, { baseRev: first.rev }))).status, 'ok');
  assert.equal((await head(id)).row_count, 20000);
});

test('8 MB at most, and shrinking or deleting gives room back', async () => {
  const { id, cloud } = await freshUser();
  const big = { t: 'x'.repeat(32_000) };
  const size = JSON.stringify(big).length + 1; // Postgres writes a space after the colon
  const fits = Math.floor((8 * 1024 * 1024) / size);
  const all = Array.from({ length: fits + 1 }, (_, i) => change(`r${i}`, big));
  const answers = [];
  for (let i = 0; i < all.length; i += 100) answers.push(...(await cloud.push(all.slice(i, i + 100))));

  assert.equal(answers.filter((r) => r.status === 'ok').length, fits);
  assert.equal(answers.at(-1).reason, 'Your cloud storage is full (8 MB).');
  assert.equal((await head(id)).bytes, fits * size);

  // Even well over the limit, making things smaller is allowed.
  await db.admin('update sync_heads set bytes = bytes + 1000000 where user_id = $1', [id]);
  const smaller = await pushOne(cloud, change('r2', { t: 'x' }, { baseRev: answers[2].rev }));
  assert.equal(smaller.status, 'ok');
  await db.admin('update sync_heads set bytes = bytes - 1000000 where user_id = $1', [id]);

  const shrunk = await pushOne(cloud, change('r0', { t: '' }, { baseRev: answers[0].rev }));
  assert.equal(shrunk.status, 'ok');
  const deleted = await pushOne(cloud, change('r1', {}, { deleted: true, baseRev: answers[1].rev }));
  assert.equal(deleted.status, 'ok');
  const [{ bytes }] = await db.admin('select sum(octet_length(data::text))::int as bytes from records where user_id = $1', [id]);
  assert.equal((await head(id)).bytes, bytes, 'the running total matches the rows');
  // Three records' worth of room came back (two shrunk, one deleted).
  const refill = await cloud.push(['n1', 'n2', 'n3', 'n4'].map((name) => change(name, big)));
  assert.deepEqual(refill.map((r) => r.status), ['ok', 'ok', 'ok', 'rejected']);
});

test('pull pages oldest first and reports the head revision', async () => {
  const { id, cloud } = await freshUser();
  assert.deepEqual(await cloud.pull(0), { rev: 0, rows: [], more: false });
  for (let i = 0; i < 6; i++) {
    await cloud.push(Array.from({ length: 200 }, (_, j) => change(`p${i * 200 + j}`, { n: j })));
  }
  const top = (await head(id)).rev;

  const page1 = await cloud.pull(0);
  assert.deepEqual([page1.rows.length, page1.more, page1.rev], [500, true, top]);
  const page2 = await cloud.pull(page1.rows.at(-1).rev);
  const page3 = await cloud.pull(page2.rows.at(-1).rev);
  assert.deepEqual([page2.more, page3.rows.length, page3.more], [true, 200, false]);
  const revs = [...page1.rows, ...page2.rows, ...page3.rows].map((r) => r.rev);
  assert.deepEqual(revs, [...revs].sort((x, y) => x - y));
  assert.equal(new Set(revs).size, 1200);
  assert.deepEqual(await cloud.pull(top), { rev: top, rows: [], more: false });
  // Exactly one full page is not "more".
  assert.equal((await cloud.pull(revs[1200 - 501])).more, false);
});

test('delete_my_account removes the caller and nobody else', async () => {
  const gone = await freshUser();
  const stays = await freshUser();
  await pushOne(gone.cloud, change('t', {}));
  await pushOne(stays.cloud, change('t', {}));

  await gone.cloud.deleteAccount();

  assert.equal(gone.cloud.user(), null);
  assert.deepEqual(await recordsOf(gone.id), []);
  assert.equal(await head(gone.id), undefined);
  assert.deepEqual(await db.admin('select id from auth.users where id = $1', [gone.id]), []);
  assert.equal((await recordsOf(stays.id)).length, 1);
  // A token that outlives the account cannot write, and the push says why.
  await assert.rejects(db.as(gone.id, `select public.push_changes($1::jsonb)`, [
    JSON.stringify([{ collection: 'item', id: 'z', data: {}, deleted: false, base_rev: 0 }]),
  ]), code('23503'));
});
