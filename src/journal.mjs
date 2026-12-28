import { appendFileSync, existsSync, lstatSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { check } from './guards.mjs';

// A durable delta before each request keeps an interrupted charge held. Full queue
// checkpoints supersede earlier lines, even during a crash between replace and unlink.
function path(m) {
  const file = join(m.dir, 'rolling.jsonl');
  if (existsSync(file)) {
    const st = lstatSync(file);
    check(st.isFile() && st.nlink === 1, 'Expected a private rolling journal.');
  }
  return file;
}
export function record(m, row) {
  const task = row.files ? m.task(row.task) : undefined;
  const line = JSON.stringify({ revision: m.state.revision, row, task });
  appendFileSync(path(m), line + '\n', { mode: 0o600, flush: true });
  m.journal = true;
}
export function compact(m) {
  if (m.journal) {
    unlinkSync(path(m));
    m.journal = false;
  }
}
export function replayJournal(m) {
  const file = path(m);
  if (!existsSync(file)) return;
  m.journal = true;
  const versions = new Map(m.state.ledger.map((r) => [r.id, r]));
  const tasks = new Map(m.state.tasks.map((t) => [t.id, t]));
  const lines = readFileSync(file, 'utf8').split('\n');
  // Only an incomplete tail can be ignored. A provider request starts after flush.
  lines.pop();
  for (const line of lines) {
    const { revision, row, task } = JSON.parse(line);
    if (revision <= m.state.revision) continue;
    check(
      row?.id &&
        Number.isSafeInteger(revision) &&
        revision === m.state.revision + 1 &&
        (!task || tasks.has(task.id)),
      'Invalid rolling journal. Inspect the queue before continuing.',
    );
    versions.set(row.id, row);
    if (task) tasks.set(task.id, task);
    m.state.revision = revision;
  }
  m.state.tasks = [...tasks.values()];
  m.state.ledger = [...versions.values()];
}
