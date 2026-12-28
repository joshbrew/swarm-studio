import { existsSync, lstatSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomic, check } from './proposals.mjs';

const marker = (dir) => join(dir, 'active-batch');
const request = (dir, id) => join(dir, 'stop-' + id);
// One writer owns the directory. A delayed stop must never cancel a later approval.
export function monitor(m, id, stop) {
  const active = marker(m.dir),
    flag = request(m.dir, id);
  atomic(active, id);
  const timer = setInterval(() => {
    if (!existsSync(flag)) return;
    clearInterval(timer);
    try {
      stop();
    } catch {
      /* Controllers are aborted before writing the stop event. */
    }
  }, 150);
  timer.unref();
  return () => {
    clearInterval(timer);
    for (const file of [flag, active])
      try {
        unlinkSync(file);
      } catch {}
  };
}
export function requestStop(dir) {
  const active = marker(dir);
  if (!existsSync(active) || !existsSync(join(dir, 'console.lock'))) return false;
  const stat = lstatSync(active);
  check(stat.isFile() && stat.nlink === 1 && stat.size === 36, 'Invalid run marker.');
  const id = readFileSync(active, 'utf8');
  check(/^[0-9a-f-]{36}$/.test(id), 'Invalid run ID.');
  try {
    writeFileSync(request(dir, id), 'stop', { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  return true;
}
