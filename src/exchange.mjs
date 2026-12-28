import { excluded } from './intent.mjs';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep, basename, extname } from 'node:path';
import { check, sensitive, fingerprint } from './proposals.mjs';
import { acquire } from './recovery.mjs';
import { projectConfig, privateDir, fileCatalog, inside } from './project.mjs';
import { taskOptions } from './workflow.mjs';

export function prepareSource(root, name, approval) {
  root = realpathSync(root);
  const project = projectConfig(root);
  check(
    typeof name === 'string' &&
      name
        .split('/')
        .every(
          (p) =>
            /^[A-Za-z0-9_-][\w.-]*$/.test(p) &&
            !/[. ]$/.test(p) &&
            !/^(?:con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p),
        ),
    'Use a relative source file name.',
  );
  const path = join(root, name),
    folder = dirname(path);
  check(
    inside(root, path) && realpathSync(folder) === folder && !existsSync(path),
    'Choose a new file inside an existing source folder.',
  );
  const spec = project.sources.find((s) => {
    const dir = join(root, s.dir);
    return (
      !s.readOnly &&
      (folder === dir || (s.recursive !== false && inside(dir, folder))) &&
      !(s.helpers || []).includes(basename(name))
    );
  });
  check(spec, 'Choose an editable source folder.');
  const ext = extname(name).slice(1);
  check(
    ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'css'].includes(ext) &&
      (!spec.extensions || spec.extensions.includes(ext)),
    'Choose a configured JS, TS or CSS extension.',
  );
  check(
    !/(security|auth|apikey|api[-_]key|password|credential|secret|private[-_]key|\.min\.|node_modules|(^|\/)(dist|build|coverage|vendor|out|target)\/)/i.test(
      name,
    ) && !sensitive(name),
    'Excluded source name.',
  );
  const prefix = spec.prefix ?? spec.dir;
  const file = [
    ...(prefix && prefix !== '.' ? [prefix] : []),
    ...relative(join(root, spec.dir), path).split(sep),
  ].join('/');
  check(!excluded(project, name, file), 'File excluded by policy.');
  check(!fileCatalog(root, project.sources).references.has(file), 'Source alias already exists.');
  const content = '/* Replace this placeholder with the requested implementation. */\n';
  const token = fingerprint(JSON.stringify([root, project.sources, name, file, content]));
  if (approval === undefined) return { name, file, content, token };
  check(token === approval, 'Preview the new file again.');
  const lock = acquire(privateDir(root, project.stateDir));
  try {
    writeFileSync(path, content, { flag: 'wx', mode: 0o600, flush: true });
  } finally {
    lock.release();
  }
  return { created: name, file };
}

export function presets(m) {
  const {
    providers,
    provider,
    reviewers,
    escalation,
    finalReviewer,
    localFirst,
    auditProfile,
    routes,
    specialists,
    adaptive,
  } = m.exportTemplate();
  const preset = {
    ...(m.offline && { offline: true }),
    providers,
    provider,
    reviewers,
    escalation,
    finalReviewer,
    localFirst,
    auditProfile,
    routes,
    specialists,
    adaptive,
  };
  const raw = JSON.stringify(preset);
  check(
    !sensitive(raw) && m.mask({ instructions: '', input: raw }).input === raw,
    'Remove sensitive preset data.',
  );
  return preset;
}

// The MCP process never acquires the running console's writer lock.
const mail = /^draft-[a-f0-9]{64}\.json$/;
export function inbox(m) {
  if (!existsSync(m.dir)) return [];
  const drafts = [];
  for (const name of readdirSync(m.dir)
    .filter((f) => mail.test(f))
    .slice(0, 256)) {
    const path = join(m.dir, name);
    try {
      const st = lstatSync(path);
      if (!st.isFile() || st.nlink !== 1 || st.size > 16384) continue;
      const raw = readFileSync(path, 'utf8'),
        id = fingerprint(raw);
      if (name !== 'draft-' + id + '.json' || m.state.handled?.includes(id)) continue;
      const task = JSON.parse(raw);
      check(
        typeof task.title === 'string' &&
          typeof task.brief === 'string' &&
          Array.isArray(task.files) &&
          task.files.every((f) => m.catalog.has(f)) &&
          !sensitive(raw),
        'Invalid draft.',
      );
      drafts.push({ id, task });
    } catch {}
  }
  return drafts;
}
export function propose(m, args, family) {
  const {
    title,
    brief,
    area,
    phase,
    files,
    priority,
    maxUSD,
    contextGroup,
    specialist,
    after,
    acceptance,
    refine,
    testFiles,
  } = args;
  const task = {
    ...(family ? { family } : {}),
    title,
    brief,
    area,
    phase,
    files,
    priority,
    maxUSD,
    contextGroup,
    specialist,
    after,
    acceptance,
    refine,
    testFiles,
  };
  taskOptions(task);
  m.scope(task);
  const raw = JSON.stringify(task),
    id = fingerprint(raw);
  check(
    title.trim() &&
      title.length <= 85 &&
      brief.trim() &&
      brief.length <= 2400 &&
      m.project.phases.some((p) => p.id === phase) &&
      Buffer.byteLength(raw) <= 16384 &&
      !sensitive(raw) &&
      m.mask({ instructions: '', input: raw }).input === raw,
    'Check draft scope and contents.',
  );
  check(readdirSync(m.dir).filter((f) => mail.test(f)).length < 256, 'Archive old draft files first.');
  writeFileSync(join(m.dir, 'draft-' + id + '.json'), raw, { flag: 'wx', mode: 0o600 });
  return { id, status: 'awaiting operator' };
}
export function resolveDraft(m, { id, accept }) {
  const draft = inbox(m).find((d) => d.id === id);
  check(draft && typeof accept === 'boolean', 'Refresh assistant drafts.');
  const t = draft.task;
  if (accept) {
    check(
      !m.state.tasks.some((s) => s.title === t.title && s.brief === t.brief),
      'Task already queued.',
    );
    m.command('save', { ...t, id: undefined, provider: undefined });
  }
  (m.state.handled ??= []).push(id);
  m.save(accept ? 'Accepted draft' : 'Dismissed draft');
}
