import { check } from './guards.mjs';
export function inherit(t) {
  const limits = new Map((t.family || []).map((x) => [x.id, x.maxUSD]));
  if (!limits.has(t.id) || t.maxUSD < (limits.get(t.id) ?? Infinity)) limits.set(t.id, t.maxUSD);
  return [...limits].map(([id, maxUSD]) => ({ id, maxUSD }));
}
export function validateFamily(xs) {
  check(
    Array.isArray(xs) &&
      xs.every(
        (x) =>
          typeof x?.id === 'string' &&
          /^[\w-]{1,80}$/.test(x.id) &&
          (x.maxUSD === undefined ||
            (Number.isFinite(x.maxUSD) &&
              x.maxUSD >= 0.01 &&
              Number.isSafeInteger(Math.ceil(x.maxUSD * 1e6)))),
      ),
    'Invalid inherited budget.',
  );
  return xs;
}
// One index per preview. A task can consume multiple nested caps, but each ancestor is charged only once.
export function costBook(m, month) {
  const members = new Map(),
    room = new Map(),
    held = new Set();
  const ceiling = m.state.settings.task ?? Infinity;
  for (const t of m.state.tasks) {
    const family = inherit(t);
    members.set(
      t.id,
      family.map((f) => f.id),
    );
    for (const f of family)
      room.set(
        f.id,
        Math.min(room.get(f.id) ?? Infinity, Math.round(1e6 * Math.min(ceiling, f.maxUSD ?? Infinity))),
      );
  }
  const keys = (id) => members.get(id) || [id];
  const add = (map, id, amount) => {
    for (const k of keys(id)) map.set(k, (map.get(k) || 0) + amount);
  };
  const used = new Map();
  for (const r of m.state.ledger) {
    if (r.month !== month && !r.held) continue;
    const ids = r.files ? [r.task] : r.benchmark?.task ? [r.benchmark.task] : r.participants || [];
    for (const id of ids) {
      if (r.held) for (const k of keys(id)) held.add(k);
      if (r.month === month) add(used, id, Math.ceil(r.amount / ids.length));
    }
  }
  const left = (k) => (held.has(k) ? -1 : (room.get(k) ?? Infinity) - (used.get(k) || 0));
  return {
    balance: (t) => Math.min(...keys(t.id).map(left)),
    blocked(tasks, amounts, final = 0, commit = false) {
      const next = new Map(),
        share = Math.ceil(final / tasks.length);
      tasks.forEach((t, i) => add(next, t.id, amounts[i] + share));
      const over = tasks.filter((t) => keys(t.id).some((k) => next.get(k) > left(k))).map((t) => t.id);
      if (commit && !over.length) for (const [id, n] of next) used.set(id, (used.get(id) || 0) + n);
      return over;
    },
  };
}
