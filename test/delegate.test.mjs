import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Manager } from '../src/index.mjs';

const cli = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));
const task = {
  title: 'Tidy the "Next" label',
  brief: 'Use a clearer heading.\nKeep the arrow.',
  phase: 'work',
  files: ['src/a.js'],
  acceptance: ['Heading stays readable'],
  priority: 4,
  area: 'UI',
};

function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'stellar delegate-')));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/a.js'), 'export const label = "Next";\n');
  writeFileSync(join(root, 'swarm.config.json'), JSON.stringify({
    providers: { default: { type: 'compatible', model: 'local', rates: [0, 0], keyEnv: null } },
    tasks: [{ ...task, id: 'seed', title: 'Initial task' }],
  }));
  const managers = [];
  t.after(() => {
    for (const m of managers) m.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function open(inspect = false) {
    const m = new Manager(root, { inspect, worker: () => assert.fail('unexpected worker') });
    managers.push(m);
    return m;
  }
  function delegate(args, reject = false, stdin = false) {
    const json = typeof args === 'string' ? args : JSON.stringify(args);
    const result = spawnSync(process.execPath, [cli, root, '--delegate', stdin ? '-' : json], {
      input: stdin ? json : undefined,
      env: { ...process.env, SWARM_OFFLINE: '1', SWARM_BUDGET_FILE: '' },
      windowsHide: true, encoding: 'utf8', timeout: 15000,
    });
    assert.ifError(result.error);
    if (reject) {
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stderr, /\S/);
      return;
    }
    assert.equal(result.status, 0, result.stderr);
    const response = JSON.parse(result.stdout);
    assert.equal(typeof response.id, 'string');
    assert.ok(response.id);
    return response;
  }
  return { open, delegate };
}

test('delegate queues a single JSON argument on an idle project without starting workers', (t) => {
  const { open, delegate } = setup(t);
  const result = delegate(task);
  assert.equal(result.status, 'queued');
  delegate(task, true);
  const manager = open(true);
  assert.equal(manager.state.tasks.length, 2);
  const saved = manager.task(result.id);
  assert.equal(saved.status, 'queued');
  for (const [key, value] of Object.entries(task)) assert.deepEqual(saved[key], value);
  assert.deepEqual(manager.state.ledger, []);
});

test('delegate accepts a single JSON task from stdin and rejects concatenated tasks', (t) => {
  const { open, delegate } = setup(t);
  delegate(JSON.stringify(task) + JSON.stringify(task), true, true);
  const result = delegate(task, false, true);
  assert.equal(result.status, 'queued');
  assert.equal(open(true).task(result.id).brief, task.brief);
});

test('delegate leaves a draft for a live writer, not a queue mutation', (t) => {
  const { open, delegate } = setup(t);
  const manager = open();
  const queue = () => readFileSync(join(manager.dir, 'queue.json'), 'utf8');
  const before = queue();
  const result = delegate(task);
  assert.equal(result.status, 'draft');
  delegate(task, true);
  assert.equal(queue(), before);
  assert.deepEqual(manager.command('inbox'), [{ id: result.id, task }]);
  assert.equal(manager.state.tasks.length, 1);
  assert.deepEqual(manager.state.ledger, []);
});

for (const locked of [false, true]) {
  test('delegate rejects invalid input with ' + (locked ? 'live' : 'idle') + ' writer', (t) => {
    const { open, delegate } = setup(t);
    const owner = locked && open();
    delegate({ ...task, title: 'Initial task' }, true);
    delegate({ ...task, files: ['src/missing.js'] }, true);
    delegate({ ...task, provider: 'unlisted' }, true);
    delegate('{', true);
    const manager = owner || open(true);
    assert.deepEqual(manager.state.tasks.map((job) => job.id), ['seed']);
    assert.deepEqual(manager.command('inbox'), []);
    assert.deepEqual(manager.state.ledger, []);
  });
}
