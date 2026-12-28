// Filesystem and queue benchmark, with deterministic model replies. Never opens an operator project.
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  realpathSync,
  statSync,
  readdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { Manager } from '../src/index.mjs';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const size = Number(process.argv[2] || 100),
    cycles = Number(process.argv[3] || 2);
  assert.ok(
    Number.isInteger(size) &&
      size >= 2 &&
      size <= 10000 &&
      Number.isInteger(cycles) &&
      cycles > 0 &&
      cycles <= 100,
  );
  console.log(JSON.stringify(await load(size, cycles)));
}
export async function load(size, cycles = 1) {
  const output = [];
  for (let i = 0; i < cycles; i++) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-load-')));
    let m;
    try {
      mkdirSync(join(root, 'src'));
      const start = performance.now();
      const tasks = Array.from({ length: size }, (_, n) => {
        const file = 'src/item' + n + '.js';
        writeFileSync(
          join(root, file),
          'export const name="old";\n' + '// example source line\n'.repeat(48),
        );
        return {
          id: 'item' + n,
          area: 'App/Team' + (n % 8),
          title: 'Update item ' + n,
          brief: 'Update the item label',
          files: [file],
          contextGroup: 'Label conventions',
        };
      });
      const config = {
        tasks,
        providers: { default: { type: 'compatible', model: 'fixture', keyEnv: null, rates: [0, 0] } },
        limits: { parallel: 8 },
      };
      writeFileSync(join(root, 'swarm.config.json'), JSON.stringify(config));
      let calls = 0,
        peak = 0,
        updates = 0,
        bytes = 0,
        refreshMs = 0,
        previous;
      const worker = async (_, b) => {
        if (++calls % 32 === 1) {
          const tick = performance.now();
          const snapshot = m.view({ ...previous, tree: true });
          bytes += Buffer.byteLength(JSON.stringify(snapshot));
          updates++;
          previous = { batch: snapshot.run.batch, revision: snapshot.revision };
          refreshMs += performance.now() - tick;
          peak = Math.max(peak, process.memoryUsage().rss);
        }
        return {
          usage: { input_tokens: 100, output_tokens: 10 },
          text: JSON.stringify(
            b.text.format.name === 'swarm_search'
              ? { reads: [] }
              : {
                  summary: 'Updated item',
                  checks: [],
                  edits: [{ file: JSON.parse(b.input).files[0].file, before: '"old"', after: '"new"' }],
                },
          ),
        };
      };
      m = new Manager(root, { worker, env: {} });
      const indexed = performance.now(),
        preview = m.command('rollingPreview'),
        planned = performance.now();
      assert.equal(preview.count, size);
      m.command('startRolling', { token: preview.token });
      await m.finished;
      const ran = performance.now();
      assert.ok(m.state.tasks.every((t) => t.status === 'review'));
      const view = m.view({ tree: true });
      const fullBytes = Buffer.byteLength(JSON.stringify(view));
      const dir = m.dir;
      m.close();
      m = new Manager(root, { worker, env: {} });
      assert.equal(m.command('completion').inbox.length, size);
      assert.equal(m.budget().held, 0);
      const disk = readdirSync(dir).reduce((n, f) => n + statSync(join(dir, f)).size, 0);
      assert.ok(readFileSync(join(root, tasks[0].files[0]), 'utf8').includes('"old"'));
      output.push({
        size,
        calls,
        createMs: Math.round(indexed - start),
        previewMs: Math.round(planned - indexed),
        runMs: Math.round(ran - planned),
        restartAndReportMs: Math.round(performance.now() - ran),
        updates,
        refreshMs: Math.round(refreshMs),
        updateBytes: bytes,
        fullBytes,
        peakSampledRss: peak,
        disk,
      });
    } finally {
      m?.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  return output;
}
