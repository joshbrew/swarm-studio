import { profileStamp } from './learning.mjs';
import { dependencies } from './scope.mjs';

export function promptBytes(body) {
  const data = JSON.parse(body.input);
  const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
  const counts = {
    instructions: Buffer.byteLength(body.instructions),
    source: 0,
    references: 0,
    feedback: 0,
    other: 0,
  };
  for (const [key, value] of Object.entries(data)) {
    const group = ['files', 'originals'].includes(key)
      ? 'source'
      : ['index', 'references', 'symbols'].includes(key)
        ? 'references'
        : ['proposal', 'previous', 'feedback', 'operatorFeedback'].includes(key)
          ? 'feedback'
          : 'other';
    counts[group] += bytes(value);
  }
  return counts;
}
export function efficiency(entries) {
  const stages = new Map(),
    prefixes = new Set();
  for (const row of entries)
    for (const u of row.usage || []) {
      if (!u.bytes) continue;
      const item = stages.get(u.stage) || {
        stage: u.stage,
        calls: 0,
        cached: 0,
        written: 0,
        ordinary: 0,
        repeatedBytes: 0,
        input: 0,
        output: 0,
        amount: 0,
        bytes: {},
      };
      item.calls++;
      item.cached += u.cached || 0;
      item.written += u.written || 0;
      item.ordinary += u.ordinary ?? u.input;
      if (u.prefix && prefixes.has(u.prefix)) item.repeatedBytes += u.bytes.instructions;
      if (u.prefix) prefixes.add(u.prefix);
      item.input += u.input;
      item.output += u.output;
      item.amount += u.amount;
      for (const [k, n] of Object.entries(u.bytes)) item.bytes[k] = (item.bytes[k] || 0) + n;
      stages.set(u.stage, item);
    }
  return [...stages.values()].sort((a, b) => b.input - a.input);
}
// Keep the historical estimate separate from the upper bound used by the scheduler.
export function projection(m) {
  const groups = new Map();
  const group = (area, role, profile, stamp) => JSON.stringify([area, role, profile, stamp]);
  for (const r of m.state.ledger.slice(-500).reverse()) {
    if (
      !r.stamp ||
      !r.reservation ||
      r.held ||
      r.ignored ||
      r.switches?.length ||
      !['applied', 'accepted', 'rejected', 'undone', 'failed'].includes(r.outcome)
    )
      continue;
    const key = group(r.area, r.specialist, r.profile, r.stamp);
    const row = groups.get(key) || { count: 0, complete: 0, ratio: 0 };
    if (row.count >= 30) continue;
    row.count++;
    if (['applied', 'accepted'].includes(r.outcome)) row.complete++;
    row.ratio += r.amount / r.reservation;
    groups.set(key, row);
  }
  return (task, job) => {
    const p = m.profiles.find((x) => x.name === job.profile);
    const r = groups.get(
      group(task.area, task.specialist, job.profile, profileStamp(p, m.plugins.manifest)),
    );
    if (r?.complete >= 3) return Math.ceil((job.amount * r.ratio) / r.complete);
  };
}

// Callers can conflict even when workers write different modules.
export function conflicts(index, tasks) {
  const { reverse } = dependencies(index);
  const owners = new Map(),
    consumers = new Map(),
    pairs = new Map();
  for (const t of tasks)
    for (const file of t.files) {
      const other = owners.get(file);
      if (other)
        pairs.set(JSON.stringify([other, t.id]), { ids: [other, t.id], file, kind: 'same file' });
      owners.set(file, t.id);
    }
  for (const t of tasks) {
    for (const file of t.files)
      for (const caller of reverse.get(file) || []) {
        const owner = owners.get(caller);
        const other = owner || consumers.get(caller);
        if (other && other !== t.id) {
          const ids = [other, t.id].sort(),
            key = JSON.stringify(ids);
          if (!pairs.has(key))
            pairs.set(key, { ids, file: caller, kind: owner ? 'linked edits' : 'shared caller' });
        }
        consumers.set(caller, t.id);
        if (pairs.size >= 24) return [...pairs.values()].slice(0, 24);
      }
  }
  return [...pairs.values()].slice(0, 24);
}

export function briefing(m, batch) {
  const attention = batch.attention.slice(0, 4).map((t) => [t.id, t.status]);
  const done = m.state.tasks.filter((t) => ['applied', 'accepted'].includes(t.status));
  const last = m.state.ledger
    .filter((e) => ['applied', 'accepted'].includes(e.outcome) && e.files)
    .slice(-3)
    .map((e) => e.task);
  const next = batch.batch.slice(0, 3).map((j) => [j.id, j.title.slice(0, 52)]);
  return {
    project: batch.name,
    phase: batch.phase,
    counts: batch.counts,
    completed: last,
    failures: batch.attention
      .filter((t) => t.status === 'failed' || t.status === 'changes')
      .slice(0, 2)
      .map((t) => [t.id, t.title.slice(0, 48)]),
    attention,
    blocked: batch.blocked.slice(0, 3).map((r) => [r.id, r.reason]),
    next,
    action: batch.busy
      ? 'Wait for the active run'
      : attention.length
        ? 'Inspect outstanding work'
        : next.length
          ? 'Preview the next batch'
          : batch.blocked.length
            ? 'Resolve blockers'
            : done.length
              ? 'Check final results'
              : 'Check queue',
    budgetUSD: batch.budgetUSD,
    missing: [...batch.missingKeys, ...batch.missingModels].slice(0, 4),
  };
}
