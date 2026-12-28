import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { check } from './guards.mjs';

function connect(alias) {
  return spawn(
    'ssh',
    [
      '-T',
      '-o',
      'BatchMode=yes',
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'ForwardAgent=no',
      '-o',
      'ClearAllForwardings=yes',
      '-o',
      'ControlMaster=no',
      '-o',
      'ControlPath=none',
      alias,
      'swarm-studio --worker-host',
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
  );
}
function probe(alias, open, interrupt) {
  return new Promise((resolve, reject) => {
    const child = open(alias),
      challenge = randomUUID() + '\n';
    let received = '',
      killed = false;
    const timeout = setTimeout(fail, 15000);
    function fail() {
      clearTimeout(timeout);
      child.kill();
      reject(
        Error(
          'Host drill failed for ' +
            alias +
            ' during ' +
            (interrupt ? 'interruption' : 'reconnection') +
            '.',
        ),
      );
    }
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      received += chunk;
      if (!challenge.startsWith(received)) return fail();
      if (received === challenge) {
        if (interrupt) killed = child.kill('SIGKILL');
        else child.stdin.end();
      }
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (received !== challenge || !(interrupt ? killed && code !== 0 : code === 0)) return fail();
      resolve();
    });
    child.stdin.write(JSON.stringify({ probe: challenge.trim() }) + '\n');
  });
}
export async function hostDrill(names, open = connect) {
  check(
    names.length >= 2 &&
      names.length <= 16 &&
      new Set(names).size === names.length &&
      names.every((n) => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(n)),
    'Choose 2–16 distinct trusted SSH aliases.',
  );
  await Promise.all(names.map((n) => probe(n, open, true)));
  return Promise.all(
    names.map(async (host) => {
      const start = Date.now();
      await probe(host, open, false);
      return { host, interrupted: true, reconnected: true, reconnectMs: Date.now() - start };
    }),
  );
}
