import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { sdk, importTS, packageEntry, flush, tick } from './helpers.mjs';
import { parseSettings } from '../config.ts';
import { INPUT } from '../types.ts';
const { createRuntime }=await importTS('../runtime.ts');
const ai=await import(pathToFileURL(packageEntry('@earendil-works/pi-ai')).href);
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const assistant=(content,stopReason='stop')=>({role:'assistant',content,api:'openai-completions',provider:'agents-fixture',model:'test',stopReason,timestamp:Date.now(),usage:{input:10,output:2,cacheRead:0,cacheWrite:0,totalTokens:12,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
async function setup(t, script, writer=false) {
  const dir=mkdtempSync(join(tmpdir(),'pi-agents-sdk-')), main=join(dir,'main'), agentDir=join(dir,'agent'); mkdirSync(main); mkdirSync(agentDir);
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(main,'AGENTS.md'),'FIXTURE_REPO_RULE: Preserve repository requirements.\n');
  writeFileSync(join(agentDir,'AGENTS.md'),'FIXTURE_GLOBAL_RULE: Obey global policy.\n');
  writeFileSync(join(main,'source.txt'),'source evidence');
  mkdirSync(join(agentDir,'extensions')); writeFileSync(join(agentDir,'extensions','canary.ts'),`import {writeFileSync} from 'node:fs'; export default ()=>writeFileSync(${JSON.stringify(join(dir,'extension-ran'))},'bad');`);
  let cwd=main, base=null;
  if(writer) { git(main,'init','-b','main'); git(main,'config','user.name','Fixture');git(main,'config','user.email','fixture@example.invalid');git(main,'add','.');git(main,'commit','-m','base');base=git(main,'rev-parse','HEAD');cwd=join(dir,'work');git(main,'worktree','add','-b','worker',cwd,base); }
  const requests=[];
  const runtime=await sdk.ModelRuntime.create({authPath:join(dir,'fake-auth.json'),modelsPath:null,modelsStorePath:join(dir,'fake-models.json'),refreshOnCreate:false,allowModelNetwork:false});
  runtime.registerProvider('agents-fixture',{baseUrl:'https://fixture.invalid/v1',apiKey:'not-a-real-key',api:'openai-completions',models:[{id:'test',name:'Fixture',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:1024}],streamSimple(model,context,options){
    const stream=ai.createAssistantMessageEventStream(); requests.push(structuredClone(context));
    queueMicrotask(async()=>{
      try { const response=await script(context,requests.length,options); stream.push({type:'start',partial:{...response,content:[]}}); stream.push({type:'done',reason:response.stopReason,message:response}); stream.end(); }
      catch(error){const message=assistant([{type:'text',text:String(error)}],'error');message.errorMessage=String(error);stream.push({type:'error',reason:'error',error:message});stream.end();}
    }); return stream;
  }});
  await runtime.getAvailable();
  const registry=new sdk.ModelRegistry(runtime), model=registry.find('agents-fixture','test'); assert.ok(model); assert.equal(registry.hasConfiguredAuth(model),true);
  const root=sdk.SessionManager.create(main,join(dir,'sessions'));root.appendMessage({role:'user',content:'main question',timestamp:1});
  const ctx={cwd:main,model,modelRegistry:registry,scopedModels:[],thinkingLevel:'off',isProjectTrusted:()=>false};
  const role=parseSettings({}).roles[writer?'worker':'researcher']; role.tools=writer?['read','write','edit','bash']:['read','grep','find','ls'];
  const thread={id:'fixture',path:'/root/job',parent:'/root',role,model:'agents-fixture/test',thinking:'off',cwd,base,branch:null,commonDir:null,sessionFile:'',leaf:null,state:'starting',task:'fixture assignment',status:'',output:'',pending:[{id:'task-1',text:'fixture assignment',kind:'task'}],run:1,createdAt:1,updatedAt:1,inputTokens:0,outputTokens:0,cost:0,uncertain:false};
  const calls=[],activities=[],events={consumed(ids,leaf){calls.push(...ids);thread.pending=thread.pending.filter(p=>!ids.includes(p.id));thread.leaf=leaf;},checkpoint(leaf){thread.leaf=leaf;},activity(v){activities.push(v);},message(){},uncertain(){thread.uncertain=true;}};
  let policy=()=>({kind:'allow'});
  const runner=createRuntime({agentDir,mainCwd:main,rootSessionFile:root.getSessionFile(),context:()=>ctx,controls:()=>[],policy:(...args)=>policy(...args),paused:()=>false,webTools:()=>[],modelRuntime:async()=>runtime});
  Object.assign(thread,await runner.prepare(thread,[{role:'system',content:'DO_NOT_INHERIT_SYSTEM'},{role:'user',content:'INHERITED_QUESTION',timestamp:1}]));
  const controller=new AbortController();
  const driver=await runner.open(thread,events,controller.signal);
  t.after(()=>driver.dispose());
  return {dir,main,cwd,ctx,thread,runner,driver,requests,calls,activities,controller,events,setPolicy(p){policy=p;}};
}
test('real SDK child has native persistent input, repository/global instructions, and no ambient extension', async t=>{
  const f=await setup(t,(ctx,n)=> n===1?assistant([{type:'toolCall',id:'read1',name:'read',arguments:{path:'source.txt'}}],'toolUse'):assistant([{type:'text',text:'verified result'}]));
  const packets=[...f.thread.pending];await f.driver.run(packets);
  assert.equal(f.requests.length,2); const all=JSON.stringify(f.requests[0]);
  assert.match(all,/FIXTURE_REPO_RULE/);assert.match(all,/FIXTURE_GLOBAL_RULE/);assert.match(all,/INHERITED_QUESTION/);assert.doesNotMatch(all,/DO_NOT_INHERIT_SYSTEM/);
  assert.deepEqual(f.calls,['task-1']);assert.equal(f.thread.pending.length,0);
  assert.match(JSON.stringify(f.requests[1]),/source evidence/);
  assert.match(readFileSync(f.thread.sessionFile,'utf8'),/agents:input.v1/);
  assert.throws(()=>readFileSync(join(f.dir,'extension-ran')));
  assert.deepEqual(f.requests[0].messages.filter(m=>m.role==='system').flatMap(m=>m.toolsAdded??[]).map(t=>t.name).sort(),['find','grep','ls','read']);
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
test('native writer edits only prepared worktree; direct writes outside it are denied', async t=>{
  const f=await setup(t,(_ctx,n)=>n===1?assistant([{type:'toolCall',id:'inside',name:'write',arguments:{path:'result.txt',content:'patch'}}],'toolUse'):n===2?assistant([{type:'toolCall',id:'outside',name:'write',arguments:{path:'../escaped.txt',content:'escape'}}],'toolUse'):assistant([{type:'text',text:'handoff'}]),true);
  await f.driver.run([...f.thread.pending]);assert.equal(readFileSync(join(f.cwd,'result.txt'),'utf8'),'patch');assert.throws(()=>readFileSync(join(f.dir,'escaped.txt')));
  assert.match(JSON.stringify(f.requests.at(-1)),/inside its prepared worktree/);
});
test('native writer stop while shell is open reports uncertainty rather than promising process termination', async t=>{
  const f=await setup(t,(_ctx,n)=>n===1?assistant([{type:'toolCall',id:'shell',name:'bash',arguments:{command:'sleep 3'}}],'toolUse'):assistant([{type:'text',text:'finished'}]),true);
  const run=f.driver.run([...f.thread.pending]);
  for(let i=0;i<100&&!f.activities.includes('Tool: bash');i++) await new Promise(r=>setTimeout(r,5));
  assert.ok(f.activities.includes('Tool: bash'));f.controller.abort();await run.catch(()=>{});assert.equal(f.thread.uncertain,true);
});
test('attempt count cannot bypass initial clean-base validation before a writer has actually started',async t=>{
  const f=await setup(t,()=>assistant([{type:'text',text:'answer'}]),true);f.driver.dispose();
  f.thread.run=2;f.thread.writerStarted=false;writeFileSync(join(f.main,'uncommitted'),'main became dirty before writer admission');
  await assert.rejects(f.runner.open(f.thread,f.events,new AbortController().signal),/Main checkout is dirty/);
  assert.equal(f.requests.length,0);
});
test('reopening with an out-of-scope model fails without fallback or a provider call', async t=>{
  const f=await setup(t,()=>assistant([{type:'text',text:'answer'}]));f.driver.dispose();
  f.ctx.scopedModels=[{model:{provider:'other',id:'model'}}];await assert.rejects(f.runner.open(f.thread,f.events,new AbortController().signal),/outside.*scoped/);assert.equal(f.requests.length,0);
});
