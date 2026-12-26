// Stands in for Supabase: the same answers as push_changes and pull_changes, all in memory.
import { same } from '../../src/core/merge.js';

export function createFakeCloud({ pageSize = 500 } = {}) {
  const accounts = new Map(); // user id -> { rev, rows }
  const account = id => accounts.get(id) ?? accounts.set(id, { rev: 0, rows: new Map() }).get(id);
  const fail = (code, message) => Object.assign(new Error(message), { code });

  const server = {
    account,
    reject: null, // change => a reason to refuse it, or nothing
    reset(id) { accounts.delete(id); },

    // One device's view. `offline` cuts it off; `beforePush` runs between a pull and a push.
    device(signedIn = { id: 'u1', email: 'u1@example.test' }) {
      let user = signedIn;
      const need = () => {
        if (cloud.offline) throw fail('offline', 'You are offline.');
        if (!user) throw fail('signed-out', 'Sign in first.');
        return account(user.id);
      };
      const cloud = {
        offline: false,
        beforePush: null,
        pushed: 0, // records sent, for tests
        user: () => user,
        async signIn(email) { user = { id: email.split('@')[0], email }; },
        async signOut() { user = null; },

        async pull(after) {
          const a = need();
          const newer = [...a.rows.values()].filter(r => r.rev > after).sort((x, y) => x.rev - y.rev);
          return structuredClone({ rev: a.rev, rows: newer.slice(0, pageSize), more: newer.length > pageSize });
        },

        async push(changes) {
          await cloud.beforePush?.();
          const a = need();
          cloud.pushed += changes.length;
          return structuredClone(changes).map(({ baseRev, ...change }) => {
            const key = `${change.collection}/${change.id}`;
            const reason = server.reject?.(change);
            if (reason) return { key, status: 'rejected', reason };
            let row = a.rows.get(key);
            if (!row || row.rev === baseRev) {
              row = { ...change, rev: ++a.rev };
              a.rows.set(key, row);
            } else if (row.deleted !== change.deleted || !same(row.data, change.data)) {
              return { key, status: 'conflict', row: structuredClone(row) };
            }
            return { key, status: 'ok', rev: row.rev };
          });
        },
      };
      return cloud;
    },
  };
  return server;
}
