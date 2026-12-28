import { observeQuality } from './rollout.mjs';
import { check, fingerprint, sensitive } from './proposals.mjs';
import { validateGraph } from './workflow.mjs';
import { estimateJob } from './manager.mjs';
import { integrationCost } from './execution.mjs';

// Replace a few compatible, independent queue entries with one reversible assignment.
export function fuse(m, { ids, token }) {
  check(Array.isArray(ids) && ids.length >= 2 && ids.length <= 4, 'Choose two to four tasks.');
  const index = m.index(),
    before = m.plan(ids, false, index),
    parts = ids.map((id) => m.task(id)),
    a = parts[0];
  const key = (t) =>
    JSON.stringify([
      t.phase,
      t.area,
      t.provider,
      t.specialist,
      t.contextGroup,
      t.packs,
      t.priority,
      t.refine,
    ]);
  check(
    parts.every(
      (t) =>
        t.status === 'queued' &&
        !t.attempt &&
        !t.maxUSD &&
        !t.family &&
        !m.state.ledger.some((r) => r.task === t.id || r.benchmark?.task === t.id) &&
        !t.splitFrom &&
        !t.after?.length &&
        !t.testFiles?.length &&
        !t.feedback &&
        !Object.keys(t.focus || {}).length &&
        key(t) === key(a) &&
        !m.state.fusions?.some((f) => f.some((s) => s.id === t.id)),
    ) && !m.state.tasks.some((t) => t.after?.some((id) => ids.includes(id))),
    'Use independent, fresh tasks with the same phase, area, priority and worker settings.',
  );
  const combined = {
    ...a,
    title: parts
      .map((t) => t.title)
      .join(' + ')
      .slice(0, 85),
    brief: parts.map((t) => t.title + ' [' + t.files.join(', ') + ']\n' + t.brief).join('\n\n'),
    files: parts.flatMap((t) => t.files),
    acceptance: [...new Set(parts.flatMap((t) => t.acceptance || []))],
  };
  check(
    combined.files.length <= 6 && combined.brief.length <= 2400 && !sensitive(combined.brief),
    'Choose a smaller group.',
  );
  const next = m.state.tasks
    .filter((t) => !ids.slice(1).includes(t.id))
    .map((t) => (t === a ? combined : t));
  validateGraph(next, m.project.phases);
  const job = estimateJob(combined, m.scope(combined), index, m.project, false, next);
  check(
    before.jobs.every(
      (j) => j.profile === job.profile && JSON.stringify(j.lessons) === JSON.stringify(job.lessons),
    ),
    'Keep different profiles or project notes separate.',
  );
  const amount = job.amount + integrationCost([combined], m.project.finalProfile);
  check(
    amount < before.amount || (!amount && !before.amount),
    'The merged reservation would not save money.',
  );
  const digest = fingerprint(JSON.stringify([before.token, combined, amount]));
  if (token !== undefined) {
    check(token === digest, 'Preview the combined task again.');
    (m.state.fusions ??= []).push(structuredClone(parts));
    m.state.tasks = next;
    m.save('Combined ' + ids.join(', ') + ' for a new preview');
  }
  return {
    token: digest,
    ids,
    amount,
    previous: before.amount,
    files: combined.files,
    brief: combined.brief,
    acceptance: combined.acceptance,
  };
}
export function unmerge(m, id) {
  const original = m.state.fusions?.find((parts) => parts[0].id === id);
  const t = m.task(id);
  check(
    original && t.status === 'queued' && !t.attempt && !m.state.tasks.some((s) => s.after?.includes(id)),
    'Restore only a fresh combined task without dependents.',
  );
  const next = m.state.tasks.flatMap((s) => (s === t ? original : s));
  validateGraph(next, m.project.phases);
  m.state.tasks = next;
  m.state.fusions = m.state.fusions.filter((x) => x !== original);
  m.save('Restored original assignments');
}

export function adjust(run, row) {
  if (!run.adaptive || !row) return;
  const duration = row.elapsed || 0,
    slow = run.average && duration > 2 * run.average;
  const expensive = run.averageCost && row.amount > 2 * run.averageCost;
  if (row.amount && !row.held)
    run.averageCost = run.averageCost ? run.averageCost * 0.75 + row.amount * 0.25 : row.amount;
  const throttle = row.switches?.some((s) => s.status === 429 || s.status === 'cooldown');
  const previous = run.limit;
  if (throttle || expensive || slow || row.held || row.outcome === 'failed')
    run.limit = Math.max(1, Math.floor(previous / 2));
  else if (run.average && duration <= run.average * 1.2) run.limit = Math.min(run.workers, previous + 1);
  if (duration) run.average = run.average ? 0.75 * run.average + 0.25 * duration : duration;
  if (previous !== run.limit)
    row.concurrency = {
      from: previous,
      to: run.limit,
      reason: throttle
        ? 'provider limit'
        : expensive
          ? 'cost spike'
          : slow
            ? 'latency'
            : run.limit > previous
              ? 'recovered'
              : 'failure',
    };
}

// One dispatcher owns the queue. Shrinking the limit never cancels an in-flight call.
export async function dispatchBatch(m, run, warm) {
  const active = new Set();
  run.limit = run.workers;
  run.adaptive = (run.rolling || m.project.adaptiveConcurrency) && !run.trial;
  let error,
    nextSample = 0,
    available = run.workers;
  while (active.size || (!run.stopping && !run.draining && run.jobs.length)) {
    if (run.checkPause && !run.stopping && !run.draining) {
      try {
        run.checkPause();
      } catch (e) {
        error = e;
        run.stopping = true;
      }
    }
    if (run.resources && performance.now() >= nextSample) {
      available = run.resources(run.workers);
      nextSample = performance.now() + 250;
    }
    while (
      !run.stopping &&
      !run.draining &&
      run.jobs.length &&
      active.size < Math.min(available, run.limit)
    ) {
      const job = m.gates.take(run.jobs, m.profiles, run.rolling);
      if (!job) {
        run.draining = true;
        m.rolling.pause = true;
        m.save('Providers cooling down. Preview remaining tasks after recovery.');
        break;
      }
      const promise = m
        .execute(job, run)
        .then(() => {
          const row = m.state.ledger.findLast((e) => e.batch === run.batch && e.task === job.id);
          adjust(run, row);
          observeQuality(m, run, row);
        })
        .catch((e) => {
          error = e;
          run.stopping = true;
        })
        .finally(() => active.delete(promise));
      active.add(promise);
    }
    if (!run.trial && run.jobs.length && !run.stopping && !run.draining) {
      const next = run.jobs[0];
      if (!next.prepared && !next.warming) {
        next.warming = true;
        setImmediate(() => {
          if (!run.stopping && run.jobs.includes(next)) {
            try {
              next.prepared = warm(next);
            } catch {
              /* Normal execution validates the files again. */
            }
          }
        });
      }
    }
    if (active.size) await Promise.race(active);
  }
  if (error) throw error;
}

export function failureKey(checks, reports) {
  const failures = [
    ...checks.filter((c) => !c.pass).map((c) => [c.name, c.reason]),
    ...reports.filter((r) => r.decision === 'changes').map((r) => [r.id, r.summary]),
  ];
  return failures.length
    ? fingerprint(JSON.stringify(failures.sort()).toLowerCase().replace(/\s+/g, ' '))
    : undefined;
}
export function discover(index, files, impact) {
  const stem = (f) =>
    f
      .split('/')
      .at(-1)
      .replace(/\.[^.]+$/, '')
      .replace(/\.(?:spec|test)$/i, '')
      .toLowerCase();
  if (!index.testsByStem) {
    index.testsByStem = new Map();
    for (const f of index.sources.keys()) {
      if (!/(^|[./_-])(tests?|specs?|__tests__)([./_-]|$)/i.test(f)) continue;
      const key = stem(f);
      if (!index.testsByStem.has(key)) index.testsByStem.set(key, []);
      index.testsByStem.get(key).push(f);
    }
  }
  const paths = files.flatMap((f) => index.testsByStem.get(stem(f)) || []);
  return [...new Set([...impact.tests, ...paths])]
    .filter((f) => index.sources.has(f) && !files.includes(f))
    .slice(0, 10);
}
