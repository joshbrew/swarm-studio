import { check, validate, snapshot, atomic } from './proposals.mjs';
import { inputStamp, isolatedFromFailures } from './scope.mjs';
import { linkCheck, checkSnapshot, verify } from './verify.mjs';
import { regression } from './assurance.mjs';
import { consistencyChecks } from './planning.mjs';
import { integrate } from './execution.mjs';

export const incompleteBatchReason = 'Review the incomplete batch and requeue.';

// Reuse paid reviews only for unchanged inputs. Never regenerate or apply edits here.
export function revalidate(m, id, holdOne = false, rebaseRequest = null) {
  return recheck(m, id, holdOne, rebaseRequest);
}

// A previous worker process may have stopped before combined checks. Only
// recover complete, individually passing sets; never override a review or
// select a subset of a combined verdict. No new model calls or applied edits.
export async function recoverIncomplete(m, id) {
  const batch = m.task(id).batch;
  const reason = incompleteBatchReason;
  check(m.project.recoverIndependent && !m.project.finalReviewer && !m.project.finalProfile &&
    !m.budget().held && batch?.passed === false && batch.reason === reason &&
    !batch.result && !batch.checks.length && batch.ids.includes(id),
    'Requires an incomplete batch without a combined verdict or open reservations.');
  const members = batch.ids.map(key => m.task(key));
  const eligible = members.filter(t => t.batch?.id === batch.id);
  const failed = members.filter(t => !eligible.includes(t));
  const index = m.index();
  for (const t of members) {
    const row = m.state.ledger.find(r => r.id === t.attempt);
    check(row?.batch === batch.id && row.task === t.id && row.outcome === t.status &&
      !t.held && !t.integrated && ['changes', 'failed'].includes(t.status),
      'The original batch changed. Request fresh review.');
    if (!eligible.includes(t)) continue;
    const a = m.readArtifact(t.attempt);
    check(t.status === 'changes' && t.note === reason && t.batch.reason === reason &&
      !t.batch.passed && !t.batch.result && !t.batch.checks.length &&
      JSON.stringify(t.batch.ids) === JSON.stringify(batch.ids) &&
      !a.stalled && a.reports.every(r => r.decision === 'approve') &&
      a.checks.length === m.checkCount && a.checks.every(c => c.pass && !c.deferred && !c.flaky) &&
      a.contextStamp === inputStamp(index, [...t.files, ...(row.references || [])]) &&
      (!m.checkCount || a.indexHash === index.hash),
      'Requires passing individual reviews and unchanged inputs.');
  }
  check(failed.length && isolatedFromFailures(index, eligible, failed),
    'The proposals depend on an unsuccessful task.');
  return recheck(m, id, false, null, eligible);
}

async function recheck(m, id, holdOne, rebaseRequest, recovery = null) {
  const subject = m.task(id);
  const group = recovery ?? m.group(subject);
  check(
    recovery || group.every((t) => t.status === 'review'),
    'Only approved proposals awaiting local review can be rechecked.',
  );
  // Never transfer a paid combined verdict to a different set of proposals.
  // The held member loses its batch and cannot be applied on its own.
  if (holdOne || rebaseRequest) {
    check(
      group.length > 1 && group.includes(subject) && !m.project.finalProfile &&
        !m.project.finalReviewer && !m.budget().held &&
        group.every(t => !t.integrated && t.batch?.passed && !t.batch.result &&
          JSON.stringify(t.batch.ids) === JSON.stringify(subject.batch.ids)),
      'Requires one locally checked review batch without a combined model verdict.',
    );
  }
  const tasks = holdOne ? group.filter(t => t !== subject) : group;
  const index = m.index(),
    checkHash = checkSnapshot(m.root, m.checks)?.hash;
  const controller = new AbortController();
  const changed = [];
  const queue = tasks.map((t) => {
    const saved = m.readArtifact(t.attempt),
      sources = m.scope(t);
    const row = m.state.ledger.find((r) => r.id === t.attempt);
    check(
      saved.policy === m.policy(t) && saved.checkHash === checkHash,
      'Review rules or check inputs changed. Request fresh review.',
    );
    const hashes = snapshot(sources), dependencyStamp = inputStamp(index, t.files);
    if (rebaseRequest)
      check(row && !m.project.reviewers.length && !saved.reports?.length && saved.dependencyStamp,
        'Only local review batches with recorded dependencies can be rebased.');
    if (JSON.stringify(hashes) !== JSON.stringify(saved.hashes) || saved.dependencyStamp !== dependencyStamp) {
      check(rebaseRequest, 'An assigned file or dependency changed. Request fresh review.');
      check(saved.proposal.edits.length &&
        JSON.stringify(anchors(sources, saved.proposal)) === JSON.stringify(saved.anchors),
        'Text near the proposed edit changed. Request fresh review.');
      changed.push(t.id);
      Object.assign(saved, { hashes, dependencyStamp, rebased: true });
    }
    const stamp = inputStamp(index, [...t.files, ...(row?.references || [])]);
    const references = stamp !== saved.contextStamp ? row?.references || [] : null;
    saved.contextStamp = stamp;
    return { t, saved, sources, references, row };
  });
  if (rebaseRequest) {
    check(changed.length, 'No changed sources to rebase.');
    const token = fingerprint(JSON.stringify([m.root, id, m.state.revision, index.hash, checkHash,
      changed, queue.map(({t, saved}) => [t.id, t.attempt, saved.policy, saved.hashes,
        saved.dependencyStamp, saved.contextStamp, saved.proposal])]));
    if (rebaseRequest.token === undefined)
      return { ids: tasks.map(t => t.id), changed, token };
    check(token === rebaseRequest.token, 'Preview the group rebase again.');
  }
  m.rechecking = true;
  try {
    for (const t of group) t.recheckPending = true;
    m.save('Running local checks again');
    for (const { t, saved, sources } of queue) {
      const changes = await validate(sources, saved.proposal);
      const checks = consistencyChecks(m.project, sources, changes);
      if (!checks.length) checks.push(...(await regression(t, sources, changes)));
      if (!checks.length) checks.push(...(await linkCheck(index, changes)));
      if (!checks.length)
        checks.push(
          ...(await verify(m, index, changes, checkHash, controller.signal, false, false, t.testFiles)),
        );
      check(
        checks.every((c) => c.pass && (!rebaseRequest || !c.deferred)) && checks.length === m.checkCount,
        'Local recheck failed for ' +
          t.id +
          ' · ' +
          (checks.find((c) => !c.pass)?.name || 'check count'),
      );
      saved.checks = checks;
      if (m.checkCount) saved.indexHash = index.hash;
    }
    const combined = await integrate(m, { ids: tasks.map((t) => t.id), index, checkHash }, controller);
    check(combined.passed, 'Combined checks failed.');
    if (rebaseRequest || recovery)
      check(!combined.checks.some(c => c.deferred || (recovery && c.flaky)) && queue.every(({t, saved}) =>
        JSON.stringify(snapshot(m.scope(t))) === JSON.stringify(saved.hashes)),
        'Incomplete checks or changed inputs during group recheck.');
    check(
      m.index().hash === index.hash && checkSnapshot(m.root, m.checks)?.hash === checkHash,
      'Files changed during verification. Check again.',
    );
    for (const { t, saved } of queue) atomic(m.artifact(t.attempt), JSON.stringify(saved));
    const ids = tasks.map(t => t.id);
    for (const { t, references, row, saved } of queue) {
      if (references) t.recheckedReferences = references;
      if (rebaseRequest) {
        row.checks = saved.checks.map(({ name, pass, ms, proved }) => ({ name, pass, ms, proved }));
        markEvidence(row, coverage(t, m.checks, saved.checks));
      }
      if (t.batch) {
        t.batch.checks = combined.checks;
        if (holdOne) t.batch.ids = ids;
      }
      if (recovery) {
        t.batch = { id: t.batch.id, ids, ...combined };
        t.status = 'review';
        m.outcome(t, 'review');
        row.combined = { passed: true, recovered: true, checks: combined.checks.map(
          ({ name, pass, ms }) => ({ name, pass, ms })) };
        markEvidence(row, coverage(t, m.checks, saved.checks, combined.checks));
      }
      delete t.recheckPending;
      t.note = rebaseRequest ? 'Rebased locally. Review surrounding changes before applying.' :
        'Local checks passed again. Review before applying.';
    }
    if (holdOne) {
      delete subject.batch;
      delete subject.recheckPending;
      subject.status = 'changes';
      subject.note = 'Held out of combined review. Revise before applying.';
      m.outcome(subject, 'changes');
    }
    m.save(recovery ? 'Recovered for review after local checks: ' + ids.join(', ') :
      holdOne ? 'Held ' + id + ' and rechecked remaining proposals' : 'Revalidated ' + id + ' locally');
    return { ids, spentUSD: 0, ...(holdOne ? { held: id } : {}) };
  } finally {
    m.rechecking = false;
  }
}

import { fingerprint } from './proposals.mjs';
import { coverage, markEvidence } from './outcomes.mjs';
export function anchors(sources, proposal) {
  return proposal.edits.map((e) => {
    const source = sources.get(e.file).replaceAll('\r\n', '\n'),
      before = e.before.replaceAll('\r\n', '\n'),
      i = source.indexOf(before);
    return fingerprint(source.slice(Math.max(0, i - 48), i + before.length + 48));
  });
}
export async function rebase(m, { id, token }) {
  const t = m.task(id),
    saved = m.readArtifact(t.attempt),
    sources = m.scope(t),
    index = m.index(),
    row = m.state.ledger.find((r) => r.id === t.attempt);
  check(
    t.status === 'review' &&
      m.group(t).length === 1 &&
      !m.project.reviewers.length &&
      !m.project.finalReviewer &&
      !t.recheckPending &&
      saved.policy === m.policy(t) &&
      saved.checkHash === checkSnapshot(m.root, m.checks)?.hash,
    'Rebase requires a single pending proposal without model reviews and unchanged check rules.',
  );
  const { proposal } = saved;
  const hashes = snapshot(sources);
  // A sibling proposal can change an import without touching any edit anchor.
  // Require the same explicit rebase, fresh checks and manual review as for
  // unrelated edits in an assigned file. Do not accept missing legacy stamps.
  const dependencyOnly =
    JSON.stringify(hashes) === JSON.stringify(saved.hashes) &&
    !!saved.dependencyStamp &&
    saved.dependencyStamp !== inputStamp(index, t.files);
  check(
    proposal.edits.length && (dependencyOnly || JSON.stringify(hashes) !== JSON.stringify(saved.hashes)),
    'No changed sources to rebase.',
  );
  check(
    JSON.stringify(anchors(sources, proposal)) === JSON.stringify(saved.anchors),
    'Text near the proposed edit changed. Request fresh review.',
  );
  const changes = await validate(sources, proposal);
  const digest = fingerprint(
    JSON.stringify([m.root, t.attempt, m.state.revision, hashes, index.hash, proposal]),
  );
  if (token === undefined) return { token: digest, files: [...changes.keys()], dependencyOnly };
  check(token === digest, 'Preview the rebase again.');
  m.rechecking = true;
  try {
    const ctrl = new AbortController(),
      checks = consistencyChecks(m.project, sources, changes);
    if (!checks.length) checks.push(...(await regression(t, sources, changes)));
    if (!checks.length) checks.push(...(await linkCheck(index, changes)));
    if (!checks.length)
      checks.push(
        ...(await verify(m, index, changes, saved.checkHash, ctrl.signal, false, false, t.testFiles)),
      );
    check(
      checks.length === m.checkCount && checks.every((c) => c.pass && !c.deferred),
      'Local rebase checks failed.',
    );
    const combined = await integrate(m, { ids: [id], index, checkHash: saved.checkHash }, ctrl);
    check(
      combined.passed &&
        m.index().hash === index.hash &&
        JSON.stringify(snapshot(m.scope(t))) === JSON.stringify(hashes) &&
        saved.checkHash === checkSnapshot(m.root, m.checks)?.hash,
      'Changed inputs or conflicting changes during rebase.',
    );
    Object.assign(saved, {
      checks,
      hashes,
      dependencyStamp: inputStamp(index, t.files),
      contextStamp: inputStamp(index, [...t.files, ...(row.references || [])]),
      indexHash: m.checkCount ? index.hash : undefined,
      rebased: true,
    });
    atomic(m.artifact(t.attempt), JSON.stringify(saved));
    row.checks = checks.map(({ name, pass, ms, proved }) => ({ name, pass, ms, proved }));
    markEvidence(row, coverage(t, m.checks, checks));
    if (t.batch) t.batch.checks = combined.checks;
    t.note = 'Rebased locally. Review all surrounding changes before applying.';
    m.save('Rebased ' + id + ' for manual review');
    return { id, applied: false };
  } finally {
    m.rechecking = false;
  }
}
