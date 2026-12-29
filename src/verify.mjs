import { chmodSync } from 'node:fs';
import { imageId, runIsolatedCheck } from './isolation.mjs';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { fileRules, impact } from './scope.mjs';
import { imports } from './workflow.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import {
  mkdtempSync,
  readFileSync,
  lstatSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { check, fingerprint, snapshot } from './proposals.mjs';
import { inside } from './project.mjs';
const run = promisify(execFile);
function regular(path) {
  check(
    realpathSync(path) === path && lstatSync(path).isFile() && lstatSync(path).nlink === 1,
    'Check inputs must be regular files.',
  );
  return readFileSync(path);
}
// The operator chooses this file at launch. Projects and models cannot supply commands.
export function loadChecks(root, file) {
  if (!file) return null;
  const path = resolve(file);
  check(!inside(root, path), 'Keep the check policy outside the project.');
  const { scripts, inputs = [], timeout = 60000, image, repeats = 1 } = JSON.parse(regular(path));
  check(
    Array.isArray(scripts) &&
      scripts.length > 0 &&
      scripts.length <= 8 &&
      new Set(scripts.map((s) => s?.name)).size === scripts.length &&
      Array.isArray(inputs) &&
      inputs.length <= 128 &&
      Number.isInteger(timeout) &&
      timeout >= 1000 &&
      timeout <= 600000,
    'Invalid check policy.',
  );
  check(Number.isInteger(repeats) && repeats >= 1 && repeats <= 5, 'Choose 1–5 verification passes.');
  return {
    repeats,
    image: image === undefined ? undefined : imageId(image),
    timeout,
    inputs: inputs.map((name) => {
      check(
        typeof name === 'string' &&
          name.split('/').every((part) => /^[\w-][\w.-]*$/.test(part) && part !== 'node_modules') &&
          inside(root, resolve(root, name)),
        'Invalid support file.',
      );
      return name;
    }),
    scripts: scripts.map(
      ({
        name,
        script,
        covers,
        affects,
        workerTasks,
        regression = false,
        visual = false,
        gates,
        unchanged = false,
      }) => {
        check(
          (affects === undefined || fileRules(affects).length > 0) &&
            typeof unchanged === 'boolean' &&
            (!unchanged || visual),
          'Unchanged requires visual capture.',
        );
        check(
          typeof regression === 'boolean' && (!regression || (!visual && !gates && !affects)),
          'Use a standalone regression check without affects, metrics or screenshots.',
        );
        if (gates !== undefined)
          check(
            gates &&
              Object.keys(gates).length > 0 &&
              Object.keys(gates).length <= 16 &&
              Object.entries(gates).every(
                ([k, g]) =>
                  /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(k) &&
                  g &&
                  Object.keys(g).length &&
                  Object.keys(g).every(
                    (key) => ['max', 'growth'].includes(key) && Number.isFinite(g[key]) && g[key] >= 0,
                  ),
              ),
            'Provide numeric max or growth percentages for each metric.',
          );
        check(
          covers === undefined ||
            (Array.isArray(covers) &&
              covers.length <= 32 &&
              covers.every((s) => typeof s === 'string' && s.trim() && s.length <= 320)),
          'Use a list of acceptance criteria for covers.',
        );
        check(typeof visual === 'boolean', 'Use a boolean visual check flag.');
        if (workerTasks !== undefined) {
          check(Array.isArray(workerTasks) && workerTasks.length > 0 && workerTasks.length <= 256 &&
            workerTasks.every(id => typeof id === 'string' && /^[\w-]{1,80}$/.test(id)) &&
            !visual && !regression && !gates, 'Worker tools require explicit task IDs and plain checks.');
        }
        const path = resolve(dirname(file), script);
        check(
          typeof name === 'string' &&
            /^[\w .-]{1,64}$/.test(name) &&
            !inside(root, path) &&
            /\.[cm]?js$/.test(path),
          'Choose trusted external Node checks.',
        );
        return {
          name,
          ...(regression ? { regression } : {}),
          ...(covers ? { covers } : {}),
          ...(affects ? { affects } : {}),
          ...(workerTasks ? { workerTasks } : {}),
          path,
          ...(gates ? { gates } : {}),
          ...(unchanged ? { unchanged } : {}),
          ...(visual ? { visual } : {}),
        };
      },
    ),
  };
}
export function checkSnapshot(root, policy) {
  if (!policy) return;
  const files = new Map(policy.inputs.map((f) => [f, regular(join(root, f))]));
  const scripts = policy.scripts.map(
    ({ name, path, visual, gates, unchanged, affects, covers, regression, workerTasks }) => ({
      workerTasks,
      covers,
      regression,
      affects,
      gates,
      unchanged,
      visual,
      name,
      path,
      hash: fingerprint(regular(path)),
    }),
  );
  return {
    scripts,
    files,
    hash: fingerprint(
      JSON.stringify([scripts, snapshot(files), policy.timeout, policy.image, policy.repeats]),
    ),
  };
}
// A scout can ask for a baseline from the operator's check policy. No model
// arguments, file paths, stdout or secrets cross this boundary. Candidate
// and combined checks remain mandatory whether or not the scout asks.
export async function workerChecks(manager, task, names, index, hash, signal) {
  check(Array.isArray(names) && names.length <= 3 && new Set(names).size === names.length,
    'Choose up to three distinct worker tools.');
  const scripts = manager.checks?.scripts ?? [];
  const deferred = new Set();
  for (const name of names) {
    check(manager.project.workerTools(task)?.includes(name) &&
      scripts.some(s => s.name === name && s.workerTasks?.includes(task.id)),
      'Worker tool is not authorized for this task.');
  }
  for (const [i,s] of scripts.entries()) if (!names.includes(s.name)) deferred.add(i);
  if (!names.length) return [];
  const rows = await runChecks(manager,index,new Map(),hash,signal,false,deferred,false,true);
  return rows.map(({name,pass,reason}) => ({name,pass,reason}));
}

export async function verify(
  manager,
  index,
  changes,
  expected,
  signal,
  incremental = false,
  combined = false,
  testFiles = [],
) {
  if (
    [...changes.keys()].some((f) => /\.(?:py|rs|go|java|rb|md|html|sql)$/.test(f)) &&
    !manager.checks?.scripts.some((s) => !s.affects && !s.regression)
  )
    return [
      {
        name: 'Language verification',
        pass: false,
        reason: 'Configure an unconditional trusted check for this language.',
      },
    ];
  const rows = await manager.plugins.verify(changes, signal, combined);
  if (!manager.checks || rows.some((r) => !r.pass)) return rows;
  const deferred = new Set();
  if (incremental && manager.checks.scripts.some((s) => s.affects)) {
    const files = [...changes.keys()];
    const affected = impact(index, files);
    if (affected.count === affected.callers.length && files.every((f) => index.sources.has(f))) {
      const paths = [...files, ...affected.callers];
      for (const [i, s] of manager.checks.scripts.entries()) {
        if (
          s.affects &&
          !s.affects.some((a) => paths.some((p) => (a.endsWith('/') ? p.startsWith(a) : p === a)))
        )
          deferred.add(i);
      }
    }
  }
  const prove = !combined && testFiles.length && manager.checks.scripts.some((s) => s.regression);
  if (prove) {
    const tests = new Map([...changes].filter(([f]) => testFiles.includes(f)));
    if (tests.size !== testFiles.length || tests.size === changes.size)
      return [
        { name: 'Regression proof', pass: false, reason: 'Include both the test changes and the fix.' },
      ];
    const red = await runChecks(manager, index, tests, expected, signal, false, deferred, true);
    if (red.some((c) => !c.pass)) return [...rows, ...red];
  }
  const results =
    !manager.project?.isolateWorkers && deferred.size === manager.checks.scripts.length
      ? []
      : await repeated(manager, index, changes, expected, signal, deferred);
  if (prove)
    for (const [i, s] of manager.checks.scripts.filter((_, i) => !deferred.has(i)).entries())
      if (s.regression && results[i]?.pass) results[i].proved = true;
  if (results.some((c) => !c.pass)) return [...rows, ...results];
  if (manager.project?.isolateWorkers)
    rows.push({ name: 'Detached worktree', pass: true, isolation: true });
  return [
    ...rows,
    ...manager.checks.scripts.map((s, i) =>
      deferred.has(i) ? { name: s.name, pass: true, deferred: true, ms: 0 } : results.shift(),
    ),
  ];
}
async function repeated(manager, index, changes, expected, signal, deferred) {
  const passes = manager.checks.repeats || 1;
  const rows = await scripts(manager, index, changes, expected, signal, deferred);
  if (passes === 1) return rows;
  const history = new Map(rows.map((r) => [r.name, [r.pass]]));
  for (let i = 1; i < passes; i++) {
    signal.throwIfAborted();
    const sample = await scripts(manager, index, changes, expected, signal, deferred, false);
    for (const row of sample) {
      if (!history.has(row.name)) {
        rows.push(row);
        history.set(row.name, []);
      }
      history.get(row.name).push(row.pass);
    }
  }
  for (const row of rows) {
    const results = history.get(row.name);
    row.samples = results.length;
    row.successes = results.filter(Boolean).length;
    row.flaky = row.successes > 0 && row.successes < row.samples;
    if (row.flaky) {
      row.pass = false;
      row.reason = 'Inconsistent results · ' + row.successes + ' of ' + row.samples + ' passed';
    }
  }
  return rows;
}
async function scripts(manager, index, changes, expected, signal, deferred, retain = true) {
  const active = manager.checks.scripts.filter((_, i) => !deferred.has(i));
  const visual = active.some((s) => s.visual || s.gates);
  const baselines = visual
    ? await runChecks(manager, index, new Map(), expected, signal, true, deferred)
    : [];
  if (baselines.some((c) => !c.pass))
    return baselines.map(({ image, ...r }) => ({ ...r, name: 'Baseline · ' + r.name }));
  const results = await runChecks(manager, index, changes, expected, signal, false, deferred);
  for (const row of results) {
    const rule = active[results.indexOf(row)];
    if (!rule.gates && !rule.visual) continue;
    const baseline = baselines.shift();
    if (!row.pass) continue;
    if (rule.gates) {
      row.metrics = Object.entries(rule.gates).map(([name, g]) => {
        const before = baseline.values[name],
          after = row.values[name];
        const limit = Math.min(
          g.max ?? Infinity,
          g.growth === undefined ? Infinity : before * (1 + g.growth / 100),
        );
        return { name, before, after, limit, pass: after <= limit };
      });
      delete row.values;
      if (row.metrics.some((m) => !m.pass)) {
        row.pass = false;
        row.reason = 'Metric limit exceeded';
      }
    }
    if (!row.image) continue;
    const original = baseline.image;
    const id = randomUUID();
    row.changed = !original.equals(row.image);
    if (rule.unchanged && row.changed) {
      row.pass = false;
      row.reason = 'Screenshot changed';
    }
    if (!retain) {
      delete row.image;
      continue;
    }
    writeFileSync(manager.artifact(id, 'before'), original, { flag: 'wx', mode: 0o600 });
    writeFileSync(manager.artifact(id, 'after'), row.image, { flag: 'wx', mode: 0o600 });
    delete row.image;
    row.pair = id;
  }
  return results;
}
export function viewPair(manager, id) {
  const read = (kind) => readFileSyncSafe(manager.artifact(id, kind)).toString('base64');
  return { before: read('before'), after: read('after') };
}
function readFileSyncSafe(path) {
  check(lstatSync(path).size <= 2 * 1024 * 1024, 'Use a PNG under 2 MiB.');
  const image = regular(path);
  check(
    image.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      image.length >= 33 &&
      image.readUInt32BE(16) * image.readUInt32BE(20) <= 16000000,
    'Invalid screenshot.',
  );
  return image;
}
async function runChecks(manager, index, changes, expected, signal, baseline, deferred, proof = false, scouting = false) {
  const policy = manager.checks;
  if (!policy) return [];
  const { root, references } = manager;
  const spec = checkSnapshot(root, policy);
  check(spec.hash === expected, 'Check policy or inputs changed. Preview again.');
  const files = spec.files;
  for (const [name, text] of new Map([...index.sources, ...changes])) {
    const file = references.get(name);
    check(file && inside(root, file), 'Source outside verification root.');
    const rel = relative(root, file).replaceAll('\\', '/');
    check(
      !rel.split('/').some((p) => p.startsWith('.')) && !isAbsolute(rel),
      'Hidden verification path.',
    );
    files.set(rel, text);
  }
  const base = realpathSync(tmpdir());
  const dir = mkdtempSync(join(base, 'swarm-check-')),
    repo = join(dir, 'source'),
    cwd = join(dir, 'work'),
    home = join(dir, 'home');
  const { SystemRoot, PATH } = process.env;
  const env = {
    PATH,
    SystemRoot,
    windir: SystemRoot,
    SystemDrive: process.env.SystemDrive,
    ComSpec: process.env.ComSpec,
    ProgramFiles: process.env.ProgramFiles,
    'ProgramFiles(x86)': process.env['ProgramFiles(x86)'],
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    APPDATA: join(home, 'AppData', 'Roaming'),
    HOME: home,
    USERPROFILE: home,
    TEMP: dir,
    TMP: dir,
    TMPDIR: dir,
    CI: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(home, 'config'),
    GIT_TERMINAL_PROMPT: '0',
  };
  const options = { env, signal, timeout: policy.timeout, windowsHide: true, maxBuffer: 256 * 1024 };
  const git = (...args) =>
    run('git', ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=' + home, ...args], {
      ...options,
      cwd: repo,
    });
  const results = [];
  try {
    mkdirSync(repo);
    mkdirSync(home);
    mkdirSync(env.LOCALAPPDATA, { recursive: true });
    mkdirSync(env.APPDATA, { recursive: true });
    for (const [file, text] of files) {
      const dest = join(repo, file);
      check(inside(repo, dest), 'Verification path escaped.');
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, text, { flag: 'wx' });
    }
    await git('init', '--quiet');
    await git('add', '-f', '--', '.');
    await git(
      '-c',
      'user.name=Swarm Studio',
      '-c',
      'user.email=check@example.invalid',
      'commit',
      '--quiet',
      '--no-gpg-sign',
      '-m',
      'Temporary check snapshot',
    );
    await git('worktree', 'add', '--quiet', '--detach', cwd, 'HEAD');
    if (manager.project?.isolateWorkers)
      for (const [file, text] of files) {
        signal.throwIfAborted();
        check(regular(join(cwd, file)).equals(Buffer.from(text)), 'Worktree changed during checkout.');
      }
    for (const [i, { name, path, hash, visual, gates }] of spec.scripts.entries()) {
      if (deferred.has(i) || (proof && !spec.scripts[i].regression)) continue;
      if (baseline && !visual && !gates) continue;
      signal.throwIfAborted();
      check(fingerprint(regular(path)) === hash, 'Check script changed.');
      const started = Date.now();
      try {
        const png = join(dir, randomUUID() + '.png');
        const checkEnv = { ...env, SWARM_STAGE: scouting ? 'scout' : proof ? 'regression' : baseline ? 'before' : 'after' };
        if (visual) checkEnv.SWARM_SCREENSHOT = png;
        if (gates) checkEnv.SWARM_METRICS = join(dir, randomUUID() + '.json');
        try {
          if (policy.image) {
            const out = join(dir, randomUUID());
            mkdirSync(out, { mode: 0o700 });
            if (process.platform !== 'win32') chmodSync(out, 0o777);
            if (checkEnv.SWARM_SCREENSHOT) checkEnv.SWARM_SCREENSHOT = join(out, 'image.png');
            if (checkEnv.SWARM_METRICS) checkEnv.SWARM_METRICS = join(out, 'metrics.json');
            await runIsolatedCheck(policy.image, cwd, path, out, options, checkEnv);
          } else await run(process.execPath, [path], { ...options, env: checkEnv, cwd });
        } catch (e) {
          if (!proof || e.killed || e.code !== 42) throw e;
          results.push({ name, pass: true, ms: Date.now() - started });
          continue;
        }
        if (proof) {
          results.push({
            name,
            pass: false,
            reason: 'New test already passed without the fix',
            ms: Date.now() - started,
          });
          break;
        }
        let values;
        if (gates) {
          check(lstatSync(checkEnv.SWARM_METRICS).size <= 16384, 'Metrics too large.');
          const raw = JSON.parse(regular(checkEnv.SWARM_METRICS));
          values = Object.fromEntries(
            Object.keys(gates).map((k) => {
              check(Number.isFinite(raw[k]) && raw[k] >= 0, 'Missing metric.');
              return [k, raw[k]];
            }),
          );
        }
        results.push({
          name,
          ...(values ? { values } : {}),
          pass: true,
          ms: Date.now() - started,
          ...(visual ? { image: readFileSyncSafe(checkEnv.SWARM_SCREENSHOT) } : {}),
        });
      } catch (err) {
        signal.throwIfAborted();
        results.push({
          name,
          pass: false,
          ms: Date.now() - started,
          reason: err.killed
            ? 'timeout'
            : Number.isInteger(err.code)
              ? 'exit ' + err.code
              : 'execution failed',
        });
        if (!scouting) break;
      }
    }
    return results;
  } finally {
    if (dirname(dir) === base && realpathSync(dir) === dir)
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Resolve modules exclusively from the approved snapshot. Never run a bundler config.
export async function linkCheck(index, changes) {
  if (!changes.size) return [];
  const names = new Set([...index.sources.keys(), ...changes.keys()]);
  const relevant = new Set();
  for (const [name, text] of new Map([...index.sources, ...changes])) {
    if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(name)) continue;
    if (changes.has(name) || [...imports(name, text, names)].some((dep) => changes.has(dep)))
      relevant.add(name);
  }
  if (!relevant.size) return [];
  const started = Date.now();
  async function missing(files) {
    try {
      await build({
        bundle: true,
        write: false,
        logLevel: 'silent',
        platform: 'neutral',
        outdir: 'out',
        entryPoints: [...relevant].map((infile, i) => ({ in: infile, out: String(i) })),
        plugins: [
          {
            name: 'snapshot',
            setup(b) {
              b.onResolve({ filter: /.*/ }, (args) => {
                const path =
                  args.kind === 'entry-point'
                    ? args.path
                    : [...imports(args.importer, 'import ' + JSON.stringify(args.path), names)][0];
                return path && files.has(path) && !path.endsWith('.css')
                  ? { path, namespace: 'snapshot' }
                  : { path: args.path, external: true };
              });
              b.onLoad({ filter: /.*/, namespace: 'snapshot' }, ({ path }) => {
                const ext = path.split('.').at(-1);
                return {
                  contents: files.get(path),
                  loader: { mts: 'ts', cts: 'ts', cjs: 'js', mjs: 'js' }[ext] || ext,
                };
              });
            },
          },
        ],
      });
      return [];
    } catch (error) {
      if (!error.errors) throw error;
      return error.errors
        .filter((e) => e.text.includes('No matching export'))
        .map((e) => e.location.file + ' ' + e.text);
    }
  }
  const issues = await missing(new Map([...index.sources, ...changes]));
  if (!issues.length) return [];
  const prior = new Set(await missing(index.sources)),
    reason = issues.find((e) => !prior.has(e));
  return reason
    ? [{ name: 'Import conflict', pass: false, ms: Date.now() - started, reason: reason.slice(0, 360) }]
    : [];
}
