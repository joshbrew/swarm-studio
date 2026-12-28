import { month } from './execution.mjs';

export function coverage(task, policy, checks, combined = []) {
  return (task.acceptance || []).map((criterion) => {
    const evidence = [];
    for (const spec of policy?.scripts || []) {
      if (!spec.covers?.includes(criterion)) continue;
      const own = checks.find((c) => c.name === spec.name);
      const actual = own?.deferred ? combined.find((c) => c.name === spec.name) : own;
      if (actual && actual.pass && !actual.deferred) evidence.push(actual.name);
    }
    return { criterion, evidence };
  });
}
export function markEvidence(row, criteria) {
  if (!row) return;
  row.coverage = criteria.map((c) => c.evidence);
  row.verified = criteria.length
    ? criteria.every((c) => c.evidence.length)
    : !!row.checks?.some((c) => c.pass && c.proved);
}
export function outcomes(m, now = new Date()) {
  const entries = m.state.ledger.filter((e) => e.month === month());
  const rows = entries.filter((e) => e.files);
  const verified = rows.filter((e) => e.outcome === 'applied' && e.verified && !e.held).length;
  const { used, held, left } = m.budget();
  const remaining = Math.min(left, m.sharedLeft?.() ?? Infinity);
  const days =
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate() -
    now.getUTCDate() +
    1;
  const share = m.share?.() ?? remaining;
  const recent = rows
    .filter((e) => ['applied', 'accepted', 'rejected', 'failed', 'undone'].includes(e.outcome))
    .slice(-5);
  const patterns = new Map();
  for (const e of rows)
    for (const key of new Set(e.failures || [])) {
      const seen = patterns.get(key) || new Set();
      seen.add(e.task);
      patterns.set(key, seen);
    }
  const repeated = [...patterns]
    .filter(([, s]) => s.size > 1)
    .map(([key, s]) => ({ fingerprint: key.slice(0, 12), tasks: [...s].slice(-6), count: s.size }))
    .slice(-8);
  return {
    month: month(),
    used,
    held,
    verified,
    perVerified: verified && !held ? Math.round(used / verified) : null,
    days,
    remaining,
    share: Math.min(remaining, share),
    daily: Math.floor(Math.min(share, remaining) / days),
    repeated,
    pause: recent.length === 5 && recent.filter((e) => e.outcome === 'applied').length <= 1,
  };
}

// Explicitly declared constants must agree across touched files. Restrict parsing to simple literals.
export function consistencyAcross(project, changes) {
  const seen = new Map(),
    conflicts = [];
  for (const [file, text] of changes) {
    for (const symbol of project.sharedSymbols || []) {
      const key = symbol.replaceAll('$', '\\$');
      const pattern = symbol.startsWith('--')
        ? new RegExp('^\\s*' + key + '\\s*:\\s*([^;{}]+);', 'gm')
        : new RegExp(
            '^\\s*(?:export\\s+)?const\\s+' +
              key +
              '\\s*=\\s*("[^"\\n]*"|\\x27[^\\x27\\n]*\\x27|true|false|[-\\d.]+)\\s*;?\\s*$',
            'gm',
          );
      for (const hit of text.matchAll(pattern)) {
        const value = hit[1].trim().replace(/^'([^']*)'$/, '"$1"');
        const previous = seen.get(symbol);
        if (previous && previous.file !== file && previous.value !== value) {
          conflicts.push({
            name: 'Shared definitions',
            pass: false,
            reason: symbol + ' differs in ' + previous.file + ' and ' + file,
          });
          break;
        }
        seen.set(symbol, { file, value });
      }
    }
  }
  return conflicts;
}
export function distribute(managers, available) {
  const rows = managers.map((m) => ({
    m,
    limit: m.budget().left,
    weight: m.state.tasks.reduce((s, t) => s + (t.status === 'queued' ? (t.priority ?? 3) : 0), 0),
  }));
  let left = available;
  const shares = new Map();
  let active = rows.filter((r) => r.weight && r.limit);
  while (active.length) {
    const weight = active.reduce((s, r) => s + r.weight, 0);
    const capped = active.filter((r) => r.limit <= left * (r.weight / weight));
    if (!capped.length) {
      for (const r of active) shares.set(r.m, Math.floor(left * (r.weight / weight)));
      break;
    }
    for (const r of capped) {
      shares.set(r.m, r.limit);
      left -= r.limit;
    }
    active = active.filter((r) => !shares.has(r.m));
  }
  return shares;
}
