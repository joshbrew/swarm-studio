import { month } from './execution.mjs';

// Areas form a tree, e.g. Product/Shop/Cart. Each parent counts its subtree once.
export function lineage(area) {
  const names = [];
  for (let i = area.indexOf('/'); i >= 0; i = area.indexOf('/', i + 1)) names.push(area.slice(0, i));
  names.push(area);
  return names;
}
export function balances(m) {
  const limits = new Map(
    Object.entries(m.project.teamLimits || {}).map(([k, n]) => [k, Math.round(n * 1e6)]),
  );
  if (!limits.size) return limits;
  const byId = new Map(m.state.tasks.map((t) => [t.id, t.area]));
  const charge = (area, n) => {
    if (!area) return;
    for (const k of lineage(area)) if (limits.has(k)) limits.set(k, limits.get(k) - n);
  };
  const current = month();
  for (const r of m.state.ledger) {
    if (r.month !== current) continue;
    if (r.files) charge(r.area, r.amount);
    else if (r.benchmark) charge(r.team || byId.get(r.benchmark.task), r.amount);
    else if (r.participants?.length)
      r.participants.forEach((id, i) =>
        charge(r.teams?.[i] || byId.get(id), Math.ceil(r.amount / r.participants.length)),
      );
  }
  return limits;
}
export function costs(tasks, amounts, final = 0) {
  const total = new Map();
  const share = Math.ceil(final / tasks.length);
  tasks.forEach((task, i) => {
    for (const k of lineage(task.area)) total.set(k, (total.get(k) || 0) + amounts[i] + share);
  });
  return total;
}
export function fitsTeam(left, charges) {
  for (const [k, n] of charges) if (n > Math.max(0, left.get(k) ?? Infinity)) return false;
  return true;
}
export function withinTeams(m, tasks, amounts, final = 0) {
  return !m.project.teamLimits || fitsTeam(balances(m), costs(tasks, amounts, final));
}
export function teamReport(m) {
  const left = balances(m),
    rows = new Map();
  for (const t of m.state.tasks)
    for (const area of lineage(t.area)) {
      let row = rows.get(area);
      if (!row) {
        row = { area, total: 0, active: 0, queued: 0, review: 0, done: 0, attention: 0 };
        if (left.has(area)) {
          row.limitUSD = m.project.teamLimits[area];
          row.remainingUSD = Math.max(0, left.get(area)) / 1e6;
        }
        rows.set(area, row);
      }
      row.total++;
      if (t.status === 'queued' || t.status === 'waiting') row.queued++;
      else if (t.status === 'running' || t.status === 'checking') row.active++;
      else if (t.status === 'review') row.review++;
      else if (['applied', 'accepted', 'skipped'].includes(t.status)) row.done++;
      else row.attention++;
    }
  return [...rows.values()].sort((a, b) => a.area.localeCompare(b.area));
}
