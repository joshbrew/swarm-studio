import { reviewTeam } from './intent.mjs';
import { planner } from './assurance.mjs';
import { check, fingerprint, requestBody, sensitive } from './proposals.mjs';
import { excerpts, scout, hasReferences } from './context.mjs';
import { imports } from './workflow.mjs';

export function fileRules(files) {
  if (files === undefined) return;
  check(
    Array.isArray(files) &&
      files.length <= 256 &&
      files.every(
        (f) =>
          typeof f === 'string' &&
          f.length <= 300 &&
          !sensitive(f) &&
          f
            .replace(/\/$/, '')
            .split('/')
            .every((s) => s && s !== '.' && s !== '..' && !/[\\:*\0]/.test(s)),
      ),
    'Use exact file aliases or folder prefixes ending in / for provider files.',
  );
  return files;
}
export const recipients = (project, worker, task) => [
  ...new Set(
    [
      worker,
      ...reviewTeam(project, task).map((n) => n.profile),
      project.finalProfile,
      project.escalator?.profile,
    ]
      .filter(Boolean)
      .flatMap((p) => [p, ...(p.chain || [])]),
  ),
];
export function permitted(profiles, name) {
  return profiles.every(
    (p) => !p.files || p.files.some((f) => (f.endsWith('/') ? name.startsWith(f) : name === f)),
  );
}
export function canSearch(worker) {
  return [worker, ...(worker.chain || [])].every(
    (p) => !p.permissions || p.permissions.stages.includes('search'),
  );
}
export function searchable(project, selected, index) {
  const assigned = new Set(selected.flatMap((t) => t.files));
  const allowed = selected
    .filter((t) => canSearch(project.route(t)))
    .map((t) => recipients(project, project.route(t), t));
  return [...index.sources.keys()].filter(
    (f) => assigned.has(f) || allowed.some((ps) => permitted(ps, f)),
  );
}
export function scoped(project, task, index) {
  const profiles = recipients(project, task.profile, task);
  check(
    task.files.every((f) => permitted(profiles, f)),
    'Provider file rules exclude an assigned file. Check worker and reviewer profiles.',
  );
  if (!canSearch(task.profile)) {
    const sources = new Map([...index.sources].filter(([f]) => task.files.includes(f)));
    return { ...index, sources, outline: index.outline.filter(([f]) => sources.has(f)) };
  }
  if (!profiles.some((p) => p.files)) return index;
  const sources = new Map([...index.sources].filter(([name]) => permitted(profiles, name)));
  return { ...index, sources, outline: index.outline.filter(([name]) => sources.has(name)) };
}
// Never put environment values on the serializable project, profiles or ledger.
export function redactor(env, keys = () => []) {
  const terms = [
    ...new Set(
      Object.entries(env)
        .filter(([k, v]) => k.startsWith('SWARM_REDACT_') && v)
        .map(([, v]) => v),
    ),
  ].sort((a, b) => b.length - a.length);
  check(
    terms.length <= 64 && terms.every((t) => t.length >= 4 && t.length <= 2048),
    'Set up to 64 redaction values of 4–2048 characters.',
  );
  const clean = (s) => {
    for (const value of terms) s = s.replaceAll(value, () => '[redacted]');
    return s;
  };
  return (body) => {
    const raw = body.input + '\n' + body.instructions;
    for (const key of keys())
      if (key?.length >= 12) check(!raw.includes(key), 'Remove provider credentials from request data.');
    if (!terms.length) return body;
    const input = JSON.stringify(
      JSON.parse(body.input, (key, v) => (typeof v === 'string' ? clean(v) : v)),
    );
    const instructions = clean(body.instructions);
    check(
      !terms.some((t) => input.includes(t) || instructions.includes(t)),
      'Private value in a request key. Remove it from project metadata.',
    );
    return { ...body, input, instructions };
  };
}
export function contextPreview(m, id) {
  const t = m.task(id),
    assignment = m.assignment(t),
    sources = m.scope(t),
    index = scoped(m.project, assignment, m.index());
  const body = (b) => {
    const x = m.mask(b);
    return { instructions: x.instructions, input: JSON.parse(x.input) };
  };
  return {
    worker: assignment.profile.name,
    searchable: [...index.sources.keys()],
    refinement: t.refine ? body(planner(assignment)) : undefined,
    planning: hasReferences(sources, index, assignment) ? body(scout(assignment, sources, index)) : undefined,
    editor: body(requestBody(assignment, excerpts(assignment, sources))),
    reviewers: reviewTeam(m.project, t).map((r) => ({ profile: r.profile.name, originals: t.files })),
    combined: m.project.finalReviewer,
  };
}

export function dependencies(index) {
  if (index.edges) return index.edges;
  const forward = new Map(),
    reverse = new Map();
  for (const [name, text] of index.sources) {
    const deps = imports(name, text, index.sources);
    forward.set(name, deps);
    for (const f of deps) {
      if (!reverse.has(f)) reverse.set(f, new Set());
      reverse.get(f).add(name);
    }
  }
  return (index.edges = { forward, reverse });
}
function reach(paths, graph) {
  const seen = new Set(paths);
  for (const p of seen) for (const v of graph.get(p) || []) seen.add(v);
  return [...seen];
}
// A recovery decision needs every transitive edge, not the impact report's
// first page. Traverse each direction once even for a large failed group.
export function isolatedFromFailures(index, eligible, failed) {
  const { forward, reverse } = dependencies(index);
  const files = failed.flatMap(t => t.files);
  const failedFiles = new Set(files);
  const connected = new Set([...reach(files, forward), ...reach(files, reverse)]);
  return eligible.every(t =>
    !t.files.some(file => connected.has(file)) &&
    !(t.references || []).some(file => failedFiles.has(file)),
  );
}
export function impact(index, files) {
  const { reverse } = dependencies(index);
  const isTest = (f) => /(?:^|[./_-])(?:specs?|tests?|__tests__)(?:[./_-]|$)/i.test(f);
  const callers = reach(files, reverse).filter((f) => !files.includes(f));
  return {
    count: callers.length,
    callers: callers.slice(0, 24),
    tests: callers.filter(isTest).slice(0, 12),
    routes: callers
      .filter((f) => !isTest(f) && /(^|\/)(routes?|pages?|views?|screens?)(\/|\.)/i.test(f))
      .slice(0, 12),
  };
}
export function inputStamp(index, files) {
  index.digests ??= new Map();
  return fingerprint(
    JSON.stringify(
      reach(files, dependencies(index).forward)
        .sort()
        .map((f) => {
          if (!index.digests.has(f))
            index.digests.set(f, index.sources.has(f) ? fingerprint(index.sources.get(f)) : null);
          return [f, index.digests.get(f)];
        }),
    ),
  );
}
export function routing(project, t) {
  return t.provider
    ? 'Task override'
    : Object.hasOwn(project.routes, t.area)
      ? 'Area rule · ' + t.area
      : project.teamChoice?.(project.workerPools, t.area)
        ? 'Worker pool · ' + t.area
        : (project.recommend?.(t)?.reason ?? 'Project default');
}
