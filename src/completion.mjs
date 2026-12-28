import { runAnalysis } from './run-analysis.mjs';
import { daily } from './daily.mjs';
import { allowance } from './rollout.mjs';
import { criticalPaths } from './strategy.mjs';
import { receipts } from './receipts.mjs';

function median(a) {
  a.sort((x, y) => x - y);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
}
const usd = (n) => n / 1e6;
const done = new Set(['accepted', 'applied', 'skipped']);
const trouble = new Set(['failed', 'changes', 'stopped', 'review']);
function accumulate(map, key, init) {
  if (!map.has(key)) map.set(key, init());
  return map.get(key);
}
export function completion(m, since) {
  const { ledger, tasks } = m.state,
    b = m.budget(),
    pace = allowance(m);
  const teams = new Map(),
    causes = new Map(),
    symbols = new Map(),
    metrics = new Map();
  const current = new Map(tasks.map((t) => [t.attempt, t]));
  const inbox = [],
    flaky = [],
    decisions = [],
    sample = m.state.lastCanary;
  const trial = sample && {
    ...sample,
    unit: 'millionths of USD',
    spent: 0,
    held: 0,
    passed: 0,
    attempted: 0,
  };
  let skipped = 0,
    completed = 0;
  for (const t of tasks) {
    if (t.status === 'skipped') skipped++;
    else if (done.has(t.status)) completed++;
    if (trouble.has(t.status)) inbox.push({ id: t.id, title: t.title, status: t.status });
  }
  for (const row of ledger) {
    const task = current.get(row.id);
    if (trial && trial.batches.includes(row.batch)) {
      trial[row.held ? 'held' : 'spent'] += row.amount;
      if (row.files) {
        trial.attempted++;
        if (['review', 'applied', 'accepted'].includes(row.outcome)) trial.passed++;
      }
    }
    if (row.month === b.month) {
      const areas = row.teams?.length ? row.teams : [row.team || row.area || 'Other'];
      for (const [i, area] of areas.entries()) {
        const team = accumulate(teams, area, () => ({
          area,
          spent: 0,
          held: 0,
          accepted: 0,
          verified: 0,
        }));
        team[row.held ? 'held' : 'spent'] +=
          Math.floor(row.amount / areas.length) + Number(i < row.amount % areas.length);
        if (row.files && row.outcome === 'applied') {
          team.accepted++;
          if (row.verified) team.verified++;
        }
      }
    }
    if (row.held && !m.run)
      inbox.push({ id: task?.id, title: 'Check provider charge for ' + row.task, status: 'charge' });
    if (!row.files) continue;
    if (task && trouble.has(task.status)) {
      if (row.failures?.length && task.status === 'changes')
        accumulate(causes, 'Matching failure · ' + row.failures.at(-1).slice(0, 12), () => []).push(
          task.id,
        );
      const failed = [...(row.checks || []), ...(row.combined?.checks || [])].filter((c) => !c.pass);
      const labels = [
        ...failed.map((c) => 'Check · ' + c.name),
        ...(row.reviewers || [])
          .filter((r) => r.decision === 'changes')
          .map((r) => 'Reviewer · ' + r.id),
      ];
      if (task.status === 'failed') labels.push('Failed attempts · ' + row.profile);
      if (row.combined?.passed === false) labels.push('Combined review · ' + row.batch);
      for (const label of new Set(labels)) accumulate(causes, label, () => []).push(task.id);
      if (row.questions)
        inbox.push({ id: task.id, title: 'Answer worker question · ' + task.title, status: 'question' });
    }
    if (task && ['review', 'applied'].includes(task.status))
      for (const c of row.contracts || []) {
        const values = accumulate(symbols, c.name, () => new Map());
        values.set(c.file, c.hash);
      }
    const release = row.release || 'Unlabeled';

    for (const c of [...(row.checks || []), ...(row.combined?.checks || []).filter((x) => x.flaky)]) {
      if (c.flaky)
        flaky.push({ task: row.task, check: c.name, passed: c.successes, samples: c.samples, release });
      if (row.outcome === 'applied')
        for (const v of c.metrics || []) {
          const key = JSON.stringify([row.area, c.name, v.name]);
          const series = accumulate(metrics, key, () => new Map());
          accumulate(series, release, () => []).push(v.after);
        }
    }
    if (task && row.outcome) {
      const failed = row.checks?.find((c) => !c.pass && !c.deferred);
      const why = failed
        ? 'Check failed · ' + failed.name
        : row.reviewers?.some((r) => r.decision === 'changes')
          ? 'A reviewer requested changes.'
          : row.outcome === 'review'
            ? 'Ready for your approval.'
            : row.outcome === 'applied'
              ? 'Approved changes were written.'
              : row.outcome === 'rejected'
                ? 'Returned for revision.'
                : row.outcome === 'accepted'
                  ? 'Completed without edits.'
                  : row.outcome === 'failed'
                    ? 'Worker failed. Inspect the task before retrying.'
                    : 'Current outcome · ' + row.outcome;
      decisions.push({
        why,
        id: task.id,
        outcome: row.outcome,
        model: row.profile,
        reason: row.routeReason || row.route,
        concurrency: row.concurrency,
        reusedSearch: !!row.reusedSearch,
        savedBytes: row.savedBytes || 0,
        changed: row.changed?.length || 0,
        checks: row.checks?.filter((c) => !c.deferred).length || 0,
        vetoes: row.reviewers?.filter((r) => r.decision === 'changes').length || 0,
      });
    }
  }
  const conflicts = [...symbols]
    .filter(([, v]) => new Set(v.values()).size > 1)
    .map(([name, v]) => ({ name, files: [...v.keys()] }));
  const patterns = [...causes]
    .filter(([, ids]) => ids.length > 1)
    .map(([label, ids]) => ({ label, ids }))
    .sort((a, b) => b.ids.length - a.ids.length);
  const trends = [];
  for (const [key, series] of metrics) {
    const [area, check, metric] = JSON.parse(key);
    const points = [...series].map(([release, a]) => ({ release, value: median(a), samples: a.length }));
    if (points.length > 1) {
      const delta = points.at(-1).value - points.at(-2).value;
      trends.push({ area, check, metric, points, delta, regression: delta > 0 });
    }
  }
  const paths = criticalPaths(m),
    timeline = [];
  let elapsed = 0,
    incomplete = false;
  for (const phase of m.project.phases) {
    const pending = [...paths.values()].filter(
      (n) =>
        n.task.phase === phase.id &&
        ['queued', 'waiting', 'running', 'checking'].includes(n.task.status),
    );
    if (!pending.length) continue;
    const unknown = pending.filter((n) => !n.ms).length;
    incomplete ||= !!unknown;
    const waves = Math.min(m.state.settings.parallel, pending.length);
    const total = pending.reduce((sum, n) => sum + (n.ms || 0), 0);
    const depth = new Map();
    for (const n of pending.sort((a, b) => a.depth - b.depth)) {
      const longest = n.task.after || [];
      for (const dep of longest)
        depth.set(dep, Math.max(depth.get(dep) || 0, (n.ms || 0) + (depth.get(n.task.id) || 0)));
    }
    const chain = pending.reduce((v, n) => Math.max(v, (depth.get(n.task.id) || 0) + (n.ms || 0)), 0);
    elapsed += Math.ceil(Math.max(total / waves, chain));
    timeline.push({
      phase: phase.label,
      tasks: pending.length,
      unknown,
      finishMs: incomplete ? null : elapsed,
    });
  }
  const accounting = [...teams.values()].map((t) => ({
    area: t.area,
    spentUSD: usd(t.spent),
    heldUSD: usd(t.held),
    applied: t.accepted,
    verified: t.verified,
    costPerAppliedUSD: t.accepted ? usd(t.spent) / t.accepted : null,
    verifiedPerDollar: t.spent ? t.verified / usd(t.spent) : null,
  }));
  if (trial)
    trial.next = trial.held
      ? 'Reconcile charges before continuing.'
      : trial.passed !== trial.ids.length
        ? 'Resolve the sample failures before expanding.'
        : 'Review sample changes, then preview a larger batch.';
  const audit = ledger.findLast((r) => r.auditOf === 'project');
  const receipt = receipts(m);
  return {
    schema: 1,
    digest: daily(m, inbox, pace, since),
    runAnalysis: runAnalysis(ledger),
    project: m.project.name,
    revision: m.state.revision,
    month: b.month,
    generated: new Date().toISOString(),
    release: m.project.release,
    history: { count: receipt.count, head: receipt.head },
    completed,
    skipped,
    total: tasks.length,
    inbox,
    patterns,
    conflicts,
    flaky,
    decisions,
    teams: accounting,
    timeline,
    trends,
    trial,
    qualityPause: m.state.qualityPause,
    projectReview: audit && { at: audit.started, decision: audit.verdict || audit.outcome },
    pacing: {
      daysLeft: pace.daysLeft,
      perDayUSD: usd(pace.perDay),
      availableUSD: usd(Math.min(pace.available, m.sharedLeft?.() ?? Infinity)),
      exposedUSD: usd(pace.exposed),
      riskLeftUSD: Number.isFinite(pace.riskLeft) ? usd(pace.riskLeft) : null,
      reviewUSD: usd(pace.review),
      repairUSD: usd(pace.repairs),
    },
    basis:
      'Timing uses recent area medians and configured slots. Human review and external waits are excluded. Return measures verified edits per dollar. Cost uses configured rates. Patterns are investigation leads.',
  };
}
