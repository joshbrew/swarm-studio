import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { continuousCLI, seriesCLI } from '../src/automation.mjs';

function fixture(t, count) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'continuous-guards-')));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = join(dir, 'app');
  mkdirSync(join(root, 'src'), { recursive: true });
  const local = { type: 'compatible', model: 'local', rates: [1, 2], keyEnv: null };
  const tasks = Array.from({ length: count }, (_, i) => {
    const file = 'src/item' + i + '.js';
    writeFileSync(join(root, file), 'export const heading = "old";\n');
    return { id: 't' + i, title: 'Update heading', area: 'UI', brief: 'Change heading', files: [file] };
  });
  const configure = (cap) => writeFileSync(join(root, 'swarm.config.json'), JSON.stringify({
    providers: { default: local, critic: { ...local, model: 'critic' } },
    finalReviewer: 'critic',
    limits: { cap },
    tasks,
  }));
  configure(8);
  return { dir, root, configure };
}

function mock(onReview) {
  const response = data => ({ text: JSON.stringify(data), usage: { input_tokens: 100, output_tokens: 50 } });
  return async (_, body) => {
    const name = body.text.format.name;
    if (name === 'swarm_search') return response({ reads: [] });
    if (name === 'swarm_edits') return response({
      summary: 'Update heading', checks: [],
      edits: [{ file: JSON.parse(body.input).files[0].file, before: '"old"', after: '"new"' }],
    });
    assert.equal(name, 'swarm_integration');
    return response({ decision: onReview(), summary: 'Mock combined review' });
  };
}

test('a series binds all batches and their total, never applies or repeats work', async t=>{
  const {root,configure} = fixture(t,3);
  let calls = 0;
  const options = {worker:mock(()=>{ calls++; return 'approve'; })};
  const full = await seriesCLI(root,options,'8');
  const one = await seriesCLI(root,options,'8');
  assert.equal(full.token,one.token);
  const cap = full.batches[0].assignments[0].reserveUSD + full.batches[0].combinedReviewUSD;
  configure(cap);
  const plan = await seriesCLI(root,options,'8');
  assert.equal(plan.batches.length,3);
  assert.equal(calls,0);
  const run = await seriesCLI(root,{...options,confirmUSD:plan.confirmUSD},'8',plan.token);
  assert.equal(run.reason,'series complete');
  assert.equal(run.applied,false);
  assert.equal(calls,3);
  assert.deepEqual(run.batches.map(b=>b.ids),[['t0'],['t1'],['t2']]);
});

test('a series rejects stale files and incorrect confirmation before any paid call', async t=>{
  for (const stale of [true,false]) {
    const {root} = fixture(t,2);
    let calls = 0;
    const options = {worker:async()=>{calls++;throw Error('unexpected work');}};
    const plan = await seriesCLI(root,options,'8');
    if (stale) writeFileSync(join(root,'src/item1.js'),'// changed');
    await assert.rejects(seriesCLI(root,{...options,confirmUSD:stale?plan.confirmUSD:'0'},'8',plan.token),
      /Preview the exact series/);
    assert.equal(calls,0);
  }
});

test('continuous stops before the next group after a failed combined review', async t => {
  const { root } = fixture(t, 5);
  let reviews = 0;
  const worker = mock(() => { reviews++; return 'changes'; });
  const preview = await continuousCLI(root, { worker }, '8', true);
  assert.equal(preview.groups, 2);
  const result = await continuousCLI(root, { worker }, '8');
  assert.equal(result.reason, 'review required');
  assert.equal(reviews, 1);
  assert.deepEqual(result.batches[0].counts, { changes: 4, queued: 1 });
  assert.equal(result.budget.held, 0);
});

test('continuous pins the trusted check across automatic refills', async t => {
  const { root, dir, configure } = fixture(t, 2);
  const checks = join(dir, 'policy.json'), helper = join(dir, 'check.mjs');
  writeFileSync(checks, JSON.stringify({ scripts: [{ name: 'Check', script: 'check.mjs' }] }));
  writeFileSync(helper, '// original\n');
  const worker = mock(() => { writeFileSync(helper, '// changed\n'); return 'approve'; });
  const options = { worker, checks };
  const preview = await continuousCLI(root, options, '8', true);
  configure(preview.assignments[0].reserveUSD + preview.combinedReviewUSD);
  assert.equal((await continuousCLI(root, options, '8', true)).count, 1);
  const result = await continuousCLI(root, options, '8');
  assert.equal(result.reason, 'checks changed');
  assert.equal(result.batches.length, 1);
  assert.deepEqual(result.batches[0].counts, { review: 1 });
  assert.equal(result.budget.held, 0);
});
