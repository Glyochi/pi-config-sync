import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, flush, reader, writer } from './helpers.mjs';

const DAY=24*60*60*1000;
async function terminal(f,path='old') {
  await f.tree.spawn('/root',reader(path));await flush();await f.finish(`/root/${path}`);
  const thread=f.tree.threads.get(`/root/${path}`);thread.pending=[];thread.outbox=[];return thread;
}
test('cleanup is strictly beyond 24h and preserves artifacts and unexpired records',async()=>{
  const f=fixture({incorporated:()=>true}),thread=await terminal(f),session=thread.sessionFile;
  const now=Date.now();thread.updatedAt=now-DAY;
  assert.equal(f.tree.cleanupExpired(now),0);assert.equal(f.tree.threads.has(thread.path),true);
  assert.equal(f.tree.cleanupExpired(now+1),1);assert.equal(f.tree.threads.has(thread.path),false);
  assert.throws(()=>f.tree.get('/root','old'),/Unknown agent/);
  assert.equal(session,thread.sessionFile);
});
test('missing, throwing, or nested-unread incorporation evidence fails closed',async()=>{
  for(const incorporated of [undefined,()=>false,()=>{throw new Error('unreadable transcript');}]) {
    const f=fixture(incorporated?{incorporated}:{}),thread=await terminal(f);thread.updatedAt=Date.now()-DAY-1;
    assert.equal(f.tree.cleanupExpired(),0);assert.equal(f.tree.threads.has(thread.path),true);
  }
});
test('nonfinite timestamps and nonterminal ancestors protect the whole subtree',async()=>{
  const f=fixture({incorporated:()=>true}),thread=await terminal(f);
  for(const updatedAt of [NaN,Infinity,null,'invalid']) {thread.updatedAt=updatedAt;assert.equal(f.tree.cleanupExpired(),0);}
  const g=fixture({incorporated:()=>true});await g.tree.spawn('/root',reader('parent'));await flush();
  await g.tree.spawn('/root/parent',reader('child'));await flush();await g.finish('/root/parent/child');
  const child=g.tree.threads.get('/root/parent/child');child.pending=[];child.outbox=[];child.updatedAt=Date.now()-DAY-1;
  assert.equal(g.tree.cleanupExpired(),0);assert.equal(g.tree.threads.has(child.path),true);
  await g.tree.suspend();
});
test('executed stopped nested children require their own consumed INPUT evidence',async()=>{
  const f=fixture({incorporated:t=>t.path==='/root/parent'});await f.tree.spawn('/root',reader('parent'));await flush();
  await f.tree.spawn('/root/parent',reader('child'));await flush();await f.tree.stop('/root/parent','child');
  await f.finish('/root/parent');
  for(const t of f.tree.list()){t.pending=[];t.outbox=[];t.updatedAt=Date.now()-DAY-1;}
  assert.equal(f.tree.threads.get('/root/parent/child').state,'stopped');assert.equal(f.tree.threads.get('/root/parent/child').run,1);
  assert.equal(f.tree.cleanupExpired(),0);assert.equal(f.tree.threads.has('/root/parent/child'),true);
  await f.tree.suspend();
});

test('shared workers use main cwd while legacy workers stay paused, non-resumable, and explicitly discardable',async()=>{
  const f=fixture();await f.tree.spawn('/root',writer('shared'));await flush();
  const shared=f.tree.get('/root','shared');assert.equal(shared.cwd,'/main');assert.equal(shared.workspaceKind,'shared');assert.equal(shared.base,null);
  const legacy={...shared,path:'/root/legacy',state:'paused',workspaceKind:undefined,uncertain:true};
  const restored=fixture({},[legacy]),record=restored.tree.get('/root','legacy');
  assert.equal(record.workspaceKind,'legacy-worktree');assert.equal(record.state,'paused');assert.equal(record.uncertain,true);
  await assert.rejects(restored.tree.steer('/root','legacy','resume'),/cannot be resumed/);
  restored.tree.forget('legacy');assert.equal(restored.tree.threads.has('/root/legacy'),false);
  await f.tree.suspend();
});
