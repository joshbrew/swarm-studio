import { createHash } from 'node:crypto';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { atomic, check } from './proposals.mjs';

// Keys never travel through shell arguments, environment variables or project state.
function windows(value, scope, protect) {
  const command = [
    '$ErrorActionPreference="Stop"',
    'Add-Type -AssemblyName System.Security',
    '$data=[Convert]::FromBase64String([Console]::ReadLine())',
    '$scope=[Text.Encoding]::ASCII.GetBytes("' + scope + '")',
    '$bytes=[Security.Cryptography.ProtectedData]::' +
      (protect ? 'Protect' : 'Unprotect') +
      '($data,$scope,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Write([Convert]::ToBase64String($bytes))',
  ].join(';');
  const { SystemRoot, USERPROFILE, TEMP, TMP } = process.env;
  const result = spawnSync(
    join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', command],
    {
      env: { SystemRoot, USERPROFILE, TEMP, TMP },
      input: value.toString('base64') + '\n',
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 16384,
    },
  );
  check(result.status === 0 && result.stdout.trim(), 'Windows key protection is unavailable.');
  return Buffer.from(result.stdout.trim(), 'base64');
}
function privateMode(stat) {
  return process.platform === 'win32' || (stat.uid === process.getuid() && (stat.mode & 0o077) === 0);
}
export function credentialStore(folder = join(userInfo().homedir, '.swarm-studio-keys')) {
  const dir = resolve(folder);
  const win = process.platform === 'win32';
  const target = (root, p, create = false) => {
    const id = createHash('sha256')
      .update(JSON.stringify([root, p.type, p.name, p.keyEnv, p.url ?? '']))
      .digest('hex');
    const file = join(dir, id + '.key');
    if (create) mkdirSync(dir, { mode: 0o700, recursive: true });
    const base = lstatSync(dir, { throwIfNoEntry: false });
    if (!base) return {};
    check(
      base.isDirectory() && privateMode(base) && realpathSync(dir) === dir,
      'Use a private credentials folder.',
    );
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat)
      check(
        stat.isFile() && stat.nlink === 1 && stat.size <= 16384 && privateMode(stat),
        'Unsafe credential file.',
      );
    return { file, stat, id };
  };
  return {
    label: win
      ? 'Protected by your Windows account'
      : 'Private file in your home folder (owner-only, unencrypted)',
    read(root, p) {
      const { file, stat, id } = target(root, p);
      if (!stat) return '';
      const value = readFileSync(file);
      const key = (win ? windows(value, id, false) : value).toString('utf8');
      check(/^[!-~]{1,512}$/.test(key), 'Invalid stored credential.');
      return key;
    },
    write(root, p, key) {
      const { file, stat, id } = target(root, p, !!key);
      if (!key) {
        if (stat) unlinkSync(file);
        return;
      }
      check(/^[!-~]{1,512}$/.test(key), 'Invalid key.');
      const value = Buffer.from(key);
      atomic(file, win ? windows(value, id, true) : value);
    },
  };
}
