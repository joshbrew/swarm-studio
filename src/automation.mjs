import { check, fingerprint } from './proposals.mjs';
import { work } from './execution.mjs';
import { workspace } from './index.mjs';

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
    assignment: (t) => m.assignment(t),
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
  const preview = {
    ids,
    expiresAt: plan.expiresAt,
    confirmUSD: plan.confirmUSD,
    approval: fingerprint(JSON.stringify(['headless', plan.token, options.monthly])),
    project: m.project.name,
    limits: { ...m.state.settings, poolMonthly: plan.poolMonthly, sharedMonthly: m.overall() },
    reserveUSD: plan.amount / 1e6,
    overCap: plan.overCap,
    ready: plan.enough && !plan.missingKeys.length && !plan.missingModels.length,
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
export async function rollingCLI(root, options, approval) {
  const session = workspace([root], { ...options, inspect: true });
  const m = session();
  let preview;
  try {
    preview = prepareRolling(m, m.index(), m.state.revision + 1, options.canary).preview;
  } finally {
    session.close();
  }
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
    host.startRolling(approval, options.canary, options.confirmUSD);
    await host.finished;
    return { ...rollingStatus(host), applied: false };
  } finally {
    process.off('SIGINT', pause);
    process.off('SIGTERM', pause);
    writer.close();
  }
}
