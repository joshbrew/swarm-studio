import { allowance, windowEnd, approvalInfo, confirmCost } from './rollout.mjs';
import { monitor } from './emergency.mjs';
import { allowTools, allowStage } from './permissions.mjs';
import { checkHosts } from './hosts.mjs';
import { manifest, closeManifest } from './receipts.mjs';
import { withinTeams } from './teams.mjs';
import { taskBalance } from './limits.mjs';
import { regression } from './assurance.mjs';
import { randomUUID } from 'node:crypto';
import {
  atomic,
  check,
  fingerprint,
  requestBody,
  requestCost,
  validate,
  sensitive,
} from './proposals.mjs';
import { checkFocus, excerpts } from './context.mjs';
import { account, month } from './execution.mjs';
import { checkSnapshot, verify, linkCheck } from './verify.mjs';
import { consistencyChecks } from './planning.mjs';
import { permitted } from './scope.mjs';

// One immutable editing prompt per comparison. No scouting, retries, review or apply path.
function setup(m, { id, names }) {
  check(
    !m.run &&
      Array.isArray(names) &&
      names.length >= 2 &&
      names.length <= 6 &&
      names.length === new Set(names).size,
    'Select 2–6 distinct profiles.',
  );
  const t = m.task(id);
  check(
    ['queued', 'failed', 'stopped'].includes(t.status) &&
      !m.project.phases.some((p, i) => p.id === t.phase && m.phaseList()[i].blockedBy) &&
      !(t.after || []).some((k) => !['applied', 'accepted', 'skipped'].includes(m.task(k).status)),
    'Choose an unlocked task.',
  );
  const profiles = names.map((name) => m.profiles.find((p) => p.name === name));
  check(
    profiles.every(Boolean) && t.files.every((f) => permitted(profiles, f)),
    'Check profile file permissions.',
  );
  for (const p of profiles) {
    allowStage(p, 'edits');
    checkHosts(m.project, p, t.area);
  }
  check(
    (m.plugins.manifest?.tools || []).every((name) => allowTools(profiles, name)),
    'Comparison profiles must permit the same context tools.',
  );
  const index = m.index(),
    sources = m.scope(t),
    selected = excerpts(m.assignment(t), sources);
  const body = m.mask(requestBody({ ...m.assignment(t), prior: [] }, selected));
  const checkHash = checkSnapshot(m.root, m.checks)?.hash;
  const jobs = profiles.map((p) => ({
    profile: p.name,
    model: p.model,
    amount: requestCost(body, 0, p),
    ready: !p.placeholder && (!p.keyEnv || !!m.keys.get(p.name)),
  }));
  const amount = jobs.reduce((s, j) => s + j.amount, 0);
  const ready =
    jobs.every((j) => j.ready) &&
    withinTeams(m, [t], [amount]) &&
    amount <=
      Math.min(
        taskBalance(m, t),
        m.sharedLeft?.() ?? Infinity,
        allowance(m).available,
        Math.round(m.state.settings.cap * 1e6),
      );
  const poolMonthly = m.pool?.limit();
  const token = fingerprint(
    JSON.stringify([
      m.state.revision,
      windowEnd(m),
      m.project.rollout,
      m.plugins.manifest,
      m.pool?.id,
      poolMonthly,
      id,
      month(),
      jobs,
      profiles,
      body,
      index.hash,
      checkHash,
    ]),
  );
  return {
    plan: {
      jobs,
      hosts: m.plugins.manifest?.hosts,
      poolMonthly,
      amount,
      ready,
      ...approvalInfo(m, amount),
      token,
      files: t.files,
      preview: { instructions: body.instructions, input: JSON.parse(body.input) },
    },
    index,
    sources,
    selected,
    checkHash,
    profiles,
    body,
  };
}
export const comparePreview = (m, data) => setup(m, data).plan;
export function compare(m, data) {
  m.writable();
  const { plan, index, sources, selected, checkHash, profiles, body } = setup(m, data);
  confirmCost(m, plan.amount, data.confirmUSD);
  check(plan.ready && plan.token === data.token, 'Comparison changed or exceeds limits. Preview again.');
  const run = {
    ids: [],
    modelCount: profiles.length,
    trial: false,
    started: Date.now(),
    batch: randomUUID(),
    stage: 'Benchmark',
    month: month(),
    jobs: [...plan.jobs],
    workers: 1,
  };
  manifest(m, run, { ...plan, checkHash }, index, [data.id]);
  const base = basis(m, m.task(data.id), index);
  const ctrl = new AbortController();
  m.reserveShared(plan);
  m.controllers.set(run.batch, ctrl);
  const done = monitor(m, run.batch, () => m.stop());
  m.run = run;
  m.save('Benchmark started · ' + data.id);
  m.finished = (async () => {
    for (const p of profiles) {
      if (run.stopping) break;
      const job = run.jobs.shift();
      // A comparison measures only the named model, even when it has configured fallbacks.
      const bill = account(m, run, { id: run.batch, area: m.task(data.id).area }, job, {
        ...p,
        chain: [],
      });
      bill.entry.team = m.task(data.id).area;
      const bench = (bill.entry.benchmark = { task: data.id, basis: base });
      let status = 'failed';
      try {
        const proposal = await bill.call(body, null, ctrl);
        check(
          !sensitive(JSON.stringify(proposal)) && !JSON.stringify(proposal).includes('[redacted]'),
          'Masked response',
        );
        const changes = await validate(sources, proposal);
        checkFocus(selected, proposal);
        bench.edits = proposal.edits.length;
        m.candidates ??= new Map();
        if (m.candidates.size >= 12) m.candidates.delete(m.candidates.keys().next().value);
        if (Buffer.byteLength(JSON.stringify(proposal)) <= 131072) {
          bench.candidate = bill.entry.id;
          m.candidates.set(bill.entry.id, {
            summary: proposal.summary,
            checks: proposal.checks,
            edits: proposal.edits,
          });
        }
        const checks = consistencyChecks(m.project, sources, changes);
        if (!checks.length) checks.push(...(await regression(m.task(data.id), sources, changes)));
        if (!checks.length) checks.push(...(await linkCheck(index, changes)));
        if (!checks.length)
          checks.push(
            ...(await verify(
              m,
              index,
              changes,
              checkHash,
              ctrl.signal,
              false,
              false,
              m.task(data.id).testFiles,
            )),
          );
        bench.checks = checks
          .filter((c) => !c.isolation)
          .map(({ name, pass, metrics, changed }) => ({
            name,
            pass,
            metrics,
            changed,
          }));
        status = checks.some((c) => !c.pass || c.deferred)
          ? 'blocked'
          : changes.size
            ? 'passed'
            : 'no edits';
      } catch {
        status = ctrl.signal.aborted ? 'stopped' : 'failed';
      } finally {
        bill.settle(status);
        m.save('Benchmark · ' + p.name + ' · ' + status);
      }
    }
  })()
    .catch(() => {
      run.stopping = true;
    })
    .finally(() => {
      done();
      m.run = null;
      m.controllers.delete(run.batch);
      retain(m, run);
      m.save(run.stopping ? 'Benchmark stopped' : 'Benchmark finished');
      m.pool?.sync();
      closeManifest(m, run);
    });
}

function basis(m, t, index) {
  const {
    id,
    files,
    area,
    phase,
    title,
    brief,
    focus,
    acceptance,
    after,
    feedback,
    refine,
    specialist,
    provider,
  } = t;
  return fingerprint(
    JSON.stringify([
      id,
      files,
      area,
      phase,
      title,
      brief,
      focus,
      acceptance,
      after,
      feedback,
      refine,
      specialist,
      provider,
      index.hash,
      m.policy(t),
      fingerprint(m.assignment(t).guidance),
      checkSnapshot(m.root, m.checks)?.hash,
    ]),
  );
}
function retain(m, run) {
  const choices = m.state.ledger.filter(
    (r) =>
      r.batch === run.batch &&
      r.outcome === 'passed' &&
      !r.held &&
      r.benchmark?.checks?.length &&
      r.benchmark.checks.every((c) => c.pass) &&
      m.candidates?.has(r.id),
  );
  const best = choices.sort(
    (a, b) =>
      b.benchmark.checks.length - a.benchmark.checks.length ||
      a.amount - b.amount ||
      a.benchmark.edits - b.benchmark.edits,
  )[0];
  if (!best || run.stopping) return;
  const json = JSON.stringify(m.candidates.get(best.id));
  atomic(m.artifact(best.id, 'winner'), json);
  best.benchmark.winner = fingerprint(json);
}
export function winner(m, id) {
  const row = m.state.ledger.find((r) => r.id === id);
  check(row?.benchmark?.winner && !row.held && row.outcome === 'passed', 'No retained candidate.');
  const proposal = m.readArtifact(id, 'winner');
  check(fingerprint(JSON.stringify(proposal)) === row.benchmark.winner, 'Stored edits changed.');
  return { row, proposal };
}
export function seedProposal(m, t, index) {
  const { row, proposal } = winner(m, t.seed);
  check(
    row.benchmark.task === t.id && row.benchmark.basis === basis(m, t, index),
    'Checkpoint expired. Edit and save the task to clear it.',
  );
  return proposal;
}
export function selectWinner(m, id) {
  const { row } = winner(m, id);
  const t = m.task(row.benchmark.task);
  check(['queued', 'failed', 'stopped'].includes(t.status), 'Task already has a proposal.');
  seedProposal(m, { ...t, seed: id }, m.index());
  t.seed = id;
  m.save('Selected a verified comparison for ' + t.id + '. Preview the review run.');
}
