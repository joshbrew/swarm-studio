import { efficiency } from './insights.mjs';
import { runs } from './advisor.mjs';

function bucket(map, key, fields) {
  if (!map.has(key)) map.set(key, { name: key, ...fields });
  return map.get(key);
}

// Group by the profile that returned the last edit, including fallback routing.
// Task costs include its searches and reviews. Shared charges stay at batch level.
export function runAnalysis(entries) {
  const recent = runs(entries);
  const batches = new Map(recent.map((r) => [r.id, []]));
  for (const row of entries) batches.get(row.batch)?.push(row);
  return recent.map((batch) => {
    const rows = batches.get(batch.id),
      workers = new Map(),
      reviewers = new Map();
    const stages = efficiency(rows);
    let references = 0,
      repeat = 0,
      reused = 0,
      verified = 0,
      unattributed = 0;
    for (const stage of stages) {
      references += stage.bytes.references || 0;
      repeat += stage.repeatedBytes;
    }
    for (const r of rows) {
      if (!r.files) continue;
      const editor = r.usage?.findLast((u) => u.stage === 'swarm_edits');
      const name = editor?.profile ?? r.profile ?? 'Unknown profile';
      const w = bucket(workers, name, {
        attempts: 0,
        applied: 0,
        verified: 0,
        failed: 0,
        spentUSD: 0,
        heldUSD: 0,
      });
      w.attempts++;
      w[r.held ? 'heldUSD' : 'spentUSD'] += r.amount / 1e6;
      if (r.outcome === 'applied' && !r.held) {
        w.applied++;
        if (r.verified) {
          verified++;
          w.verified++;
        }
      }
      if (['failed', 'rejected', 'undone', 'changes'].includes(r.outcome)) w.failed++;
      if (r.reusedSearch) reused++;
      const reviewer = (id) =>
        bucket(reviewers, id, { reviews: 0, changes: 0, useful: 0, unnecessary: 0, recordedUSD: 0 });
      for (const u of r.usage || []) {
        if (u.reviewer) reviewer(u.reviewer).recordedUSD += u.amount / 1e6;
        else if (u.stage === 'swarm_review') unattributed += u.amount;
      }
      for (const round of r.rounds ?? [r.reviewers || []])
        for (const check of round) {
          const v = reviewer(check.id);
          v.reviews++;
          if (check.decision === 'changes') {
            v.changes++;
            if (check.rating === 'useful' || check.rating === 'unnecessary') v[check.rating]++;
          }
        }
    }
    const suggestions = [];
    if (batch.held) suggestions.push('Resolve pending charges before retrying or expanding.');
    if (batch.blocked || batch.failedChecks)
      suggestions.push('Inspect failed checks and split recurring failures into smaller tasks.');
    if ([...reviewers.values()].some((r) => r.changes > r.useful + r.unnecessary))
      suggestions.push(
        'Rate change requests in the proposal to distinguish useful findings from extra revisions.',
      );
    if ([...reviewers.values()].some((r) => r.unnecessary >= 3 && r.unnecessary > r.useful))
      suggestions.push(
        'Review the scope of reviewers with repeated unnecessary findings. Preserve required checks.',
      );
    if (repeat >= 4096)
      suggestions.push(
        'Repeated instructions are a candidate for caching. Check actual cache hits before changing prompts.',
      );
    if (references > 65536 && references > stages.reduce((s, x) => s + (x.bytes.source || 0), 0))
      suggestions.push(
        'Reference context exceeds assigned source. Try a focused search and compare verification results.',
      );
    if (batch.inReview) suggestions.push('Review pending changes before increasing concurrency.');
    if (!suggestions.length)
      suggestions.push(
        verified === batch.tasks
          ? 'Try another assignment at the same limits and compare the result.'
          : 'Verify applied edits before judging value per dollar.',
      );
    return {
      batch: batch.id,
      tasks: batch.tasks,
      elapsedMs: batch.elapsed,
      spentUSD: batch.amount / 1e6,
      heldUSD: batch.held / 1e6,
      verified,
      costPerVerifiedUSD: verified && !batch.held ? batch.amount / 1e6 / verified : null,
      workers: [...workers.values()].map((w) => ({
        ...w,
        costPerVerifiedUSD: w.verified && !w.heldUSD ? w.spentUSD / w.verified : null,
      })),
      reviewers: [...reviewers.values()],
      unattributedReviewUSD: unattributed / 1e6,
      referenceBytes: references,
      repeatedInstructionBytes: repeat,
      reusedSearches: reused,
      suggestions,
    };
  });
}
