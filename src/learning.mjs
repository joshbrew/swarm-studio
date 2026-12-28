import { economyRoute } from './strategy.mjs';
import { snapshot } from './proposals.mjs';
import { randomUUID } from 'node:crypto';
import { check, sensitive, fingerprint } from './proposals.mjs';
import { permitted } from './scope.mjs';

const roles = {
  frontend: 'Check keyboard access, loading and empty states, small viewports and layout shifts.',
  backend: 'Preserve API contracts, validation, error handling, idempotency and transaction boundaries.',
  security:
    'Check authorization boundaries, untrusted inputs and private data. Flag risks for human review.',
  testing:
    'Reproduce the failure with deterministic fixtures, assert the observable outcome and cover boundaries.',
  performance:
    'Identify the hot path, avoid redundant work and specify a repeatable before and after measurement.',
};
const valid = (s) => typeof s === 'string' && /^[\w-]{1,64}$/.test(s);
export function learning({ specialists = {}, concepts = [], adaptive }) {
  check(
    specialists &&
      typeof specialists === 'object' &&
      !Array.isArray(specialists) &&
      Object.keys(specialists).length <= 24 &&
      Object.entries(specialists).every(
        ([key, s]) =>
          valid(key) && typeof s === 'string' && s.trim() && s.length <= 480 && !sensitive(s),
      ),
    'Use short, named specialist briefs.',
  );
  check(
    Array.isArray(concepts) &&
      concepts.length <= 48 &&
      concepts.every(
        (group) =>
          Array.isArray(group) &&
          group.length >= 2 &&
          group.length <= 16 &&
          group.every((w) => typeof w === 'string' && /^[a-z0-9]{3,40}$/.test(w) && !sensitive(w)),
      ),
    'Use groups of lowercase search terms.',
  );
  if (adaptive !== undefined) {
    const { profiles, minSamples = 3, minApproval = 0.8 } = adaptive ?? {};
    check(
      Array.isArray(profiles) &&
        profiles.length >= 2 &&
        profiles.every(valid) &&
        new Set(profiles).size === profiles.length &&
        Number.isInteger(minSamples) &&
        minSamples >= 2 &&
        minSamples <= 30 &&
        Number.isFinite(minApproval) &&
        minApproval > 0 &&
        minApproval <= 1 &&
        Object.keys(adaptive).every((k) => ['profiles', 'minSamples', 'minApproval'].includes(k)),
      'Check adaptive profiles, minimum samples and approval fraction.',
    );
    adaptive = { profiles, minSamples, minApproval };
  }
  return { specialists, concepts, adaptive };
}
export const specialists = (p) => ({ ...roles, ...p.specialists });
export function specialist(p, t) {
  if (!t.specialist) return '';
  const all = specialists(p);
  check(Object.hasOwn(all, t.specialist), 'Unknown specialist.');
  return all[t.specialist];
}
export const lessonsFor = (p, t) =>
  (p.notes?.() || []).filter((n) => n.active && (!n.area || n.area === t.area)).slice(0, 6);
export function remember(m, { id, kind = 'lesson', area = '', text, active, remove, files = [] }) {
  const notes = (m.state.lessons ??= []);
  const i = notes.findIndex((n) => n.id === id);
  check((id === undefined && !remove) || i >= 0, 'Unknown note.');
  if (!remove) {
    check(
      ['lesson', 'architecture', 'convention'].includes(kind) &&
        typeof active === 'boolean' &&
        typeof text === 'string' &&
        text.trim() &&
        text.length <= 320 &&
        !sensitive(text) &&
        (area === '' || m.state.tasks.some((t) => t.area === area)) &&
        (i >= 0 || notes.length < 48),
      'Check note, area and 48 note limit.',
    );
    const raw = JSON.stringify({ text, area });
    check(
      m.mask({ input: raw, instructions: '' }).input === raw,
      'Remove private values from this note.',
    );
  }
  check(Array.isArray(files), 'Choose note source files.');
  const binding =
    !remove && files.length
      ? { files, stamp: fingerprint(JSON.stringify(snapshot(m.scope({ files })))) }
      : {};
  if (i >= 0) notes.splice(i, 1);
  if (!remove)
    notes.unshift({ id: id ?? randomUUID(), area, text: text.trim(), active, kind, ...binding });
  m.lookups.clear();
  m.save(remove ? 'Removed project note' : 'Saved project note');
}
// The visible decision window is also the entire routing history.
const windows = new WeakMap();
function recent(m) {
  const prev = windows.get(m);
  if (prev?.revision === m.state.revision && prev.length === m.state.ledger.length) return prev.rows;
  const rows = [];
  for (let i = m.state.ledger.length - 1; i >= 0 && rows.length < 100; i--) {
    const r = m.state.ledger[i];
    if (
      r.files &&
      !r.held &&
      ['rejected', 'applied', 'accepted', 'undone', 'failed'].includes(r.outcome)
    )
      rows.push(r);
  }
  windows.set(m, { revision: m.state.revision, length: m.state.ledger.length, rows });
  return rows;
}
export function evidence(m) {
  const summaries = new Map(m.state.tasks.map((t) => [t.attempt, t.shared]));
  return recent(m).map(
    ({ id, area, profile, outcome, reason, task, ignored, amount, stamp, switches }) => ({
      id,
      area,
      profile,
      outcome,
      reason,
      task,
      ignored,
      amount,
      summary: summaries.get(id),
      eligible: !!stamp && !switches?.length && outcome !== 'accepted',
    }),
  );
}
export const profileStamp = (p, manifest) =>
  fingerprint(
    JSON.stringify([
      p.type,
      p.model,
      p.url,
      ...(p.image ? [p.image] : []),
      p.rates,
      ...(p.cacheRates ? [p.cacheRates, p.cacheInstructions] : []),
      p.files,
      p.fallbacks,
      ...(p.permissions ? [p.permissions] : []),
      manifest,
    ]),
  );
export function localPreference(m, t) {
  if (
    m.project.localFirst &&
    t.files.length === 1 &&
    !t.feedback &&
    !t.testFiles?.length &&
    !t.after?.length &&
    !t.specialist &&
    !t.refine &&
    !['failed', 'changes'].includes(t.status)
  ) {
    const p = m.profiles.find((p) => p.name === m.project.localFirst);
    if (p && !p.placeholder && (!p.keyEnv || m.keys.get(p.name)) && permitted([p], t.files[0]))
      return { name: p.name, reason: 'Local first · independent single-file task' };
  }
}
export function recommend(m, t) {
  const policy = m.project.adaptive;
  if (t.provider || Object.hasOwn(m.project.routes, t.area)) return;
  const local = localPreference(m, t);
  if (local) return local;
  const lower = economyRoute(m, t);
  if (!policy) return lower;
  const scores = [];
  for (const name of policy.profiles) {
    const p = m.profiles.find((x) => x.name === name);
    const chain = [p, ...(p.chain || [])];
    if (
      chain.some((x) => x.placeholder || (x.keyEnv && !m.keys.get(x.name))) ||
      !t.files.every((f) => permitted(chain, f))
    )
      continue;
    const stamp = profileStamp(p, m.plugins.manifest);
    const rows = [];
    for (const r of recent(m)) {
      if (rows.length === 30) break;
      if (
        r.stamp === stamp &&
        r.profile === name &&
        r.area === t.area &&
        r.specialist === t.specialist &&
        !r.held &&
        !r.ignored &&
        !r.switches?.length &&
        ['applied', 'rejected', 'undone', 'failed'].includes(r.outcome)
      )
        rows.push(r);
    }
    const approved = rows.filter((r) => r.outcome === 'applied').length;
    if (rows.length < policy.minSamples || approved / rows.length < policy.minApproval) continue;
    const verified = rows.filter((r) => r.outcome === 'applied' && r.verified).length;
    const qualified = verified >= policy.minSamples;
    scores.push({
      name,
      qualified,
      verified,
      approved,
      count: rows.length,
      cost: rows.reduce((a, r) => a + r.amount, 0) / (qualified ? verified : approved),
      time: rows.reduce((a, r) => a + r.elapsed, 0) / rows.length,
    });
  }
  const best = scores.sort(
    (a, b) =>
      Number(b.qualified) - Number(a.qualified) ||
      a.cost - b.cost ||
      b.approved / b.count - a.approved / a.count ||
      a.time - b.time,
  )[0];
  if (!best) return lower;
  return {
    name: best.name,
    reason:
      'History · ' +
      best.approved +
      '/' +
      best.count +
      ' applied · $' +
      (best.cost / 1e6).toFixed(4) +
      (best.qualified
        ? ' per verified edit (' + best.verified + ' verified) · '
        : ' per applied edit · ') +
      Math.round(best.time) +
      ' ms average',
  };
}
