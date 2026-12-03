import assert from 'node:assert/strict';
import test from 'node:test';
import { AgentTree } from '../manager.ts';
import { parseSettings } from '../config.ts';
import { acquireLease } from '../workspace.ts';
import { INPUT } from '../types.ts';
import { sdk, flush } from './helpers.mjs';
import { setup, assistant } from './runtime-fixture.mjs';
const failure=()=>({...assistant([{type:'text',text:'partial attempt'}],'error'),errorMessage:'503 service unavailable'});
const success=()=>assistant([{type:'text',text:'handoff'}]);
async function until(predicate) { for(let i=0;i<400;i++){if(predicate())return;await new Promise(r=>setTimeout(r,3));}throw new Error('Fixture condition timed out'); }
async function managed(t,script,writer=false,delay=10) {
  const f=await setup(t,script,writer,{delay});f.driver.dispose();
  const notices=[],consumed=[],activity=[];let runs=0,leases=0,releases=0,onActivity=()=>{},durable=[];
  const options={settings:parseSettings({}),rootCwd:f.main,persist(records){durable=structuredClone(records);},notice:n=>notices.push(n),resolve:()=>({model:'agents-fixture/test',thinking:'off'}),snapshot:()=>[],prepare:f.runner.prepare,
    async open(thread,events,signal) {
      const d=await f.runner.open(thread,{...events,consumed(ids,leaf){consumed.push(...ids);events.consumed(ids,leaf);},activity(s){activity.push(s);events.activity(s);onActivity(s);}},signal);
      return {...d,async run(packets){runs++;return d.run(packets);}};
    },
    writerLease(thread){leases++;const release=acquireLease(f.agentDir,`worktree:${thread.cwd}`);return ()=>{releases++;release();};},
  };
  const tree=new AgentTree(options);t.after(()=>tree.suspend());
  const launch=path=>tree.spawn('/root',{path,role:writer?'worker':'reviewer',task:'one original assignment',context:'fresh',...(writer?{cwd:f.cwd,base:f.thread.base}:{})});
  return {...f,tree,options,notices,consumed,activity,launch,durable:()=>structuredClone(durable),onActivity(callback){onActivity=callback;},counts:()=>({runs,leases,releases})};
}

test('real native retry holds active writer/lease, queues competing writer, blocks main; then safely releases once with one notice',async t=>{
  let n=0,release;const gate=new Promise(resolve=>release=resolve);
  const f=await managed(t,async(_ctx,_n,options)=>{if(++n===1)return failure();await Promise.race([gate,new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}))]);return success();},true,80);
  await f.launch('writer');await until(()=>f.activity.some(s=>s.startsWith('Retry 1/3')));
  assert.equal(f.tree.get('/root','writer').state,'running');assert.deepEqual(f.counts(),{runs:1,leases:1,releases:0});
  assert.match(f.tree.mainGate('main-write',true),/Writer ownership/);
  assert.throws(()=>acquireLease(f.agentDir,`worktree:${f.cwd}`),/already owned/);
  await f.launch('queued');assert.equal(f.tree.get('/root','queued').state,'queued');await f.tree.stop('/root','queued');release();
  await until(()=>f.tree.get('/root','writer').state==='completed');
  assert.equal(f.requests.length,2);assert.deepEqual(f.counts(),{runs:1,leases:1,releases:1});
  assert.equal(f.notices.filter(n=>n.path==='/root/writer').length,1);assert.equal(f.consumed.length,1);
  assert.equal(f.tree.mainGate('main-after',true),undefined);f.tree.mainDone('main-after');acquireLease(f.agentDir,`worktree:${f.cwd}`)();
  const thread=f.tree.get('/root','writer');assert.equal(thread.inputTokens,20);assert.equal(thread.outputTokens,4);
});

test('real SDK exhaustion is failed once, no task replay/auto restart; only explicit new steering resumes',async t=>{
  let recover=false;const f=await managed(t,()=>recover?success():failure());await f.launch('failed');
  await until(()=>f.tree.get('/root','failed').state==='failed');
  assert.equal(f.requests.length,4);assert.deepEqual(f.counts(),{runs:1,leases:0,releases:0});assert.equal(f.notices.length,1);assert.equal(f.notices[0].state,'failed');assert.equal(f.consumed.length,1);
  await flush();assert.equal(f.requests.length,4);
  const restored=new AgentTree(f.options,f.tree.list());await flush();assert.equal(f.requests.length,4);assert.equal(restored.get('/root','failed').state,'failed');await restored.suspend();
  recover=true;await f.tree.steer('/root','failed','Inspect the failure and try this follow-up');await until(()=>f.tree.get('/root','failed').state==='completed');
  assert.equal(f.requests.length,5);assert.equal(f.counts().runs,2);assert.equal(f.consumed.length,2);assert.equal(new Set(f.consumed).size,2);assert.equal(f.notices.length,2);
});

test('steering and descendant result accepted during native backoff are each consumed once, final worker notification once',async t=>{
  const calls=new Map();const f=await managed(t,(ctx)=>{
    const path=/You are (\/root\/[a-z0-9/-]+)/.exec(JSON.stringify(ctx.messages.filter(m=>m.role==='system')))?.[1];
    const n=(calls.get(path)??0)+1;calls.set(path,n);
    return path==='/root/worker'&&n===1?failure():success();
  },true,80);
  await f.launch('worker');await until(()=>f.activity.some(s=>s.startsWith('Retry 1/3')));
  await f.tree.steer('/root','worker','RETRY_STEERING_ONCE');
  await f.tree.spawn('/root/worker',{path:'review',role:'reviewer',task:'Return RETRY_RESULT_ONCE',context:'fresh'});
  await until(()=>f.tree.get('/root','worker/review').state==='completed');
  await until(()=>f.tree.get('/root','worker').state==='completed');
  const thread=f.tree.get('/root','worker');assert.equal(thread.pending.length,0);
  const entries=sdk.SessionManager.open(thread.sessionFile).getBranch().filter(e=>e.type==='custom_message'&&e.customType===INPUT);
  const ids=entries.flatMap(e=>e.details.ids);assert.equal(ids.length,3);assert.equal(new Set(ids).size,3);
  assert.equal(f.notices.filter(n=>n.path==='/root/worker').length,1);
  assert.match(JSON.stringify(f.requests),/RETRY_STEERING_ONCE/);
  assert.match(JSON.stringify(f.requests),/Agent \/root\/worker\/review/);
});

test('stop during native writer backoff releases safe lease, interrupted retry checkpoint restores paused/uncertain without requests',async t=>{
  const f=await managed(t,()=>failure(),true,1000);await f.launch('writer');await until(()=>f.activity.some(s=>s.startsWith('Retry 1/3')));
  const checkpoint=f.tree.list();const restored=new AgentTree(f.options,checkpoint);await flush();
  assert.equal(restored.get('/root','writer').state,'paused');assert.equal(restored.get('/root','writer').uncertain,true);assert.equal(f.requests.length,1);
  assert.match(restored.mainGate('blocked',true),/Writer ownership/);await restored.suspend();
  await f.tree.stop('/root','writer');assert.equal(f.requests.length,1);assert.equal(f.tree.get('/root','writer').state,'stopped');assert.deepEqual(f.counts(),{runs:1,leases:1,releases:1});assert.equal(f.notices.length,1);
  acquireLease(f.agentDir,`worktree:${f.cwd}`)();
});

test('uncertain shell stop during a retried writer keeps the real lease and requires manual inspection',async t=>{
  const f=await managed(t,(_ctx,n)=>n===1?failure():assistant([{type:'toolCall',id:'shell-after-retry',name:'bash',arguments:{command:'sleep 3'}}],'toolUse'),true);
  await f.launch('writer');await until(()=>f.activity.includes('Tool: bash'));await f.tree.stop('/root','writer');
  assert.equal(f.requests.length,2);assert.equal(f.tree.get('/root','writer').uncertain,true);assert.deepEqual(f.counts(),{runs:1,leases:1,releases:0});
  assert.throws(()=>acquireLease(f.agentDir,`worktree:${f.cwd}`),/already owned/);assert.match(f.tree.mainGate('blocked',true),/Writer ownership/);
  await assert.rejects(f.tree.steer('/root','writer','do not auto acknowledge'),/inspect processes/);assert.equal(f.notices.length,1);
});

for(const kind of ['permanent','exhausted']) test(`terminal ${kind} final active request retains steering and descendant result for explicit resume, without queue-driven replay`,async t=>{
  const finalAttempt=kind==='permanent'?1:4;
  let attempts=0,release,finalActive=false,recover=false;
  const gate=new Promise(resolve=>release=resolve);
  const f=await managed(t,async(ctx,_n,options)=>{
    const path=/You are (\/root\/[a-z0-9/-]+)/.exec(JSON.stringify(ctx.messages.filter(m=>m.role==='system')))?.[1];
    if(path!=='/root/worker') return success();
    attempts++;
    if(recover||attempts>finalAttempt) return success();
    if(attempts===finalAttempt) {
      finalActive=true;
      await Promise.race([gate,new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}))]);
    }
    return kind==='permanent'?{...failure(),errorMessage:'Provider returned error: 401 Unauthorized'}:failure();
  },true);
  await f.launch('worker');await until(()=>finalActive);
  await f.tree.steer('/root','worker',`FINAL_${kind}_STEERING`);
  await f.tree.spawn('/root/worker',{path:'review',role:'reviewer',task:`FINAL_${kind}_RESULT`,context:'fresh'});
  await until(()=>f.tree.get('/root','worker/review').state==='completed');await flush();
  const pending=f.tree.get('/root','worker').pending;
  assert.deepEqual(pending.map(p=>p.kind).sort(),['result','steer']);
  const ids=pending.map(p=>p.id).sort();
  assert.equal(attempts,finalAttempt);assert.deepEqual(f.counts(),{runs:2,leases:1,releases:0});
  assert.match(f.tree.mainGate('held-during-final',true),/Writer ownership/);
  let lateSteering;
  if(kind==='exhausted') f.onActivity(status=>{
    // Native auto_retry_end is emitted after agent_end but before queued-message
    // fallback, while the managed run still accepts external input.
    if(status.startsWith('Retry stopped:')) lateSteering=f.tree.steer('/root','worker','LATE_TERMINAL_STEERING');
  });
  release();await until(()=>['failed','completed'].includes(f.tree.get('/root','worker').state));
  if(kind==='exhausted') {
    assert.ok(lateSteering,'exercise enqueue after terminal latch, before post-run fallback');await lateSteering;
    ids.push(f.tree.get('/root','worker').pending.find(p=>p.text==='LATE_TERMINAL_STEERING').id);ids.sort();
  }
  assert.equal(f.tree.get('/root','worker').state,'failed');assert.equal(attempts,finalAttempt);
  assert.deepEqual(f.tree.get('/root','worker').pending.map(p=>p.id).sort(),ids);
  assert.deepEqual(f.durable().find(thread=>thread.path==='/root/worker').pending.map(p=>p.id).sort(),ids);
  assert.equal(f.notices.filter(n=>n.path==='/root/worker').length,1);
  assert.deepEqual(f.counts(),{runs:2,leases:1,releases:1});
  assert.equal(f.tree.mainGate('safe-after-failure',true),undefined);f.tree.mainDone('safe-after-failure');
  acquireLease(f.agentDir,`worktree:${f.cwd}`)();
  const file=f.tree.get('/root','worker').sessionFile;
  const nativeIds=()=>sdk.SessionManager.open(file).getBranch().filter(e=>e.type==='custom_message'&&e.customType===INPUT).flatMap(e=>e.details.ids);
  const last=sdk.SessionManager.open(file).buildSessionContext().messages.findLast(m=>m.role==='assistant');
  assert.equal(last.stopReason,'error');
  if(kind==='permanent') assert.equal(last.content.at(-1).text,'Original provider diagnostic (verbatim):\nProvider returned error: 401 Unauthorized');
  else assert.equal(last.errorMessage,'503 service unavailable');
  assert.ok(ids.every(id=>!nativeIds().includes(id)),'cleared native queues do not mark durable packets consumed');
  await flush();assert.equal(attempts,finalAttempt);
  recover=true;await f.tree.steer('/root','worker');await until(()=>f.tree.get('/root','worker').state==='completed');
  assert.equal(attempts,finalAttempt+1);assert.equal(f.tree.get('/root','worker').pending.length,0);
  for(const id of ids) {
    assert.equal(nativeIds().filter(value=>value===id).length,1);
    assert.equal(f.consumed.filter(value=>value===id).length,1);
  }
  assert.equal(new Set(nativeIds()).size,nativeIds().length);
  assert.equal(f.notices.filter(n=>n.path==='/root/worker').length,2);
  assert.deepEqual(f.counts(),{runs:3,leases:2,releases:2});
});

test('intermediate retryable active-request error preserves queued steering and descendant result for successful recovery',async t=>{
  let attempts=0,active=false,release;const gate=new Promise(resolve=>release=resolve);
  const f=await managed(t,async(ctx,_n,options)=>{
    const path=/You are (\/root\/[a-z0-9/-]+)/.exec(JSON.stringify(ctx.messages.filter(m=>m.role==='system')))?.[1];
    if(path!=='/root/worker') return success();
    if(++attempts===1) {
      active=true;await Promise.race([gate,new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}))]);return failure();
    }
    return success();
  },true);
  await f.launch('worker');await until(()=>active);
  await f.tree.steer('/root','worker','INTERMEDIATE_STEERING');
  await f.tree.spawn('/root/worker',{path:'review',role:'reviewer',task:'INTERMEDIATE_RESULT',context:'fresh'});
  await until(()=>f.tree.get('/root','worker/review').state==='completed');await flush();
  const ids=f.tree.get('/root','worker').pending.map(p=>p.id);assert.equal(ids.length,2);release();
  await until(()=>f.tree.get('/root','worker').state==='completed');
  assert.equal(attempts,3,'native retry plus successful follow-up, no cleared queues or manual second run');
  assert.equal(f.tree.get('/root','worker').pending.length,0);assert.ok(f.activity.includes('Retry recovered'));
  const file=f.tree.get('/root','worker').sessionFile;
  const nativeIds=sdk.SessionManager.open(file).getBranch().filter(e=>e.type==='custom_message'&&e.customType===INPUT).flatMap(e=>e.details.ids);
  for(const id of ids) { assert.equal(nativeIds.filter(value=>value===id).length,1);assert.equal(f.consumed.filter(value=>value===id).length,1); }
  assert.equal(f.notices.filter(n=>n.path==='/root/worker').length,1);assert.deepEqual(f.counts(),{runs:2,leases:1,releases:1});
});
