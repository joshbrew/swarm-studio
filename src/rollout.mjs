import { check } from './guards.mjs';

const micros = (n) => Math.round(n * 1e6);
export function rollout(spec) {
  if (spec === undefined) return;
  const numeric = [
    'retentionDays',
    'reviewBacklog',
    'riskUSD',
    'canaryUSD',
    'reviewUSD',
    'repairUSD',
    'confirmUSD',
    'canaryTasks',
    'expiryMinutes',
    'qualityWindow',
    'minPassRate',
  ];
  check(
    spec &&
      typeof spec === 'object' &&
      !Array.isArray(spec) &&
      Object.keys(spec).every(
        (k) => numeric.includes(k) || ['paceDaily', 'adaptiveContext'].includes(k),
      ),
    'Unknown rollout setting.',
  );
  for (const k of numeric)
    if (spec[k] !== undefined)
      check(
        Number.isFinite(spec[k]) && spec[k] >= 0 && Number.isSafeInteger(micros(spec[k])),
        'Invalid rollout limit.',
      );
  for (const [k, min, max] of [
    ['retentionDays', 1, 36500],
    ['reviewBacklog', 1, Number.MAX_SAFE_INTEGER],
    ['canaryTasks', 1, 32],
    ['expiryMinutes', 1, 10080],
    ['qualityWindow', 2, 100],
  ])
    if (spec[k] !== undefined)
      check(Number.isInteger(spec[k]) && spec[k] >= min && spec[k] <= max, 'Invalid rollout ' + k + '.');
  check(
    (spec.minPassRate ?? 0) <= 1 &&
      (spec.adaptiveContext === undefined || typeof spec.adaptiveContext === 'boolean') &&
      (spec.paceDaily === undefined || typeof spec.paceDaily === 'boolean'),
    'Check pass rate and daily pacing.',
  );
  return spec;
}

export function allowance(m, purpose = 'work', now = new Date()) {
  const { used, held, left, month } = m.budget(),
    p = m.project.rollout || {};
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const daysLeft = days - now.getUTCDate() + 1;
  let review = micros(p.reviewUSD || 0),
    repairs = micros(p.repairUSD || 0);
  const allocated = review + repairs;
  if (review || repairs)
    for (const row of m.state.ledger) {
      if (row.month !== month) continue;
      if (row.auditOf) review = Math.max(0, review - row.amount);
      else if (row.feedback) repairs = Math.max(0, repairs - row.amount);
    }
  const protectedAmount =
    purpose === 'review' ? repairs : purpose === 'repair' ? review : repairs + review;
  const balance = Math.max(0, left - protectedAmount);
  const released =
    p.paceDaily && purpose === 'work'
      ? Math.floor(
          (Math.max(0, micros(m.state.settings.monthly) - allocated) * now.getUTCDate()) / days,
        ) -
        used -
        held +
        (allocated - protectedAmount)
      : balance;
  // Pending work could still be rejected. Reserve for that case before dispatch.
  let exposed = 0;
  if (p.riskUSD !== undefined)
    for (const r of m.state.ledger) {
      if (
        r.month === month &&
        (r.held ||
          ['failed', 'changes', 'stopped', 'rejected', 'undone', 'review', 'checking'].includes(
            r.outcome,
          ))
      )
        exposed += r.amount;
    }
  const riskLeft = p.riskUSD === undefined ? Infinity : Math.max(0, micros(p.riskUSD) - exposed);
  const available = Math.max(0, Math.min(balance, released, riskLeft));
  return {
    daysLeft,
    exposed,
    riskLeft,
    available,
    review,
    repairs,
    perDay: Math.floor(balance / daysLeft),
    paced: !!p.paceDaily,
  };
}
export function windowEnd(m, now = Date.now()) {
  const minutes = m.project.rollout?.expiryMinutes;
  if (minutes) {
    const period = minutes * 60000;
    return (Math.floor(now / period) + 1) * period;
  }
}
export function approvalInfo(m, amount) {
  const threshold = m.project.rollout?.confirmUSD;
  return {
    expiresAt: windowEnd(m),
    confirmUSD:
      threshold !== undefined && amount > 0 && amount >= micros(threshold)
        ? (amount / 1e6).toFixed(6)
        : undefined,
  };
}
export function confirmCost(m, amount, value) {
  const { confirmUSD } = approvalInfo(m, amount);
  check(
    !confirmUSD || value === confirmUSD,
    'Confirm the exact reserved USD amount shown in the preview.',
  );
}

export function observeQuality(m, run, row) {
  const policy = m.project.rollout;
  if (!policy || run.trial || !row || row.outcome === 'checking' || !policy.minPassRate) return;
  const owner = m.rolling || run;
  const history = (owner.recentResults ??= []);
  const size = policy.qualityWindow ?? 5;
  history.push(['checking', 'review', 'accepted', 'applied'].includes(row.outcome));
  if (history.length > size) history.shift();
  if (
    history.length === size &&
    history.filter(Boolean).length / size < policy.minPassRate &&
    !owner.qualityPause
  ) {
    owner.qualityPause = true;
    run.draining = true;
    if (m.rolling) m.rolling.pause = true;
    m.state.qualityPause = {
      batch: run.batch,
      at: Date.now(),
      passed: history.filter(Boolean).length,
      sample: size,
    };
    m.save('Quality pause · check recent failures before approving more work.');
  }
}

export function reviewSlots(m) {
  const max = m.project.rollout?.reviewBacklog;
  if (!max) return Infinity;
  return Math.max(
    0,
    max - m.state.tasks.filter((t) => ['review', 'changes', 'checking'].includes(t.status)).length,
  );
}
