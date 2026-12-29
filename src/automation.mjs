import { check, fingerprint } from './proposals.mjs';
import { work } from './execution.mjs';
import { workspace } from './index.mjs';
import { queueLocked } from './recovery.mjs';
import { checkSnapshot } from './verify.mjs';
import { submitTask, validateDelegation } from './mcp.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Replay the individual editor and review pipeline. No billing, tools, scripts or queue changes.
export async function replay(m, id) {
  check(m.inspect && !m.plugins.manifest, 'Use a read-only project without host extensions.');
  const task = structuredClone(m.task(id));
  check(task.attempt, 'Choose a recorded task.');
  const recording = m.readArtifact(task.attempt, 'replay');
  const saved = m.readArtifact(task.attempt);
  const index = m.index();
  check(index.hash === recording.index, 'Sources changed since recording.');
  const { calls, profile, guidanceHash } = recording;
  const run = {
    stopRound: recording.stopRound,
    index,
    ids: [id],
    replaying: [...saved.history, saved].map((r) => r.checks),
    baseline: recording.baseline,
  };
  const entry = { savedBytes: 0 };
  let used = 0;
  const bill = {
    entry,
    async call(body) {
      const item = calls[used++];
      check(item?.hash === fingerprint(JSON.stringify(m.mask(body))), 'Replay input changed.');
      return item.result;
    },
  };
  const offline = {
    save() {},
    project: m.project,
    assignment: (t) => ({...m.assignment(t),workerTools:recording.workerTools}),
    mask: m.mask,
    lookups: new Map(),
  };
  const r = await work(
    offline,
    task,
    {
      seedEdits: recording.seedEdits,
      hard: recording.hard,
      profile,
      guidanceHash,
      hashes: saved.hashes,
      saved: 0,
    },
    run,
    m.scope(task),
    bill,
    new AbortController(),
  );
  const digest = (x) => fingerprint(JSON.stringify([x.proposal, x.reports, x.checks, x.stalled]));
  check(used === calls.length && digest(r) === digest(saved), 'Replay diverged from saved proposal.');
  return {
    task: id,
    matched: true,
    responses: used,
    edits: r.proposal.edits.length,
    checks: 'recorded',
    spentUSD: 0,
  };
}

// A single queue handoff. Do not open credential stores, load host extensions,
// start workers or recover an interrupted edit on behalf of a delegate.
export function delegateCLI(root, { env, monthly, budgetFile }, args) {
  validateDelegation(args);
  const open = inspect => workspace([root], { env, monthly, budgetFile, inspect, queueOnly: true });
  const reader = open(true);
  try {
    const manager = reader();
    if (queueLocked(manager.dir)) return submitTask(manager, args, true);
    let writer;
    try {
      writer = open(false);
    } catch (error) {
      // The advisory read and writer acquisition can race another console.
      if (!queueLocked(manager.dir)) throw error;
      return submitTask(manager, args, true);
    }
    try {
      return submitTask(writer(), args);
    } finally {
      writer.close();
    }
  } finally {
    reader.close();
  }
}

export async function headless(root, options, ids, approval) {
  check(
    ids.length && ids.length <= 32 && ids.every((id) => /^[\w-]{1,80}$/.test(id)),
    'Provide 1–32 comma-separated task IDs.',
  );
  const open = (inspect) => workspace([root], { ...options, inspect, queueOnly: true });
  const inspect = open(true);
  const m = inspect();
  // A writer increments the queue revision exactly once when it acquires the lock.
  const plan = m.plan(ids, false, m.index(), m.state.revision + 1);
  const locked = queueLocked(m.dir);
  const preview = {
    ids,
    expiresAt: plan.expiresAt,
    confirmUSD: plan.confirmUSD,
    approval: fingerprint(JSON.stringify(['headless', plan.token, options.monthly])),
    project: m.project.name,
    limits: { ...m.state.settings, poolMonthly: plan.poolMonthly, sharedMonthly: m.overall() },
    reserveUSD: plan.amount / 1e6,
    overCap: plan.overCap,
    backlogBlocked: plan.backlogBlocked,
    teamBlocked: plan.teamBlocked,
    workers: plan.allocation.workers,
    workerLimits: plan.allocation.reasons,
    queueLocked: locked,
    ready: !locked && plan.enough && !plan.missingKeys.length && !plan.missingModels.length,
    missingKeys: plan.missingKeys,
    missingModels: plan.missingModels,
    conflicts: plan.conflicts,
    jobs: plan.jobs.map(
      ({
        id,
        difficulty,
        reviewerIds,
        profile,
        route,
        contextGroup,
        hashes,
        refine,
        prior,
        lessons,
        tests,
        hard,
      }) => ({
        tests,
        hard,
        id,
        title: m.task(id).title,
        workerTools: m.project.workerTools(m.task(id)),
        difficulty,
        reviewerIds,
        profile,
        route,
        contextGroup,
        refine,
        enabledNotes: lessons.length,
        findingsFrom: prior.map((r) => r[0]),
        files: Object.keys(hashes),
      }),
    ),
    searchable: plan.searchable,
    recipients: m
      .assignedProfiles(ids.map((id) => m.task(id)))
      .map((p) => ({ name: p.name, model: p.model, type: p.type, image: p.image, url: p.url })),
    checks: m.view().verification,
    checkImage: m.checks?.image,
    record: !!m.record,
    autoSplit: !!m.project.autoSplit,
  };
  if (approval === undefined) return preview;
  check(!locked, 'Close the other Swarm Studio console for this project before running headless.');
  check(
    approval === preview.approval && preview.ready,
    'Preview the current headless plan and explicitly approve its exact token.',
  );
  const session = open(false),
    manager = session();
  try {
    manager.start({ ids, trial: false, token: plan.token, confirmUSD: options.confirmUSD });
    await manager.finished;
    const tasks = ids.map((id) => ({ id, status: manager.task(id).status }));
    return {
      tasks,
      ok: tasks.every((t) => t.status === 'review'),
      applied: false,
      budget: manager.budget(),
    };
  } finally {
    session.close();
  }
}

import { prepareRolling, rollingStatus } from './rolling.mjs';
import { windowEnd } from './rollout.mjs';

// Plan only disjoint, already-ready work. In the projection, earlier workers
// consume their full reservations and occupy review slots, never unlock tasks.
function planSeries(host, index, revision, limit) {
  const shadow = Object.create(host);
  const tasks = host.state.tasks.map(t => ({ ...t }));
  const ledger = host.state.ledger.slice();
  shadow.state = { ...host.state, tasks, ledger };
  const month = host.budget().month;
  const batches = [], signatures = [];
  const ceiling = Math.min(limit, host.sharedLeft() ?? Infinity);
  let reserved = 0;
  while (reserved < ceiling && batches.length < 32) {
    const { preview, groups, amount } = prepareRolling(shadow, index, revision, false, ceiling - reserved);
    if (!preview.count) break;
    const { token, editApproval, ...details } = preview;
    signatures.push(token);
    batches.push(details);
    reserved += amount;
    for (const group of groups) {
      for (const [i, task] of group.tasks.entries()) {
        task.status = 'review';
        ledger.push({ task: task.id, files: task.files, area: task.area, month, held: false,
          amount: group.jobs[i].amount, outcome: 'review' });
      }
      if (group.final) ledger.push({ participants: group.tasks.map(t => t.id),
        month, held: false, amount: group.final, outcome: 'review' });
    }
  }
  const token = fingerprint(JSON.stringify(['series-v1', revision, limit, signatures]));
  return { signatures, revision, view: { token, batches, limitUSD: limit / 1e6,
    reserveUSD: reserved / 1e6, confirmUSD: (reserved / 1e6).toFixed(6), applied: false } };
}

export async function seriesCLI(root, options, usd, approval) {
  if (approval !== undefined) {
    const plan = await seriesCLI(root, options, usd);
    check(plan.batches.length && approval === plan.token && options.confirmUSD === plan.confirmUSD,
      'Preview the exact series and confirm its total.');
  }
  return continuousCLI(root, options, usd, approval === undefined, { approval });
}

// A foreground operator can authorize a finite set of work by budget
// instead of confirming each reservation. This is never a project setting.
export async function continuousCLI(root, options, usd, previewOnly = false, series = null) {
  const limit = Math.round(Number(usd) * 1e6);
  check(typeof usd === 'string' && /^\d+(?:\.\d{1,6})?$/.test(usd) &&
    Number.isSafeInteger(limit) && limit > 0, 'Specify a positive USD limit (up to six decimals).');
  check(!options.editApproval && !options.canary, 'Continuous queues cannot approve edits or trials.');
  const session = workspace([root], {...options, inspect:previewOnly});
  const host = session();
  let stopped = false;
  const pause = () => {
    stopped = true;
    if (host.rolling && host.run && !host.rolling.pause) host.pauseRolling();
  };
  process.on('SIGINT',pause);
  process.on('SIGTERM',pause);
  try {
    const settings = () => {
      try { return fingerprint(readFileSync(join(host.root, 'swarm.config.json'), 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
    };
    const initial = host.budget(), sources = host.index().hash, config = settings();
    const checks = checkSnapshot(host.root, host.checks)?.hash;
    check(!initial.held, 'Settle pending charges before continuous work.');
    const schedule = series && planSeries(host, host.index(), host.state.revision + (previewOnly ? 1 : 0), limit);
    if (schedule) {
      if (previewOnly) return schedule.view;
      check(schedule.signatures.length && series.approval === schedule.view.token &&
        options.confirmUSD === schedule.view.confirmUSD, 'Preview the exact series and confirm its total.');
    }
    const eligible = new Set(host.state.tasks.filter(t=>t.status==='queued').map(t=>t.id));
    const batches = [];
    const result = (reason,blocked) => ({reason,blocked,limitUSD:limit/1e6,batches,
      applied:false,budget:host.budget()});
    while (!stopped) {
      if (schedule && batches.length === schedule.signatures.length) return result('series complete');
      const budget = host.budget();
      if (budget.month !== initial.month || budget.held) return result('billing boundary');
      const remaining = limit - (budget.used-initial.used);
      if (remaining <= 0) return result('session limit');
      const snapshot = host.index();
      if (snapshot.hash !== sources || settings() !== config) return result('sources or settings changed');
      const expected = schedule?.view.batches[batches.length];
      const ceiling = expected ? Math.min(remaining, Math.round(expected.reserveUSD * 1e6)) : remaining;
      // Compare against the original approved plan at its starting revision.
      // Execution still uses the current revision and all normal rolling guards.
      if (schedule && prepareRolling(host, snapshot, schedule.revision, false, ceiling).preview.token !==
          schedule.signatures[batches.length]) return result('series changed');
      const {preview,groups} = prepareRolling(host,snapshot,host.state.revision,false,ceiling);
      // Compare the exact check snapshot bound to the next rolling token.
      // A changed helper or support file must not be silently re-approved.
      if (groups.some(group => group.checkHash !== checks)) return result('checks changed');
      if (previewOnly) {
        const {token,editApproval,...details} = preview;
        return {...details,limitUSD:limit/1e6,previewOnly:true,applied:false};
      }
      if (!preview.count) return result('no eligible work',preview.blocked);
      const ids = preview.assignments.map(a=>a.id);
      check(ids.every(id=>eligible.has(id)), 'Queue changed during continuous work.');
      for(const id of ids) eligible.delete(id);
      host.startRolling(preview.token,false,preview.confirmUSD,undefined,ceiling);
      await host.finished;
      const status = rollingStatus(host);
      batches.push({ids,counts:status.counts,reservedUSD:preview.reserveUSD});
      if (status.stage !== 'finished' || ids.some(id=>host.task(id).status!=='review'))
        return result('review required');
    }
    return result('paused');
  } finally {
    process.off('SIGINT',pause);
    process.off('SIGTERM',pause);
    session.close();
  }
}

export function applyCLI(root, options, id, approval) {
  const preview = (m, revision) => {
    const task = m.task(id);
    check(!m.run && !m.rechecking && !m.budget().held, 'Finish work and resolve holds before applying.');
    const group = m.group(task);
    const {combined, currentIndex} = m.apply(task, group, true);
    const proposals = group.map((t) => ({id:t.id, title:t.title, review:m.review(t.id)}));
    const token = fingerprint(JSON.stringify(['apply-v1',m.root,revision,windowEnd(m),id,
      currentIndex.hash, proposals, [...combined]]));
    return {token, files:[...combined.keys()], proposals};
  };
  const session = workspace([root], {...options, inspect:true});
  try {
    const p = preview(session(), session().state.revision + 1);
    if (approval === undefined) return p;
    check(p.token === approval, 'Preview and approve these exact proposals.');
  } finally {
    session.close();
  }
  const writer = workspace([root], options);
  try {
    const host = writer();
    const p = preview(host, host.state.revision);
    check(p.token === approval, 'Proposals changed. Preview again.');
    host.command('apply', {id});
    return {files:p.files, tasks:p.proposals.map(({id}) => ({id, status:host.task(id).status}))};
  } finally {
    writer.close();
  }
}

export async function rollingCLI(root, options, approval) {
  const session = workspace([root], { ...options, inspect: true });
  const m = session();
  let preview;
  try {
    preview = prepareRolling(m, m.index(), m.state.revision + 1, options.canary).preview;
  } finally {
    session.close();
  }
  check(options.editApproval === undefined || (approval && options.editApproval === preview.editApproval),
    'Preview and authorize clean edits for this exact queue.');
  if (approval === undefined) return preview;
  check(preview.count && approval === preview.token, 'Preview and approve this exact rolling queue.');
  const writer = workspace([root], options),
    host = writer();
  const pause = () => {
    if (host.rolling && host.run) host.pauseRolling();
  };
  process.on('SIGINT', pause);
  process.on('SIGTERM', pause);
  try {
    host.startRolling(approval, options.canary, options.confirmUSD, options.editApproval);
    await host.finished;
    const status = rollingStatus(host);
    return { ...status, applied: !!status.counts.applied };
  } finally {
    process.off('SIGINT', pause);
    process.off('SIGTERM', pause);
    writer.close();
  }
}
