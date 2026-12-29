import { reviewSlots, allowance, windowEnd, approvalInfo } from './rollout.mjs';
import { criticalPaths, urgency } from './strategy.mjs';
import { priority } from './intent.mjs';
import { availableParallelism, freemem } from 'node:os';
import { check, fingerprint } from './proposals.mjs';
import { month, integrationCost } from './execution.mjs';
import { checkSnapshot } from './verify.mjs';
import { allocate } from './performance.mjs';
import { balances, costs, fitsTeam, teamReport } from './teams.mjs';
import { taskBook } from './limits.mjs';
import { searchable } from './scope.mjs';

export function capacity(max, cpu = availableParallelism(), bytes = freemem()) {
  return Math.max(1, Math.min(max, cpu * 2, Math.floor(bytes / 67108864)));
}

// Pack one approval envelope. Never add newly unlocked work to an existing approval.
export function select(tasks, phase, options) {
  const { estimate, remaining, total, teams, groupSize, final } = options;
  const locked = new Set(),
    resolved = new Set(),
    blocked = {},
    groups = [],
    queue = [],
    children = new Map();
  const defer = (reason) => (blocked[reason] = (blocked[reason] || 0) + 1);
  for (const t of tasks) {
    if (['review', 'changes', 'checking', 'running', 'waiting'].includes(t.status))
      for (const f of t.files) locked.add(f);
    if (['applied', 'accepted', 'skipped'].includes(t.status)) resolved.add(t.id);
    if (t.status === 'queued')
      for (const id of t.after || []) children.set(id, (children.get(id) || 0) + 1);
  }
  const gain = (t) =>
    (options.rank?.(t) ?? t.priority ?? 3) + Math.min(3, Math.log2(1 + (children.get(t.id) || 0)));
  for (const t of tasks)
    if (t.status === 'queued') {
      if (t.phase !== phase || t.after?.some((id) => !resolved.has(id))) defer('prerequisites');
      else queue.push(t);
    }
  queue.sort((a, b) => gain(b) - gain(a));
  let group,
    chosen = 0,
    amount = 0;
  for (const task of queue) {
    if (chosen >= options.slots) {
      defer('waiting for reviews');
      continue;
    }
    if (chosen >= options.maxTasks) {
      defer('outside sample');
      continue;
    }
    if (task.files.some((f) => locked.has(f))) {
      defer('shared files');
      continue;
    }
    let job;
    try {
      job = estimate(task);
    } catch {
      defer('source or provider rules');
      continue;
    }
    if (!job) {
      defer('provider setup');
      continue;
    }
    if (!group || group.jobs.length === groupSize) group = { jobs: [], tasks: [], amount: 0, final: 0 };
    const n = group.jobs.length + 1;
    let review = 0;
    if (final) {
      try {
        review = final([...group.tasks, task]);
      } catch {
        defer('review size');
        continue;
      }
    }
    const extra = job.amount + review - group.final;
    if (!Number.isSafeInteger(extra) || extra < 0 || extra > total - amount) {
      defer('run or monthly limit');
      continue;
    }
    const room = Math.min(group.room ?? Infinity, remaining(task) - job.amount);
    if (room < Math.ceil(review / n)) {
      defer('task limit');
      continue;
    }
    const candidates = final ? [...group.tasks, task] : [task],
      amounts = final ? [...group.jobs.map((j) => j.amount), job.amount] : [job.amount];
    if (options.book?.blocked(candidates, amounts, review).length) {
      defer('shared task limit');
      continue;
    }
    if (teams.size) {
      const charges = final
        ? costs([...group.tasks, task], [...group.jobs.map((j) => j.amount), job.amount], review)
        : costs([task], [job.amount]);
      if (!fitsTeam(teams, charges)) {
        defer('team limit');
        continue;
      }
      if (!final || n === groupSize)
        for (const [k, v] of charges) if (teams.has(k)) teams.set(k, teams.get(k) - v);
    }
    if (!final || n === groupSize) options.book?.blocked(candidates, amounts, review, true);
    if (n === 1) groups.push(group);
    chosen++;
    group.jobs.push(job);
    group.tasks.push(task);
    group.amount += extra;
    group.room = room;
    group.final = review;
    amount += extra;
    for (const f of task.files) locked.add(f);
  }
  return { groups, amount, blocked };
}

export function prepareRolling(m, index, revision = m.state.revision, canary = false, ceiling = Infinity) {
  check(!m.run && !m.rechecking && !m.rolling, 'Finish the current run first.');
  const { settings, tasks } = m.state;
  const phase = m
    .phaseList()
    .find((p) =>
      tasks.some((t) => t.phase === p.id && !['skipped', 'accepted', 'applied'].includes(t.status)),
    )?.id;
  const policy = m.project.rollout || {};
  const total = Math.min(
    ceiling,
    canary ? Math.round((policy.canaryUSD ?? 2) * 1e6) : Infinity,
    Math.round(settings.cap * 1e6),
    allowance(m).available,
    m.sharedLeft() ?? Infinity,
  );
  const combined = !!(m.checkCount || m.project.finalProfile || m.project.sharedSymbols?.length);
  const paths = criticalPaths(m),
    book = taskBook(m);
  const { groups, amount, blocked } = select(tasks, phase, {
    slots: reviewSlots(m),
    maxTasks: canary ? (policy.canaryTasks ?? 2) : Infinity,
    rank: (t) => priority(m.project, t) + urgency(paths, t),
    total,
    teams: balances(m),
    // Each combined model review budgets up to 48 KiB per task plus its brief.
    groupSize: m.project.finalProfile ? 4 : combined ? 32 : Infinity,
    final: m.project.finalProfile ? (ts) => integrationCost(ts, m.project.finalProfile) : null,
    book,
    remaining: book.balance,
    estimate: (t) => (m.ready([t]) ? m.prepareJob(t, index, false) : null),
  });
  const checkHash = checkSnapshot(m.root, m.checks)?.hash,
    poolMonthly = m.pool?.limit();
  const selected = groups.flatMap((g) => g.tasks),
    jobs = groups.flatMap((g) => g.jobs);
  const recipientsList = m.assignedProfiles(selected);

  const token = fingerprint(
    JSON.stringify([
      'rolling-v1',
      canary,
      m.studio,
      windowEnd(m),
      revision,
      m.root,
      m.pool?.id,
      poolMonthly,
      m.overall(),
      m.record,
      settings,
      month(),
      index.hash,
      checkHash,
      m.profiles,
      m.project,
      selected,
      jobs,
      groups.map((g) => [g.jobs.length, g.final]),
    ]),
  );
  for (const g of groups) {
    g.checkHash = checkHash;
    g.allocation = allocate(g.jobs, m.profiles, capacity(settings.parallel), amount, total);
  }
  const preview = {
    canary,
    editApproval: !canary && m.studio?.['auto-approve'] && m.studio?.['auto-review']
      ? fingerprint('allow-clean-edits:' + token) : undefined,
    ...approvalInfo(m, amount),
    token,
    project: m.project.name,
    phase,
    count: jobs.length,
    workers: groups.reduce((n, g) => Math.max(n, g.allocation.workers), 0),
    groups: groups.length,
    hosts: m.plugins.manifest?.hosts,
    reserveUSD: amount / 1e6,
    blocked,
    department: m.project.department,
    teamLimits: m.project.teamLimits,
    checks: m.checks?.scripts.map((s) => s.name),
    record: !!m.record,
    providers: recipientsList.map(({ name, model, type, url, image }) => ({
      name,
      model,
      type,
      url,
      image,
    })),
    searchable: searchable(m.project, selected, index),
    assignments: jobs.map((j, i) => ({
      id: j.id,
      title: selected[i].title,
      area: selected[i].area,
      files: selected[i].files,
      workerTools: m.project.workerTools?.(selected[i]),
      profile: j.profile,
      reviewerIds: j.reviewerIds,
      seed: j.seed,
      lead: j.reviewLead,
      reason: j.routeReason,
      depth: paths.get(j.id).depth,
      typicalMs: paths.get(j.id).ms,
      difficulty: j.difficulty.score,
      reserveUSD: j.amount / 1e6,
    })),
    combinedReviewUSD: groups.reduce((n, g) => n + g.final, 0) / 1e6,
  };
  return { preview, groups, poolMonthly, amount };
}
export function rollingStatus(m) {
  const last = m.state.schedule;
  const counts = {},
    resume = [];
  if (last) {
    const ids = new Set(last.ids);
    for (const t of m.state.tasks)
      if (ids.has(t.id)) {
        counts[t.status] = (counts[t.status] || 0) + 1;
        if (t.status === 'queued') resume.push(t.id);
      }
  }
  return {
    project: m.project.name,
    phase: last?.phase,
    stage: last?.stage,
    counts,
    remaining: resume.length,
    started: last?.started,
    budget: m.budget(),
    teams: teamReport(m),
  };
}

// Local assistants can request a drain without sharing the console URL or opening a second writer.
import { existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
function pausePath(m) {
  const id = m.state.schedule?.id;
  check(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id), 'No rolling queue to pause.');
  return join(m.dir, 'pause-' + id);
}
export function requestPause(m) {
  const file = pausePath(m);
  check(
    m.state.schedule.stage === 'running' && existsSync(join(m.dir, 'console.lock')),
    'No active rolling queue.',
  );
  try {
    writeFileSync(file, 'pause', { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  return { project: m.project.name, requested: true };
}
export function checkPause(m) {
  const file = pausePath(m);
  if (existsSync(file)) {
    if (!m.rolling.pause) m.pauseRolling();
    unlinkSync(file);
  }
}
