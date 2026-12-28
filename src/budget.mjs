import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, basename, join, relative, sep, isAbsolute } from 'node:path';
import { validMoney } from './project.mjs';
import { atomic, check, fingerprint } from './proposals.mjs';
import { acquire } from './recovery.mjs';

function location(path) {
  check(
    typeof path === 'string' && /^[\w.-]+\.json$/i.test(basename(path)),
    'Choose a private budget JSON file.',
  );
  return join(realpathSync(dirname(path)), basename(path));
}
function read(file) {
  check(existsSync(file), 'Initialize the shared budget with --set-budget USD.');
  const st = lstatSync(file);
  check(st.isFile() && st.nlink === 1 && st.size < 4194304, 'Invalid shared budget file.');
  const b = JSON.parse(readFileSync(file, 'utf8'));
  check(
    b.kind === 'swarm-budget-1' &&
      typeof b.id === 'string' &&
      validMoney(b.limit) &&
      (!b.departments ||
        (typeof b.departments === 'object' &&
          !Array.isArray(b.departments) &&
          Object.values(b.departments).every(validMoney))) &&
      (!b.owners ||
        (typeof b.owners === 'object' &&
          !Array.isArray(b.owners) &&
          Object.values(b.owners).every((x) => typeof x === 'string'))) &&
      b.rows &&
      typeof b.rows === 'object' &&
      !Array.isArray(b.rows) &&
      Object.entries(b.rows).every(
        ([key, value]) =>
          /^\d{4}-\d\d:[a-f0-9]{64}$/.test(key) && Number.isSafeInteger(value) && value >= 0,
      ),
    'Invalid shared budget.',
  );
  return b;
}
function update(file, fn) {
  // Several independent processes may finish within the same disk flush.
  const name = basename(file) + '.lock';
  let lock;
  for (let i = 0; !lock; i++) {
    try {
      lock = acquire(dirname(file), name);
    } catch (error) {
      if (
        !['EEXIST', 'ENOENT'].includes(error.code) &&
        // A concurrent Windows writer may still have the released lock open for deletion.
        !(process.platform === 'win32' && ['EPERM', 'EBUSY', 'EACCES'].includes(error.code) && i < 5) &&
        !/(already open|Linked state file)/.test(error.message)
      )
        throw error;
      check(i < 30, 'Shared budget is busy. Check the balance before retrying.');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
    }
  }
  try {
    const b = fn(existsSync(file) ? read(file) : undefined);
    lock.assert();
    atomic(file, JSON.stringify(b));
    return b;
  } finally {
    lock.release();
  }
}
export function setBudget(path, limit = 100, department) {
  check(validMoney(limit), 'Enter a positive monthly USD allowance.');
  if (department !== undefined) {
    check(typeof department === 'string' && /^[\w-]{1,80}$/.test(department), 'Choose a department ID.');
    update(location(path), (previous) => {
      check(previous, 'Set the organization budget first.');
      return { ...previous, departments: { ...previous.departments, [department]: limit } };
    });
    return { department, monthly: limit };
  }
  const b = update(location(path), (previous) => ({
    ...(previous ?? { kind: 'swarm-budget-1', id: randomUUID(), rows: {} }),
    limit,
  }));
  return { monthly: b.limit };
}
export function attachBudget(managers, path, inspect) {
  const file = location(path);
  const initial = read(file);
  const owner = (m) => fingerprint(process.platform === 'win32' ? m.dir.toLowerCase() : m.dir);
  const key = (m, month) => month + ':' + owner(m);
  function departmentLeft(b, m, month) {
    const dept = m.project.department;
    if (!dept) return Infinity;
    check(
      Object.hasOwn(b.departments || {}, dept),
      'Set this department budget in the shared file first.',
    );
    let balance = Math.round(b.departments[dept] * 1e6);
    for (const [k, v] of Object.entries(b.rows))
      if (k.startsWith(month + ':') && b.owners?.[k] === dept) balance -= v;
    return Math.max(0, balance);
  }
  const remaining = (b, month) => {
    check(b?.id === initial.id, 'Shared budget changed. Reopen the workspace.');
    const used = Object.entries(b.rows).reduce(
      (n, [k, v]) => (k.startsWith(month + ':') ? n + v : n),
      0,
    );
    return Math.max(0, Math.round(b.limit * 1e6) - used);
  };
  for (const m of managers) {
    const rel = relative(m.root, file);
    check(
      isAbsolute(rel) || rel.startsWith('..' + sep),
      'Store the shared budget outside project folders.',
    );
    check(
      !m.state.poolId || m.state.poolId === initial.id,
      'Use the existing shared budget for this project.',
    );
    const sync = (extra = 0, expected) => {
      m.writable();
      const { used, held, month } = m.budget();
      update(file, (b) => {
        check(
          b?.id === initial.id && (!expected || expected === b.limit),
          'Shared budget changed. Preview again.',
        );
        const total = used + held + extra;
        check(Number.isSafeInteger(total), 'Invalid shared total.');
        const k = key(m, month);
        check(
          !b.owners?.[k] || b.owners[k] === m.project.department,
          'Keep this project in its registered department for the month.',
        );
        if (m.project.department) (b.owners ??= {})[k] = m.project.department;
        b.rows[k] = used + held;
        check(extra <= departmentLeft(b, m, month), 'Department budget exhausted. Preview again.');
        if (extra) check(extra <= remaining(b, month), 'Shared budget exhausted. Preview again.');
        b.rows[key(m, month)] = total;
        return b;
      });
    };
    const current = m.budget().month;
    check(
      !initial.owners?.[key(m, current)] || initial.owners[key(m, current)] === m.project.department,
      'Restore the registered department.',
    );
    departmentLeft(initial, m, current);
    m.pool = { id: initial.id, sync, limit: () => read(file).limit };
  }
  if (!inspect)
    for (const m of managers) {
      if (!m.state.poolId) {
        m.state.poolId = initial.id;
        atomic(m.path, JSON.stringify(m.state, null, 2));
      }
      m.pool.sync();
    }
  return (target) => {
    const b = read(file);
    for (const m of managers) {
      const { month, used, held } = m.budget(),
        k = key(m, month);
      if (m.project.department) (b.owners ??= {})[k] = m.project.department;
      b.rows[k] = Math.max(b.rows[k] || 0, used + held);
    }
    const current = managers[0].budget().month;
    return Math.min(remaining(b, current), target ? departmentLeft(b, target, current) : Infinity);
  };
}
