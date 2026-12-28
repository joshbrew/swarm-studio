import { nextSteps } from './strategy.mjs';
import { learningReport } from './readiness.mjs';
import { outcomes } from './outcomes.mjs';
import { runs } from './advisor.mjs';
import { efficiency } from './insights.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { normalizeResponse } from './providers.mjs';
import { check, sensitive, usageCost } from './proposals.mjs';
import { checkSnapshot } from './verify.mjs';
import { inputStamp, impact, routing, scoped } from './scope.mjs';
import { blockers } from './workflow.mjs';

export function health(m) {
  const issues = [];
  const add = (kind, detail) => issues.push({ kind, detail });
  const index = m.index();
  if (!m.catalog.size) add('scope', 'No editable source files');
  for (const p of m.missingModels()) add('placeholder model', p);
  for (const k of m.missingKeys()) add('missing key', k);
  for (const row of m.state.ledger) if (row.held) add('unconfirmed charge', row.task);
  for (const t of m.state.tasks) {
    const seed = m.project.tasks.find((s) => s.id === t.id);
    if (
      seed &&
      ['files', 'brief', 'title', 'phase', 'provider', 'acceptance', 'after', 'focus', 'area'].some(
        (k) =>
          JSON.stringify(t[k] ?? { after: [], acceptance: [], focus: {} }[k] ?? null) !==
          JSON.stringify(seed[k] ?? null),
      )
    )
      add('queue differs from starter', t.id);
    try {
      scoped(m.project, m.assignment(t), index);
      if (t.files.some((f) => !m.catalog.has(f) || !index.sources.has(f)))
        add('missing or excluded file', t.id);
    } catch {
      add('provider scope', t.id);
    }
  }
  try {
    checkSnapshot(m.root, m.checks);
  } catch {
    add('check setup', 'Check scripts and support files');
  }
  const path = join(m.root, 'package.json');
  if (existsSync(path)) {
    try {
      const pkg = JSON.parse(readFileSync(path, 'utf8'));
      const resolve = createRequire(path).resolve;
      for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
        if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) || sensitive(name)) continue;
        try {
          resolve(name);
        } catch {
          if (!existsSync(join(m.root, 'node_modules', name, 'package.json')))
            add('dependency not resolved', name);
        }
      }
    } catch {
      add('manifest', 'Cannot read package.json');
    }
  }
  return { indexed: index.sources.size, excluded: m.references.size - index.sources.size, issues };
}
export function choices(m) {
  const index = m.index();
  const rows = [];
  for (const t of m.state.tasks) {
    if (['failed', 'stopped'].includes(t.status) || (t.status === 'queued' && t.feedback)) {
      rows.push({ id: t.id, reason: t.status === 'queued' ? 'Feedback ready' : t.status });
    } else if (['applied', 'accepted'].includes(t.status)) {
      const e = m.state.ledger.find((e) => e.id === t.attempt);
      if (
        e?.inputs &&
        inputStamp(index, [...t.files, ...(e.references || [])]) !== e.inputs &&
        !m.state.tasks.some((p) => p.followup === e.id && p.status !== 'skipped')
      )
        rows.push({ id: t.id, reason: 'Source or dependency changed', followup: true });
    }
  }
  return rows;
}
export function log(m, id) {
  const t = m.task(id);
  return {
    route: routing(m.project, t),
    profile: m.project.route(t).name,
    impact: impact(m.index(), t.files),
    waiting: blockers(t, m.state.tasks),
    attempts: m.state.ledger
      .filter((r) => r.task === id)
      .slice(-12)
      .reverse()
      .map((entry) => {
        try {
          const artifact = m.readArtifact(entry.id);
          return {
            ...entry,
            note: artifact.proposal?.summary?.slice(0, 400),
            reviewers: artifact.reports,
          };
        } catch {
          return entry;
        }
      }),
  };
}
export function calibration(entries) {
  const map = new Map();
  for (const e of entries)
    for (const [i, round] of (e.rounds || [e.reviewers || []]).entries())
      for (const r of round) {
        const key = JSON.stringify([r.id, r.model]);
        if (!map.has(key))
          map.set(key, {
            id: r.id,
            model: r.model,
            rounds: 0,
            vetoes: 0,
            judged: 0,
            disagree: 0,
            useful: 0,
            unnecessary: 0,
            confirmed: 0,
            overruled: 0,
            missed: 0,
          });
        const row = map.get(key);
        row.rounds++;
        if (r.decision === 'changes') row.vetoes++;
        if (r.rating === 'useful' || r.rating === 'unnecessary') row[r.rating]++;
        if (e.vote && (!e.rounds || i === e.rounds.length - 1)) {
          row.judged++;
          if (r.decision === 'changes') row[e.vote === 'changes' ? 'confirmed' : 'overruled']++;
          if (r.decision !== e.vote) row.disagree++;
          if (r.decision === 'approve' && e.vote === 'changes') row.missed++;
        }
      }
  return [...map.values()];
}
export function report(m) {
  const entries = m.state.ledger;
  return {
    version: 1,
    project: m.project.name,
    revision: m.state.revision,
    unit: 'USD millionths',
    budget: m.budget(),
    runs: runs(entries),
    efficiency: efficiency(entries),
    outcomes: outcomes(m),
    metrics: m.stats(),
    reviewers: calibration(entries),
    tasks: m.state.tasks.map(({ id, status, after }) => ({ id, status, after })),
    attempts: entries.map(
      ({
        id,
        task,
        batch,
        started,
        elapsed,
        profile,
        model,
        route,
        amount,
        held,
        outcome,
        requests,
        files,
        references,
        changed,
        checks,
        reviewers,
        combined,
        revisions,
        usage,
        decided,
        reusedSearch,
        benchmark,
        switches,
        adjusted,
        prepared,
        concurrency,
        verified,
        coverage,
        patternStop,
        auditOf,
      }) => ({
        prepared,
        concurrency,
        verified,
        coverage,
        patternStop,
        auditOf,
        id,
        task,
        batch,
        started,
        elapsed,
        profile,
        model,
        route,
        amount,
        held,
        outcome,
        requests,
        files,
        references,
        changed,
        checks,
        reviewers,
        combined,
        revisions,
        usage,
        decided,
        reusedSearch,
        benchmark,
        switches,
        adjusted: !!adjusted,
      }),
    ),
  };
}
export function results(m) {
  return {
    learning: learningReport(m),
    runs: runs(m.state.ledger),
    efficiency: efficiency(m.state.ledger),
    outcomes: outcomes(m),
    metrics: m.stats(),
    reviewers: calibration(m.state.ledger),
    comparisons: m.state.ledger
      .filter((e) => e.benchmark)
      .slice(-30)
      .map(({ profile, model, batch, elapsed, amount, held, benchmark, outcome }) => ({
        profile,
        model,
        batch,
        elapsed,
        amount,
        held,
        benchmark: {
          ...benchmark,
          candidate: (
            benchmark.winner
              ? existsSync(m.artifact(benchmark.candidate, 'winner'))
              : m.candidates?.has(benchmark.candidate)
          )
            ? benchmark.candidate
            : undefined,
        },
        outcome,
      })),
    holds: m.state.ledger
      .filter((e) => e.held)
      .map(({ id, task, started, amount, month, pending, usage = [] }) => ({
        id,
        task,
        started,
        amount,
        month,
        pending,
        known: usage.reduce((n, e) => n + e.amount, 0),
      })),
  };
}
// Take only a provider usage object. Never accept a raw response, API key or billing account.
export function estimateReceipt(m, { attempt, usage }) {
  const e = m.state.ledger.find((r) => r.id === attempt);
  const p = e?.pending;
  check(
    e?.held && p?.rates && typeof usage === 'string' && usage.length <= 6000,
    'No pending request with recorded rates.',
  );
  let u;
  try {
    u = JSON.parse(usage);
  } catch {
    throw Error('Paste only the JSON usage object.');
  }
  check(
    u &&
      typeof u === 'object' &&
      !Array.isArray(u) &&
      !u.usage &&
      !u.choices &&
      !u.output &&
      !u.content &&
      !sensitive(usage),
    'Paste only the usage object.',
  );
  for (const k of [
    'input_tokens',
    'output_tokens',
    'cache_read_input_tokens',
    'cache_creation_input_tokens',
    'prompt_tokens',
    'completion_tokens',
  ])
    if (Object.hasOwn(u, k)) check(Number.isSafeInteger(u[k]) && u[k] >= 0, 'Invalid token counts.');
  const normalized = normalizeResponse(p, { usage: u }).usage;
  const { input_tokens: input, output_tokens: output } = normalized;
  check(
    Number.isSafeInteger(input) && Number.isSafeInteger(output) && input >= 0 && output >= 0,
    'Missing provider token counts.',
  );
  const total =
    (e.usage || []).reduce((sum, row) => sum + row.amount, 0) + usageCost(normalized, p).amount;
  check(Number.isSafeInteger(total), 'Invalid token counts.');
  return (total / 1e6).toFixed(6);
}
export function reconcile(m, { attempt, charge, receipt, confirmed }) {
  const entry = m.state.ledger.find((e) => e.id === attempt);
  check(
    entry?.held && confirmed === true,
    'Select an unresolved charge and confirm the provider record.',
  );
  check(
    typeof charge === 'string' &&
      /^\d{1,8}(?:\.\d{1,6})?$/.test(charge) &&
      typeof receipt === 'string' &&
      /^[\w.-]{3,100}$/.test(receipt) &&
      !sensitive(receipt),
    'Provide the total USD amount and a non-secret billing reference.',
  );
  check(!m.state.ledger.some((e) => e.adjusted?.receipt === receipt), 'Billing reference already used.');
  const amount = Math.round(Number(charge) * 1e6);
  check(
    amount >= (entry.usage || []).reduce((sum, u) => sum + u.amount, 0),
    'Amount below usage already recorded for this attempt.',
  );
  entry.adjusted = { profile: entry.pending?.profile, receipt, at: Date.now(), previous: entry.amount };
  delete entry.pending;
  entry.amount = amount;
  entry.held = false;
  const task = m.state.tasks.find((t) => t.attempt === entry.id);
  if (task) {
    task.lastCost = amount;
    task.held = false;
  }
  m.save('Reconciled provider charge · ' + entry.task);
}
export function handoff(m) {
  const { tasks, ledger } = m.state;
  const issues = health(m).issues;
  const reruns = choices(m).slice(0, 8);
  return {
    project: m.project.name,
    revision: m.state.revision,
    plan: nextSteps(m),
    memory: m
      .notes()
      .filter((n) => n.active && !n.expired)
      .slice(0, 6)
      .map(({ area, kind, text }) => ({ area, kind, text })),
    constraints: m.project.policies || [],
    limits: m.state.settings,
    resume:
      'Confirm current source and queue, inspect outstanding reviews and re-preview before spending. No approvals carry over.',
    recent: ledger
      .filter((e) => e.outcome)
      .slice(-6)
      .map(({ task, outcome, changed, held, amount }) => ({
        task,
        outcome,
        files: changed?.slice(0, 6),
        held,
        usd: amount / 1e6,
      })),
    issues: issues.slice(0, 8),
    moreIssues: Math.max(0, issues.length - 8),
    reruns,
    next: tasks.some((t) => ['running', 'waiting', 'checking'].includes(t.status))
      ? 'Check running or interrupted work before starting another batch'
      : ledger.some((e) => e.held)
        ? 'Verify outstanding charges in Results'
        : tasks.some((t) => ['changes', 'review'].includes(t.status))
          ? 'Inspect --reviews --task ID'
          : tasks.some((t) => ['failed', 'stopped'].includes(t.status))
            ? 'Review failed tasks and preview retries'
            : reruns.length
              ? 'Review changed inputs in Results'
              : tasks.some((t) => t.status === 'queued')
                ? 'Inspect suggested batch and rehearse before approval'
                : 'Queue complete',
  };
}

// Match provider records by attempt only. Never infer a charge from dates or similar task names.
export function billingPreview(m, raw) {
  check(
    typeof raw === 'string' && Buffer.byteLength(raw) <= 262144,
    'Use a billing list under 256 KiB.',
  );
  let rows;
  try {
    rows = JSON.parse(raw);
  } catch {
    throw Error('Expected a JSON list of billing records.');
  }
  check(
    Array.isArray(rows) && rows.length > 0 && rows.length <= 500,
    'Compare 1–500 receipts at a time.',
  );
  const ledger = new Map(m.state.ledger.map((e) => [e.id, e]));
  const seen = new Set(),
    refs = new Set(m.state.ledger.map((e) => e.adjusted?.receipt));
  return rows.map((row) => {
    check(
      row &&
        typeof row === 'object' &&
        Object.keys(row).every((k) =>
          ['attempt', 'receipt', 'charge', 'usage', 'profile'].includes(k),
        ) &&
        Object.hasOwn(row, 'usage') !== Object.hasOwn(row, 'charge'),
      'Provide a total charge or usage per attempt.',
    );
    const { attempt, receipt, profile } = row,
      e = ledger.get(attempt);
    check(e && !seen.has(attempt), 'Unknown or duplicate attempt.');
    check(
      typeof receipt === 'string' &&
        /^[\w.-]{3,100}$/.test(receipt) &&
        !sensitive(receipt) &&
        !refs.has(receipt),
      'Invalid or repeated billing reference.',
    );
    const owner = e.pending?.profile ?? e.profile;
    check(profile === undefined || profile === owner, 'Provider profile mismatch.');
    const charge = Object.hasOwn(row, 'usage')
      ? estimateReceipt(m, { attempt, usage: JSON.stringify(row.usage) })
      : row.charge;
    check(
      typeof charge === 'string' && /^\d{1,8}(?:\.\d{1,6})?$/.test(charge),
      'Provide a USD total as a decimal string.',
    );
    const amount = Math.round(Number(charge) * 1e6);
    check(
      !e.held || amount >= (e.usage || []).reduce((sum, u) => sum + u.amount, 0),
      'Amount below usage already recorded for this attempt.',
    );
    refs.add(receipt);
    seen.add(attempt);
    return {
      attempt,
      receipt,
      profile: owner,
      charge,
      estimated: Object.hasOwn(row, 'usage'),
      status: e.held ? 'confirm' : amount === e.amount ? 'matched' : 'difference',
      recordedUSD: (e.amount / 1e6).toFixed(6),
    };
  });
}
