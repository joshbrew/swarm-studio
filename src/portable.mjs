import { readFileSync, writeFileSync, realpathSync, existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { projectConfig, fileCatalog, validMoney } from './project.mjs';
import { check, sensitive } from './proposals.mjs';
import { bind, template } from './workflow.mjs';
import { providerProfiles } from './providers.mjs';
import { redactor } from './scope.mjs';

function clean(config, env) {
  const json = JSON.stringify(config);
  const keys = Object.entries(env)
    .filter(([name]) => /^(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|SWARM_KEY_.*)$/.test(name))
    .map(([, v]) => v);
  check(
    Buffer.byteLength(json) <= 1048576 &&
      !sensitive(json) &&
      !/(?:bearer\s+[^\s"]+|(?:password|api[_-]?key|secret|token)\s*[:=]\s*\S+|:\/\/[^/\s"]+@)/i.test(
        json,
      ) &&
      redactor(env, () => keys)({ input: json, instructions: '' }).input === json,
    'Remove credentials or private values and keep each configuration under 1 MiB.',
  );
  return config;
}
export function exportBundle(managers, file, monthly, env = process.env) {
  const projects = managers.map((m) => {
    const config = m.exportTemplate();
    config.phases = config.phases.map(({ id, label, brief }) => ({ id, label, brief }));
    const raw = JSON.stringify(config);
    check(
      m.mask({ input: raw, instructions: '' }).input === raw,
      'Remove private values before export.',
    );
    return clean(config, env);
  });
  const json = JSON.stringify({ format: 'swarm-studio/1', monthly, projects }, null, 2);
  check(
    Buffer.byteLength(json) <= 8388608 &&
      projects.length &&
      (monthly === undefined || validMoney(monthly)),
    'Invalid bundle size or shared budget.',
  );
  writeFileSync(file, json + '\n', { mode: 0o600, flag: 'wx' });
  return { projects: projects.map((p) => p.name), monthly };
}
// Each destination is supplied explicitly. Never trust paths in an archive.
export function restoreBundle(paths, file, env = process.env, manifest) {
  const stat = lstatSync(file);
  check(stat.isFile() && stat.size <= 8388608, 'Expected a regular bundle under 8 MiB.');
  const { format, projects, monthly } = JSON.parse(readFileSync(file, 'utf8'));
  const roots = paths.map((r) => realpathSync(r));
  check(
    format === 'swarm-studio/1' &&
      Array.isArray(projects) &&
      projects.length === roots.length &&
      roots.length &&
      new Set(roots).size === roots.length &&
      (monthly === undefined || validMoney(monthly)),
    'Match each project to one distinct folder in export order.',
  );
  if (manifest)
    check(
      !existsSync(manifest) && !roots.some((r) => join(r, 'swarm.config.json') === manifest),
      'Choose a new workspace manifest.',
    );
  const writes = projects.map((spec, i) => {
    const root = roots[i],
      path = join(root, 'swarm.config.json');
    check(
      !existsSync(path) && !existsSync(join(root, '.swarm-studio')),
      'Choose fresh folders without configuration or queue state.',
    );
    const config = projectConfig(root, clean(spec, env));
    const { primary, profiles } = providerProfiles(config, env);
    bind(config, profiles, primary);
    const catalog = fileCatalog(root, config.sources, config.rules);
    check(
      config.tasks.every((t) => t.files.every((f) => catalog.editable.has(f))),
      'Destination lacks assigned files.',
    );
    const data = template(config, config.tasks);
    const json = JSON.stringify(data);
    check(Buffer.byteLength(json) <= 1048576, 'Configuration too large.');
    return { path, json, name: config.name };
  });
  for (const { path, json } of writes) writeFileSync(path, json + '\n', { flag: 'wx', mode: 0o600 });
  if (manifest)
    writeFileSync(manifest, JSON.stringify({ projects: roots, monthly }, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
  return { projects: writes.map((w) => w.name), monthly };
}
