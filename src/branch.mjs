import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative, join } from 'node:path';
import { checkpoint } from './recovery.mjs';
import { check, fingerprint, snapshot } from './proposals.mjs';

// A private index produces a new branch without staging, switching or pushing.
export function branch(m, { id, token }, commit = false) {
  check(m.git === true, 'Enable local Git actions at launch.');
  const task = m.task(id);
  check(task.status === 'applied', 'Choose applied work.');
  const tasks = checkpoint(m, task).filter((t) => t.status === 'applied');
  check(tasks.includes(task), 'Missing run checkpoint.');
  const base = mkdtempSync(join(tmpdir(), 'swarm-index-'));
  const { SystemRoot, PATH, HOME, USERPROFILE } = process.env;
  function git(args, input) {
    try {
      return execFileSync(
        'git',
        [
          '--literal-pathspecs',
          '-c',
          'core.hooksPath=' + base,
          '-c',
          'core.fsmonitor=false',
          '-c',
          'core.splitIndex=false',
          ...args,
        ],
        {
          cwd: m.root,
          env: {
            SystemRoot,
            PATH,
            HOME,
            USERPROFILE,
            GIT_INDEX_FILE: join(base, 'index'),
            GIT_NO_LAZY_FETCH: '1',
            GIT_NO_REPLACE_OBJECTS: '1',
            GIT_TERMINAL_PROMPT: '0',
          },
          windowsHide: true,
          timeout: 10000,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
          input,
        },
      );
    } catch {
      throw Error('Check repository access, Git identity, tracked files and branch availability.');
    }
  }
  try {
    check(
      realpathSync(git(['rev-parse', '--show-toplevel']).trim()) === m.root,
      'Open the repository root.',
    );
    const head = git(['rev-parse', '--verify', 'HEAD']).trim();
    const files = [];
    for (const t of tasks) {
      const { prior, after } = m.readArtifact(t.attempt, 'backup');
      const current = m.scope({ files: prior.map(([f]) => f) });
      check(
        JSON.stringify(snapshot(current)) === JSON.stringify(after),
        'Applied files changed. Review them first.',
      );
      for (const [f, original] of prior) {
        const path = relative(m.root, m.catalog.get(f)).replaceAll('\\', '/');
        check(
          path.split('/').every((part) => /^[\w@-][\w. @-]*$/.test(part)),
          'Use ordinary tracked filenames.',
        );
        const entry = git(['ls-tree', '-z', head, '--', path]);
        const match = /^(100644|100755) blob ([a-f0-9]+)\t([^\0]+)\0$/.exec(entry);
        check(match && match[3] === path, 'Only tracked regular files are supported.');
        const stored = git(['cat-file', 'blob', match[2]]);
        const lf = (s) => s.replaceAll('\r\n', '\n');
        check(lf(stored) === lf(original), 'Pre-existing edits or a different base in ' + path + '.');
        files.push({
          path,
          mode: match[1],
          text: stored.includes('\r\n') ? current.get(f) : lf(current.get(f)),
        });
      }
    }
    const name = 'swarm/' + task.attempt.slice(0, 12);
    const title = tasks.length === 1 ? task.title : 'Apply ' + tasks.length + ' reviewed tasks';
    const draft =
      '## ' +
      title +
      '\n\n' +
      tasks.map((t) => '- ' + t.title).join('\n') +
      '\n\n## Verification\n' +
      tasks
        .map(
          (t) =>
            '- ' +
            t.id +
            ' · ' +
            (t.batch?.checks?.length || m.review(t.id).verification.length || 'No') +
            ' automated checks',
        )
        .join('\n');
    const plan = {
      name,
      head,
      draft,
      files: files.map((f) => f.path),
      token: fingerprint(JSON.stringify([head, name, draft, files, m.state.revision])),
    };
    if (!commit) return plan;
    check(token === plan.token, 'Run or branch changed. Preview again.');
    git(['read-tree', head]);
    for (const file of files) {
      const blob = git(['hash-object', '-w', '--stdin'], file.text).trim();
      git(['update-index', '--cacheinfo', file.mode, blob, file.path]);
    }
    const tree = git(['write-tree']).trim();
    const sha = git(['commit-tree', tree, '-p', head, '-F', '-'], title + '\n');
    git(['update-ref', 'refs/heads/' + name, sha.trim(), '0'.repeat(head.length)]);
    return { ...plan, commit: sha.trim() };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}
