import { reviewSlots, allowance } from './rollout.mjs';
import { criticalPaths, urgency } from './strategy.mjs';
import { priority } from './intent.mjs';
import { dependencies, permitted } from './scope.mjs';
import { balances, costs, fitsTeam } from './teams.mjs';
import { taskBook } from './limits.mjs';
import { integrationCost } from './execution.mjs';
import { peakInput } from './proposals.mjs';
import { blockers } from './workflow.mjs';

export const recipes = [
  [
    'Accessibility',
    'Check keyboard flow, focus order, labels and live feedback. Fix one confirmed barrier.',
    'Explain the keyboard path and the expected accessible name.',
  ],
  [
    'Performance',
    'Find a repeated computation or unnecessary transfer. Remove it without changing results.',
    'Compare the same workload before and after. Include a correctness check.',
  ],
  [
    'Security',
    'Review the assigned trust boundary for input validation and accidental disclosure. Add a narrow defensive fix.',
    'Include negative and allowed cases. Preserve existing permissions.',
  ],
  [
    'Refactoring',
    'Simplify the assigned implementation while preserving exports and behavior. Avoid unrelated edits.',
    'Check callers, return values and error paths.',
  ],
  [
    'UI polish',
    'Improve readability, spacing and interaction feedback without hiding information. Respect reduced motion.',
    'Check narrow and wide layouts, keyboard navigation and overflow.',
  ],
  [
    'Regression testing',
    'Identify one observable behavior at risk. Add a deterministic test with a realistic edge case and assertions for both valid and invalid inputs.',
    'Name the test and explain which regression it catches.',
  ],
  [
    'Feature development',
    'Implement one complete, independently usable slice of the requested feature. Preserve public contracts and handle empty, loading and failure states.',
    'Show how to exercise the feature and include an acceptance test.',
  ],
].map(([title, brief, criterion]) => ({ title, brief, acceptance: [criterion] }));

export function architecture(m) {
  const index = m.index(),
    { forward, reverse } = dependencies(index);
  const dirs = new Map();
  for (const f of index.sources.keys()) {
    const dir = f.includes('/') ? f.split('/').slice(0, -1).slice(0, 2).join('/') : './';
    dirs.set(dir, (dirs.get(dir) || 0) + 1);
  }
  const top = (rows) => rows.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
  return {
    snapshot: index.hash.slice(0, 12),
    files: index.sources.size,
    folders: top([...dirs]),
    shared: top([...reverse].map(([file, refs]) => [file, refs.size])),
    entryCandidates: top(
      [...forward]
        .filter(([file, refs]) => refs.size && !reverse.has(file))
        .map(([file, refs]) => [file, refs.size]),
    ),
    tests: [...index.sources.keys()].filter((f) =>
      /(^|[./_-])(test[s]?|spec|__tests__)([./_-]|$)/i.test(f),
    ).length,
  };
}

export function difficulty(task, impact, job, profiles) {
  const factors = [];
  if (task.files.length > 1) factors.push('multiple files');
  if (impact.count >= 3) factors.push('shared code');
  if (job.inputBytes.editingBeforeLookups >= 24000) factors.push('large input');
  if (task.testFiles?.length) factors.push('test pair');
  if (task.feedback || task.status === 'failed') factors.push('retry');
  if (task.after?.length) factors.push('dependencies');
  const score = Math.min(5, 1 + factors.length);
  const effort = score >= 4 ? 'high' : score >= 2 ? 'medium' : 'low';
  const options = profiles.filter(
    (p) =>
      !p.placeholder &&
      [p, ...(p.chain || [])].every((x) => !x.permissions || x.permissions.stages.includes('edits')) &&
      task.files.every((f) => permitted([p, ...(p.chain || [])], f)),
  );
  // A price comparison is useful only for uncomplicated tasks. Respect the configured route otherwise.
  const cheap = options.sort((a, b) => peakInput(a) + a.rates[1] - (peakInput(b) + b.rates[1]))[0];
  return {
    score,
    factors,
    effort,
    profile: score === 1 && !task.provider && cheap ? cheap.name : job.profile,
  };
}

// Bounded beam search. A final ordinary plan checks the winning set with exact costs.
export function optimize(m, { limit: requested, depth = false } = {}) {
  const { tasks, settings } = m.state;
  const phase = m
    .phaseList()
    .find(
      (p) =>
        !p.blockedBy &&
        tasks.some((t) => t.phase === p.id && !['applied', 'accepted', 'skipped'].includes(t.status)),
    )?.id;
  const cap = Math.min(
    allowance(m).available,
    m.sharedLeft?.() ?? Infinity,
    Math.round(settings.cap * 1e6),
  );
  const limit = Math.min(reviewSlots(m), 32, requested ?? settings.parallel);
  const children = new Map();
  if (depth)
    for (const t of tasks)
      if (t.status === 'queued')
        for (const id of t.after || []) {
          if (!children.has(id)) children.set(id, []);
          children.get(id).push(t.id);
        }
  const paths = criticalPaths(m);
  const gains = new Map();
  const gain = (t) => {
    if (!gains.has(t.id)) {
      const reached = new Set([t.id]);
      for (const id of reached) for (const dep of children.get(id) || []) reached.add(dep);
      gains.set(t.id, priority(m.project, t) + urgency(paths, t) + Math.min(3, Math.log2(reached.size)));
    }
    return gains.get(t.id);
  };
  const index = m.index();
  const eligible = tasks
    .filter((t) => t.status === 'queued' && t.phase === phase && !blockers(t, tasks).length)
    .sort((a, b) => gain(b) - gain(a));
  const teamLeft = balances(m),
    quotes = new Map();
  const candidates = eligible.slice(0, 80);
  const blocked = [];
  let states = [{ value: 0, amount: 0, base: 0, reviewRoom: Infinity, items: [], files: new Set() }];
  const book = taskBook(m);
  for (const t of candidates) {
    let job;
    try {
      const p = m.plan([t.id], false, index);
      if (!p.enough || p.missingKeys.length || p.missingModels.length) {
        const reason = p.enough
          ? 'Configure the provider model and key.'
          : p.teamBlocked
            ? 'Exceeds the team budget.'
            : p.overCap.length
              ? 'Exceeds the remaining task budget.'
              : p.amount > Math.round(settings.cap * 1e6)
                ? 'Exceeds the per-run limit in Advanced.'
                : p.amount > allowance(m).available
                  ? 'Exceeds the remaining project budget.'
                  : 'Exceeds the shared budget.';
        blocked.push({ id: t.id, reason });
        continue;
      }
      job = p.jobs[0];
    } catch {
      blocked.push({ id: t.id, reason: 'scope or overlap' });
      continue;
    }
    quotes.set(t.id, job.amount);
    const room = book.balance(t) - job.amount;
    const next = [];
    for (const s of states) {
      if (s.items.length >= limit || t.files.some((f) => s.files.has(f))) continue;
      const items = [...s.items, t],
        base = s.base + job.amount;
      let amount;
      try {
        amount = base + integrationCost(items, m.project.finalProfile);
      } catch {
        continue;
      }
      const reviewRoom = Math.min(room, s.reviewRoom);
      if (
        amount <= cap &&
        !book.blocked(
          items,
          items.map((i) => quotes.get(i.id)),
          amount - base,
        ).length &&
        Math.ceil((amount - base) / items.length) <= reviewRoom &&
        (!teamLeft.size ||
          fitsTeam(
            teamLeft,
            costs(
              items,
              items.map((i) => quotes.get(i.id)),
              amount - base,
            ),
          ))
      )
        next.push({
          reviewRoom,
          items,
          base,
          amount,
          value: s.value + gain(t),
          files: new Set([...s.files, ...t.files]),
        });
    }
    states = states
      .concat(next)
      .sort((a, b) => b.value - a.value || a.amount - b.amount)
      .slice(0, 64);
  }
  const best = states[0],
    jobs = best.items.map((t) => ({ id: t.id, title: t.title, priority: t.priority ?? 3 }));
  const amount = jobs.length
    ? m.plan(
        jobs.map((t) => t.id),
        false,
        index,
      ).amount
    : 0;
  return {
    phase,
    jobs,
    amount,
    value: best.value,
    considered: candidates.length,
    remaining: eligible.length - candidates.length,
    blocked,
  };
}
export function runs(entries) {
  const groups = new Map();
  for (const e of entries) {
    if (!e.batch) continue;
    const g = groups.get(e.batch) || {
      id: e.batch,
      start: e.started,
      end: e.started,
      amount: 0,
      held: 0,
      input: 0,
      output: 0,
      inReview: 0,
      stopped: 0,
      accepted: 0,
      applied: 0,
      blocked: 0,
      tasks: 0,
      checks: 0,
      failedChecks: 0,
      bytes: 0,
    };
    g.start = Math.min(g.start, e.started);
    g.end = Math.max(g.end, e.started + (e.elapsed || 0));
    g[e.held ? 'held' : 'amount'] += e.amount;
    if (e.files) g.tasks++;
    if (e.outcome === 'applied') g.applied++;
    if (e.files && e.outcome === 'stopped') g.stopped++;
    if (e.files && e.outcome === 'review') g.inReview++;
    if (e.files && e.outcome === 'accepted') g.accepted++;
    if (e.files && ['failed', 'rejected', 'changes', 'undone'].includes(e.outcome)) g.blocked++;
    for (const u of e.usage || []) {
      g.input += u.input;
      g.output += u.output;
      g.bytes += Object.values(u.bytes || {}).reduce((a, b) => a + b, 0);
    }
    for (const c of e.checks || [])
      if (!c.deferred) {
        g.checks++;
        if (!c.pass) g.failedChecks++;
      }
    groups.set(e.batch, g);
  }
  return [...groups.values()]
    .filter((g) => g.tasks)
    .slice(-20)
    .reverse()
    .map(({ end, ...g }) => ({ ...g, elapsed: end - g.start }));
}
