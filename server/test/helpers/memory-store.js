// A store that lives in memory. Set `fail` to make writes throw, as a full disk would.
export function createMemoryStore() {
  const rows = new Map();
  let meta = null;
  const store = {
    fail: false,
    async load() {
      return structuredClone({ rows: [...rows.values()], meta });
    },
    async write(change) {
      if (store.fail) throw Object.assign(new Error('The disk is full.'), { code: 'disk-full' });
      const next = structuredClone(change);
      for (const row of next.rows) rows.set(row.key, row);
      meta = next.meta;
    },
  };
  return store;
}
