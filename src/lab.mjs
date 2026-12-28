import {
  mkdtempSync,
  lstatSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  mkdirSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { check, atomic, fingerprint } from './proposals.mjs';
import { projectConfig } from './project.mjs';
import { Manager } from './manager.mjs';

function regularConfig(file) {
  const stat = lstatSync(file);
  check(
    stat.isFile() && stat.nlink === 1 && stat.size <= 1048576,
    'Use a regular configuration file under 1 MB.',
  );
  return readFileSync(file, 'utf8');
}
export function migrate(path, approval, rollback = false) {
  const root = realpathSync(path),
    file = join(root, 'swarm.config.json'),
    backup = file + '.v0.bak';
  const raw = regularConfig(rollback ? backup : file),
    spec = JSON.parse(raw);
  check(
    spec &&
      typeof spec === 'object' &&
      !Array.isArray(spec) &&
      [undefined, 0, 1].includes(spec.schemaVersion),
    'Unsupported configuration version.',
  );
  if (spec.schemaVersion === 1) {
    check(!rollback, 'Expected a pre-upgrade backup.');
    projectConfig(root, spec);
    return { version: 1, changed: false };
  }
  const changes = ['schemaVersion = 1'];
  for (const [legacy, key] of [
    ['workers', 'parallel'],
    ['budget', 'monthly'],
  ]) {
    if (!Object.hasOwn(spec, legacy)) continue;
    spec.limits ??= {};
    check(
      typeof spec.limits === 'object' && !Array.isArray(spec.limits) && !Object.hasOwn(spec.limits, key),
      'Resolve duplicate limits first.',
    );
    spec.limits[key] = spec[legacy];
    delete spec[legacy];
    changes.push(legacy + ' → limits.' + key);
  }
  spec.schemaVersion = 1;
  const text = JSON.stringify(spec, null, 2) + '\n';
  check(Buffer.byteLength(text) <= 1048576, 'Migrated configuration exceeds 1 MB.');
  projectConfig(root, spec);
  if (rollback) {
    const token = fingerprint(JSON.stringify(['rollback', file, raw, text]));
    check(
      regularConfig(file) === text,
      'Configuration changed after migration. Compare the backup manually.',
    );
    if (approval === undefined)
      return {
        version: 1,
        backup,
        token,
        changes: ['Restore the original configuration for the previous version.'],
      };
    check(approval === token, 'Preview rollback again.');
    check(
      regularConfig(backup) === raw && regularConfig(file) === text,
      'Configuration changed during rollback.',
    );
    atomic(file, raw);
    return { version: 0, changed: true, backup };
  }
  const token = fingerprint(JSON.stringify([file, raw, text]));
  if (approval === undefined) return { version: 0, changes, token };
  check(token === approval, 'Preview migration again.');

  check(!existsSync(backup), 'Keep or move the existing migration backup first.');
  writeFileSync(backup, raw, { flag: 'wx', mode: 0o600, flush: true });
  check(readFileSync(file, 'utf8') === raw, 'Configuration changed during migration.');
  atomic(file, text);
  return { version: 1, changed: true, backup };
}

async function fixture(size, combine, conflict) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-fixture-')));
  let m,
    calls = 0,
    bytes = 0;
  const start = performance.now();
  try {
    mkdirSync(join(root, 'src'));
    const tasks = Array.from({ length: size }, (_, i) => {
      const file = 'src/item' + i + '.js';
      writeFileSync(join(root, file), 'export const label = "old";\n');
      return { id: 'item' + i, title: 'Rename ' + i, area: 'UI', brief: 'Update label', files: [file] };
    });
    const worker = async (_, body) => {
      const input = Buffer.byteLength(body.instructions + body.input);
      calls++;
      bytes += input;
      const data = JSON.parse(body.input);
      const text = JSON.stringify(
        body.text.format.name === 'swarm_search'
          ? { reads: [] }
          : {
              summary: 'Updated labels',
              checks: [],
              edits: data.files.map(({ file }) => ({
                file,
                before: '"old"',
                after: conflict && file.endsWith('1.js') ? '"different"' : '"new"',
              })),
            },
      );
      return {
        text,
        usage: {
          input_tokens: Math.ceil(input / 4),
          output_tokens: Math.ceil(Buffer.byteLength(text) / 4),
        },
      };
    };
    m = new Manager(root, {
      config: {
        schemaVersion: 1,
        tasks,
        sharedSymbols: ['label'],
        adaptiveConcurrency: true,
        providers: {
          default: { type: 'compatible', model: 'offline-fixture', keyEnv: null, rates: [1, 2] },
        },
      },
      worker,
      env: {},
    });
    let ids = tasks.map((t) => t.id);
    if (combine) {
      const { token } = m.command('fuse', { ids });
      m.command('fuse', { ids, token });
      ids = ids.slice(0, 1);
    }
    const plan = m.plan(ids, false);
    m.start({ ids, trial: false, token: plan.token });
    await m.finished;
    for (const id of ids) {
      const t = m.task(id);
      check(
        t.status === (conflict ? 'changes' : 'review'),
        'Offline fixture failed at ' + id + ' · ' + t.note,
      );
      if (conflict)
        check(
          t.batch?.checks.some((c) => c.name === 'Shared definitions' && !c.pass),
          'Expected a shared definition conflict.',
        );
    }
    if (!conflict) for (const id of ids) if (m.task(id).status === 'review') m.command('apply', { id });
    if (!conflict)
      for (const task of tasks)
        check(
          readFileSync(join(root, task.files[0]), 'utf8') === 'export const label = "new";\n',
          'Unexpected fixture result.',
        );
    return {
      size,
      combine,
      conflict,
      calls,
      inputBytes: bytes,
      simulatedUSD: m.budget().used / 1e6,
      elapsedMs: Math.round(performance.now() - start),
    };
  } finally {
    m?.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
export async function benchmark() {
  const separate = await fixture(4, false, false),
    combined = await fixture(4, true, false),
    blocked = await fixture(2, false, true);
  check(combined.calls < separate.calls, 'Task combination did not reduce calls.');
  return {
    suite: 1,
    offline: true,
    separate,
    combined,
    blocked,
    savedCalls: separate.calls - combined.calls,
    savedBytes: separate.inputBytes - combined.inputBytes,
  };
}
export async function doctor() {
  const { version, bin } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const [major, minor] = process.versions.node.split('.').map(Number);
  check(major > 22 || (major === 22 && minor >= 12), 'Use Node 22.12 or later.');
  for (const file of [
    ...Object.values(bin),
    'web/index.html',
    'web/panel.js',
    'AGENTS.md',
    'GUIDE.md',
    'skills/swarm-studio/SKILL.md',
  ])
    check(existsSync(new URL('../' + file, import.meta.url)), 'Missing ' + file);
  await fixture(1, false, false);
  return {
    ok: true,
    offline: true,
    version,
    node: process.versions.node,
    checks: ['package files', 'temporary queue', 'mock worker', 'syntax', 'apply'],
  };
}
