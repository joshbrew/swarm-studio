// Only fixed labels and aggregate numbers cross the handoff boundary.
export function daily(m, inbox, pace, since, now = Date.now()) {
  const checked = Number.isSafeInteger(since) && since >= 0 && since <= now;
  const start = checked ? since : now - 86400000;
  const budget = m.budget(),
    groups = new Map();
  const group = (area) => {
    if (!groups.has(area))
      groups.set(area, { area, waiting: 0, review: 0, done: 0, failed: 0, active: 0 });
    return groups.get(area);
  };
  const priority = ['charge', 'question', 'failed', 'changes', 'stopped', 'review'];
  inbox.sort((a, b) => priority.indexOf(a.status) - priority.indexOf(b.status));
  const counts = Object.fromEntries(priority.map((k) => [k, 0]));
  for (const i of inbox) if (Object.hasOwn(counts, i.status)) counts[i.status]++;
  let queued = 0,
    completed = 0,
    recent = 0,
    cost = 0,
    uncertain = 0;
  for (const t of m.state.tasks) {
    const g = group(t.area || 'Other');
    if (['applied', 'accepted'].includes(t.status)) completed++;
    if (t.status !== 'skipped' && !['applied', 'accepted'].includes(t.status)) g.active++;
    if (t.status === 'queued') {
      g.waiting++;
      queued++;
    }
    if (['review', 'checking', 'changes'].includes(t.status)) g.review++;
  }
  for (const row of m.state.ledger) {
    if (row.held) uncertain += row.amount;
    if (row.started > start && row.started <= now && !row.held) {
      recent++;
      cost += row.amount;
    }
    if (row.month !== budget.month || !row.files || row.held) continue;
    const g = group(row.area || 'Other');
    if (['applied', 'accepted'].includes(row.outcome)) g.done++;
    if (['failed', 'rejected', 'changes', 'undone'].includes(row.outcome)) g.failed++;
  }
  const tips = [];
  for (const g of groups.values()) {
    const n = g.failed + g.done;
    const suggestion =
      g.failed >= 2 && g.failed * 2 >= n
        ? 'Pause retries and inspect shared failures.'
        : g.review >= 2
          ? 'Clear pending reviews before assigning more work.'
          : g.waiting > m.state.settings.parallel && g.done >= 3 && !g.failed && !g.review
            ? 'Consider moving idle workers here after checking the budget.'
            : !g.active && n
              ? 'Release idle workers. Keep the history for future estimates.'
              : g.active === 1 && groups.size > 1 && g.waiting === 1
                ? 'Consider sharing workers with a related team. Keep file permissions separate.'
                : null;
    if (suggestion) tips.push({ ...g, suggestion });
  }
  const share = {
    schema: 1,
    asOf: new Date(now).toISOString(),
    since: new Date(start).toISOString(),
    tasks: m.state.tasks.length,
    completed,
    queued,
    decisions: counts,
    settledStarted: recent,
    settledUSD: cost / 1e6,
    heldUSD: uncertain / 1e6,
    availableUSD: Math.min(pace.available, m.sharedLeft?.() ?? Infinity) / 1e6,
  };
  return { share, checked, tips };
}
