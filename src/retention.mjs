import { readdirSync, lstatSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { check, fingerprint } from './proposals.mjs';

// Only known artifact suffixes in the locked private directory. Never touch backups or the ledger.
export function retention(m, days, approval) {
  check(Number.isSafeInteger(days) && days >= 1 && days <= 36500, 'Choose 1–36500 retention days.');
  check(
    !m.run && !m.rechecking && !existsSync(join(m.dir, 'pending-write.json')),
    'Finish the current operation first.',
  );
  const cutoff = Date.now() - days * 86400000;
  const keep = new Set(
    m.state.tasks
      .filter((t) => ['review', 'changes', 'running', 'checking', 'waiting'].includes(t.status))
      .map((t) => t.attempt),
  );
  for (const t of m.state.tasks) if (t.seed) keep.add(t.seed);
  const pairs = new Set();
  const collect = (checks) => {
    for (const c of checks || []) if (c.pair) pairs.add(c.pair);
  };
  for (const t of m.state.tasks) collect(t.batch?.checks);
  const attempts = new Map(m.state.ledger.map((e) => [e.id, e]));
  for (const e of attempts.values()) if (e.held) keep.add(e.id);
  const listing = existsSync(m.dir) ? readdirSync(m.dir).sort() : [];
  const files = [],
    counts = {};
  const add = (name, kind) => {
    const st = lstatSync(join(m.dir, name));
    if (st.isFile() && st.nlink === 1 && st.mtimeMs < cutoff) {
      files.push([name, st.size, st.mtimeMs, st.ino]);
      counts[kind] = (counts[kind] || 0) + 1;
    }
  };
  for (const name of listing) {
    const match = /^([a-f0-9-]{36})-(proposal|replay|winner)\.json$/.exec(name);
    if (!match) continue;
    const [, id, kind] = match,
      e = attempts.get(id);
    if (kind === 'proposal' && keep.has(id)) {
      const r = m.readArtifact(id);
      collect(r.checks);
      for (const h of r.history || []) collect(h.checks);
    }
    if (
      e &&
      !keep.has(id) &&
      (kind === 'winner' ||
        kind === 'replay' ||
        ['rejected', 'undone', 'failed', 'stopped'].includes(e.outcome))
    )
      add(name, kind);
  }
  for (const name of listing) {
    const match = /^([a-f0-9-]{36})-(before|after)\.png$/.exec(name);
    if (match && !pairs.has(match[1])) add(name, 'screenshots');
  }
  const token = fingerprint(JSON.stringify([m.dir, days, files]));
  if (approval !== undefined) {
    m.writable();
    check(approval === token, 'Cleanup changed. Preview again.');
    for (const [name] of files) unlinkSync(join(m.dir, name));
    m.save('Removed ' + files.length + ' old artifacts');
  }
  return {
    days,
    counts,
    bytes: files.reduce((n, r) => n + r[1], 0),
    ...(approval === undefined ? { approval: token } : { removed: files.length }),
  };
}
