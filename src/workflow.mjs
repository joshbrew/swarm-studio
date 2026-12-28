import { inherit, validateFamily } from './families.mjs';
import { learning, lessonsFor, specialist } from './learning.mjs';
import { posix } from 'node:path';
import { check, sensitive, readScope, fingerprint } from './proposals.mjs';

const id = (s) => typeof s === 'string' && /^[\w-]{1,80}$/.test(s);
const list = (xs, max, len) =>
  Array.isArray(xs) &&
  xs.length <= max &&
  xs.every((x) => typeof x === 'string' && x.trim() && x.length <= len && !sensitive(x));
export function policy(spec) {
  const { memory = [], routes = {}, revisions = 0, finalReviewer, goals = [] } = spec;
  check(list(memory, 12, 320), 'Use up to 12 short, non-sensitive project notes.');
  check(
    Number.isInteger(revisions) && revisions >= 0 && revisions <= 3,
    'Use zero to three revision rounds.',
  );
  check(
    routes &&
      typeof routes === 'object' &&
      !Array.isArray(routes) &&
      Object.entries(routes).every(([k, v]) => k.length <= 80 && id(v)),
    'Map task areas to provider profiles.',
  );
  check(!finalReviewer || id(finalReviewer), 'Choose a final review profile.');
  check(Array.isArray(goals), 'Goals must be a list.');
  check(
    spec.autoSplit === undefined || typeof spec.autoSplit === 'boolean',
    'Use a boolean for autoSplit.',
  );
  const { adaptiveConcurrency, localFirst, escalateHard, auditProfile, sharedSymbols } = spec;
  for (const option of [adaptiveConcurrency, escalateHard])
    check(option === undefined || typeof option === 'boolean', 'Use boolean coordination options.');
  for (const option of [auditProfile, localFirst])
    check(option === undefined || id(option), 'Choose a valid profile.');
  check(!escalateHard || spec.escalation, 'Choose an escalation profile first.');
  check(
    sharedSymbols === undefined ||
      (list(sharedSymbols, 32, 64) &&
        sharedSymbols.every((x) => /^(?:--[\w-]+|[a-zA-Z_$][\w$]*)$/.test(x))),
    'Use simple shared constant or CSS property names.',
  );
  return {
    adaptiveConcurrency,
    localFirst,
    escalateHard,
    auditProfile,
    sharedSymbols,
    autoSplit: spec.autoSplit,
    ...learning(spec),
    memory,
    routes,
    revisions,
    finalReviewer,
  };
}
export function taskOptions({
  family,
  after = [],
  acceptance = [],
  provider,
  focus = {},
  specialist,
  contextGroup,
  priority,
  maxUSD,
  refine = false,
  testFiles = [],
  files = [],
}) {
  check(
    maxUSD === undefined ||
      (Number.isFinite(maxUSD) && maxUSD >= 0.01 && Number.isSafeInteger(Math.ceil(maxUSD * 1e6))),
    'Use a valid task spending limit.',
  );
  check(
    priority === undefined || (Number.isInteger(priority) && priority >= 1 && priority <= 5),
    'Choose a priority from 1 to 5.',
  );
  check(
    contextGroup === undefined || list([contextGroup], 1, 160),
    'Use a short, non-sensitive shared search goal.',
  );
  check(specialist === undefined || id(specialist), 'Invalid specialist.');
  check(
    typeof refine === 'boolean' &&
      Array.isArray(testFiles) &&
      Array.isArray(files) &&
      testFiles.length <= 6 &&
      new Set(testFiles).size === testFiles.length &&
      testFiles.every(
        (f) =>
          typeof f === 'string' &&
          !f.endsWith('.css') &&
          files.includes(f) &&
          /(?:^|[./_-])(?:specs?|tests?|__tests__)(?:[./_-]|$)/i.test(f),
      ),
    'Select assigned test files for regression coverage.',
  );
  check(
    Array.isArray(after) && after.every(id) && new Set(after).size === after.length,
    'Invalid task dependencies.',
  );
  check(list(acceptance, 8, 320), 'Supply up to eight short acceptance checks.');
  check(provider === undefined || id(provider), 'Invalid worker profile.');
  check(
    focus &&
      typeof focus === 'object' &&
      !Array.isArray(focus) &&
      Object.values(focus).every((xs) => list(xs, 5, 120) && xs.length),
    'Use one to five literal focus anchors per file.',
  );
  return {
    after,
    acceptance,
    provider,
    focus,
    ...(family ? { family: validateFamily(family) } : {}),
    ...(priority ? { priority } : {}),
    ...(maxUSD ? { maxUSD } : {}),
    ...(contextGroup ? { contextGroup } : {}),
    ...(specialist ? { specialist } : {}),
    ...(refine ? { refine } : {}),
    ...(testFiles.length ? { testFiles } : {}),
  };
}
export function validateGraph(tasks, phases) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const order = new Map(phases.map((p, i) => [p.id, i]));
  check(byId.size === tasks.length, 'Duplicate task ID.');
  const degrees = new Map(),
    dependents = new Map(),
    ready = [];
  for (const t of tasks) {
    const { after, focus } = taskOptions(t);
    check(
      Object.keys(focus).every((f) => t.files.includes(f)),
      'Focus must target assigned files.',
    );
    degrees.set(t.id, after.length);
    if (!after.length) ready.push(t.id);
    for (const id of after) {
      const dep = byId.get(id);
      check(
        dep && order.get(dep.phase) <= order.get(t.phase),
        'Unknown or later prerequisite for ' + t.id,
      );
      if (!dependents.has(id)) dependents.set(id, []);
      dependents.get(id).push(t.id);
    }
  }
  for (const id of ready)
    for (const child of dependents.get(id) || []) {
      const n = degrees.get(child) - 1;
      degrees.set(child, n);
      if (!n) ready.push(child);
    }
  check(ready.length === tasks.length, 'Task dependency cycle.');
}
export const blockers = (task, tasks) =>
  (task.after || []).filter(
    (id) => !['applied', 'accepted', 'skipped'].includes(tasks.find((t) => t.id === id)?.status),
  );
export function findings(t, tasks = [], project) {
  const worker = project?.route?.(t);
  if (worker?.files || worker?.chain?.some((p) => p.files)) return [];
  const prior = t.after || [];
  const siblings =
    t.contextGroup && worker
      ? tasks
          .filter(
            (p) =>
              p.id !== t.id &&
              !prior.includes(p.id) &&
              p.phase === t.phase &&
              p.contextGroup === t.contextGroup &&
              p.sharedBy === worker.name &&
              ['accepted', 'applied'].includes(p.status),
          )
          .slice(-3)
      : [];
  const locate = project?.findTask || ((id) => tasks.find((p) => p.id === id));
  const parents = prior.map(locate);
  const response = t.answer && locate(t.answer.id);
  if (
    response &&
    response.attempt === t.answer.attempt &&
    ['accepted', 'applied'].includes(response.status) &&
    response.shared &&
    response.sharedBy === worker?.name &&
    !prior.includes(response.id)
  )
    parents.push(response);
  const seen = new Set([t.id, ...prior, ...siblings.map((p) => p.id)]);
  const lineage = [];
  for (const p of [...parents].slice(0, 6)) {
    if (!['accepted', 'applied'].includes(p?.status)) continue;
    for (const id of p.after || []) {
      const g = locate(id);
      if (
        !seen.has(id) &&
        g?.shared &&
        ['accepted', 'applied'].includes(g.status) &&
        (!g.sharedBy || g.sharedBy === worker?.name) &&
        lineage.length < 3
      ) {
        lineage.push(g);
        seen.add(id);
      }
    }
  }
  return [
    ...new Map(
      [...lineage, ...siblings, ...parents].filter((p) => p?.shared).map((p) => [p.id, p]),
    ).values(),
  ]
    .slice(-6)
    .map((p) => [p.id, p.shared]);
}
export function guidance(project, t) {
  return [
    project.instructions,
    specialist(project, t),
    ...(project.tools?.(t) || []),
    ...lessonsFor(project, t).map(
      (n) => 'Project note · ' + (n.kind && n.kind !== 'lesson' ? n.kind + ' · ' : '') + n.text,
    ),
    t.testFiles?.length
      ? 'When changing implementation, add or update a runnable regression case with meaningful assertions in every assigned test file listed here. Cover the original failure. ' +
        t.testFiles.join(', ')
      : '',
    project.phases.find((p) => p.id === t.phase)?.brief,
    ...new Set([
      ...(project.memory || []),
      ...(t.packs || []).flatMap((k) => {
        check(Object.hasOwn(project.packs, k), 'Missing context pack.');
        return project.packs[k];
      }),
    ]),
    ...(project.consistency || []).map(
      ({ avoid, prefer }) => 'Use ' + prefer + ' instead of ' + avoid + '.',
    ),
    t.acceptance?.length ? 'Acceptance checks\n' + t.acceptance.join('\n') : '',
  ]
    .filter(Boolean)
    .join('\n');
}
export function bind(project, profiles, primary) {
  project.primary = primary;
  const get = (name) => {
    const p = name ? profiles.get(name) : primary;
    check(p, 'Unknown task, route or review provider.');
    return p;
  };
  if (project.auditProfile) get(project.auditProfile);
  if (project.localFirst) {
    const p = get(project.localFirst);
    check(
      p.type === 'compatible' && p.rates.every((n) => n === 0) && !p.chain?.length,
      'Local-first requires a zero-rate loopback profile without fallback.',
    );
  }
  for (const p of Object.values(project.routes)) get(p);
  for (const pool of Object.values(project.workerPools || {})) for (const name of pool) get(name);
  for (const lead of Object.values(project.teamLeads || {}))
    check(
      project.reviewers.some((r) => r.id === lead),
      'Use a configured reviewer as team lead.',
    );
  for (const name of project.adaptive?.profiles || []) get(name);
  for (const name of project.economy || []) get(name);
  for (const r of project.reviewers) r.profile = get(r.provider);
  if (project.escalation) {
    check(
      project.reviewers.length && !project.reviewers.some((n) => n.id === 'escalation'),
      'Escalation requires reviewers and a reserved escalation ID.',
    );
    project.escalator = {
      id: 'escalation',
      profile: get(project.escalation),
      after: project.reviewers.map((n) => n.id),
      brief: 'Resolve uncertainty in prior reviews. Preserve all earlier vetoes.',
    };
    check(
      !project.reviewers.some((n) => n.profile === project.escalator.profile),
      'Use a separate escalation profile.',
    );
  }
  if (project.finalReviewer) project.finalProfile = get(project.finalReviewer);
  project.teamChoice = (mapping, area) => {
    if (!mapping) return;
    while (area) {
      if (Object.hasOwn(mapping, area)) return mapping[area];
      const slash = area.lastIndexOf('/');
      if (slash < 0) return;
      area = area.slice(0, slash);
    }
  };
  const poolChoice = (t) => {
    const pool = project.teamChoice(project.workerPools, t.area);
    if (pool) return pool[parseInt(fingerprint(t.id).slice(0, 8), 16) % pool.length];
  };
  project.route = (t) =>
    get(
      t.provider ||
        (Object.hasOwn(project.routes, t.area)
          ? project.routes[t.area]
          : (poolChoice(t) ?? project.recommend?.(t)?.name)),
    );
  for (const t of project.tasks) {
    project.route(t);
    specialist(project, t);
  }
  return project;
}

// Resolve only explicit relative imports inside the task set. No package execution.
export function imports(file, text, allowed) {
  const found = new Set();
  for (const match of text.matchAll(
    /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*|@import\s*)['"](\.[^'"\n]+)['"]/g,
  )) {
    const base = posix.join(posix.dirname(file), match[1]);
    const stem = base.replace(/\.m?js$/, '');
    const path = [
      base,
      ...['.ts', '.tsx', '.js', '.jsx', '.css', '.mjs', '.cjs', '.mts', '.cts'].flatMap((e) => [
        stem + e,
        base + '/index' + e,
      ]),
    ].find((x) => allowed.has(x));
    if (path && path !== file) found.add(path);
  }
  return found;
}
// Split goals by actual import boundaries. Mutually dependent files stay together.
export function decompose(goal, catalog) {
  const { files } = goal;
  check(
    id(goal.id) &&
      typeof goal.title === 'string' &&
      Array.isArray(files) &&
      files.length &&
      files.length <= 128 &&
      files.length === new Set(files).size,
    'Each goal needs an ID, title and 1–128 distinct files.',
  );
  const allowed = new Set(files),
    edges = new Map();
  for (const f of files) edges.set(f, imports(f, readScope(catalog, [f]).get(f), allowed));
  const reachable = new Map();
  for (const f of files) {
    const seen = new Set([f]);
    for (const a of seen) for (const b of edges.get(a)) seen.add(b);
    reachable.set(f, seen);
  }
  const groups = [],
    owners = new Map();
  for (const f of [...files].sort()) {
    if (owners.has(f)) continue;
    const group = files.filter((p) => reachable.get(f).has(p) && reachable.get(p).has(f)).sort();
    readScope(catalog, group);
    const key = goal.id + '-' + fingerprint(group.join('\n')).slice(0, 10);
    group.forEach((p) => owners.set(p, key));
    groups.push(group);
  }
  return groups.map((group) => {
    const key = owners.get(group[0]),
      deps = new Set(goal.after || []);
    for (const f of group)
      for (const d of edges.get(f)) if (owners.get(d) !== key) deps.add(owners.get(d));
    const file = posix.basename(group[0]);
    return {
      ...goal,
      family: inherit(goal),
      id: key,
      title: (goal.title.slice(0, 46) + ' · ' + file).slice(0, 85),
      files: group,
      after: [...deps],
      acceptance: [
        ...(goal.acceptance || []),
        'Verify the goal in ' + file.slice(0, 120) + ' and check its callers for regressions.',
      ],
    };
  });
}

export function template(project, tasks) {
  const {
    name,
    sources,
    phases,
    instructions,
    limits,
    providers,
    provider,
    reviewers,
    routes,
    revisions,
    finalReviewer,
  } = project;
  return {
    name,
    sources,
    phases,
    instructions,
    limits,
    providers,
    provider,
    routes,
    revisions,
    finalReviewer,
    schemaVersion: 1,
    policies: project.policies,
    draftFollowups: project.draftFollowups,
    isolateWorkers: project.isolateWorkers,
    release: project.release,
    economy: project.economy,
    rollout: project.rollout,
    teamLimits: project.teamLimits,
    teamLeads: project.teamLeads,
    workerPools: project.workerPools,
    department: project.department,
    specializeReviews: project.specializeReviews,
    recoverIndependent: project.recoverIndependent,
    offline: project.offline,
    autoFocus: project.autoFocus,
    adaptiveConcurrency: project.adaptiveConcurrency,
    localFirst: project.localFirst,
    escalateHard: project.escalateHard,
    auditProfile: project.auditProfile,
    sharedSymbols: project.sharedSymbols,
    splitBytes: project.splitBytes,
    autoSplit: project.autoSplit,
    specialists: project.specialists,
    concepts: project.concepts,
    adaptive: project.adaptive,
    packs: project.packs,
    consistency: project.consistency,
    escalation: project.escalation,
    reviewers: reviewers.map(({ id, brief, after, provider, independent, areas }) => ({
      areas,
      id,
      brief,
      after,
      provider,
      ...(independent ? { independent } : {}),
    })),
    tasks: tasks.map(
      ({
        id,
        title,
        brief,
        phase,
        area,
        files,
        after,
        acceptance,
        provider,
        focus,
        packs,
        priority,
        family,
        maxUSD,
        contextGroup,
        specialist,
        refine,
        testFiles,
      }) => ({
        priority,
        family,
        maxUSD,
        contextGroup,
        specialist,
        refine,
        testFiles,
        packs,
        id,
        title,
        brief,
        phase,
        area,
        files,
        after,
        acceptance,
        provider,
        focus,
      }),
    ),
  };
}
