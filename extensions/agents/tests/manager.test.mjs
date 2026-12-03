import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentTree } from '../manager.ts';
import { fixture, flush, reader, writer, deferred } from './helpers.mjs';

test('three total levels, fresh context cannot bypass depth, and caller identity scopes access', async () => {
  const f=fixture();
  await f.tree.spawn('/root',reader('one')); await flush();
  await f.tree.spawn('/root/one',reader('two','fresh')); await flush();
  await assert.rejects(f.tree.spawn('/root/one/two',reader('three','fresh')),/maximum depth/);
  await assert.rejects(f.tree.spawn('/root',reader('/root/one/injected')),/immediate children/);
  await f.tree.spawn('/root',reader('sibling')); await flush();
  assert.throws(()=>f.tree.get('/root/one','/root/sibling'),/descendants/);
  await assert.rejects(f.tree.steer('/root/one','/root/sibling','hijack'),/descendants/);
  for(const path of ['../escape','/root/%2f','/fresh-root','/root/a//b']) await assert.rejects(f.tree.spawn('/root',reader(path)),/paths/);
  await f.tree.suspend();
});
test('concurrent readers reserve active quota before asynchronous preparation', async () => {
  const held=deferred(); const f=fixture({prepare:async t=>{await held.promise;return {sessionFile:`/s/${t.id}`,leaf:null};}});
  const launches=[1,2,3,4].map(i=>f.tree.spawn('/root',reader(`r${i}`)));
  await assert.rejects(f.tree.spawn('/root',reader('extra')),/Active-agent limit/);
  held.resolve(); await Promise.all(launches); await flush();
  assert.equal(f.tree.list().filter(t=>t.state==='running').length,4);
  await f.tree.suspend();
});
test('one writer includes main; FIFO writers queue while readers continue', async () => {
  const f=fixture();
  assert.equal(f.tree.mainGate('main-edit',true),undefined);
  await f.tree.spawn('/root',writer('w1')); await f.tree.spawn('/root',writer('w2')); await f.tree.spawn('/root',reader('review'));
  await flush(); assert.equal(f.tree.get('/root','w1').state,'queued');
  f.tree.mainDone('main-edit'); await flush();
  assert.equal(f.tree.get('/root','w1').state,'running'); assert.equal(f.tree.get('/root','w2').state,'queued');
  assert.match(f.tree.mainGate('bash',true),/w1/); assert.equal(f.tree.mainGate('read',false),undefined);
  await assert.rejects(f.tree.spawn('/root/w1',writer('nested-writer')),/descendants must be read-only/);
  await f.tree.spawn('/root/w1',reader('nested-review')); await flush();
  await f.finish('/root/w1','patch ready');
  assert.equal(f.tree.get('/root','w2').state,'running');
  assert.equal(f.tree.get('/root','review').state,'running');
  await f.tree.suspend();
});
test('incremental completion emits before unrelated work finishes; steering retains the same thread', async () => {
  const f=fixture(); await f.tree.spawn('/root',reader('a')); await f.tree.spawn('/root',reader('b')); await flush();
  const file=f.tree.get('/root','a').sessionFile;
  await f.finish('/root/a','first answer');
  assert.equal(f.notices.length,1); assert.equal(f.tree.get('/root','b').state,'running');
  await f.tree.steer('/root','a','follow up'); await flush();
  assert.equal(f.tree.get('/root','a').sessionFile,file); assert.equal(f.tree.get('/root','a').run,2);
  await f.tree.steer('/root','a','live direction'); assert.equal(f.drivers.get('/root/a').enqueued.at(-1).text,'live direction');
  await f.tree.suspend();
});
test('waiting coordinator frees its slot and continues incrementally on a child result', async () => {
  const f=fixture(); await f.tree.spawn('/root',reader('plan')); await flush();
  await f.tree.spawn('/root/plan',reader('check')); await flush();
  await f.tree.spawn('/root',reader('unrelated')); await flush();
  f.tree.pause('/root/plan','Waiting for evidence',true);
  f.drivers.get('/root/plan').pending.resolve(); await flush();
  assert.equal(f.tree.get('/root','plan').state,'waiting');
  await f.finish('/root/plan/check','verified');
  assert.equal(f.tree.get('/root','plan').state,'running'); assert.equal(f.tree.get('/root','plan').run,2);
  assert.equal(f.tree.get('/root','unrelated').state,'running');
  await f.tree.suspend();
});
test('launch context metadata preserves snapshot selection and survives steering/resume', async () => {
  const snapshot=[{role:'user',content:'parent snapshot',timestamp:1}], inherited=new Map();
  const f=fixture({snapshot:()=>structuredClone(snapshot),prepare:async(t,context)=>{inherited.set(t.path,structuredClone(context));return {sessionFile:`/sessions/${t.id}.jsonl`,leaf:'initial'};}});
  const defaultFresh=reader('default-fresh');delete defaultFresh.context;
  await f.tree.spawn('/root',defaultFresh);await f.tree.spawn('/root',reader('explicit-fresh','fresh'));
  const assigned='Investigate  the launch mode.\nKeep the second line.';
  const launched=await f.tree.spawn('/root',{...reader('fork','fork'),task:assigned});await flush();
  assert.deepEqual(inherited.get('/root/default-fresh'),[]);assert.deepEqual(inherited.get('/root/explicit-fresh'),[]);
  assert.deepEqual(inherited.get('/root/fork'),snapshot);
  assert.equal(f.tree.get('/root','default-fresh').contextMode,'fresh');assert.equal(f.tree.get('/root','explicit-fresh').contextMode,'fresh');
  assert.equal(launched.contextMode,'fork');assert.equal(launched.task,assigned);
  await f.tree.steer('/root','/root/fork','live steering');
  assert.equal(f.drivers.get('/root/fork').enqueued.at(-1).text,'live steering');
  assert.equal(f.tree.get('/root','fork').contextMode,'fork');assert.equal(f.tree.get('/root','fork').task,assigned);
  const restored=fixture({},f.tree.list());
  await restored.tree.steer('/root','/root/fork','resumed follow-up');await flush();
  assert.equal(restored.tree.get('/root','fork').contextMode,'fork');assert.equal(restored.tree.get('/root','fork').task,assigned);
  await f.tree.suspend();await restored.tree.suspend();
});

test('reload restores interrupted work paused, preserves packets, and never auto-starts', async () => {
  const f=fixture(); await f.tree.spawn('/root',reader('r')); await flush();
  const records=f.tree.list(); records[0].pending.push({id:'pending',kind:'steer',text:'persist me'});
  const restored=fixture({},records); await flush();
  assert.equal(restored.drivers.size,0); assert.equal(restored.tree.get('/root','r').state,'paused');
  await restored.tree.steer('/root','r','resume now'); await flush();
  assert.equal(restored.tree.get('/root','r').pending.length,0);
  await f.tree.suspend(); await restored.tree.suspend();
});
test('stop subtree leaves siblings alive; forgetting preserves data and refuses active threads', async () => {
  const f=fixture(); await f.tree.spawn('/root',reader('p')); await flush(); await f.tree.spawn('/root/p',reader('kid')); await f.tree.spawn('/root',reader('other')); await flush();
  assert.throws(()=>f.tree.forget('p'),/Stop the entire subtree/);
  await f.tree.stop('/root','p'); assert.equal(f.tree.get('/root','p/kid').state,'stopped'); assert.equal(f.tree.get('/root','other').state,'running');
  const notices=f.notices.length; await f.tree.suspend(); assert.equal(f.notices.length,notices,'navigation/shutdown does not wake main');
  f.tree.forget('p'); assert.equal(f.tree.list().length,1);
});
test('uncertain cancellation holds writer ownership until explicit acknowledgment', async () => {
  const f=fixture(); await f.tree.spawn('/root',writer('w')); await flush();
  f.drivers.get('/root/w').events.uncertain(); await f.tree.stop('/root','w');
  assert.match(f.tree.mainGate('write',true),/w/); assert.equal(f.leases.size,1);
  await assert.rejects(f.tree.steer('/root','w','resume'),/Uncertain command/);
  assert.throws(()=>f.tree.forget('w'),/uncertain/);
  f.tree.acknowledgeStop('w'); assert.equal(f.leases.size,0); assert.equal(f.tree.mainGate('write',true),undefined); f.tree.mainDone('write');
});
test('stopping during preparation cannot launch a late child', async () => {
  const held=deferred(), f=fixture({prepare:async t=>{await held.promise;return {sessionFile:`/s/${t.id}`,leaf:null};}});
  const launch=f.tree.spawn('/root',reader('slow'));
  const stopped=f.tree.stop('/root','slow'); held.resolve(); await launch; await stopped; await flush();
  assert.equal(f.drivers.size,0); assert.equal(f.tree.get('/root','slow').state,'stopped');
});
test('retained quota and invalid roles/inputs fail before preparation or model work', async () => {
  const f=fixture(); f.tree.options.settings.maxRetained=1;
  await f.tree.spawn('/root',reader('a')); await flush();
  await assert.rejects(f.tree.spawn('/root',reader('b')),/Retained-agent limit/);
  await f.tree.suspend();
  const g=fixture(); await assert.rejects(g.tree.spawn('/root',{...reader('bad'),role:'unknown'}),/Unknown role/);
  await assert.rejects(g.tree.spawn('/root',{...reader('bad'),cwd:'/other'}),/writer-only/);
});
