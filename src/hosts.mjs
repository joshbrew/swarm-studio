import { allowStage } from './permissions.mjs';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { providerProfiles, generate } from './providers.mjs';
import { check, fingerprint, OUTPUT } from './proposals.mjs';

const limit = 4 * 1024 * 1024;
const stamp = (p) =>
  fingerprint(
    JSON.stringify([
      p.name,
      p.type,
      p.model,
      p.url,
      p.rates,
      p.cacheRates,
      p.cacheInstructions,
      p.structured,
      p.image,
      p.permissions,
      p.files,
    ]),
  );
async function read(stream) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of stream) {
    bytes += chunk.length;
    check(bytes <= limit, 'Host message too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
// One authenticated, non-interactive process per request. No workspace mount, tools or file writes.
async function ssh(alias, envelope, signal) {
  const child = spawn(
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
      alias,
      'swarm-studio --worker-host',
    ],
    { signal, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
  );
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.stdin.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolve() : reject(Error('Worker unavailable.'))));
  });
  // Keep stdin open for cancellation. EOF on a framed request means the coordinator disconnected.
  child.stdin.write(JSON.stringify(envelope) + '\n');
  try {
    return (await Promise.all([read(child.stdout), exit]))[0];
  } finally {
    if (child.exitCode === null) child.kill();
  }
}
export async function serveRequest(envelope, config, env, worker = generate, signal) {
  const { profile, identity, body } = envelope;
  const p = providerProfiles(config, env).profiles.get(profile);
  check(
    p &&
      !p.placeholder &&
      identity === stamp(p) &&
      p.model === body.model &&
      (!p.keyEnv || env[p.keyEnv]),
    'Worker profile mismatch.',
  );
  const { input, instructions, text, max_output_tokens } = body;
  check(
    typeof input === 'string' &&
      typeof instructions === 'string' &&
      text?.format?.type === 'json_schema' &&
      Number.isSafeInteger(max_output_tokens) &&
      max_output_tokens > 0 &&
      max_output_tokens <= OUTPUT &&
      Buffer.byteLength(JSON.stringify(envelope)) <= limit,
    'Invalid host request.',
  );
  allowStage(p, String(text.format.name).replace(/^swarm_/, ''));
  signal?.throwIfAborted();
  const clean = {
    model: p.model,
    input,
    instructions,
    text: { format: text.format },
    max_output_tokens,
    store: false,
    service_tier: 'default',
    reasoning: { effort: 'high' },
  };
  const { usage, text: answer } = await worker(
    p.keyEnv ? env[p.keyEnv] : '',
    clean,
    AbortSignal.any([AbortSignal.timeout(470000), ...(signal ? [signal] : [])]),
    p,
  );
  return { usage, text: answer };
}
export async function workerHost() {
  const file = process.env.SWARM_HOST_CONFIG;
  check(file && isAbsolute(file), 'Worker configuration required.');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const control = new AbortController();
  const cancel = () => control.abort();
  const input = process.stdin;
  process.once('SIGTERM', cancel);
  process.once('SIGHUP', cancel);

  try {
    const frame = await new Promise((resolve, reject) => {
      let size = 0;
      const parts = [];
      input.once('error', reject);
      // Unframed local callers send one complete request followed by EOF.
      input.once('end', () => resolve(Buffer.concat(parts).toString('utf8')));
      input.on('data', (part) => {
        size += part.length;
        if (size > limit + 1) {
          cancel();
          reject(Error('Host message too large.'));
          return;
        }
        parts.push(part);
        if (part.includes(10)) {
          input.once('end', cancel);
          resolve(Buffer.concat(parts).toString('utf8'));
        }
      });
    });
    const envelope = JSON.parse(frame);
    if (
      typeof envelope?.probe === 'string' &&
      /^[a-f0-9-]{36}$/.test(envelope.probe) &&
      Object.keys(envelope).length === 1
    ) {
      // Exercise the real framed worker and disconnect path without invoking a provider.
      process.stdout.write(envelope.probe + '\n');
      if (!control.signal.aborted)
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 30000);
          control.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
      return;
    }
    const reply = await serveRequest(envelope, config, process.env, generate, control.signal);
    process.stdout.write(JSON.stringify(reply));
  } finally {
    input.destroy();
    process.off('SIGTERM', cancel);
    process.off('SIGHUP', cancel);
  }
}

export function eligibleHost(h, area) {
  return !h.area || area === h.area || area.startsWith(h.area + '/');
}
export function checkHosts(project, profile, area) {
  const hosts = project.extensions?.hosts;
  if (!hosts) return;
  for (const p of [profile, ...(profile.chain || [])]) {
    const peers = hosts.filter((h) => h.profiles.includes(p.name));
    check(
      !peers.length || peers.some((h) => eligibleHost(h, area) || h.steal),
      'No eligible host for ' + p.name + ' on ' + area + '.',
    );
  }
}
// Operator-supplied extension. An area is a preference within the explicitly trusted profile pool.
export function hostPool(definitions, transport = ssh) {
  check(
    Array.isArray(definitions) &&
      definitions.length > 0 &&
      definitions.length <= 256 &&
      typeof transport === 'function',
    'Choose trusted hosts.',
  );
  const hosts = structuredClone(definitions);
  const valid = (s) => typeof s === 'string' && /^[a-zA-Z0-9][\w.-]{0,62}$/.test(s);
  check(
    new Set(hosts.map((h) => h.name)).size === hosts.length &&
      hosts.every(
        (h) =>
          valid(h.name) &&
          Array.isArray(h.profiles) &&
          h.profiles.length &&
          h.profiles.every(valid) &&
          Number.isSafeInteger(h.parallel) &&
          h.parallel > 0 &&
          (!h.area || typeof h.area === 'string') &&
          (h.steal === undefined || typeof h.steal === 'boolean') &&
          Object.keys(h).every((k) => ['area', 'name', 'steal', 'profiles', 'parallel'].includes(k)),
      ),
    'Check host names, profiles and slot limits.',
  );
  const pools = hosts.map((spec) => ({ ...spec, active: 0, served: 0, borrowed: 0 }));
  const queue = [];
  function drain() {
    for (let i = 0; i < queue.length;) {
      const job = queue[i];
      const host = job.eligible
        .filter((h) => h.active < h.parallel)
        .sort(
          (a, b) =>
            Number(job.home(b)) - Number(job.home(a)) ||
            a.active / a.parallel - b.active / b.parallel ||
            a.served - b.served,
        )[0];
      if (!host) {
        i++;
        continue;
      }
      queue.splice(i, 1);
      job.signal.removeEventListener('abort', job.abort);
      host.active++;
      host.served++;
      if (!job.home(host)) host.borrowed++;
      Promise.resolve()
        .then(() => {
          job.signal.throwIfAborted();
          return transport(host.name, job.envelope, job.signal);
        })
        .then(job.resolve, () => job.reject(Error('Worker disconnected. Check usage before retrying.')))
        .finally(() => {
          host.active--;
          drain();
        });
    }
  }
  function send(_, body, signal, p, area = '') {
    signal.throwIfAborted();
    const home = (h) => eligibleHost(h, area);
    const eligible = pools.filter((h) => h.profiles.includes(p.name) && (home(h) || h.steal));
    check(eligible.length, 'No approved worker host for this team.');
    const envelope = { profile: p.name, identity: stamp(p), body: structuredClone(body) };
    check(Buffer.byteLength(JSON.stringify(envelope)) <= limit, 'Host request too large.');
    return new Promise((resolve, reject) => {
      const job = { home, eligible, envelope, signal, resolve, reject };
      job.abort = () => {
        const i = queue.indexOf(job);
        if (i >= 0) queue.splice(i, 1);
        reject(signal.reason);
      };
      queue.push(job);
      signal.addEventListener('abort', job.abort, { once: true });
      drain();
    });
  }
  const providers = Object.fromEntries(hosts.flatMap((h) => h.profiles.map((name) => [name, send])));
  return {
    version: fingerprint(JSON.stringify(hosts)),
    providers,
    hosts: structuredClone(hosts),
    status: () =>
      pools.map(({ name, active, served, borrowed }) => ({ name, active, served, borrowed })),
  };
}
