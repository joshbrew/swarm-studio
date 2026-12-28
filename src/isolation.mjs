import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { check } from './guards.mjs';

export function imageId(value) {
  check(
    typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value),
    'Specify the full locally installed Docker image ID.',
  );
  return value;
}
export function optionsForImage(image, name, extra = []) {
  return [
    'run',
    '--rm',
    '--pull=never',
    '--name',
    name,
    '--network=none',
    '--read-only',
    '--user=65534:65534',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--memory=2g',
    '--cpus=2',
    '--pids-limit=128',
    '--tmpfs=/tmp:rw,nosuid,nodev,size=256m',
    ...extra,
    imageId(image),
  ];
}
function mount(path, target, readonly = true) {
  check(!/[,"\r\n]/.test(path), 'Unsupported container mount path.');
  return ['--mount', 'type=bind,source=' + path + ',target=' + target + (readonly ? ',readonly' : '')];
}
export function dockerRun(args, options, input) {
  const runtime = process.env.SWARM_CONTAINER_RUNTIME ?? 'docker';
  check(['docker', 'podman'].includes(runtime), 'Choose docker or podman for container checks.');
  if (runtime === 'podman')
    args = args.map((arg) => (/^sha256:[0-9a-f]{64}$/.test(arg) ? arg.slice(7) : arg));
  const name = args[args.indexOf('--name') + 1];
  return new Promise((resolve, reject) => {
    const child = execFile(runtime, args, { ...options, windowsHide: true }, (err, stdout) => {
      if (err) {
        if (err.killed || options.signal?.aborted)
          execFile(runtime, ['rm', '-f', name], { windowsHide: true, timeout: 10000 }, () => {});
        reject(err);
        return;
      }
      resolve(stdout);
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}
export function runIsolatedCheck(image, cwd, path, out, options, env) {
  const extra = [
    '--entrypoint=node',
    '-w',
    '/work',
    ...mount(cwd, '/work'),
    ...mount(path, '/check.mjs'),
    ...mount(out, '/results', false),
    '-e',
    'SWARM_STAGE=' + env.SWARM_STAGE,
    '-e',
    'CI=1',
  ];
  if (env.SWARM_METRICS) extra.push('-e', 'SWARM_METRICS=/results/metrics.json');
  if (env.SWARM_SCREENSHOT) extra.push('-e', 'SWARM_SCREENSHOT=/results/image.png');
  return dockerRun([...optionsForImage(image, 'studio-check-' + randomUUID(), extra), '/check.mjs'], {
    timeout: options.timeout,
    maxBuffer: options.maxBuffer,
    signal: options.signal,
  });
}
export async function isolatedWorker(_, body, signal, p) {
  const raw = await dockerRun(
    optionsForImage(p.image, 'studio-worker-' + randomUUID(), ['-i']),
    { signal, timeout: 470000, maxBuffer: 4194304 },
    JSON.stringify(body),
  );
  const result = JSON.parse(raw);
  check(typeof result?.text === 'string' && result.usage, 'Invalid response from isolated worker.');
  return { text: result.text, usage: result.usage };
}
export function checkDestination(env, type, url) {
  if (env.SWARM_ALLOWED_ORIGINS === undefined) return;
  const origin =
    type === 'compatible'
      ? new URL(url).origin
      : type === 'openai'
        ? 'https://api.openai.com'
        : 'https://api.anthropic.com';
  const allowed = env.SWARM_ALLOWED_ORIGINS.split(',').map((s) => s.trim());
  check(allowed.includes(origin), 'Provider origin is outside the operator allowlist.');
}
