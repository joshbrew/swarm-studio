import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Manager } from '../src/index.mjs';

async function fixture(t, rejectPair = false, final = false, ids = ['a','b','c']) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hold-review-')));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = join(dir, 'project'), checks = join(dir, 'policy.json');
  mkdirSync(join(root, 'src'), {recursive: true});
  const tasks = ids.map(id => {
    const file = 'src/' + id + '.js';
    writeFileSync(join(root, file), 'export const n = 1;\n//' + 'x'.repeat(60) + '\n');
    return {id, files:[file], area:'UI', title:'Change '+id, brief:'Change '+id+' to 2'};
  });
  const local = { type:'compatible', model:'local', keyEnv:null, rates:[1,2] };
  writeFileSync(join(root, 'swarm.config.json'), JSON.stringify({
    providers:{default:local, critic:{...local, model:'critic'}}, tasks,
    finalReviewer: final ? 'critic' : undefined,
  }));
  writeFileSync(checks, JSON.stringify({scripts:[{name:'combined',script:'check.mjs'}]}));
  writeFileSync(join(dir,'check.mjs'), `
    import {readFileSync} from 'node:fs';
    const edited = ['a','b','c'].filter(id => readFileSync('src/'+id+'.js','utf8').includes('= 2'));
    if (${rejectPair} && edited.length === 2) process.exit(2);
  `);
  let calls = 0;
  const m = new Manager(root, {checks,worker:async (_,body)=>{
    calls++;
    const name = body.text.format.name;
    const id = /Change ([a-z])/.exec(body.input)?.[1];
    const result = name === 'swarm_search' ? {reads:[]} : name === 'swarm_edits' ?
      {summary:'Edit', checks:[], edits:[{file:'src/'+id+'.js',before:'= 1',after:'= 2'}]} :
      {decision:'approve',summary:'Pass'};
    return {text:JSON.stringify(result),usage:{input_tokens:100,output_tokens:50}};
  }});
  t.after(()=>m.close());
  m.start({ids,trial:false,token:m.plan(ids,false).token});
  await m.finished;
  for (const id of ids) assert.equal(m.task(id).status,'review',m.task(id).note);
  return {m, root, calls:()=>calls};
}

test('hold checks remaining proposals, never applies or spends, reset is isolated', async t=>{
  const {m,root,calls} = await fixture(t);
  const count = calls(), budget = m.budget();
  assert.deepEqual(await m.command('holdAndRecheck',{id:'b'}),{ids:['a','c'],held:'b',spentUSD:0});
  assert.equal(calls(),count);
  assert.deepEqual(m.budget(),budget);
  assert.equal(m.task('b').status,'changes');
  assert.throws(()=>m.command('apply',{id:'b'}));
  m.command('reset',{id:'b',feedback:'Please revise.'});
  assert.equal(m.task('b').status,'queued');
  assert.equal(m.task('a').status,'review');
  assert.deepEqual(m.group(m.task('a')).map(t=>t.id),['a','c']);
  const file = id=>readFileSync(join(root,'src/'+id+'.js'),'utf8');
  assert.match(file('a'),/= 1/);
  m.command('apply',{id:'c'});
  assert.match(file('a'),/= 2/);
  assert.match(file('c'),/= 2/);
  assert.match(file('b'),/= 1/);
});

test('failed subset checks block the entire original batch until rechecked', async t=>{
  const {m} = await fixture(t,true);
  await assert.rejects(m.command('holdAndRecheck',{id:'b'}),/Combined checks failed/);
  assert.equal(m.group(m.task('a')).length,3);
  assert.throws(()=>m.command('apply',{id:'a'}));
  await m.command('revalidate',{id:'c'});
  assert.equal(m.group(m.task('b')).length,3);
  assert.equal(m.task('a').recheckPending,undefined);
});

test('combined model approval cannot be transferred to a subset', async t=>{
  const {m} = await fixture(t,false,true);
  await assert.rejects(m.command('holdAndRecheck',{id:'b'}),/combined model verdict/);
  await assert.rejects(m.command('rebaseGroup',{id:'b'}),/combined model verdict/);
  assert.equal(m.group(m.task('a')).length,3);
});

test('integration verifies more than six files using the original per-task scopes', async t=>{
  const ids = [...'abcdefg'];
  const {m,root} = await fixture(t,false,false,ids);
  assert.throws(()=>m.scope({files:ids.map(id=>'src/'+id+'.js')}), /different source files/);
  const preview = await m.command('integrationPreview',{ids});
  assert.equal(preview.files.length,7);
  await m.command('integrate',preview);
  for(const id of ids) assert.match(readFileSync(join(root,'src/'+id+'.js'),'utf8'),/= 2/);
});

test('group rebase binds its preview to local inputs and leaves the batch for review', async t=>{
  const {m,root,calls} = await fixture(t);
  const file = join(root,'src/a.js'), original = readFileSync(file,'utf8');
  const count = calls(), retry = token => m.command('rebaseGroup',{id:'b',token});
  writeFileSync(file,original.replace('const','let'));
  await assert.rejects(retry(),/near the proposed edit/);
  writeFileSync(file,original);
  await assert.rejects(retry(),/No changed sources/);
  const fresh = original + '// independent change\n';
  writeFileSync(file,fresh);
  const preview = await retry();
  assert.deepEqual(preview.changed,['a']);
  assert.throws(()=>m.command('apply',{id:'b'}));
  writeFileSync(file,fresh+'// another change\n');
  await assert.rejects(retry(preview.token),/Preview the group/);
  const result = await retry((await retry()).token);
  assert.deepEqual(result.ids,['a','b','c']);
  assert.equal(m.task('a').status,'review');
  assert.equal(readFileSync(file,'utf8'),fresh+'// another change\n');
  assert.equal(calls(),count);
  m.command('apply',{id:'b'});
  assert.equal(readFileSync(file,'utf8'),fresh.replace('= 1','= 2')+'// another change\n');
});
