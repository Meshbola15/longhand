// A stand-in for the Supabase project, in memory: PGlite running the real migration.
// client(userId) is the real src/cloud/supabase.js signed in as that user, so push and
// pull answer exactly as they do in the app. Give createCloud the `fetch` to sign up and
// in as well; here a user's access token is simply their id.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { createCloud } from '../../src/cloud/supabase.js';

const MIGRATION = new URL('../../supabase/migrations/20261226115155_sync.sql', import.meta.url);

// The parts of a Supabase project the migration relies on. The migration runs as "owner",
// which like Supabase's "postgres" role skips row level security but is not a superuser.
// The default privileges are as generous as an older project's, so the revokes are tested.
const STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create role owner nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role, owner;
  grant select, references, delete on auth.users to owner;
  grant create, usage on schema public to owner;
  grant create on database postgres to owner;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges for role owner in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges for role owner in schema public grant all on functions to anon, authenticated, service_role;
`;

// With `codes`, a new account waits for the code in the email, as in the real project. Here the
// code is always the one below, and `mail` lists what was sent.
export const CODE = '12345678';

export async function startCloudDb({ codes = false } = {}) {
  const mail = [];
  const db = new PGlite();
  await db.exec(STUB);
  await db.exec('set role owner');
  await db.exec(readFileSync(MIGRATION, 'utf8'));
  await db.exec('reset role');

  // PGlite has one connection, so each call is one transaction. Role and claims are
  // "local" to it, which means commit and rollback both reset them.
  const as = (userId, sql, params) =>
    db.transaction(async (tx) => {
      await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);
      if (userId) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId })]);
      return (await tx.query(sql, params)).rows;
    });

  const calls = {
    push_changes: ['select public.push_changes($1::jsonb) as result', (a) => [JSON.stringify(a.changes)]],
    pull_changes: ['select public.pull_changes($1, $2) as result', (a) => [a.after, a.max]],
    delete_my_account: ['select public.delete_my_account() as result', () => []],
  };

  const accounts = new Map(); // email -> { id, password }
  const exists = async (id) => (await db.query('select 1 from auth.users where id = $1', [id])).rows.length > 0;
  const signedIn = (id, email) =>
    Response.json({ access_token: id, refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600, user: { id, email } });
  const refused = (status, code) => Response.json({ error_code: code, msg: code }, { status });

  // Answers the client's requests the way Supabase's auth and REST layers do.
  async function fetch(input, init) {
    const { pathname, searchParams } = new URL(input);
    const body = JSON.parse(init?.body || '{}');
    if (pathname === '/auth/v1/settings') return Response.json({ external: { google: true } });
    if (pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
    if (pathname === '/auth/v1/signup' || pathname === '/auth/v1/token') {
      let account = accounts.get(body.email);
      if (account && !(await exists(account.id))) account = undefined; // deleted since
      if (searchParams.get('grant_type') === 'pkce') {
        // Google, already back from the browser: here the code is simply the person's email.
        const email = body.auth_code;
        account = accounts.get(email);
        if (!account || !(await exists(account.id))) {
          account = { id: randomUUID() };
          accounts.set(email, account);
          await db.query('insert into auth.users values ($1)', [account.id]);
        }
        return signedIn(account.id, email);
      }
      if (pathname === '/auth/v1/signup') {
        if (account && !codes) return refused(422, 'user_already_exists');
        // With codes on, Supabase does not say that the address is taken; only the list is empty.
        if (account && !account.waiting) return Response.json({ id: randomUUID(), email: body.email, identities: [] });
        if (!account) {
          account = { id: randomUUID(), password: body.password, waiting: codes };
          accounts.set(body.email, account);
          await db.query('insert into auth.users values ($1)', [account.id]);
        }
        // An account still waiting keeps the password it was first given, whoever that was.
        if (codes) {
          mail.push({ to: body.email, kind: 'signup' });
          return Response.json({ id: account.id, email: body.email, identities: [{ provider: 'email' }] });
        }
      } else if (account?.password !== body.password) {
        return refused(400, 'invalid_credentials');
      } else if (account.waiting) {
        return refused(400, 'email_not_confirmed');
      }
      return signedIn(account.id, body.email);
    }
    if (pathname === '/auth/v1/resend' || pathname === '/auth/v1/recover') {
      // Says yes to any address, so that nobody can find out who has an account.
      if (accounts.has(body.email)) mail.push({ to: body.email, kind: pathname.split('/').at(-1) });
      return Response.json({});
    }
    if (pathname === '/auth/v1/verify') {
      const account = accounts.get(body.email);
      if (!account || body.token !== CODE) return refused(403, 'otp_expired');
      account.waiting = false;
      return signedIn(account.id, body.email);
    }
    const userId = new Headers(init.headers).get('authorization').replace('Bearer ', '');
    if (pathname === '/auth/v1/user') {
      const [email, account] = [...accounts].find(([, { id }]) => id === userId);
      if (account.password === body.password) return refused(422, 'same_password');
      account.password = body.password;
      return Response.json({ id: userId, email });
    }
    const [sql, params] = calls[pathname.split('/rpc/')[1]];
    try {
      const [{ result }] = await as(userId, sql, params(body));
      return Response.json(result === '' ? null : result);
    } catch (error) {
      const status = error.code === '42501' ? 403 : error.code === '23503' ? 409 : 400;
      return Response.json({ code: error.code, message: error.message }, { status });
    }
  }

  return {
    // Raw SQL as a signed-in user (or anon with null), and as the database superuser.
    as,
    fetch,
    mail,
    admin: async (sql, params) => (await db.query(sql, params)).rows,

    async client(userId) {
      await db.query('insert into auth.users values ($1) on conflict do nothing', [userId]);
      let session = JSON.stringify({
        access_token: userId, refresh_token: 'refresh', expires_at: 4e9,
        user: { id: userId, email: `${userId.slice(0, 8)}@example.com` },
      });
      const cloud = createCloud({
        url: 'http://cloud.test',
        key: 'sb_publishable_test',
        storage: {
          getItem: () => session,
          setItem: (_, value) => void (session = value),
          removeItem: () => void (session = null),
        },
        fetch,
      });
      await cloud.ready();
      return cloud;
    },

    stop: () => db.close(),
  };
}
