import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, reader, writer, flush } from './helpers.mjs';

test('manual input to a waiting reader resumes when an execution slot becomes available',async()=>{
  const f=fixture();f.tree.options.settings.maxActive=1;
  await f.tree.spawn('/root',reader('coordinator'));await flush();f.tree.pause('/root/coordinator','Waiting',true);f.drivers.get('/root/coordinator').pending.resolve();await flush();
  await f.tree.spawn('/root',reader('busy'));await flush();await f.tree.steer('/root','coordinator','new direction');
  assert.equal(f.tree.get('/root','coordinator').state,'waiting');await f.finish('/root/busy');assert.equal(f.tree.get('/root','coordinator').state,'running');await f.tree.suspend();
});
test('resuming an old writer joins the end of the writer queue',async()=>{
  const f=fixture();await f.tree.spawn('/root',writer('old'));await flush();await f.finish('/root/old');
  await f.tree.spawn('/root',writer('active'));await f.tree.spawn('/root',writer('queued'));await flush();
  await f.tree.steer('/root','old','another pass');await f.finish('/root/active');
  assert.equal(f.tree.get('/root','queued').state,'running');assert.equal(f.tree.get('/root','old').state,'queued');await f.tree.suspend();
});
test('main settlement does not clear an independently running user shell reservation',async()=>{
  const f=fixture();f.tree.mainGate('user:command',true);await f.tree.spawn('/root',writer('w'));await flush();f.tree.mainSettled();await flush();
  assert.equal(f.tree.get('/root','w').state,'queued');f.tree.mainDone('user:command');await flush();assert.equal(f.tree.get('/root','w').state,'running');await f.tree.suspend();
});
test('a crashed active writer restores an uncertain hold, not just a paused label',async()=>{
  const f=fixture();await f.tree.spawn('/root',writer('w'));await flush();const g=fixture({},f.tree.list());
  assert.equal(g.tree.get('/root','w').state,'paused');assert.equal(g.tree.hasUncertain(),true);assert.match(g.tree.mainGate('edit',true),/w/);
  await assert.rejects(g.tree.steer('/root','w','resume'),/Uncertain/);await f.tree.suspend();
});
test('persistence failure suspends new work without recursive abort/checkpoint loops',async()=>{
  let fail=false;const f=fixture({persist:()=>{if(fail)throw new Error('fixture disk failure');}});
  await f.tree.spawn('/root',reader('r'));await flush();fail=true;
  assert.throws(()=>f.tree.update('/root/r','checkpoint'),/disk failure/);await flush();
  await assert.rejects(f.tree.spawn('/root',reader('no-more')),/suspended/);
});
