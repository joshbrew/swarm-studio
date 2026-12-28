import { userInfo } from 'node:os';
import { join } from 'node:path';
import { lstatSync, readFileSync } from 'node:fs';
import { atomic, check } from './proposals.mjs';

// Never take operator permissions from a checkout, a workspace or an env file.
const names = ['skip-trial', 'auto-review', 'auto-approve', 'saved-keys'];

export function withStudioReview(project, studio) {
  if (studio?.['auto-review'] && !project.reviewers.length)
    project.reviewers.push({
      id: 'studio-review',
      brief: 'Review correctness, regressions, scope and tests. Request changes if uncertain.',
      after: [],
    });
  return project;
}

function validate(flags) {
  check(
    Array.isArray(flags) && flags.every((f) => names.includes(f)) &&
      new Set(flags).size === flags.length,
    'Choose none or a comma-separated subset of ' + names.join(', ') + '.',
  );
  check(!flags.includes('auto-approve') || flags.includes('auto-review'),
    'Automatic approval requires auto-review.');
  return Object.fromEntries(names.map((name) => [name, flags.includes(name)]));
}

export function studioDefaults(value, home = userInfo().homedir) {
  const path = join(home, '.swarm-studio-defaults.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat) check(stat.isFile() && stat.nlink === 1 && stat.size <= 1024 &&
    (process.platform === 'win32' || (stat.uid === process.getuid() && !(stat.mode & 0o077))),
    'Use a private, regular Studio defaults file.');
  if (value === undefined) return validate(stat ? JSON.parse(readFileSync(path, 'utf8')) : []);
  check(typeof value === 'string', 'Specify the Studio defaults.');
  const flags = value === 'none' ? [] : value.split(',');
  const defaults = validate(flags);
  atomic(path, JSON.stringify(flags) + '\n');
  return defaults;
}
