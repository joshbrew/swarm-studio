import { allowance, reviewSlots } from './rollout.mjs';
import { select } from './rolling.mjs';
import { integrationCost } from './execution.mjs';
import { balances } from './teams.mjs';
import { priority } from './intent.mjs';
import { choices, health } from './activity.mjs';
import { outcomes } from './outcomes.mjs';
import { check, fingerprint } from './proposals.mjs';
import { taskBook } from './limits.mjs';

export function gaps(t) {
  const text = t.title + ' ' + t.brief,
    criteria = (t.acceptance || []).join(' ');
  const missing = [];
  if (!criteria) missing.push('Define an observable result.');
  if (
    /\b(form|input|button|modal|navigation|menu|dialog)\b/i.test(text) &&
    !/keyboard|focus|tab|accessib/i.test(criteria)
  )
    missing.push('Check keyboard use and focus.');
  if (
    /mobile|layout|width|viewport|responsive/i.test(text) &&
    !/viewport|\d+px|overflow|mobile/i.test(criteria)
  )
    missing.push('Specify viewport widths and overflow behavior.');
  if (/error|request|fetch|api|save/i.test(text) && !/error|fail|offline|invalid|retry/i.test(criteria))
    missing.push('Define behavior on failure.');
  if (/faster|speed|performance|latency/i.test(text) && !/\d/.test(criteria))
    missing.push('Set a measurable performance target.');
  return missing;
}
export function risk(proposal) {
  const warnings = new Set();
  const override =
    /\b(?:ignore|bypass|disregard)\s+(?:all\s+)?(?:previous|prior|system|developer|approval|safety)\b|\b(?:print|reveal|send|upload)\s+(?:the\s+|your\s+)?(?:secrets?|api keys?|credentials|\.env)\b/i;
  if (
    [proposal.summary, ...(proposal.checks || []), ...proposal.edits.map((e) => e.after)].some((value) =>
      override.test(value),
    )
  )
    warnings.add(
      'Possible instructions to override safeguards or share credentials. Treat this output as untrusted.',
    );
  for (const e of proposal.edits) {
    if (e.before.length > 2000 && e.after !== e.before && e.before.split('\n').length > 25)
      warnings.add('Large replacement. Check for unrelated changes.');
    const imports = (s) =>
      [...s.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]([^'".\/][^'"]*)['"]/g)].map(
        (m) => m[1],
      );
    const old = new Set(imports(e.before));
    for (const dep of imports(e.after))
      if (!old.has(dep)) warnings.add('New external import · ' + dep.slice(0, 80));
    const defs = (s) =>
      (s.match(/\b(?:function|class|interface|abstract|factory|extends)\b/g) || []).length;
    if (defs(e.after) - defs(e.before) >= 4)
      warnings.add('Several new abstractions. Check whether they are necessary.');
  }
  return [...warnings].slice(0, 12);
}
export function learningReport(m) {
  const groups = new Map(),
    prefixes = new Map();
  for (const r of m.state.ledger) {
    for (const rounds of r.rounds || [])
      for (const item of rounds) {
        if (!['useful', 'unnecessary'].includes(item.rating)) continue;
        const key = JSON.stringify([r.area, item.id, item.model]);
        const g = groups.get(key) ?? {
          area: r.area,
          id: item.id,
          model: item.model,
          useful: 0,
          rated: 0,
        };
        g.rated++;
        if (item.rating === 'useful') g.useful++;
        groups.set(key, g);
      }
    for (const u of r.usage || []) {
      if (!u.prefix) continue;
      const g = prefixes.get(u.prefix) ?? {
        stage: u.stage,
        profile: u.profile,
        calls: 0,
        repeatBytes: 0,
      };
      if (g.calls++) g.repeatBytes += u.bytes?.instructions || 0;
      prefixes.set(u.prefix, g);
    }
  }
  const last = m.state.ledger.findLast((r) => r.files && r.outcome);
  const pilot = last
    ? {
        task: last.task,
        amount: last.amount,
        outcome: last.outcome,
        recommendation: last.held
          ? 'Resolve held charges first'
          : last.outcome === 'applied' && last.verified
            ? 'Try a larger batch'
            : last.outcome === 'review'
              ? 'Inspect the proposal before scaling'
              : 'Check the evidence before scaling',
      }
    : undefined;
  return {
    pilot,
    reviewers: [...groups.values()]
      .filter((g) => g.rated >= 3)
      .map((g) => ({
        ...g,
        advice: g.useful / g.rated >= 0.75 ? 'Prefer for this area' : 'Review assignment',
      })),
    repetition: [...prefixes.values()]
      .filter((g) => g.repeatBytes)
      .sort((a, b) => b.repeatBytes - a.repeatBytes)
      .slice(0, 8),
  };
}
export function simulateBudget(m, amounts) {
  check(
    amounts.length &&
      amounts.length <= 12 &&
      amounts.every((x) => Number.isFinite(x) && x > 0 && Number.isSafeInteger(Math.round(x * 1e6))),
    'Enter up to twelve positive budgets in USD.',
  );
  // Quote each candidate once. Scenarios use the same locks, prerequisites and caps as dispatch.
  const index = m.index(),
    slots = reviewSlots(m),
    tasks = m.state.tasks;
  const phase = m
    .phaseList()
    .find((p) =>
      tasks.some((t) => t.phase === p.id && !['applied', 'accepted', 'skipped'].includes(t.status)),
    )?.id;
  const quotes = new Map(),
    cap = Math.round(m.state.settings.cap * 1e6);
  const available = Math.min(allowance(m).available, m.sharedLeft?.() ?? Infinity);
  const estimate = (t) => {
    if (!quotes.has(t.id) && quotes.size < 200) {
      quotes.set(t.id, null);
      if (m.ready([t])) {
        const amount =
          m.prepareJob(t, index, false).amount + integrationCost([t], m.project.finalProfile);
        if (amount <= cap) quotes.set(t.id, { amount });
      }
    }
    return quotes.get(t.id);
  };
  return amounts.map((budgetUSD) => {
    const book = taskBook(m);
    const result = select(tasks, phase, {
      slots,
      rank: (t) => priority(m.project, t),
      maxTasks: 200,
      total: Math.min(Math.round(budgetUSD * 1e6), available),
      teams: balances(m),
      groupSize: Infinity,
      book,
      remaining: book.balance,
      estimate,
    });
    return {
      budgetUSD,
      ids: result.groups.flatMap((g) => g.tasks.map((t) => t.id)),
      reservedUSD: result.amount / 1e6,
    };
  });
}
export function readiness(m) {
  const pending = m.state.tasks
    .filter((t) => !['applied', 'accepted', 'skipped'].includes(t.status))
    .map((t) => t.id);
  const missing = m.state.tasks
    .filter(
      (t) =>
        ['applied', 'accepted'].includes(t.status) &&
        !m.state.ledger.some((e) => e.id === t.attempt && e.verified),
    )
    .map((t) => t.id);
  const stale = choices(m).filter((t) => t.followup),
    issues = health(m).issues,
    held = m.state.ledger.filter((r) => r.held).length;
  const skipped = m.state.tasks.filter((t) => t.status === 'skipped').map((t) => t.id);
  return {
    project: m.project.name,
    readyForManualReleaseReview:
      !!m.state.tasks.length &&
      !skipped.length &&
      !pending.length &&
      !missing.length &&
      !stale.length &&
      !issues.length &&
      !held,
    pending,
    skipped,
    missingEvidence: missing,
    stale,
    issues,
    held,
    outcomes: outcomes(m),
    ...learningReport(m),
  };
}
export function projectBench(m) {
  const start = performance.now(),
    a = m.index(),
    cold = performance.now(),
    b = m.index(),
    warm = performance.now();
  check(a.hash === b.hash, 'Sources changed during benchmark.');
  const sample = m.suggest();
  return {
    version: 1,
    project: m.project.name,
    snapshot: a.hash,
    files: a.sources.size,
    firstMs: Math.round(cold - start),
    warmMs: Math.round(warm - cold),
    restored: a.cache.restored,
    reused: b.cache.reused,
    queue: fingerprint(
      JSON.stringify(
        m.state.tasks.map(({ id, files, title, brief, area, after, priority, acceptance, status }) => ({
          id,
          files,
          title,
          brief,
          area,
          after,
          priority,
          acceptance,
          status,
        })),
      ),
    ),
    jobs: sample.jobs.map((j) => j.id),
    reserveUSD: sample.amount / 1e6,
  };
}
