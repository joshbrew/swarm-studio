import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Manager } from '../src/index.mjs';
import { replay } from '../src/automation.mjs';

const original = 'export const heading = "old";\n';
const response = (data) => ({
  text: JSON.stringify(data),
  usage: { input_tokens: 100, output_tokens: 50 },
});

const local = { type: 'compatible', model: 'local', rates: [0, 0], keyEnv: null };
async function run(t, tools, providers = { default: local }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'worker-tools-')));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = join(dir, 'app');
  const checks = join(dir, 'policy.json');
  const log = join(dir, 'events.log');
  const file = 'src/a.js';
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, file), original);
  writeFileSync(join(root, 'swarm.config.json'), JSON.stringify({
    providers,
    tasks: [{ id: 'a', area: 'UI', title: 'Heading', brief: 'Update heading', files: [file] }],
  }));
  const scripts = [
    { name: 'Heading', script: 'heading.mjs', workerTasks: ['a'] },
    { name: 'Syntax', script: 'syntax.mjs', workerTasks: ['a'] },
    { name: 'Elsewhere', script: 'elsewhere.mjs', workerTasks: ['another'] },
  ];
  writeFileSync(checks, JSON.stringify({ scripts }));
  for (const { name, script } of scripts) {
    writeFileSync(join(dir, script), `
      import { appendFileSync, readFileSync } from 'node:fs';
      const changed = readFileSync('src/a.js', 'utf8').includes('"new"');
      appendFileSync(${JSON.stringify(log)}, ['${name}', process.env.SWARM_STAGE, changed].join(':')+'\\n');
      console.log('PRIVATE_TEST_STDOUT');
      console.error('PRIVATE_TEST_STDERR');
      if (!changed && '${name}' === 'Heading') process.exitCode = 7;
    `);
  }
  const calls = [];
  const manager = new Manager(root, {
    checks,
    record: true,
    worker: async (_, body) => {
      calls.push(body);
      if (body.text.format.name === 'swarm_search') return response({ reads: [], tools });
      return response({ summary: 'Update heading', checks: [], edits: [{ file, before: '"old"', after: '"new"' }] });
    },
  });
  t.after(() => manager.close());
  const ids = ['a'];
  manager.start({ ids, trial: false, token: manager.plan(ids, false).token });
  await manager.finished;
  assert.equal(readFileSync(join(root, file), 'utf8'), original);
  return { root, manager, checks, calls, log };
}

test('worker tools: task-only baseline, mandatory candidate checks and offline replay', async (t) => {
  const { root, manager, checks, calls, log } = await run(t, ['Heading', 'Syntax']);
  const task = manager.task('a');
  assert.equal(task.status, 'review', task.note);
  const [scout, editor] = calls;
  assert.deepEqual(JSON.parse(scout.input).workerTools, ['Heading', 'Syntax']);
  assert.deepEqual(scout.text.format.schema.properties.tools.items.enum, ['Heading', 'Syntax']);
  assert.deepEqual(JSON.parse(editor.input).baselineChecks, [
    { name: 'Heading', pass: false, reason: 'exit 7' },
    { name: 'Syntax', pass: true },
  ]);
  const recording = manager.readArtifact(task.attempt, 'replay');
  assert.doesNotMatch(JSON.stringify([calls, recording, manager.review('a')]), /PRIVATE_TEST_STD/);
  const events = readFileSync(log, 'utf8');
  assert.deepEqual(events.trim().split('\n'), [
    'Heading:scout:false',
    'Syntax:scout:false',
    'Heading:after:true',
    'Syntax:after:true',
    'Elsewhere:after:true',
  ]);
  manager.close();
  const inspect = new Manager(root, { inspect: true, checks, worker: () => assert.fail('live call during replay') });
  t.after(() => inspect.close());
  const result = await replay(inspect, 'a');
  assert.equal(result.matched, true);
  assert.equal(result.spentUSD, 0);
  assert.equal(readFileSync(log, 'utf8'), events, 'replay executed a script');
});

for (const tools of [['Heading', 'Elsewhere'], ['Missing'], ['Heading', 'Heading']]) {
  test('worker tools: reject unauthorized or repeated request ' + tools.join(', '), async (t) => {
    const { manager, log, calls } = await run(t, tools);
    assert.equal(manager.task('a').status, 'failed');
    assert.match(manager.task('a').note, /not authorized|distinct worker tools/i);
    assert.equal(calls.length, 1);
    assert.equal(existsSync(log), false);
  });
}

const editsOnly = { ...local, permissions: { stages: ['edits'], tools: ['Heading'] } };
const withFallback = { ...local, fallbacks: ['backup'] };
for (const [name, providers] of [
  ['primary', { default: editsOnly }],
  ['fallback', { default: withFallback, backup: { ...editsOnly, model: 'backup' } }],
]) {
  test('worker tools: edits-only ' + name + ' suppresses scout but not candidate checks', async (t) => {
    const { manager, calls, log } = await run(t, ['Heading'], providers);
    const task = manager.task('a');
    assert.equal(task.status, 'review', task.note);
    assert.equal(manager.assignment(task).workerTools, undefined);
    assert.deepEqual(calls.map((body) => body.text.format.name), ['swarm_edits']);
    assert.equal(JSON.parse(calls[0].input).baselineChecks, undefined);
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [
      'Heading:after:true',
      'Syntax:after:true',
      'Elsewhere:after:true',
    ]);
  });
}

test('worker tools: searchable backup restricts scout to shared tools', async (t) => {
  const backup = { ...local, model: 'backup', permissions: { stages: ['edits', 'search'], tools: ['Syntax'] } };
  const { manager, calls } = await run(t, ['Syntax'], { default: withFallback, backup });
  const task = manager.task('a');
  assert.equal(task.status, 'review', task.note);
  assert.deepEqual(JSON.parse(calls[0].input).workerTools, ['Syntax']);
  assert.deepEqual(JSON.parse(calls[1].input).baselineChecks, [{ name: 'Syntax', pass: true }]);
});
