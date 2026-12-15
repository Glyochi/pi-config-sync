import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sdk } from './helpers.mjs';
import { INPUT } from '../types.ts';
import { setup, assistant } from './runtime-fixture.mjs';
test('real SDK child has native persistent input, repository/global instructions, and no ambient extension', async t=>{
  const f=await setup(t,(ctx,n)=> n===1?assistant([{type:'toolCall',id:'read1',name:'read',arguments:{path:'source.txt'}}],'toolUse'):assistant([{type:'text',text:'verified result'}]));
  const packets=[...f.thread.pending];await f.driver.run(packets);
  assert.equal(f.requests.length,2); const all=JSON.stringify(f.requests[0]);
  assert.match(all,/FIXTURE_REPO_RULE/);assert.match(all,/FIXTURE_GLOBAL_RULE/);assert.match(all,/INHERITED_QUESTION/);assert.doesNotMatch(all,/DO_NOT_INHERIT_SYSTEM/);
  assert.deepEqual(f.calls,['task-1']);assert.equal(f.thread.pending.length,0);
  assert.match(JSON.stringify(f.requests[1]),/source evidence/);
  assert.match(readFileSync(f.thread.sessionFile,'utf8'),/agents:input.v1/);
  assert.ok(f.thread.sessionFile.startsWith(join(f.agentDir,'state','agents','sessions',f.root.getSessionId())));
  assert.equal(f.thread.sessionFile.startsWith(join(f.dir,'sessions')),false);
  assert.throws(()=>readFileSync(join(f.dir,'extension-ran')));
  assert.deepEqual(f.requests[0].messages.filter(m=>m.role==='system').flatMap(m=>m.toolsAdded??[]).map(t=>t.name).sort(),['find','grep','ls','read']);
});
test('managed child uses native compaction defaults independently of the main profile',async t=>{
  const f=await setup(t,()=>assistant([{type:'text',text:'child default compaction'}]));
  assert.equal(JSON.parse(readFileSync(join(f.agentDir,'settings.json'),'utf8')).compaction.enabled,false);
  assert.equal(f.childSettingsManagers.length,1);
  assert.deepEqual(f.childSettingsManagers[0].getCompactionSettings(f.model),{enabled:true,reserveTokens:16384,keepRecentTokens:20000});
});
test('child approval-required calls fail closed before file access; no interactive UI', async t=>{
  const f=await setup(t,(_ctx,n)=>n===1?assistant([{type:'toolCall',id:'private',name:'read',arguments:{path:'source.txt'}}],'toolUse'):assistant([{type:'text',text:'blocked'}]));
  f.setPolicy(()=>({kind:'ask',reason:'fixture approval required'}));await f.driver.run([...f.thread.pending]);
  const result=f.requests[1].messages.findLast(m=>m.role==='toolResult');assert.equal(result.isError,true);assert.match(JSON.stringify(result),/main.*normal gate|main.*normal|main can perform/i);assert.doesNotMatch(JSON.stringify(result),/source evidence/);
});
test('consumed native mailbox IDs are reconciled before reopening; follow-up preserves conversation', async t=>{
  const f=await setup(t,()=>assistant([{type:'text',text:'answer'}]));
  await f.driver.run([...f.thread.pending]);f.driver.dispose();
  f.thread.run=2;f.thread.pending=[{id:'task-1',kind:'task',text:'old already consumed'},{id:'follow-1',kind:'steer',text:'new follow-up'}];
  const next=await f.runner.open(f.thread,f.events,new AbortController().signal);t.after(()=>next.dispose());
  assert.deepEqual(f.thread.pending.map(p=>p.id),['follow-1']);await next.run([...f.thread.pending]);
  const sm=sdk.SessionManager.open(f.thread.sessionFile), inputs=sm.getBranch().filter(e=>e.type==='custom_message'&&e.customType===INPUT);
  assert.equal(inputs.length,2);assert.deepEqual(inputs.map(e=>e.details.ids),[['task-1'],['follow-1']]);assert.match(JSON.stringify(f.requests.at(-1)),/new follow-up/);assert.equal(f.thread.task,'fixture assignment','follow-ups do not replace the original assigned task');
});
test('native writer edits directly in main shared checkout; direct writes outside it are denied', async t=>{
  const f=await setup(t,(_ctx,n)=>n===1?assistant([{type:'toolCall',id:'inside',name:'write',arguments:{path:'result.txt',content:'patch'}}],'toolUse'):n===2?assistant([{type:'toolCall',id:'outside',name:'write',arguments:{path:'../escaped.txt',content:'escape'}}],'toolUse'):assistant([{type:'text',text:'handoff'}]),true);
  await f.driver.run([...f.thread.pending]);assert.equal(readFileSync(join(f.cwd,'result.txt'),'utf8'),'patch');assert.throws(()=>readFileSync(join(f.dir,'escaped.txt')));
  assert.match(JSON.stringify(f.requests.at(-1)),/main's shared working directory/);
});
test('native writer stop while shell is open reports uncertainty rather than promising process termination', async t=>{
  const f=await setup(t,(_ctx,n)=>n===1?assistant([{type:'toolCall',id:'shell',name:'bash',arguments:{command:'sleep 3'}}],'toolUse'):assistant([{type:'text',text:'finished'}]),true);
  const run=f.driver.run([...f.thread.pending]);
  for(let i=0;i<100&&!f.activities.includes('Tool: bash');i++) await new Promise(r=>setTimeout(r,5));
  assert.ok(f.activities.includes('Tool: bash'));f.controller.abort();await run.catch(()=>{});assert.equal(f.thread.uncertain,true);
});
test('legacy worktree workers cannot resume or redirect into the shared checkout',async t=>{
  const f=await setup(t,()=>assistant([{type:'text',text:'answer'}]),true);f.driver.dispose();
  f.thread.run=2;f.thread.workspaceKind='legacy-worktree';f.thread.cwd=join(f.dir,'old-worktree');
  await assert.rejects(f.runner.open(f.thread,f.events,new AbortController().signal),/cannot be resumed/);
  assert.equal(f.requests.length,0);
});
test('reopening with an out-of-scope model fails without fallback or a provider call', async t=>{
  const f=await setup(t,()=>assistant([{type:'text',text:'answer'}]));f.driver.dispose();
  f.ctx.scopedModels=[{model:{provider:'other',id:'model'}}];await assert.rejects(f.runner.open(f.thread,f.events,new AbortController().signal),/outside.*scoped/);assert.equal(f.requests.length,0);
});
