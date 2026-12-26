// Puts two versions of one record together, field by field.

// The settings that follow the person, with the page's own defaults
export const DEFAULTS = { goal: 240, pomo: 25, brk: 5, lbrk: 15, free: 25, cur: '€', rem: 1, pad: false, quiet: true, clock: 'auto' };

// Deep equality that ignores the order of keys
export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && same(a[k], b[k]));
}

// `base` is what both sides started from, or null if they never agreed
export function merge(collection, base, mine, theirs, mineAt, theirsAt) {
  const blank = (k, v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)
    || (collection === 'settings' && v === DEFAULTS[k]);
  const later = (m, t) => (mineAt > theirsAt ? m : t);

  const pick = (k, m, t) => {
    if (same(m, t)) return m;
    if (base) {
      if (same(m, base[k])) return t;
      if (same(t, base[k])) return m;
    } else if (blank(k, m) !== blank(k, t)) {
      return blank(k, m) ? t : m;
    }
    // A device that slept through some days writes guessed misses. A real tick beats them.
    if (collection === 'routine_month' && (m === 1 || t === 1)) return 1;
    return later(m, t);
  };

  const out = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const v = pick(k, mine[k], theirs[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
