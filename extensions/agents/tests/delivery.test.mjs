import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, reader, writer, flush } from './helpers.mjs';
import { restoreRegistry, RegistryWriter } from '../store.ts';

test('full coordinator control inbox does not drop descendant results',async()=>{
  const f=fixture();await f.tree.spawn('/root',reader('parent'));await flush();await f.tree.spawn('/root/parent',reader('kid'));await flush();
  const parent=f.tree.threads.get('/root/parent');
  parent.pending=Array.from({length:16},(_,i)=>({id:`control-${i}`,kind:'steer',text:`instruction ${i}`}));
  await f.finish('/root/parent/kid','important result');
  assert.ok(f.drivers.get('/root/parent').enqueued.some(p=>p.kind==='result'&&p.text.includes('important result')));
  assert.equal(f.tree.get('/root','parent/kid').outbox.length,0);
  assert.equal(parent.pending.length,0);await f.tree.suspend();
});
test('notification failure retains a durable outbox and never skips next-writer admission',async()=>{
  let fail=true;const delivered=[];
  const f=fixture({notice:notice=>{if(fail)throw new Error('fixture delivery unavailable');delivered.push(notice);}});
  await f.tree.spawn('/root',writer('first'));await f.tree.spawn('/root',writer('next'));await flush();
  await f.finish('/root/first','handoff');
  assert.equal(f.tree.get('/root','first').outbox.length,1);
  assert.equal(f.tree.get('/root','next').state,'running');
  const durable=f.writes.at(-1).find(t=>t.path==='/root/first');assert.match(durable.outbox[0].notice.content,/handoff/);
  fail=false;f.tree.retryNotifications();assert.equal(f.tree.get('/root','first').outbox.length,0);assert.equal(delivered.length,1);
  await f.tree.suspend();
});
test('nested result outbox moves to recipient inbox in one branch-local registry delta',async()=>{
  const entries=[],registry=new RegistryWriter('owner',(customType,data)=>entries.push({type:'custom',customType,data:structuredClone(data)}));
  const f=fixture({persist:records=>registry.write(records)});
  await f.tree.spawn('/root',reader('parent'));await flush();await f.tree.spawn('/root/parent',reader('kid'));await flush();
  f.tree.pause('/root/parent','Explicit manual pause',false);f.drivers.get('/root/parent').pending.resolve();await flush();
  await f.finish('/root/parent/kid','durable nested result');
  const restored=restoreRegistry(entries,'owner'), parent=restored.find(t=>t.path==='/root/parent'),kid=restored.find(t=>t.path.endsWith('/kid'));
  assert.equal(kid.outbox.length,0);assert.ok(parent.pending.some(p=>p.kind==='result'&&p.text.includes('durable nested result')));
  assert.equal(f.tree.get('/root','parent').state,'paused','results do not silently resume manual-paused parents');
  await f.tree.suspend();
});
test('full mailbox after restart can explicitly resume accepted input without adding a seventeenth control',async()=>{
  const original=fixture();await original.tree.spawn('/root',reader('r'));await flush();
  const records=original.tree.list();records[0].pending=Array.from({length:16},(_,i)=>({id:`pending-${i}`,kind:'steer',text:`direction ${i}`}));
  const f=fixture({},records);await assert.rejects(f.tree.steer('/root','r','one more'),/mailbox is full/);
  await f.tree.steer('/root','r');await flush();assert.equal(f.tree.get('/root','r').pending.length,0);assert.equal(f.tree.get('/root','r').state,'running');
  await f.tree.suspend();await original.tree.suspend();
});
test('failed startup attempts never mark a writer admitted or switch subsequent attempts to resume validation',async()=>{
  const seen=[];const f=fixture({open:async thread=>{seen.push({run:thread.run,started:thread.writerStarted});throw new Error('Main checkout is dirty');}});
  await f.tree.spawn('/root',writer('w'));await flush();assert.equal(f.tree.get('/root','w').state,'failed');assert.equal(f.tree.get('/root','w').writerStarted,false);
  await f.tree.steer('/root','w','try after inspecting the base');await flush();assert.deepEqual(seen,[{run:1,started:false},{run:2,started:false}]);assert.equal(f.tree.get('/root','w').state,'failed');
});
