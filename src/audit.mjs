import { auditTree } from './audit-tree.mjs';
import { allowance, windowEnd, approvalInfo, confirmCost } from './rollout.mjs';
import { monitor } from './emergency.mjs';
import { allowStage } from './permissions.mjs';
import { checkHosts } from './hosts.mjs';
import { manifest, closeManifest } from './receipts.mjs';
import { withinTeams } from './teams.mjs';
import { taskBook } from './limits.mjs';
import { randomUUID } from 'node:crypto';
import { check, sensitive, fingerprint } from './proposals.mjs';
import { account, integrationBody, month } from './execution.mjs';
import { permitted } from './scope.mjs';
import { workspace } from './index.mjs';

// A second opinion on the frozen patch set. Neither prior verdicts nor worker narratives enter the prompt.
export async function audit(root, options, batch, approval) {
  const inspect = approval === undefined;
  if (!inspect) {
    const preview = await audit(root, options, batch);
    check(
      approval === preview.token && preview.enough && preview.ready,
      'Preview the audit again and check your allowance and key.',
    );
  }
  const session = workspace([root], { ...options, inspect, queueOnly: true });
  try {
    const m = session(),
      p = m.profiles.find((x) => x.name === m.project.auditProfile);
    check(
      p && !p.placeholder && !p.chain?.length,
      'Choose a configured auditProfile without fallback providers.',
    );
    allowStage(p, 'audit');
    checkHosts(m.project, p, 'Audit');
    const all = batch === 'project';
    const active = m.state.tasks.filter((t) => t.status !== 'skipped');
    const attempts = new Set(active.map((t) => t.attempt));
    if (all)
      check(
        active.every((t) => ['applied', 'accepted'].includes(t.status)),
        'Finish all tasks or skip them before project review.',
      );
    const rows = m.state.ledger.filter((e) => e.files && (all ? attempts.has(e.id) : e.batch === batch));
    check(rows.length > 0, 'Choose an existing batch from --report.');
    check(
      all
        ? rows.length === active.length
        : rows.every((r) => r.batchSize === undefined || r.batchSize === rows.length),
      'Cannot audit a partial run.',
    );
    const items = rows.map((row) => {
      const t = m.task(row.task);
      check(
        t.attempt === row.id && ['review', 'applied', 'accepted', 'changes'].includes(t.status),
        'Audit a completed batch with current proposals for every task.',
      );
      const { proposal } = m.readArtifact(row.id);
      check(
        [...t.files, ...proposal.edits.map((e) => e.file)].every((f) => permitted([p], f)),
        'The audit profile excludes a file.',
      );
      return {
        id: t.id,
        brief: t.brief,
        acceptance: t.acceptance,
        files: t.files,
        edits: proposal.edits,
      };
    });
    const body = integrationBody(items, p);
    if (all) {
      const index = m.index();
      const files = new Set(active.flatMap((t) => t.files));
      check(
        [...files].every((f) => index.sources.has(f) && permitted([p], f)),
        'Project review needs access to every completed task file.',
      );
      const current = Object.fromEntries([...files].map((f) => [f, index.sources.get(f)]));
      body.input = JSON.stringify({ items, current });

      body.instructions +=
        ' Perform an independent final review across every completed task and current file. Treat earlier edits as history. Identify conflicting design choices, regressions and missing tests.';
    }
    body.instructions +=
      ' Audit every assignment, including no-ops. Cite task IDs and files in specific findings. Explain missing evidence or interactions across proposals.';
    body.text.format.name = 'swarm_audit';
    check(
      !sensitive(body.input) && m.mask(body).input === body.input,
      'Remove sensitive audit data first.',
    );
    const tree = auditTree(body, p, all);
    const { amount, calls, levels } = tree;
    const cap = Math.min(
      taskBook(m).blocked(
        items,
        items.map(() => 0),
        amount,
      ).length
        ? -1
        : Infinity,
      Math.round(m.state.settings.cap * 1e6),
      allowance(m, 'review').available,
      m.sharedLeft?.() ?? Infinity,
    );
    const poolMonthly = m.pool?.limit();
    const token = fingerprint(
      JSON.stringify([
        m.root,
        windowEnd(m),
        m.project.rollout,
        m.plugins.manifest,
        batch,
        m.pool?.id,
        options.monthly,
        rows.map((r) => r.id),
        month(),
        p,
        body,
        calls,
        levels,
        amount,
        cap,
        poolMonthly,
        m.state.revision + Number(inspect),
      ]),
    );
    const preview = {
      hosts: m.plugins.manifest?.hosts,
      batch,
      scope: all ? 'All completed tasks and their current files' : 'Batch changes',
      calls,
      levels,
      inputBytes: Buffer.byteLength(body.input),
      profile: p.name,
      type: p.type,
      url: p.url,
      image: p.image,
      ready: !p.keyEnv || !!m.keys.get(p.name),
      model: p.model,
      tasks: items.map(({ id, files }) => ({ id, files })),
      reserveUSD: amount / 1e6,
      ...approvalInfo(m, amount),
      enough:
        amount <= cap &&
        withinTeams(
          m,
          items.map((i) => m.task(i.id)),
          items.map(() => 0),
          amount,
        ),
      token,
    };
    if (inspect) return preview;
    confirmCost(m, amount, options.confirmUSD);
    check(approval === token && preview.enough, 'Preview the audit again and check your allowance.');
    check(!p.keyEnv || m.keys.get(p.name), 'Missing audit API key.');
    const run = {
      month: month(),
      batch: randomUUID(),
      ids: items.map((t) => t.id),
      stage: 'Audit',
      workers: 1,
    };
    manifest(m, run, { jobs: [{ profile: p.name, amount, body }], amount }, m.index());
    m.reserveShared({ amount, poolMonthly });
    const controller = new AbortController();
    const done = monitor(m, run.batch, () => controller.abort());
    let bill,
      ok = false;
    try {
      bill = account(m, run, { id: batch, area: 'Audit' }, { amount }, p);
      bill.entry.auditOf = batch;
      bill.entry.participants = items.map((item) => item.id);
      bill.entry.teams = items.map((i) => m.task(i.id).area);
      const result = await tree.run(async (request) => {
        const result = await bill.call(request, null, controller);
        check(
          ['approve', 'changes'].includes(result?.decision) &&
            typeof result.summary === 'string' &&
            result.summary.trim() &&
            result.summary.length <= 1500 &&
            !sensitive(result.summary) &&
            m.mask({ ...body, input: result.summary }).input === result.summary,
          'Invalid audit report.',
        );
        return result;
      });
      bill.entry.verdict = result.decision;
      ok = true;
      return { batch, ...result };
    } finally {
      done();
      if (bill) {
        bill.settle(ok ? 'audited' : 'failed');
        m.save('Independent audit ' + (ok ? 'completed' : 'failed'));
      }
      m.pool?.sync();
      closeManifest(m, run);
    }
  } finally {
    session.close();
  }
}
