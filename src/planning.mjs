import { balances, costs, fitsTeam } from './teams.mjs';
import { taskBook } from './limits.mjs';
import { inherit } from './families.mjs';
import { allowance } from './rollout.mjs';
import { check, readScope, sensitive, fingerprint } from './proposals.mjs';
import { conflicts, projection } from './insights.mjs';
import { decompose, validateGraph, template } from './workflow.mjs';
import { estimateJob } from './manager.mjs';
import { integrationCost } from './execution.mjs';

export function options({ packs = {}, splitBytes, consistency = [], escalation }) {
  check(
    splitBytes === undefined ||
      (Number.isSafeInteger(splitBytes) && splitBytes >= 1024 && splitBytes <= 220000),
    'Use splitBytes between 1024 and 220000.',
  );
  check(
    packs &&
      typeof packs === 'object' &&
      !Array.isArray(packs) &&
      Object.keys(packs).length <= 64 &&
      Object.entries(packs).every(
        ([k, v]) =>
          /^[\w-]{1,60}$/.test(k) &&
          Array.isArray(v) &&
          v.length <= 16 &&
          v.every(
            (line) => typeof line === 'string' && line.trim() && line.length <= 400 && !sensitive(line),
          ),
      ),
    'Use named packs of up to 16 short notes.',
  );
  check(
    Array.isArray(consistency) &&
      consistency.length <= 40 &&
      consistency.every(
        (r) =>
          r &&
          [r.avoid, r.prefer].every(
            (s) => typeof s === 'string' && s.trim() && s.length <= 80 && !sensitive(s),
          ) &&
          r.avoid !== r.prefer,
      ),
    'Use avoid/prefer literal pairs.',
  );
  check(
    escalation === undefined || (typeof escalation === 'string' && /^[\w-]+$/.test(escalation)),
    'Set escalation to a review profile.',
  );
  return { packs, splitBytes, consistency, escalation };
}
export function sizeTasks(tasks, limit, catalog) {
  if (!limit) return tasks;
  const groups = new Map();
  for (const t of tasks) {
    check(
      Array.isArray(t.files) && t.files.length > 0 && t.files.length <= 128,
      'Choose 1–128 files to size.',
    );
    const size = (files) =>
      files.reduce((s, f) => s + Buffer.byteLength(readScope(catalog, [f]).get(f)), 0);
    if (t.files.length <= 6 && size(t.files) <= limit) continue;
    const parts = decompose(t, catalog);
    for (const p of parts) {
      check(
        size(p.files) <= limit,
        'One file or import cycle exceeds splitBytes. Narrow the assignment or increase the limit.',
      );
      p.focus = Object.fromEntries(Object.entries(p.focus || {}).filter(([f]) => p.files.includes(f)));
    }
    groups.set(t.id, parts);
  }
  return tasks
    .flatMap((t) => groups.get(t.id) || [t])
    .map((t) => ({
      ...t,
      after: [...new Set((t.after || []).flatMap((id) => groups.get(id)?.map((p) => p.id) || [id]))],
    }));
}
export function consistencyChecks(project, sources, changes) {
  const issues = [];
  for (const { avoid, prefer } of project.consistency) {
    const count = (s) => s.split(prefer).join('').split(avoid).length;
    if ([...changes].some(([f, text]) => count(text) > count(sources.get(f))))
      issues.push({
        name: 'Consistency',
        pass: false,
        reason: 'Use ' + prefer + ' instead of ' + avoid,
      });
  }
  return issues;
}
const normalize = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ');
export function duplicates(tasks) {
  const seen = new Map(),
    pairs = [];
  for (const t of tasks) {
    if (t.status === 'skipped') continue;
    const key =
      normalize(t.brief) +
      '\0' +
      [...t.files].sort().join('\0') +
      '\0' +
      JSON.stringify(t.focus || {}) +
      '\0' +
      JSON.stringify(t.acceptance || []);
    if (seen.has(key)) pairs.push([seen.get(key), t.id]);
    else seen.set(key, t.id);
  }
  return pairs;
}
export function forecast(m) {
  const index = m.index(),
    waiting = m.state.tasks.filter((t) => t.status === 'queued');
  const initial = Math.min(m.sharedLeft?.() ?? Infinity, allowance(m).available);
  const book = taskBook(m),
    teams = balances(m);
  let remaining = initial,
    total = 0,
    fit = 0;
  const issues = [],
    predict = projection(m);
  let projected = 0,
    matched = 0;
  for (const t of waiting) {
    try {
      const job = estimateJob(t, m.scope(t), index, m.project, false, m.state.tasks),
        final = integrationCost([t], m.project.finalProfile),
        amount = job.amount + final;
      const expected = predict(t, job);
      if (expected != null) matched++;
      projected += (expected ?? job.amount) + final;
      total += amount;
      const charges = teams.size ? costs([t], [amount]) : null;
      if (
        amount <= Math.round(m.state.settings.cap * 1e6) &&
        amount <= remaining &&
        (!charges || fitsTeam(teams, charges)) &&
        !book.blocked([t], [amount], 0, true).length
      ) {
        if (charges)
          for (const [area, n] of charges) if (teams.has(area)) teams.set(area, teams.get(area) - n);
        fit++;
        remaining -= amount;
      } else issues.push({ id: t.id, reason: 'budget' });
    } catch {
      issues.push({ id: t.id, reason: 'scope or size' });
    }
  }
  return {
    queued: waiting.length,
    available: initial,
    fit,
    projected,
    matched,
    conflicts: conflicts(index, waiting),
    reserved: total,
    issues: issues.slice(0, 16),
    duplicates: duplicates(m.state.tasks).slice(0, 20),
  };
}

export function splitTask(m, t, apply = false, token) {
  check(
    ['queued', 'failed', 'stopped', 'changes'].includes(t.status) &&
      !t.held &&
      !t.batch?.passed &&
      !t.testFiles?.length &&
      t.files.length > 1,
    'Split an unlocked multi-file task without required test pairs.',
  );
  const base = template(m.project, [t]).tasks[0];
  const parts = decompose({ ...base, id: t.id.slice(0, 64), acceptance: [] }, m.catalog);
  check(parts.length > 1, 'These files form a cycle. Keep them together.');
  // Keep one original ID so reopening the starter project cannot reseed it.
  const first = parts[0].id;
  const rename = (id) => (id === first ? t.id : id);
  const tasks = parts.map((p) => ({
    ...p,
    id: rename(p.id),
    after: p.after.map(rename),
    status: 'queued',
    feedback: t.feedback,
    splitFrom: t.id,
    family: inherit(t),
    focus: Object.fromEntries(Object.entries(t.focus || {}).filter(([f]) => p.files.includes(f))),
    acceptance: t.acceptance?.length === 8 ? t.acceptance : [...(t.acceptance || []), ...p.acceptance],
  }));
  const next = m.state.tasks.flatMap((x) => {
    if (x === t) return tasks;
    if (!x.after?.includes(t.id)) return [x];
    check(['queued', 'skipped', 'failed', 'stopped'].includes(x.status), 'Review dependent work first.');
    return [{ ...x, after: [...new Set([...x.after, ...tasks.map((p) => p.id)])] }];
  });
  validateGraph(next, m.project.phases);
  const index = m.index();
  for (const p of tasks) estimateJob(p, m.scope(p), index, m.project, false, next);
  const stamp = fingerprint(JSON.stringify([tasks, index.hash, m.state.revision]));
  if (apply) {
    check(token === stamp, 'Preview this split again.');
    if (t.status === 'changes') m.outcome(t, 'rejected');
    m.state.tasks = next;
    m.state.resume = m.state.resume?.filter((id) => id !== t.id);
    m.state.activity.unshift({
      at: Date.now(),
      event: 'Queued smaller tasks for ' + t.id + ' · preview before starting',
    });
  }
  return { tasks, token: stamp };
}
