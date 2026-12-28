import { join } from 'node:path';
import { appendFileSync, lstatSync, readFileSync } from 'node:fs';
import { check, fingerprint } from './proposals.mjs';
const digest = (obj) => fingerprint(JSON.stringify(obj));
const file = (m) => join(m.dir, 'runs.jsonl');
function stat(m) {
  const st = lstatSync(file(m), { throwIfNoEntry: false });
  if (!st) return '';
  check(st.isFile() && st.nlink === 1, 'Linked run history is excluded.');
  return [st.ino, st.size, st.mtimeMs, st.ctimeMs].join('/');
}
export function receipts(m, { pin, batch } = {}) {
  const key = stat(m);
  const previousHead = m.receiptHead?.head;
  let retained = !previousHead;
  let head = null,
    count = 0,
    found = pin === undefined;
  const records = [],
    recent = [];
  const rows = key ? readFileSync(file(m), 'utf8').split('\n') : [];
  if (key) check(rows.pop() === '', 'Incomplete run history.');
  for (const line of rows) {
    const { hash, ...record } = JSON.parse(line);
    check(
      hash === digest(record) && record.previous === head && record.number === ++count,
      'Run history integrity check failed.',
    );
    head = hash;
    if (record.event === 'start') {
      recent.push({ batch: record.batch, at: record.at, kind: record.kind });
      if (recent.length > 10) recent.shift();
    }
    if (pin === hash) found = true;
    if (previousHead === hash) retained = true;
    if (batch && record.batch === batch) records.push({ ...record, hash });
  }
  check(found && retained, 'Saved run history head is missing.');
  m.receiptHead = { head, count, key };
  return { head, count, ...(batch ? { records } : { recent }) };
}
export function receipt(m, event, fields) {
  if (m.inspect) return;
  // Filesystems can reuse timestamps on equal-size rewrites. Recheck the
  // full chain before changing project files, even with matching metadata.
  const writesProject = event.startsWith('requested-') || event === 'integration-request';
  if (writesProject || !m.receiptHead || m.receiptHead.key !== stat(m))
    receipts(m, { pin: m.receiptHead?.head || undefined });
  const { head, count } = m.receiptHead;
  const record = { number: count + 1, previous: head, event, at: Date.now(), ...fields };
  const hash = digest(record);
  appendFileSync(file(m), JSON.stringify({ ...record, hash }) + '\n', { mode: 0o600, flush: true });
  m.receiptHead = { head: hash, count: count + 1, key: stat(m) };
}
export function manifest(m, run, plan, index, ids = run.ids) {
  receipt(m, 'start', {
    batch: run.batch,
    kind: run.stage,
    format: 1,
    studio: '1.0.0',
    node: process.version,
    platform: process.platform,
    source: index.hash,
    checks: plan.checkHash || run.checkHash,
    settings: m.state.settings,
    rules: m.project.policies,
    extensions: m.plugins.manifest?.version,
    profiles: m.profiles.map(({ name, model, type, url, rates, cacheRates }) => ({
      name,
      model,
      type,
      endpoint: digest([url]),
      rates,
      cacheRates,
    })),
    project: digest(m.project),
    plan: digest(plan.jobs),
    workers: run.workers,
    reserve: plan.amount,
    tasks: ids.map((id) => {
      const t = m.task(id);
      return { id, files: t.files, after: t.after, assignment: digest(t), policy: m.policy(t) };
    }),
    jobs: plan.jobs.map(({ id, profile, amount, hashes }) => ({ id, profile, amount, hashes })),
  });
}
export function closeManifest(m, run) {
  const rows = m.state.ledger.filter((e) => e.batch === run.batch);
  receipt(m, 'finish', {
    batch: run.batch,
    stopped: run.stopping,
    results: rows.map(
      ({ id, task, amount, held, outcome, usage, recorded, verified, seed, checks, benchmark }) => ({
        seed,
        evidence: digest([checks, benchmark]),
        id,
        task,
        amount,
        held,
        outcome,
        usage,
        recorded,
        verified,
      }),
    ),
  });
}
