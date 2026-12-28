import { rollout } from './rollout.mjs';
import { rulesFor, excluded as denied } from './intent.mjs';
import { options, sizeTasks } from './planning.mjs';
import { policy, taskOptions, validateGraph, decompose } from './workflow.mjs';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, extname, join, relative, isAbsolute, sep } from 'node:path';
import { check, fingerprint, sensitive } from './proposals.mjs';

const standard = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'css'];
const supported = [...standard, 'json', 'py', 'rs', 'go', 'java', 'rb', 'md', 'html', 'sql'];
const idPattern = /^[\w-]{1,80}$/;
const excluded =
  /(?:security|auth|apikey|api[-_]key|password|credential|secret|private[-_]key|\.min\.)/i;
const ignored = new Set(['node_modules', 'dist', 'build', 'coverage', 'vendor', 'out', 'target']);
const clean = (s, len) => typeof s === 'string' && s.trim() && s.length <= len && !sensitive(s);
export const validMoney = (n) =>
  Number.isFinite(n) && n >= 0.01 && Number.isSafeInteger(Math.ceil(n * 1e6));
export function settings({ parallel, cap, monthly, task, overall }) {
  check(
    Number.isSafeInteger(parallel) &&
      parallel >= 1 &&
      validMoney(cap) &&
      validMoney(monthly) &&
      cap <= monthly &&
      (task === undefined || validMoney(task)) &&
      (overall === undefined || validMoney(overall)),
    'Use at least $0.01 for each budget and a whole number of workers. The per-run maximum cannot exceed the project budget.',
  );
  return { parallel, cap, monthly, ...(task ? { task } : {}), ...(overall ? { overall } : {}) };
}
export function inside(root, path) {
  const rel = relative(root, path);
  return !!rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}
function parts(dir) {
  check(
    typeof dir === 'string' &&
      dir
        .split('/')
        .every((p) => p && p !== '.' && p !== '..' && !/[\\:\0]/.test(p) && !/[. ]$/.test(p)),
    'Use relative project paths with forward slashes.',
  );
  return dir.split('/');
}
export function privateDir(root, name, inspect = false) {
  const segments = parts(name);
  check(
    /^\.[\w-]+$/.test(segments[0]) &&
      !['.git', '.ssh', '.aws', '.github', '.vscode', '.env'].includes(segments[0]) &&
      segments.slice(1).every((s) => /^[\w-]+$/.test(s)),
    'Use a private project folder for state.',
  );
  let dir = root;
  for (const p of segments) {
    dir = join(dir, p);
    if (!existsSync(dir)) {
      if (inspect) continue;
      mkdirSync(dir, { mode: 0o700 });
    }
    check(
      lstatSync(dir).isDirectory() && realpathSync(dir) === dir,
      'Linked state directories are excluded.',
    );
  }
  const ignore = join(dir, '.gitignore');
  if (!inspect && !existsSync(ignore)) writeFileSync(ignore, '*\n', { flag: 'wx', mode: 0o600 });
  return dir;
}
export function fileCatalog(root, sources, rules) {
  const editable = new Map(),
    references = new Map(),
    seen = new Set();
  check(Array.isArray(sources) && sources.length, 'Declare at least one source directory.');
  for (const spec of sources) {
    check(
      Object.keys(spec).every((k) =>
        ['dir', 'prefix', 'extensions', 'helpers', 'recursive', 'readOnly'].includes(k),
      ),
      'Check your source rules. Use readOnly for reference folders.',
    );
    const {
      dir,
      prefix = dir,
      extensions = standard,
      helpers = [],
      recursive = true,
      readOnly = false,
    } = spec;
    const directories = dir === '.' ? [] : parts(dir);
    const alias = prefix === '.' || prefix === '' ? '' : parts(prefix).join('/') + '/';
    check(
      directories.every((p) => !p.startsWith('.') && !ignored.has(p.toLowerCase()) && !excluded.test(p)),
      'Exclude hidden, generated and sensitive directories.',
    );
    check(
      Array.isArray(extensions) &&
        extensions.every((s) => supported.includes(s)) &&
        Array.isArray(helpers) &&
        typeof readOnly === 'boolean' &&
        typeof recursive === 'boolean',
      'Check the source extensions and access rules.',
    );
    function visit(folder, pre) {
      check(realpathSync(folder) === folder, 'Linked source folders are excluded.');
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const name = entry.name,
          path = join(folder, name);
        if (
          name.startsWith('.') ||
          entry.isSymbolicLink() ||
          ignored.has(name.toLowerCase()) ||
          excluded.test(name) ||
          /[\\:\0]/.test(name)
        )
          continue;
        if (entry.isDirectory() && recursive) {
          visit(path, pre + name + '/');
          continue;
        }
        const ext = extname(name).slice(1);
        if (
          !entry.isFile() ||
          !supported.includes(ext) ||
          (!extensions.includes(ext) && !helpers.includes(name))
        )
          continue;
        const key = pre + name;
        if (denied({ rules }, key, path.slice(root.length))) continue;
        check(
          !references.has(key) && !seen.has(path),
          'Duplicate path or alias in source configuration: ' + key,
        );
        seen.add(path);
        references.set(key, path);
        if (!readOnly && extensions.includes(ext) && !helpers.includes(name)) editable.set(key, path);
      }
    }
    const folder = join(root, ...directories);
    check(existsSync(folder), 'Missing source folder ' + dir + '. Set sources in swarm.config.json.');
    visit(folder, alias);
  }
  return { editable, references };
}
function reviewerOrder(nodes) {
  check(Array.isArray(nodes), 'Reviewers must be a list.');
  const map = new Map();
  for (const { id, brief, after = [], provider, areas, independent = false } of nodes) {
    check(
      typeof id === 'string' &&
        idPattern.test(id) &&
        !map.has(id) &&
        clean(brief, 2400) &&
        Array.isArray(after) &&
        new Set(after).size === after.length &&
        (!provider || idPattern.test(provider)),
      'Invalid reviewer, key alias or duplicate reviewer ID.',
    );
    check(
      typeof independent === 'boolean' && (!independent || !after.length),
      'Independent reviewers need no prior reviewers.',
    );
    check(
      areas === undefined || (Array.isArray(areas) && areas.length && areas.every((a) => clean(a, 80))),
      'Use nonempty reviewer area names.',
    );
    map.set(id, {
      id,
      brief,
      after,
      provider,
      ...(areas ? { areas } : {}),
      ...(independent ? { independent } : {}),
    });
  }
  const order = [],
    waiting = new Map(),
    children = new Map();
  for (const node of map.values()) {
    waiting.set(node.id, node.after.length);
    if (!node.after.length) order.push(node);
    for (const id of node.after) {
      check(map.has(id), 'Unknown reviewer dependency for ' + node.id);
      if (!children.has(id)) children.set(id, []);
      children.get(id).push(node);
    }
  }
  for (const node of order)
    for (const child of children.get(node.id) || []) {
      waiting.set(child.id, waiting.get(child.id) - 1);
      if (!waiting.get(child.id)) order.push(child);
    }
  check(order.length === nodes.length, 'Reviewer graph contains a cycle.');
  return order;
}
export function projectConfig(root, supplied) {
  const file = join(root, 'swarm.config.json');
  if (!supplied && existsSync(file)) {
    check(
      lstatSync(file).isFile() && lstatSync(file).size <= 16777216,
      'Use a regular project configuration up to 16 MiB.',
    );
    try {
      supplied = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw Error('Invalid swarm.config.json.');
    }
  }
  check(
    !supplied ||
      (typeof supplied === 'object' &&
        !Array.isArray(supplied) &&
        Object.keys(supplied).every((k) =>
          [
            'offline',
            'autoFocus',
            'recoverIndependent',
            'specializeReviews',
            'policies',
            'draftFollowups',
            'isolateWorkers',
            'economy',
            'rollout',
            'release',
            'teamLimits',
            'teamLeads',
            'workerPools',
            'department',
            'schemaVersion',
            'adaptiveConcurrency',
            'localFirst',
            'escalateHard',
            'auditProfile',
            'sharedSymbols',
            'name',
            'instructions',
            'phases',
            'sources',
            'tasks',
            'reviewers',
            'provider',
            'providers',
            'stateDir',
            'limits',
            'goals',
            'packs',
            'splitBytes',
            'autoSplit',
            'consistency',
            'escalation',
            'memory',
            'specialists',
            'concepts',
            'adaptive',
            'routes',
            'revisions',
            'finalReviewer',
          ].includes(k),
        )),
    'Unknown project option. Check the project guide.',
  );
  for (const k of ['offline', 'autoFocus', 'recoverIndependent', 'specializeReviews'])
    check(
      supplied?.[k] === undefined || typeof supplied[k] === 'boolean',
      'Use boolean project options.',
    );
  check([undefined, 0, 1].includes(supplied?.schemaVersion), 'Unsupported configuration version.');
  const {
    name = basename(root),
    instructions = '',
    phases = [{ id: 'work', label: 'Work' }],
    sources = [{ dir: 'src' }],
    tasks = [],
    reviewers = [],
    provider,
    providers,
    stateDir = '.swarm-studio',
    limits = {},
  } = supplied ?? {};
  check(/^\.[\w-]+(?:\/[\w-]+)*$/.test(stateDir), 'Use a private state directory inside the project.');
  check(
    clean(name, 100) && (!instructions || clean(instructions, 4000)),
    'Check the project name, instructions or API key environment variable.',
  );
  check(
    Array.isArray(phases) &&
      phases.length &&
      new Set(phases.map((p) => p.id)).size === phases.length &&
      phases.every(
        (p) =>
          typeof p.id === 'string' &&
          idPattern.test(p.id) &&
          clean(p.label, 64) &&
          (!p.brief || clean(p.brief, 1200)),
      ),
    'Use unique phase IDs and labels.',
  );
  check(
    Array.isArray(tasks) && new Set(tasks.map((t) => t.id)).size === tasks.length,
    'Use unique starter task IDs.',
  );
  const teams = supplied?.teamLimits;
  for (const group of [supplied?.teamLeads, supplied?.workerPools])
    check(
      group === undefined ||
        (group &&
          typeof group === 'object' &&
          !Array.isArray(group) &&
          Object.keys(group).every((k) => clean(k, 80))),
      'Use a map of team areas.',
    );
  for (const pool of Object.values(supplied?.workerPools || {}))
    check(
      Array.isArray(pool) &&
        pool.length &&
        pool.every((k) => typeof k === 'string' && idPattern.test(k)) &&
        new Set(pool).size === pool.length,
      'Use distinct worker profiles in each pool.',
    );
  check(
    teams === undefined ||
      (teams &&
        typeof teams === 'object' &&
        !Array.isArray(teams) &&
        Object.entries(teams).every(
          ([k, n]) =>
            clean(k, 80) && k.split('/').every((p) => p.trim() === p && p.length) && validMoney(n),
        )),
    'Check team areas and monthly limits.',
  );
  check(
    supplied?.department === undefined ||
      (/^[\w-]{1,80}$/.test(supplied.department) && typeof supplied.department === 'string'),
    'Choose a department ID.',
  );
  check(supplied?.release === undefined || clean(supplied.release, 80), 'Choose a short release name.');
  const flow = { ...policy(supplied ?? {}), ...options(supplied ?? {}) };
  const goals = supplied?.goals ?? [];
  check(
    supplied?.isolateWorkers === undefined || typeof supplied.isolateWorkers === 'boolean',
    'Use true or false for isolateWorkers.',
  );
  check(
    supplied?.economy === undefined ||
      (Array.isArray(supplied.economy) &&
        supplied.economy.length <= 16 &&
        supplied.economy.every((n) => typeof n === 'string' && idPattern.test(n))),
    'Use a list of eligible economy profiles.',
  );
  const rules = rulesFor(supplied?.policies, reviewers);
  check(
    supplied?.draftFollowups === undefined || typeof supplied.draftFollowups === 'boolean',
    'Use a boolean for draftFollowups.',
  );
  if (supplied?.autoSplit && !flow.splitBytes) flow.splitBytes = 120000;
  const filesForGoals =
    goals.length || flow.splitBytes ? fileCatalog(root, sources, rules).editable : null;
  const seed = [
    ...sizeTasks(tasks, flow.splitBytes, filesForGoals),
    ...goals.flatMap((g) => decompose(g, filesForGoals)),
  ].map((task) => {
    const { id, title, brief, files, area = 'Project', phase = phases[0].id } = task;
    check(
      typeof id === 'string' &&
        idPattern.test(id) &&
        clean(title, 85) &&
        clean(brief, 2400) &&
        clean(area, 80) &&
        phases.some((p) => p.id === phase) &&
        Array.isArray(files) &&
        files.length >= 1 &&
        files.length <= 6 &&
        files.every((f) => typeof f === 'string'),
      'Check starter task IDs, phases, files and briefs.',
    );
    if (task.packs !== undefined)
      check(
        Array.isArray(task.packs) &&
          task.packs.length <= 8 &&
          task.packs.every((k) => typeof k === 'string' && Object.hasOwn(flow.packs, k)),
        'Unknown or too many task packs.',
      );
    return {
      id,
      title,
      brief,
      files,
      area,
      phase,
      ...(task.packs ? { packs: task.packs } : {}),
      status: 'queued',
      ...taskOptions(task),
    };
  });
  validateGraph(seed, phases);
  return {
    ...flow,
    rules,
    policies: supplied?.policies,
    draftFollowups: supplied?.draftFollowups,
    isolateWorkers: supplied?.isolateWorkers,
    release: supplied?.release,
    economy: supplied?.economy,
    rollout: rollout(supplied?.rollout),
    teamLimits: teams,
    teamLeads: supplied?.teamLeads,
    workerPools: supplied?.workerPools,
    department: supplied?.department,
    specializeReviews: supplied?.specializeReviews,
    recoverIndependent: supplied?.recoverIndependent,
    offline: supplied?.offline,
    autoFocus: supplied?.autoFocus,
    id: fingerprint(root).slice(0, 16),
    name,
    instructions,
    phases,
    sources,
    tasks: seed,
    reviewers: reviewerOrder(reviewers).map((r) => (flow.escalation ? { ...r, confidence: true } : r)),
    provider,
    providers,
    stateDir,
    limits: settings({ parallel: 2, cap: Math.min(8, limits?.monthly ?? 100), monthly: 100, ...limits }),
  };
}
