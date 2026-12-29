import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { existsSync, lstatSync, readFileSync, linkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomic, check, fingerprint } from './proposals.mjs';

const locks = new Set();
process.once('exit', () => {
  for (const lock of locks)
    try {
      lock.release();
    } catch {}
});
function regular(path) {
  const st = lstatSync(path);
  check(st.isFile() && st.nlink === 1, 'Linked state file. Check the queue folder.');
  return readFileSync(path, 'utf8');
}
function deadOwner(previous) {
  const { host, pid } = JSON.parse(previous);
  if (host !== hostname() || !Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return e.code === 'ESRCH';
  }
}

// Advisory only. Never recover or modify a lock from a read-only preview.
export function queueLocked(dir) {
  const file = join(dir, 'console.lock');
  if (existsSync(file + '.recover')) return true;
  try {
    return !deadOwner(regular(file));
  } catch (e) {
    return e.code !== 'ENOENT';
  }
}

export function acquire(dir, name = 'console.lock') {
  const file = join(dir, name),
    guard = file + '.recover';
  const owner = JSON.stringify({ pid: process.pid, host: hostname(), id: randomUUID() });
  const conflict = 'This queue is already open. Close its other console before starting another writer.';
  const owns = () => existsSync(file) && regular(file) === owner;
  const lock = {
    assert() {
      check(owns(), 'Session lock lost. Reopen the console.');
    },
    release() {
      if (owns()) unlinkSync(file);
      locks.delete(lock);
    },
  };
  const temp = join(dir, randomUUID() + '.lock');
  writeFileSync(temp, owner, { flag: 'wx', mode: 0o600 });
  try {
    if (existsSync(file)) {
      const previous = regular(file);
      check(deadOwner(previous), conflict);
      writeFileSync(guard, owner, { flag: 'wx', mode: 0o600 });
      try {
        check(regular(file) === previous, conflict);
        unlinkSync(file);
      } finally {
        unlinkSync(guard);
      }
    }
    check(!existsSync(guard), conflict);
    linkSync(temp, file);
  } finally {
    unlinkSync(temp);
  }
  locks.add(lock);
  return lock;
}
const journal = (m) => join(m.dir, 'pending-write.json');
export function prepare(m, changes, originals) {
  check(!existsSync(journal(m)), 'An interrupted edit needs recovery. Reopen this project.');
  const id = randomUUID();
  const rows = [...changes].map(([file, text]) => ({
    file,
    path: m.catalog.get(file),
    before: originals.get(file),
    after: fingerprint(text),
  }));
  atomic(journal(m), JSON.stringify({ id, rows }));
  m.state.transaction = id;
}
export function recover(m) {
  const file = journal(m);
  if (!existsSync(file)) return;
  const { id, rows } = JSON.parse(regular(file));
  if (id !== m.state.transaction) {
    const pending = rows.filter((r) => {
      check(
        m.catalog.get(r.file) === r.path && typeof r.before === 'string',
        'Recovery scope changed. Restore original configuration.',
      );
      const current = m.scope({ files: [r.file] }).get(r.file);
      check(
        current === r.before || fingerprint(current) === r.after,
        'Recovery stopped to preserve a newer edit. Check pending-write.json.',
      );
      return current !== r.before;
    });
    for (const r of pending) {
      check(
        fingerprint(m.scope({ files: [r.file] }).get(r.file)) === r.after,
        'Recovery stopped. Source changed.',
      );
      atomic(r.path, r.before);
    }
  }
  unlinkSync(file);
}
export function checkpoint(m, task) {
  if (task.integrated) return m.group(task);
  const row = m.state.ledger.find((e) => e.id === task.attempt);
  if (!row?.batch) return [];
  return m.state.tasks.filter(
    (t) =>
      !t.integrated &&
      ['applied', 'accepted'].includes(t.status) &&
      m.state.ledger.some((e) => e.id === t.attempt && e.batch === row.batch),
  );
}
