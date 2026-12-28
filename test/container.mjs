// Explicit opt-in with locally installed images. No mounts for worker requests.
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  realpathSync,
  mkdirSync,
  rmSync,
  chmodSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runIsolatedCheck, isolatedWorker, imageId } from '../src/isolation.mjs';
const image = imageId(process.argv[2]);
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'studio-container-')));
try {
  const work = join(dir, 'work'),
    out = join(dir, 'out'),
    script = join(dir, 'check.mjs');
  mkdirSync(work);
  mkdirSync(out);
  chmodSync(out, 0o777);
  writeFileSync(join(work, 'task.txt'), 'sample');
  writeFileSync(
    script,
    `import {readFileSync,writeFileSync} from 'node:fs';
 import assert from 'node:assert/strict';
 import {networkInterfaces} from 'node:os';
 assert.equal(process.getuid(),65534);
 assert.ok(Object.keys(networkInterfaces()).every(k=>k==='lo'));
 assert.equal(process.env.STUDIO_TEST_SENTINEL,undefined);
 assert.equal(readFileSync('task.txt','utf8'),'sample');
 assert.throws(()=>writeFileSync('task.txt','modified'));
 writeFileSync(process.env.SWARM_METRICS,'{"ok":1}');`,
  );
  process.env.STUDIO_TEST_SENTINEL = 'private';
  await runIsolatedCheck(
    image,
    work,
    script,
    out,
    { timeout: 30000, maxBuffer: 65536 },
    { SWARM_STAGE: 'after', SWARM_METRICS: 'yes' },
  );
  assert.equal(readFileSync(join(work, 'task.txt'), 'utf8'), 'sample');
  assert.equal(readFileSync(join(out, 'metrics.json'), 'utf8'), '{"ok":1}');
  console.log('Container user, environment, network, read-only workspace and metrics passed.');
  if (process.argv[3]) {
    const result = await isolatedWorker('', { input: 'sample' }, AbortSignal.timeout(30000), {
      image: imageId(process.argv[3]),
    });
    assert.equal(result.text, 'sample');
    assert.equal(result.usage.input_tokens, 1);
    console.log('Isolated worker passed.');
  }
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
