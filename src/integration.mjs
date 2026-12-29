import { readFileSync } from 'node:fs';
import { check, fingerprint, snapshot, validate } from './proposals.mjs';
import { impact } from './scope.mjs';
import { verify, linkCheck, checkSnapshot } from './verify.mjs';
import { consistencyAcross } from './outcomes.mjs';
import { receipt } from './receipts.mjs';
import { recover } from './recovery.mjs';
import { followups } from './signals.mjs';

function collect(m, ids) {
  check(Array.isArray(ids) && ids.length > 0 && ids.length <= 32, 'Choose up to 32 reviewed tasks.');
  const group = [...new Set(ids.flatMap((id) => m.group(m.task(id))))];
  check(group.length <= 32, 'Include at most 32 tasks with their review groups.');
  if (m.project.finalReviewer)
    check(
      new Set(group.map((t) => t.batch?.id)).size === 1,
      'The final reviewer must review these changes together.',
    );
  const { combined, originals, pending, currentIndex: index } = m.apply(group[0], group, true);
  check(combined.size, 'Choose a proposal with edits.');
  const hash = checkSnapshot(m.root, m.checks)?.hash;
  const token = fingerprint(
    JSON.stringify([
      m.root,
      m.state.revision,
      index.hash,
      hash,
      group.map((t) => [t.id, t.attempt, m.policy(t)]),
      snapshot(combined),
    ]),
  );
  return { group, combined, originals, pending, index, hash, token };
}
async function checks(m, plan) {
  const { index, combined, hash } = plan;
  const rows = [...consistencyAcross(m.project, combined), ...(await linkCheck(index, combined))];
  if (!rows.length)
    rows.push(...(await verify(m, index, combined, hash, AbortSignal.timeout(300000), false, true)));
  check(
    rows.every((r) => r.pass && !r.deferred),
    'Integration failed. Check ' +
      rows
        .filter((r) => !r.pass || r.deferred)
        .map((r) => r.name)
        .join(', '),
  );
  return rows.map((r) => r.name);
}
export async function combine(m, { ids, token }) {
  m.writable();
  m.rechecking = true;
  try {
    const plan = collect(m, ids);
    const { group, combined, index } = plan;
    if (token !== undefined) check(token === plan.token, 'Integration changed. Preview again.');
    for (const t of group) await validate(m.scope(t), m.readArtifact(t.attempt).proposal);
    const passed = await checks(m, plan);
    check(collect(m, ids).token === plan.token, 'Integration changed during verification.');
    const view = {
      ids: group.map((t) => t.id),
      files: [...combined.keys()],
      affected: impact(index, [...combined.keys()]),
      passed,
      token: plan.token,
    };
    if (token === undefined) return { ...view, reviews: group.map((t) => m.review(t.id)) };
    receipt(m, 'integration-request', { ids: view.ids, token });
    try {
      m.apply(group[0], group);
      const written = m.index().hash;
      await checks(m, plan);
      // File and byte limits apply to each assignment, not their union.
      // Reread through the original scopes, including link and content checks.
      const actual = new Map();
      for (const task of group)
        for (const [file, text] of m.scope(task)) actual.set(file, text);
      check(
        written === m.index().hash &&
          view.files.every(file => actual.get(file) === combined.get(file)),
        'Source changed during integration.',
      );
      for (const t of group) t.integrated = view.ids;
      m.save('Integrated ' + group.length + ' reviewed tasks');
    } catch (error) {
      m.state = JSON.parse(readFileSync(m.path, 'utf8'));
      recover(m);
      receipt(m, 'integration-failed', { ids: view.ids, token });
      throw error;
    }
    recover(m);
    receipt(m, 'integrated', { ids: view.ids, token });
    if (m.project.draftFollowups)
      for (const t of group) followups(m, t, m.readArtifact(t.attempt).proposal);
    return { applied: view.ids };
  } finally {
    m.rechecking = false;
  }
}
