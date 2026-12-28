// Run via npm run test:packed. Install only into a fresh, self-contained project.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  readFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'swarm-studio-check-')));
const run = (cwd, ...args) => execFileSync(process.execPath, args, { cwd, encoding: 'utf8' }).trim();
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run with npm run test:packed');
const [packed] = JSON.parse(
  run(process.cwd(), npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', root),
);
const archive = join(root, packed.filename);
assert.ok(existsSync(archive));
const [repeat] = JSON.parse(
  run(process.cwd(), npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', root),
);
assert.equal(repeat.integrity, packed.integrity, 'Two builds must produce identical archives.');
for (const { path } of packed.files)
  assert.match(
    path,
    /^(?:(?:src|bin)\/[a-z0-9-]+\.mjs|skills\/swarm-studio\/(?:SKILL\.md|agents\/openai\.yaml)|(?:AGENTS|README|GUIDE)\.md|package\.json|swarm\.schema\.json|\.env\.example|web\/(?:index\.html|style\.css|panel\.js)|example\/(?:src\/(?:overview\.ts|styles\.css)|swarm\.config\.json|workspace\.json))$/,
  );
console.log('Repeated pack and distribution file checks passed.');
assert.ok(
  !packed.files.some(({ path }) => path.includes('.swarm-studio/') || path.endsWith('/queue.json')),
);
writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'private-check', private: true }), {
  flag: 'wx',
});
const scoped = (...args) => run(root, npm, '--prefix', root, ...args);
assert.equal(realpathSync(scoped('prefix')), root);
scoped('install', '--ignore-scripts', '--no-audit', '--no-fund', archive);
const pkg = join(root, 'node_modules', 'swarm-studio');
assert.ok(
  existsSync(
    join(
      root,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'swarm-studio.cmd' : 'swarm-studio',
    ),
  ),
);
for (const file of ['AGENTS.md', 'GUIDE.md', 'README.md', 'swarm.schema.json', 'web/index.html'])
  assert.ok(existsSync(join(pkg, file)), file);
assert.equal(run(root, join(pkg, 'bin/cli.mjs'), '--version'), packed.version);
const cli = (...args) => JSON.parse(run(root, join(pkg, 'bin/cli.mjs'), ...args));
assert.ok(
  existsSync(
    join(
      root,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'swarm-studio-desktop.cmd' : 'swarm-studio-desktop',
    ),
  ),
);
const paths = cli('--paths');
for (const path of Object.values(paths)) assert.ok(existsSync(path), path);
const bin = join(pkg, 'bin/cli.mjs');
assert.match(run(root, bin, '--instructions'), /--onboard/);
assert.match(run(root, bin, '--guide'), /^Trial and rollout$/m);
const budget = run(root, bin, '--guide', 'Budget & go');
assert.ok(budget.startsWith('### Budget & go') && !budget.includes('### Shared budget file'));
const trial = run(root, bin, '--guide', 'Trial and rollout');
assert.ok(trial.startsWith('## Trial and rollout') && !trial.includes('\n## '));
const home = join(root, 'isolated-codex');
const install = (...args) =>
  execFileSync(process.execPath, [bin, '--install-skill', ...args], {
    cwd: root,
    env: { ...process.env, CODEX_HOME: home },
    encoding: 'utf8',
    stdio: 'pipe',
  });
assert.throws(() => install('--open'), /separately/);
assert.ok(!existsSync(home));
install();
const skill = join(home, 'skills', 'swarm-studio', 'SKILL.md');
assert.ok(existsSync(skill));
assert.match(install(), /already installed/);
writeFileSync(skill, 'My own changes');
assert.throws(() => install(), /differs/);
assert.equal(readFileSync(skill, 'utf8'), 'My own changes');
assert.ok(!existsSync(join(root, 'swarm.config.json')));
console.log('Installed assistant guidance, no project changes and skill conflict protection passed.');
assert.ok(cli('--doctor').ok);
assert.ok(cli('--benchmark').savedCalls > 0);
assert.deepEqual(
  cli('--scale').results.map((r) => r.completed),
  [100, 1000, 10000],
);
mkdirSync(join(root, 'src'));
writeFileSync(join(root, 'src', 'feature.ts'), "export const hello: string = 'World';");
assert.deepEqual(cli('--onboard')[0].folders, ['src']);
cli('--init');
const sample = join(root, 'sample');
cpSync(join(pkg, 'example'), sample, { recursive: true });
const [fresh, pending] = cli('.', sample, '--next');
assert.equal(fresh.batch.length, 0);
assert.equal(pending.batch[0].id, 'totals');
assert.deepEqual(pending.missingModels, ['local']);
assert.equal(existsSync(join(sample, '.swarm-studio')), false);
assert.equal(cli('.', '--template').tasks.length, 0);
assert.deepEqual(cli('.', '--stats')[0].metrics, []);
assert.equal(cli(sample, '--health')[0].issues[0].kind, 'placeholder model');
assert.equal(cli('--recipes').length, 7);
assert.ok(cli(sample, '--replan')[0].ready.length);
assert.equal(cli(sample, '--stop-all')[0].requested, false);
assert.ok(cli(sample, '--summary')[0].headline);
assert.ok(cli(sample, '--architecture')[0].files > 0);
assert.equal(cli(sample, '--optimize')[0].jobs.length, 0);
assert.equal(cli(sample, '--brief')[0].next[0][0], 'totals');
assert.equal(cli(sample, '--offline', '--project-benchmark')[0].reused, 2);
assert.equal(cli(sample, '--readiness')[0].readyForManualReleaseReview, false);
assert.equal(cli(sample, '--simulate', '5,10')[0].length, 2);
assert.equal(cli(sample, '--summary')[0].scenarios.length, 3);
assert.equal(cli(sample, '--history')[0].count, 0);
assert.equal(existsSync(join(sample, '.swarm-studio')), false);
assert.equal(cli(sample, '--presets')[0].provider, 'local');
assert.equal(cli(sample, '--headless', 'totals').ready, false);
assert.equal(cli(sample, '--rolling').count, 0);
assert.equal(cli(sample, '--canary').canary, true);
assert.equal(cli(sample, '--completion')[0].total, 2);
assert.equal(cli(sample, '--completion')[0].digest.share.queued, 2);
assert.ok(cli(sample, '--rolling-status')[0].teams.length > 0);
assert.deepEqual(cli(sample, '--reruns')[0].reruns, []);
assert.deepEqual(cli(sample, '--report')[0].attempts, []);
assert.equal(cli(sample, '--handoff')[0].batch[0].id, 'totals');
const projects = cli('.', sample, '--rehearse');
assert.equal(projects.length, 2);
assert.deepEqual(projects[0].editable, ['src/feature.ts']);
assert.equal(projects[1].reviewers.length, 3);
const { workspace, credentialStore, runAnalysis } = await import(
  pathToFileURL(join(pkg, 'src/index.mjs'))
);
assert.deepEqual(runAnalysis([]), []);
const credentials = credentialStore(join(root, 'private-keys'));
const testProfile = { type: 'openai', name: 'test', keyEnv: 'OPENAI_API_KEY' };
credentials.write(sample, testProfile, 'only-a-test-credential');
assert.equal(
  credentialStore(join(root, 'private-keys')).read(sample, testProfile),
  'only-a-test-credential',
);
assert.equal(credentials.read(root, testProfile), '');
credentials.write(sample, testProfile, '');
assert.equal(credentials.read(sample, testProfile), '');
const manager = workspace([root, sample], { env: {} }).managers[1];
const ids = ['totals'];
const plan = manager.plan(ids, true);
manager.start({ ids, trial: true, token: plan.token });
await manager.finished;
assert.equal(manager.task('totals').status, 'queued');
assert.equal(manager.budget().used, 0);
console.log('Packed installation, two projects and a free rehearsal passed.');

const input =
  [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
  ]
    .map((m) => JSON.stringify({ jsonrpc: '2.0', ...m }))
    .join('\n') + '\n';
const tools = JSON.parse(
  execFileSync(process.execPath, [join(pkg, 'bin/cli.mjs'), sample, '--mcp'], {
    input,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .at(-1),
).result.tools;
assert.ok(tools.some((t) => t.name === 'review') && tools.every((t) => t.annotations.readOnlyHint));
assert.equal(cli(sample, '--forecast')[0].queued, 2);
manager.close();
console.log('Installed MCP and forecast checks passed.');
