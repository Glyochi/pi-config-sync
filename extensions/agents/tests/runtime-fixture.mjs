import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { sdk, importTS, packageEntry } from './helpers.mjs';
import { parseSettings } from '../config.ts';
const { createRuntime }=await importTS('../runtime.ts');
const ai=await import(pathToFileURL(packageEntry('@earendil-works/pi-ai')).href);
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
export const assistant=(content,stopReason='stop')=>({role:'assistant',content,api:'openai-completions',provider:'agents-fixture',model:'test',stopReason,timestamp:Date.now(),usage:{input:10,output:2,cacheRead:0,cacheWrite:0,totalTokens:12,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
export async function setup(t, script, writer=false, fixtureOptions={}) {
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
      try {
        await options.onPayload?.({fixture:true});
        const response=await script(context,requests.length,options);
        const partial={...response,stopReason:'pending',content:[]};stream.push({type:'start',partial:structuredClone(partial)});
        for(const [contentIndex,block] of response.content.entries()) {
          partial.content.push(structuredClone(block));
          if(block.type==='text') {
            stream.push({type:'text_start',contentIndex,partial:structuredClone(partial)});
            stream.push({type:'text_delta',contentIndex,delta:block.text,partial:structuredClone(partial)});
            stream.push({type:'text_end',contentIndex,content:block.text,partial:structuredClone(partial)});
          } else if(block.type==='toolCall') {
            stream.push({type:'toolcall_start',contentIndex,partial:structuredClone(partial)});
            stream.push({type:'toolcall_delta',contentIndex,delta:JSON.stringify(block.arguments),partial:structuredClone(partial)});
            // A failed stream intentionally never completes its tool call.
            if(response.stopReason==='toolUse') stream.push({type:'toolcall_end',contentIndex,toolCall:block,partial:structuredClone(partial)});
          }
        }
        stream.push(['error','aborted'].includes(response.stopReason)?{type:'error',reason:response.stopReason,error:response}:{type:'done',reason:response.stopReason,message:response});stream.end();
      }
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
  const runner=createRuntime({agentDir,mainCwd:main,rootSessionFile:root.getSessionFile(),context:()=>ctx,controls:()=>[],policy:(...args)=>policy(...args),paused:()=>false,webTools:()=>[],modelRuntime:async()=>runtime,retryDelayMs:fixtureOptions.production ? undefined : fixtureOptions.delay ?? 1});
  Object.assign(thread,await runner.prepare(thread,[{role:'system',content:'DO_NOT_INHERIT_SYSTEM'},{role:'user',content:'INHERITED_QUESTION',timestamp:1}]));
  const controller=new AbortController();
  const driver=await runner.open(thread,events,controller.signal);
  t.after(()=>driver.dispose());
  return {dir,main,cwd,agentDir,runtime,model,root,ctx,thread,runner,driver,requests,calls,activities,controller,events,setPolicy(p){policy=p;}};
}
