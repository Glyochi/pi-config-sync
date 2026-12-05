import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentTree } from '../manager.ts';
import { parseSettings } from '../config.ts';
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
test('agent_release checks capacity, persists removal, preserves delivered survivor packets and starts fresh identity at reused path', async () => {
  const f=fixture({settings:parseSettings({maxActive:1,maxRetained:32})});
  for(let i=0;i<32;i++) { await f.tree.spawn('/root',reader(`full-${i}`)); await flush(); await f.finish(`/root/full-${i}`); }
  await assert.rejects(f.tree.spawn('/root',reader('overflow')),/Retained-agent limit/);
  const survivor=f.tree.threads.get('/root/full-1'); survivor.pending.push({id:'already-delivered',kind:'result',text:'preserve'});
  const old=f.tree.threads.get('/root/full-0'), oldId=old.id, oldSession=old.sessionFile;
  const result=f.tree.release('/root','full-0');
  const persisted=f.writes.at(-1); assert.ok(!persisted.some(t=>t.id===oldId));
  assert.deepEqual(persisted.find(t=>t.path==='/root/full-1').pending,[{id:'already-delivered',kind:'result',text:'preserve'}]);
  const restored=new AgentTree({...f.tree.options,persist(){}},persisted);
  assert.deepEqual(restored.get('/root','full-1').pending,[{id:'already-delivered',kind:'result',text:'preserve'}]);
  assert.ok(!restored.list().some(t=>t.id===oldId));
  await f.tree.spawn('/root',reader('full-0')); await flush();
  assert.notEqual(f.tree.get('/root','full-0').id,oldId); assert.notEqual(f.tree.get('/root','full-0').sessionFile,oldSession);
  assert.equal(result.released[0].artifact.sessionFile,oldSession);
  await f.tree.suspend();
});
test('working coordinator can release only a settled descendant, not self, ancestor, or sibling', async () => {
  const f=fixture(); await f.tree.spawn('/root',reader('p')); await f.tree.spawn('/root',reader('sibling')); await flush();
  await f.tree.spawn('/root/p',reader('child')); await flush(); await f.finish('/root/p/child');
  f.tree.threads.get('/root/p').pending=[];
  assert.throws(()=>f.tree.release('/root/p','/root/p'),/descendants/);
  assert.throws(()=>f.tree.release('/root/p','/root'),/descendants/);
  assert.throws(()=>f.tree.release('/root/p','/root/sibling'),/descendants/);
  assert.equal(f.tree.release('/root/p','child').released.length,1);
  await f.tree.suspend();
});
test('successful subtree release removes every terminal descendant but preserves sibling conversations', async () => {
  const f=fixture(); await f.tree.spawn('/root',reader('parent')); await f.tree.spawn('/root',reader('sibling')); await flush();
  await f.tree.spawn('/root/parent',reader('child')); await flush();
  for(const path of ['/root/parent/child','/root/parent']) await f.finish(path);
  const ids=['/root/parent','/root/parent/child'].map(path=>f.tree.threads.get(path).id);
  f.tree.threads.get('/root/parent').pending=[];
  const result=f.tree.release('/root','parent');
  assert.deepEqual(new Set(result.released.map(item=>item.id)),new Set(ids));
  assert.equal(f.tree.threads.has('/root/sibling'),true);
  assert.ok(ids.every(id=>!f.writes.at(-1).some(thread=>thread.id===id)));
  await f.tree.suspend();
});
test('agent_release frees retained capacity only for terminal, packet-free scoped subtrees and preserves artifact references', async () => {
  const f=fixture({settings:parseSettings({maxActive:1,maxRetained:2})});
  await f.tree.spawn('/root',reader('target')); await flush(); await f.finish('/root/target');
  const before=f.tree.get('/root','target');
  const result=f.tree.release('/root','target');
  assert.equal(result.capacity,2);
  assert.deepEqual(result.released[0],{path:'/root/target',id:before.id,artifact:{path:'/root/target',sessionFile:before.sessionFile,cwd:before.cwd}});
  await f.tree.spawn('/root',reader('target')); await flush();
  assert.notEqual(f.tree.get('/root','target').id,before.id);
  await f.tree.suspend();
});
test('agent_release permits more than 32 cumulative launches with distinct released paths', async () => {
  const f=fixture(); const ids=new Set();
  for(let i=0;i<40;i++) { const path=`cycle-${i}`; await f.tree.spawn('/root',reader(path)); await flush(); await f.finish(`/root/${path}`); const id=f.tree.get('/root',path).id; assert.ok(!ids.has(id)); ids.add(id); f.tree.release('/root',path); }
  assert.equal(f.tree.list().length,0); assert.equal(ids.size,40);
});
test('agent_release rejects paused/unknown states, packet/outbox, live/preparing, scope, and persistence failure atomically', async () => {
  const f=fixture(); await f.tree.spawn('/root',reader('p')); await flush();
  await f.tree.spawn('/root/p',reader('child')); await flush();
  await f.finish('/root/p/child'); await f.finish('/root/p');
  const parent=f.tree.threads.get('/root/p'), child=f.tree.threads.get('/root/p/child');
  assert.throws(()=>f.tree.release('/root/p','/root/p/child'),/descendants/);
  const beforePaths=f.tree.list().map(t=>t.path);
  parent.state='paused'; assert.throws(()=>f.tree.release('/root','p'),/settled/); assert.deepEqual(f.tree.list().map(t=>t.path),beforePaths); parent.state='completed';
  for(const kind of ['task','steer','result']) { parent.pending.push({id:`pending-${kind}`,kind,text:'pending'}); assert.throws(()=>f.tree.release('/root','p'),/settled/); parent.pending=[]; }
  parent.outbox.push({to:'/root',notice:{id:'x',path:parent.path,state:'completed',content:'x'}}); assert.throws(()=>f.tree.release('/root','p'),/settled/); parent.outbox=[];
  f.tree.live.set(parent.path,{}); assert.throws(()=>f.tree.release('/root','p'),/settled/); f.tree.live.delete(parent.path);
  f.tree.preparing.set(parent.path,Promise.resolve({})); assert.throws(()=>f.tree.release('/root','p'),/settled/); f.tree.preparing.delete(parent.path);
  child.state='mystery'; assert.throws(()=>f.tree.release('/root','p'),/settled/); child.state='completed';
  child.uncertain=true; assert.throws(()=>f.tree.release('/root','p'),/settled/); child.uncertain=false;
  f.tree.options.persist=()=>{throw new Error('disk full')}; assert.throws(()=>f.tree.release('/root','p'),/disk full/);
  assert.equal(f.tree.suspended,true); assert.equal(f.tree.threads.has('/root/p'),false);
  const persisted=f.writes.at(-1); assert.ok(persisted.some(thread=>thread.path==='/root/p'));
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
