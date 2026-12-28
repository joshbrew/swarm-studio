import { impact, permitted } from './scope.mjs';
import { peakInput } from './proposals.mjs';
import { priority } from './intent.mjs';

export function economyRoute(m, t) {
  const pool = m.project.economy,
    index = m.strategySnapshot;
  if (
    !pool?.length ||
    !index ||
    t.files.length !== 1 ||
    t.seed ||
    t.feedback ||
    t.after?.length ||
    t.testFiles?.length ||
    t.specialist ||
    t.refine ||
    t.attempt ||
    t.provider ||
    t.contextGroup ||
    t.brief.length > 450 ||
    t.acceptance?.length > 2 ||
    m.project.teamChoice?.(m.project.workerPools, t.area)
  )
    return;
  const file = t.files[0],
    text = index.sources.get(file);
  if (
    !text ||
    Buffer.byteLength(text) > 12000 ||
    impact(index, t.files).count > 2 ||
    /auth|secur|payment|billing|privacy|credential|permission|migration|crypt|checkout|refund|token/i.test(
      [file, t.area, t.title, t.brief].join(' '),
    )
  )
    return;
  const cost = (p) => peakInput(p) + p.rates[1];
  const eligible = m.profiles.filter(
    (p) =>
      pool.includes(p.name) &&
      !p.placeholder &&
      (!p.keyEnv || m.keys.get(p.name)) &&
      !p.chain?.length &&
      permitted([p], file) &&
      (!p.permissions || p.permissions.stages.includes('edits')) &&
      peakInput(p) <= peakInput(m.primary) &&
      p.rates[1] <= m.primary.rates[1] &&
      cost(p) < cost(m.primary),
  );
  const best = eligible.sort((a, b) => cost(a) - cost(b))[0];
  if (best) return { name: best.name, reason: 'Economy · small independent task with limited impact' };
}

// Reverse topological pass. Only unresolved work contributes to a chain.
export function criticalPaths(m) {
  const history = new Map();
  for (const row of m.state.ledger.slice(-500)) {
    if (
      !row.files ||
      !row.elapsed ||
      row.held ||
      !['accepted', 'applied', 'review'].includes(row.outcome)
    )
      continue;
    const times = history.get(row.area) || [];
    times.push(row.elapsed);
    history.set(row.area, times);
  }
  // Deprioritize areas with repeated unresolved failures until the operator intervenes.
  const failures = new Map();
  for (const t of m.state.tasks)
    if (t.status === 'failed') failures.set(t.area, 1 + (failures.get(t.area) || 0));
  const medians = new Map();
  for (const [area, times] of history)
    if (times.length >= 3) medians.set(area, times.sort((a, b) => a - b)[Math.floor(times.length / 2)]);
  const nodes = new Map();
  for (const t of m.state.tasks)
    if (!['skipped', 'accepted', 'applied'].includes(t.status)) {
      const ms = medians.get(t.area);
      nodes.set(t.id, {
        failures: failures.get(t.area) || 0,
        task: t,
        ms,
        depth: 1,
        left: 0,
        duration: ms || 0,
        dependents: 0,
      });
    }
  for (const n of nodes.values())
    for (const id of n.task.after || []) {
      const p = nodes.get(id);
      if (p) {
        p.left++;
        p.dependents++;
      }
    }
  const leaves = [...nodes.values()].filter((n) => !n.left);
  for (const n of leaves)
    for (const id of n.task.after || []) {
      const p = nodes.get(id);
      if (!p) continue;
      p.depth = Math.max(p.depth, 1 + n.depth);
      p.duration = Math.max(p.duration, (p.ms || 0) + n.duration);
      if (!--p.left) leaves.push(p);
    }
  return nodes;
}
export function urgency(paths, t) {
  const n = paths.get(t.id);
  if (!n) return 0;
  return (
    Math.min(2, Math.log2(n.depth) * 0.5) +
    Math.min(0.45, n.duration / 600000) -
    (n.failures >= 2 ? 1 : 0)
  );
}
export function nextSteps(m) {
  const paths = criticalPaths(m),
    held = m.state.ledger.filter((e) => e.held).length;
  const ready = [],
    waiting = [],
    decisions = [];
  const locks = new Map();
  for (const { task } of paths.values())
    if (['changes', 'review', 'waiting', 'checking', 'running'].includes(task.status))
      for (const f of task.files) locks.set(f, task.id);
  const phase = m.project.phases.find((p) =>
    m.state.tasks.some((t) => t.phase === p.id && paths.has(t.id)),
  )?.id;
  for (const n of paths.values()) {
    const t = n.task;
    if (t.status !== 'queued') {
      if (decisions.length < 10 && !['checking', 'waiting', 'running'].includes(t.status))
        decisions.push({ id: t.id, status: t.status, blocks: n.dependents });
      continue;
    }
    const blocked = [
      ...new Set([
        ...(t.after || []).filter((id) => paths.has(id)),
        ...t.files.map((f) => locks.get(f)).filter(Boolean),
      ]),
    ];
    if (t.phase !== phase || blocked.length) {
      if (waiting.length < 10) waiting.push({ id: t.id, blocked, phase: t.phase });
      continue;
    }
    ready.push({
      id: t.id,
      score: priority(m.project, t) + urgency(paths, t) + Math.min(3, Math.log2(1 + n.dependents)),
      areaFailures: n.failures,
      depth: n.depth,
      unlocks: n.dependents,
      typicalMs: n.ms,
    });
  }
  ready.sort((a, b) => b.score - a.score);
  return {
    phase,
    held,
    lastRecovery: m.state.lastRecovery,
    ready: ready.slice(0, 10),
    decisions,
    waiting,
    action: m.run
      ? 'Monitor active work. Pending reservations can change as requests finish.'
      : held
        ? 'Confirm outstanding provider charges.'
        : decisions.length
          ? 'Review outstanding decisions before dependent work.'
          : ready.length
            ? 'Preview the next batch and verify scope and cost.'
            : paths.size
              ? 'Wait for active work or resolve prerequisites.'
              : 'Run final checks.',
  };
}
