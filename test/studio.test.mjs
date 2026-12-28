import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import {
  Manager,
  workspace,
  consoleServer,
  projectConfig,
  providerProfiles,
  wireRequest,
  normalizeResponse,
} from '../src/index.mjs';
import { buildIndex, lookup, scout } from '../src/context.mjs';
import { validate } from '../src/proposals.mjs';

const cli = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));
const jobs = [
  {
    id: 'heading',
    title: 'Edit heading',
    brief: 'Use a more descriptive heading.',
    files: ['src/title.ts'],
  },
];
const local = { type: 'compatible', model: 'test-local', rates: [0, 0], keyEnv: null };
const claude = { type: 'anthropic', model: 'test-claude', rates: [5, 25] };
const reviewers = [
  { id: 'lead', after: ['types', 'design'], brief: 'Check all findings.', provider: 'judge' },
  { id: 'types', brief: 'Check types.' },
  { id: 'design', brief: 'Check visual consistency.' },
];
const profile = { providers: { default: local, judge: claude }, reviewers };
function fixture(t, config = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'studio-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const d of ['src', 'src/lib', 'src/.private', 'src/node_modules', 'docs'])
    mkdirSync(join(dir, d));
  for (const [path, text] of Object.entries({
    'src/title.ts': 'export const heading: string = "Old";\n',
    'src/lib/card.tsx': 'export function Tile(){return <div/>}',
    'src/.private/money.ts': 'hidden',
    'src/node_modules/private.js': 'dependency',
    'src/auth.ts': 'excluded',
    'src/.env': 'excluded',
    'docs/read.js': 'read only',
  }))
    writeFileSync(join(dir, path), text);
  writeFileSync(join(dir, 'swarm.config.json'), JSON.stringify({ tasks: jobs, ...config }));
  return dir;
}
function reply(body, decision = 'approve') {
  const input = JSON.parse(body.input);
  const result = {
    swarm_search: { reads: [] },
    swarm_edits: {
      summary: 'Heading',
      checks: ['Read heading'],
      edits: [{ file: 'src/title.ts', before: '"Old"', after: '"New"' }],
    },
    swarm_review: { decision, summary: 'Review complete' },
  }[body.text.format.name];
  assert.ok(input);
  return { text: JSON.stringify(result), usage: { input_tokens: 200, output_tokens: 100 } };
}
function launch(m) {
  const ids = ['heading'],
    plan = m.plan(ids, false);
  m.start({ ids, token: plan.token, trial: false });
  return m.finished;
}
test('default project, CLI and restricted references work away from the host repository', async (t) => {
  const dir = fixture(t, { sources: [{ dir: 'src' }, { dir: 'docs', readOnly: true }] });
  const report = JSON.parse(execFileSync(process.execPath, [cli, dir, '--check']))[0];
  assert.deepEqual(report.editable.sort(), ['src/lib/card.tsx', 'src/title.ts']);
  assert.deepEqual(report.readOnly, ['docs/read.js']);
  assert.equal(existsSync(join(dir, '.swarm-studio')), false);
  const m = new Manager(dir, { env: {} });
  assert.throws(() => m.scope({ files: ['docs/read.js'] }), /Unknown/);
  assert.throws(() => m.scope({ files: ['../config.js'] }), /Unknown/);
  assert.throws(() => new Manager(dir, { config: { sources: [{ dir: '../src' }] } }), /relative/);
  await assert.rejects(
    validate(new Map([['src/title.ts', 'let a = 1']]), {
      summary: 'x',
      checks: [],
      edits: [{ file: 'src/title.ts', before: '1', after: '(' }],
    }),
    /Syntax/,
  );
});
test('provider routing keeps secrets separate and enforces a veto even when lead approves', async (t) => {
  const dir = fixture(t, profile),
    seen = [];
  const worker = async (key, body, _, provider) => {
    seen.push(provider.name);
    const input = JSON.parse(body.input);
    if (provider.name === 'judge') {
      assert.equal(key, 'dummy-judge-key');
      assert.equal(body.model, claude.model);
      assert.deepEqual(
        input.previous.map((r) => r.id),
        ['types', 'design'],
      );
    } else assert.equal(key, '');
    return reply(body, body.instructions.endsWith('Check types.') ? 'changes' : 'approve');
  };
  const m = new Manager(dir, { worker, env: { ANTHROPIC_API_KEY: 'dummy-judge-key' } });
  assert.ok(m.plan(['heading'], false).jobs[0].reviews > 0);
  await launch(m);
  assert.deepEqual(seen, ['default', 'default', 'default', 'default', 'judge']);
  assert.equal(m.task('heading').status, 'changes');
  assert.throws(() => m.command('apply', { id: 'heading' }));
  assert.equal(m.review('heading').reports.length, 3);
  assert.equal(m.budget().used, 3500);
  assert.ok(!JSON.stringify(m.view()).includes('dummy-judge-key'));
  assert.ok(!readFileSync(m.path, 'utf8').includes('dummy-judge-key'));
  const report = JSON.parse(execFileSync(process.execPath, [cli, dir, '--reviews']))[0];
  assert.equal(report.pending[0].status, 'changes');
  m.command('reset', { id: 'heading' });
  m.worker = async (_, body) => reply(body);
  await launch(m);
  assert.equal(m.task('heading').status, 'review');
  const code = () => readFileSync(join(dir, 'src/title.ts'), 'utf8');
  assert.match(code(), /Old/);
  m.command('apply', { id: 'heading' });
  assert.match(code(), /New/);
  m.command('undo', { id: 'heading' });
  assert.match(code(), /Old/);
});
test('reject cycles, missing nodes, unsafe targets, missing prices and keys', (t) => {
  const dir = fixture(t, profile);
  for (const after of [['unknown'], ['loop']])
    assert.throws(
      () => projectConfig(dir, { reviewers: [{ id: 'loop', brief: 'check', after }] }),
      /dependency|cycle/,
    );
  const m = new Manager(dir, { env: {} });
  assert.throws(() => launch(m), /key/);
  assert.equal(m.budget().held, 0);
  const custom = (defaults) =>
    providerProfiles(
      { providers: { default: { ...local, ...defaults } } },
      { SWARM_URL_BAD: 'http://example.org/v1' },
    );
  assert.throws(() => custom({ baseEnv: 'SWARM_URL_BAD' }), /HTTPS/);
  assert.throws(() => custom({ keyEnv: 'OPENAI_API_KEY' }), /alias/);
  assert.throws(() => custom({ rates: undefined }), /rates/);
  assert.throws(() => custom({ apiKey: 'literal' }), /secrets/);
});
test('shared allowance holds concurrent reservations and project state stays separate', async (t) => {
  const paths = [fixture(t), fixture(t)];
  let release;
  const hold = new Promise((r) => {
    release = r;
  });
  const get = workspace(paths, {
    monthly: 1.5,
    env: { OPENAI_API_KEY: 'dummy' },
    worker: async (_, body) => {
      await hold;
      return reply(body);
    },
  });
  const [a, b] = get.managers;
  a.command('settings', { parallel: 20, cap: 200, monthly: 800 });
  const run = launch(a);
  try {
    assert.ok(a.budget().held > 0);
    assert.equal(b.plan(['heading'], false).enough, false);
    assert.throws(() => launch(b), /limits/);
    assert.equal(b.task('heading').status, 'queued');
  } finally {
    release();
    await run;
  }
  assert.equal(b.plan(['heading'], false).enough, true);
  assert.equal(b.budget().used, 0);
  const { server, token } = consoleServer(get);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const state = (projectId) =>
    fetch(origin + '/control', {
      method: 'POST',
      headers: { origin, authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'state', projectId }),
    });
  assert.equal((await state('bad')).status, 404);
  const view = await (await state(b.project.id)).json();
  assert.equal(view.projects.length, 2);
  assert.equal(view.tasks[0].status, 'queued');
  assert.equal((await fetch(origin + '/.swarm-studio/queue.json')).status, 404);
});
test('Claude messages, Jan prompt fallback and strict compatible schemas', () => {
  const body = {
    input: '{}',
    instructions: 'Check',
    max_output_tokens: 60,
    text: { format: { type: 'json_schema', schema: { type: 'object' }, name: 'test', strict: true } },
  };
  const { payload } = wireRequest(claude, body);
  assert.equal(payload.output_config.format.type, 'json_schema');
  assert.equal(payload.messages[0].role, 'user');
  const result = normalizeResponse(claude, {
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: '{}' }],
    usage: { input_tokens: 9, output_tokens: 3 },
  });
  assert.equal(result.text, '{}');
  assert.equal(result.usage.input_tokens, 9);
  const { primary } = providerProfiles({ providers: { default: local } }, {});
  assert.equal(wireRequest(primary, body).url, 'http://127.0.0.1:1337/v1/chat/completions');
  assert.match(wireRequest(primary, body).payload.messages[0].content, /JSON/);
  assert.equal(
    wireRequest({ ...primary, structured: true }, body).payload.response_format.json_schema.strict,
    true,
  );
  assert.equal(
    normalizeResponse(local, { choices: [{ finish_reason: 'length', message: { content: '{}' } }] })
      .text,
    null,
  );
});

test('shortlist prioritizes dependencies without limiting search to visible filenames', (t) => {
  const root = fixture(t);
  const catalog = new Map();
  for (let i = 0; i < 120; i++) {
    const file = 'src/example' + i + '.ts',
      path = join(root, file);
    writeFileSync(path, 'export function Example' + i + '(){return ' + i + ';}');
    catalog.set(file, path);
  }
  const index = buildIndex(catalog);
  const sources = new Map([['src/title.ts', 'import {Example99} from "./example99";']]);
  const input = JSON.parse(scout(jobs[0], sources, index).input);
  assert.equal(input.index[0][0], 'src/example99.ts');
  assert.ok(input.index.length <= 32);
  assert.ok(Buffer.byteLength(JSON.stringify(input.index)) <= 4096);
  const omitted = index.outline.find((row) => !input.index.some((r) => r[0] === row[0]));
  const [found] = lookup(index, sources, { reads: [{ file: '', search: omitted[1] + '()', line: 0 }] });
  assert.equal(found.file, omitted[0]);
});
test('one-file scope skips unnecessary planning calls and still submits edits for approval', async (t) => {
  const dir = fixture(t, { sources: [{ dir: 'src', recursive: false }] });
  const calls = [];
  const m = new Manager(dir, {
    env: { OPENAI_API_KEY: 'dummy' },
    worker: async (_, body) => {
      calls.push(body.text.format.name);
      return reply(body);
    },
  });
  const { amount, jobs } = m.plan(['heading'], false);
  assert.equal(jobs[0].inputBytes.planning, 0);
  assert.ok(jobs[0].inputBytes.editingBeforeLookups > 0);
  assert.ok(amount < 1000000);
  await launch(m);
  assert.deepEqual(calls, ['swarm_edits']);
  assert.equal(m.task('heading').status, 'review');
  const review = () =>
    JSON.parse(execFileSync(process.execPath, [cli, dir, '--reviews', '--task', 'heading']))[0]
      .pending[0];
  assert.deepEqual(review().locations, [{ file: 'src/title.ts', line: 1, end: 1 }]);
  writeFileSync(join(dir, 'src/title.ts'), '// edited elsewhere');
  assert.equal(review().sourceStatus, 'changed');
  assert.equal(review().locations, undefined);
});
test('next uses saved limits, avoids overlaps, reports review work and leaves the queue intact', (t) => {
  const dir = fixture(t, {
    tasks: [
      ...jobs,
      { ...jobs[0], id: 'overlap' },
      { ...jobs[0], id: 'other', files: ['src/lib/card.tsx'] },
    ],
  });
  const next = () => JSON.parse(execFileSync(process.execPath, [cli, dir, '--next']))[0];
  assert.deepEqual(
    next().batch.map((j) => j.id),
    ['heading', 'other'],
  );
  assert.equal(next().blocked[0].with, 'heading');
  assert.equal(existsSync(join(dir, '.swarm-studio')), false);
  const m = new Manager(dir, { env: {} });
  m.command('settings', { parallel: 3, cap: 0.01, monthly: 1 });
  const saved = readFileSync(m.path, 'utf8');
  assert.equal(next().batch.length, 0);
  assert.equal(next().blocked[0].reason, 'budget');
  assert.equal(readFileSync(m.path, 'utf8'), saved);
  m.task('heading').status = 'changes';
  m.command('settings', { parallel: 3, cap: 5, monthly: 10 });
  const report = next();
  assert.equal(report.attention[0].id, 'heading');
  assert.deepEqual(
    report.batch.map((j) => j.id),
    ['other'],
  );
  assert.throws(() => m.plan(['overlap'], false), /Shared file/);
  m.task('other').status = 'running';
  m.save();
  assert.equal(next().busy, true);
  assert.equal(next().batch.length, 0);
  assert.equal(JSON.parse(readFileSync(m.path)).tasks.at(-1).status, 'running');
});
test('next shares remaining funds across projects and never forwards credentials or code', (t) => {
  const a = fixture(t),
    b = fixture(t);
  const out = execFileSync(process.execPath, [cli, a, b, '--monthly', '1.5', '--next'], {
    encoding: 'utf8',
    env: { ...process.env, OPENAI_API_KEY: 'dummy-private-key' },
  });
  const plans = JSON.parse(out);
  assert.equal(plans[0].batch.length, 1);
  assert.equal(plans[1].blocked[0].reason, 'budget');
  assert.doesNotMatch(
    out,
    /dummy-private-key|export const|Edit heading more|Use a more descriptive heading/,
  );
});
