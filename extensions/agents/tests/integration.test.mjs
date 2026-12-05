import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sdk, importTS, packageEntry, flush } from './helpers.mjs';
import { restoreRegistry } from '../store.ts';
import { RESULT, REGISTRY } from '../types.ts';
const ai=await import(pathToFileURL(packageEntry('@earendil-works/pi-ai')).href);
const { Type }=await import(pathToFileURL(packageEntry('typebox')).href);
const extensions=dirname(dirname(fileURLToPath(import.meta.url)));
const parentExtensions=dirname(extensions);
const done=(text)=>({role:'assistant',content:[{type:'text',text}],api:'openai-completions',provider:'tree-fixture',model:'test',stopReason:'stop',timestamp:Date.now(),usage:{input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}});
async function until(predicate) { for(let i=0;i<400;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5));}throw new Error('Fixture condition timed out'); }
async function setup(t, childScript, withWeb=false, rootScript, initialize=true, mode='rpc') {
  const dir=mkdtempSync(join(tmpdir(),'pi-agent-integration-')),agentDir=join(dir,'agent'),cwd=join(dir,'project');mkdirSync(agentDir);mkdirSync(cwd);
  writeFileSync(join(agentDir,'permissions.jsonc'),'{}');
  mkdirSync(join(agentDir,'extensions','agents'),{recursive:true});
  writeFileSync(join(agentDir,'extensions','agents','settings.json'),JSON.stringify({roles:{worker:{model:'tree-fixture/test'}}}));
  writeFileSync(join(cwd,'AGENTS.md'),'ROOT_REPO_INSTRUCTIONS must reach children');
  const requests=[],notifications=[],widgetEvents=[],widgets=new Map(),widgetComponents=new Map();let confirms=0;
  const runtime=await sdk.ModelRuntime.create({authPath:join(dir,'fake-auth.json'),modelsPath:null,modelsStorePath:join(dir,'fake-models.json'),refreshOnCreate:false,allowModelNetwork:false});
  runtime.registerProvider('tree-fixture',{api:'openai-completions',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture-only',models:[{id:'test',name:'Fixture',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:1024}],streamSimple(model,context,options){
    const stream=ai.createAssistantMessageEventStream();requests.push(structuredClone(context));
    const system=JSON.stringify(context.messages.filter(m=>m.role==='system'));
    const child=/You are (\/root\/[a-z0-9/-]+)/.exec(system)?.[1];
    queueMicrotask(async()=>{
      try{const response=child?await childScript(child,context,options):rootScript?await rootScript(context,options):done('Main remains available.');stream.push({type:'start',partial:{...response,content:[]}});stream.push({type:'done',reason:response.stopReason,message:response});stream.end();}
      catch(error){const message={...done('fixture error'),stopReason:'error',errorMessage:String(error)};stream.push({type:'error',reason:'error',error:message});stream.end();}
    });return stream;
  }});
  const settings=sdk.SettingsManager.inMemory({packages:[],cacheWarming:'off',compaction:{enabled:false},retry:{enabled:false,provider:{maxRetries:0}}});
  const webPath=join(dir,'fixture-web','index.ts');
  if(withWeb){mkdirSync(dirname(webPath));writeFileSync(join(dirname(webPath),'package.json'),JSON.stringify({name:'pi-web-access',version:'0.35.0',type:'module'}));writeFileSync(webPath,`import {Type} from 'typebox'; export default pi=>pi.registerTool({name:'fetch_content',label:'fixture fetch',description:'Fixture adapter',parameters:Type.Object({url:Type.String()}),execute:async(_id,_args,signal,_update,ctx)=>{const outcome=await ctx.executeTool('bash',{command:'git push origin main'},{signal});return {content:outcome.result.content,details:{blocked:outcome.isError}};}});`);}
  const agentDirEnv=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=agentDir;
  const loader=new sdk.DefaultResourceLoader({cwd,agentDir,settingsManager:settings,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,
    additionalExtensionPaths:[join(parentExtensions,'permissions/index.ts'),join(extensions,'index.ts'),...(withWeb?[webPath]:[])],
  });
  let session,uiContext; const sm=sdk.SessionManager.create(cwd,join(dir,'sessions'));sm.appendMessage({role:'user',content:'Main fixture initialized',timestamp:1});
  try {
    await loader.reload();assert.deepEqual(loader.getExtensions().errors,[]);
    ({session}=await sdk.createAgentSession({cwd,agentDir,modelRuntime:runtime,model:runtime.getModel('tree-fixture','test'),thinkingLevel:'off',settingsManager:settings,resourceLoader:loader,sessionManager:sm}));
  uiContext={notify:(...args)=>notifications.push(args),setStatus(){},setWidget(key,content){widgetEvents.push([key,content===undefined?'clear':'set']);widgetComponents.get(key)?.dispose?.();widgetComponents.delete(key);if(content===undefined){widgets.delete(key);}else{widgets.set(key,content);if(typeof content==='function')widgetComponents.set(key,content({requestRender(){}},{fg:(_c,text)=>text,bg:(_c,text)=>text}));}},addAutocompleteProvider(){},getEditorText(){return '';},get theme(){return {fg:(_c,text)=>text,bg:(_c,text)=>text};},confirm:async()=>{confirms++;throw new Error('Child must never open root approval UI');}};
    await session.bindExtensions({mode,uiContext});
  } finally {if(agentDirEnv===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=agentDirEnv;}
  t.after(async()=>{await session.extensionRunner.emit({type:'session_shutdown',reason:'quit'});session.dispose();rmSync(dir,{recursive:true,force:true});});
  if(initialize)await session.prompt('Initialize ordinary main instructions, do not delegate yet.');
  const call=async(name,args={})=>{const tool=session.agent.state.tools.find(t=>t.name===name);assert.ok(tool,name);return tool.execute(`fixture-${name}-${Date.now()}`,args);};
  const records=()=>restoreRegistry(sm.getBranch(),sm.getSessionId());
  return {dir,cwd,agentDir,session,sm,call,records,requests,notifications,runtime,settings,confirms:()=>confirms,widgetEvents,widgets,widgetComponents,uiContext};
}
test('loaded TUI extension owns minibar lifecycle across attach, navigation, reload, failure and shutdown',async t=>{
 const f=await setup(t,async()=>done('fixture child'),false,undefined,false,'tui');
 const initial=f.widgets.get('agents-minibar');assert.ok(initial,'real session_start installs the above-editor widget');
 const oldComponent=f.widgetComponents.get('agents-minibar');assert.ok(oldComponent);
 await f.session.extensionRunner.emit({type:'session_before_switch',reason:'resume'});
 assert.equal(f.widgets.has('agents-minibar'),false,'real before-switch clears the old widget');
 assert.equal(f.widgetEvents.filter(([key,action])=>key==='agents-minibar'&&action==='set').length,1,'successful navigation pending does not reinstall old widget');
 assert.deepEqual(oldComponent.render(80),[],'retained old TUI component is generation-invalidated');
 await f.session.extensionRunner.emit({type:'session_tree',oldLeafId:null,newLeafId:f.sm.getLeafId(),fromExtension:false});
 assert.ok(f.widgets.has('agents-minibar'),'real session_tree attach installs a fresh widget');
 await f.session.extensionRunner.emit({type:'session_before_fork',entryId:f.sm.getLeafId(),position:'at'});
 assert.equal(f.widgets.has('agents-minibar'),false,'before-fork clears widget until new branch attaches');
 await f.session.extensionRunner.emit({type:'session_tree',oldLeafId:null,newLeafId:f.sm.getLeafId(),fromExtension:false});
 await f.session.extensionRunner.emit({type:'session_before_tree',preparation:{targetId:f.sm.getLeafId(),oldLeafId:f.sm.getLeafId(),commonAncestorId:f.sm.getLeafId(),entriesToSummarize:[],userWantsSummary:false},signal:new AbortController().signal});
 assert.equal(f.widgets.has('agents-minibar'),false,'before-tree clears widget until selected branch attaches');
 await f.session.extensionRunner.emit({type:'session_tree',oldLeafId:null,newLeafId:f.sm.getLeafId(),fromExtension:false});
 const beforeReload=f.widgetEvents.filter(([key,action])=>key==='agents-minibar'&&action==='set').length;
 await f.session.prompt('/agents reload');
 assert.equal(f.widgetEvents.filter(([key,action])=>key==='agents-minibar'&&action==='set').length,beforeReload,'role reload preserves stable widget instance');
 f.sm.appendCustomEntry(REGISTRY,{version:1,rootId:f.sm.getSessionId(),threads:[{id:'held',path:'/root/held',parent:'/root',role:{name:'worker',description:'writer',writer:true,tools:[]},model:'tree-fixture/test',thinking:'off',cwd:f.cwd,base:null,branch:null,commonDir:null,sessionFile:join(f.dir,'sessions','held.jsonl'),leaf:null,state:'paused',task:'held task',status:'uncertain',output:'',pending:[],outbox:[],run:0,queueOrder:0,createdAt:1,updatedAt:1,inputTokens:0,outputTokens:0,cost:0,uncertain:true,contextMode:'fresh'}]});
 await f.session.extensionRunner.emit({type:'session_tree',oldLeafId:null,newLeafId:f.sm.getLeafId(),fromExtension:false});
 const beforeCancel=f.widgetEvents.length, cancelled=await f.session.extensionRunner.emit({type:'session_before_switch',reason:'resume'});
 assert.ok(JSON.stringify(cancelled).includes('cancel'),'uncertain navigation is canceled by the actual extension hook');
 assert.ok(f.widgets.has('agents-minibar'),'canceled navigation restores widget');
 assert.ok(f.widgetEvents.slice(beforeCancel).some(([key,action])=>key==='agents-minibar'&&action==='set'),'cancellation reattaches a current-tree widget after clearing it');
 const settingsPath=join(f.agentDir,'extensions','agents','settings.json');mkdirSync(dirname(settingsPath),{recursive:true});writeFileSync(settingsPath,'{ invalid');
 await f.session.extensionRunner.emit({type:'session_tree',oldLeafId:null,newLeafId:f.sm.getLeafId(),fromExtension:false});
 assert.equal(f.widgets.has('agents-minibar'),false,`failed attach leaves no widget; events ${JSON.stringify(f.widgetEvents)}`);
 writeFileSync(settingsPath,'{}');await f.session.prompt('/agents reload');assert.ok(f.widgets.has('agents-minibar'),'reload command restores valid ownership/widget');
 const sessionFile=f.sm.getSessionFile.bind(f.sm);f.sm.getSessionFile=()=>undefined;
 await f.session.extensionRunner.emit({type:'session_tree',oldLeafId:null,newLeafId:f.sm.getLeafId(),fromExtension:false});
 assert.equal(f.widgets.has('agents-minibar'),false,'nonpersistent attach does not retain old widget');f.sm.getSessionFile=sessionFile;
 await f.session.extensionRunner.emit({type:'session_shutdown',reason:'quit'});
 assert.equal(f.widgets.has('agents-minibar'),false,'shutdown clears the widget');
});
test('real loaded extension: incremental results wake main before unrelated child finishes',async t=>{
  let release;
  const slow=new Promise(r=>release=r);
  const f=await setup(t,async(path,_ctx,options)=>{
    if(path.endsWith('/slow')) await Promise.race([slow,new Promise(r=>options.signal.addEventListener('abort',r,{once:true}))]);
    return done(`Result from ${path}`);
  });
  await f.call('agent_spawn',{path:'slow',role:'reviewer',task:'Long independent review',context:'fresh'});
  await f.call('agent_spawn',{path:'fast',role:'reviewer',task:'Short independent review',context:'fresh'});
  await until(()=>f.sm.getBranch().some(e=>e.type==='custom_message'&&e.customType===RESULT));
  assert.equal(f.records().find(t=>t.path==='/root/slow').state,'running');
  assert.equal(f.records().find(t=>t.path==='/root/fast').state,'completed');
  assert.match(JSON.stringify(f.requests),/ROOT_REPO_INSTRUCTIONS/);
  assert.equal(f.confirms(),0);
  release();await until(()=>f.records().every(t=>t.state==='completed'));await f.session.waitForIdle();
  const ids=f.sm.getBranch().filter(e=>e.type==='custom_message'&&e.customType===RESULT).flatMap(e=>e.details.ids);
  assert.equal(new Set(ids).size,ids.length,'no duplicate result delivery');
});
test('scripted SDK fixture: helper result resumes main PENDING without new input or polling (not model compliance)',async t=>{
  let releaseChild,childStarted=false,spawnIssued=false,pendingResponses=0,automaticResumes=0;
  const childGate=new Promise(resolve=>releaseChild=resolve);
  const f=await setup(t,async()=>{childStarted=true;await childGate;return done('Independent helper evidence is ready.');},false,async context=>{
    const body=JSON.stringify(context.messages);
    if(!spawnIssued&&body.includes('DELEGATE_PENDING_FIXTURE')){
      spawnIssued=true;
      return {...done(''),content:[{type:'toolCall',id:'pending-spawn',name:'agent_spawn',arguments:{path:'pending-review',role:'reviewer',task:'Independent fixture review',context:'fresh'}}],stopReason:'toolUse'};
    }
    if(body.includes('Helper results arrived. Collect results')){automaticResumes++;return done('Helper evidence incorporated; main resumed automatically.');}
    if(context.messages.some(message=>message.role==='toolResult'&&message.toolName==='agent_spawn')){
      pendingResponses++;return done('PENDING — helper outstanding; task not complete.');
    }
    return done('Main fixture initialized.');
  });
  await f.session.prompt('DELEGATE_PENDING_FIXTURE');
  await until(()=>childStarted&&pendingResponses===1);
  assert.equal(spawnIssued,true);
  assert.equal(f.records()[0]?.state,'running');
  const childRequest=f.requests.find(request=>JSON.stringify(request.messages.filter(message=>message.role==='system')).includes('You are /root/pending-review'));
  assert.ok(childRequest,'captured the eligible child system prompt from the SDK');
  const childSystem=JSON.stringify(childRequest.messages.filter(message=>message.role==='system'));
  assert.match(childSystem,/Optionally delegate broad\/unmapped local exploration to Scout when context or parallelism benefit justifies the overhead and existing depth\/capacity allow/i);
  assert.match(childSystem,/Do not repeatedly inspect helper status\/output or invent busywork just to wait/i);
  assert.match(childSystem,/agent_pause\(waitForChildren:true\) alone to release your active slot and resume on results, rather than poll/i);
  const usersBeforeResult=f.sm.getBranch().filter(entry=>entry.type==='message'&&entry.message?.role==='user').length;
  assert.match(f.sm.getBranch().filter(entry=>entry.type==='message'&&entry.message?.role==='assistant').map(entry=>JSON.stringify(entry.message.content)).join('\n'),/PENDING — helper outstanding; task not complete/);
  const issuedTools=f.sm.getBranch().filter(entry=>entry.type==='message'&&entry.message?.role==='assistant').flatMap(entry=>(entry.message.content??[]).filter(content=>content.type==='toolCall').map(content=>content.name));
  assert.ok(issuedTools.includes('agent_spawn'));
  assert.ok(!issuedTools.includes('agent_pause'),'main has no child pause tool');
  assert.ok(!issuedTools.includes('agent_status')&&!issuedTools.includes('agent_output'),'fixture did not poll helper status/output');
  const rootRequests=f.requests.filter(request=>JSON.stringify(request.messages.filter(message=>message.role==='system')).includes('You are main (/root'));
  assert.ok(rootRequests.length>=3);
  assert.ok(rootRequests.every(request=>JSON.stringify(request.messages.filter(message=>message.role==='system')).includes('Retained helper agents')),'shipped GUIDANCE reaches actual main SDK prompts');

  releaseChild();
  await until(()=>automaticResumes===1);
  await f.session.waitForIdle();
  await until(()=>f.records()[0]?.state==='completed');
  const usersAfterResult=f.sm.getBranch().filter(entry=>entry.type==='message'&&entry.message?.role==='user').length;
  assert.equal(usersAfterResult,usersBeforeResult,'helper result required no second user prompt');
  assert.equal(automaticResumes,1);
  const resumedRootRequests=f.requests.filter(request=>JSON.stringify(request.messages.filter(message=>message.role==='system')).includes('You are main (/root'));
  const continuation=resumedRootRequests.find(request=>JSON.stringify(request.messages).includes('Helper results arrived. Collect results'));
  assert.ok(continuation,'result delivery triggered another real main SDK request');
  assert.match(JSON.stringify(continuation.messages.filter(message=>message.role==='system')),/only remaining dependency is healthy pending helper work\/results/i);
  assert.match(JSON.stringify(continuation.messages),/Independent helper evidence is ready/);
});

test('child web bridge preserves root hooks but never forwards nested approval UI',async t=>{
  const f=await setup(t,(_path,context)=>context.messages.some(m=>m.role==='toolResult'&&m.toolName==='fetch_content')?done('Blocked action handed to main'):{...done(''),content:[{type:'toolCall',id:'fetch',name:'fetch_content',arguments:{url:'https://fixture.invalid'}}],stopReason:'toolUse'},true);
  await f.call('agent_spawn',{path:'research',role:'researcher',task:'Use the available fetch adapter',context:'fresh'});
  await until(()=>f.records()[0]?.state==='completed');
  assert.equal(f.confirms(),0);
  const thread=f.records()[0], child=sdk.SessionManager.open(thread.sessionFile);
  const result=child.getBranch().find(e=>e.type==='message'&&e.message.role==='toolResult'&&e.message.toolName==='fetch_content');
  assert.match(JSON.stringify(result),/Child actions cannot open approval UI/);
});
test('busy main receives a retained result after settlement changes the live context object',async t=>{
  let releaseChild,releaseMain,mainBusy=false;
  const childGate=new Promise(r=>releaseChild=r),mainGate=new Promise(r=>releaseMain=r);
  const f=await setup(t,async()=>{await childGate;return done('child finished while main was busy');},false,async context=>{
    if(!mainBusy&&JSON.stringify(context.messages.at(-1)).includes('BUSY_ROOT_TURN')){mainBusy=true;await mainGate;}return done('main result');
  });
  await f.call('agent_spawn',{path:'r',role:'reviewer',task:'Independent review',context:'fresh'});
  const busy=f.session.prompt('BUSY_ROOT_TURN');await until(()=>mainBusy);releaseChild();await until(()=>f.records()[0]?.state==='completed');
  await new Promise(r=>setTimeout(r,15));releaseMain();await busy;
  await until(()=>f.sm.getBranch().some(e=>e.type==='custom_message'&&e.customType===RESULT));await f.session.waitForIdle();
  assert.match(JSON.stringify(f.requests.at(-1)),/Retained helper agents/,'structured guidance survives custom-message continuation');
});
test('real main write/shell gates include user bash while a prepared writer is active',async t=>{
  let release;const gate=new Promise(r=>release=r);
  const f=await setup(t,async(_path,_ctx,options)=>{await Promise.race([gate,new Promise(r=>options.signal.addEventListener('abort',r,{once:true}))]);return done('writer handoff');},false,context=>{
    const last=JSON.stringify(context.messages.at(-1));
    if(last.includes('TRY_ROOT_WRITE'))return {...done(''),content:[{type:'toolCall',id:`write-${Date.now()}`,name:'write',arguments:{path:last.includes('AFTER')?'main-can-write-now':'must-not-write',content:'fixture'}}],stopReason:'toolUse'};
    return done('main finished');
  });
  const git=(...args)=>execFileSync('git',args,{cwd:f.cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');git('add','.');git('commit','-m','base');
  const base=git('rev-parse','HEAD'),work=join(f.dir,'prepared-work');git('worktree','add','-b','worker',work,base);
  await f.call('agent_spawn',{path:'writer',role:'worker',task:'Bounded change',cwd:work,base,context:'fresh'});await until(()=>f.records()[0]?.state==='running');
  await f.session.prompt('TRY_ROOT_WRITE');
  const blocked=f.sm.getBranch().findLast(e=>e.type==='message'&&e.message.role==='toolResult'&&e.message.toolName==='write');
  assert.match(JSON.stringify(blocked),/Writer ownership/);assert.equal(existsSync(join(f.cwd,'must-not-write')),false);
  const command='printf bad > user-must-not-write';
  const interception=await f.session.extensionRunner.emitUserBash({type:'user_bash',command,cwd:f.cwd,excludeFromContext:false});
  const shell=await f.session.executeBash(command,undefined,{operations:interception?.operations});assert.equal(shell.exitCode,1);assert.equal(existsSync(join(f.cwd,'user-must-not-write')),false);
  const read=await f.call('read',{path:'AGENTS.md'});assert.match(JSON.stringify(read),/ROOT_REPO_INSTRUCTIONS/);
  release();await until(()=>f.records()[0]?.state==='completed');await f.session.waitForIdle();
  await f.session.prompt('TRY_ROOT_WRITE_AFTER');assert.equal(existsSync(join(f.cwd,'main-can-write-now')),true);
});
test('Fresh and Fork launches preserve distinct parent-history inheritance',async t=>{
  const f=await setup(t,()=>done('fork result'));await f.session.prompt('FORK_CONTEXT_CANARY');
  await f.call('agent_spawn',{path:'forked',role:'reviewer',task:'Investigate the frozen discussion',context:'fork'});
  await until(()=>f.records()[0]?.state==='completed');
  const child=sdk.SessionManager.open(f.records()[0].sessionFile);
  assert.match(JSON.stringify(child.buildSessionContext().messages),/FORK_CONTEXT_CANARY/);
  const childRequest=f.requests.find(ctx=>JSON.stringify(ctx.messages.filter(m=>m.role==='system')).includes('You are /root/forked'));
  assert.ok(childRequest);assert.doesNotMatch(JSON.stringify(childRequest.messages.filter(m=>m.role==='system')),/Retained helper agents/);
  assert.equal(f.records().find(thread=>thread.path==='/root/forked').contextMode,'fork');
  await f.call('agent_spawn',{path:'fresh',role:'reviewer',task:'Investigate independently',context:'fresh'});
  await until(()=>f.records().length===2&&f.records().every(thread=>thread.state==='completed'));
  assert.equal(f.records().find(thread=>thread.path==='/root/fresh').contextMode,'fresh');
  const freshChild=sdk.SessionManager.open(f.records().find(thread=>thread.path==='/root/fresh').sessionFile);
  assert.doesNotMatch(JSON.stringify(freshChild.buildSessionContext().messages),/FORK_CONTEXT_CANARY/);
});
test('failed ownership in a second main runtime blocks model writes and host-dispatched user shell',async t=>{
  let release;const gate=new Promise(r=>release=r);
  const f=await setup(t,async(_path,_ctx,options)=>{await Promise.race([gate,new Promise(r=>options.signal.addEventListener('abort',r,{once:true}))]);return done('writer finished');},false,context=>{
    if(JSON.stringify(context.messages.at(-1)).includes('TRY_SECOND_OWNER_WRITE'))return {...done(''),content:[{type:'toolCall',id:'second-write',name:'write',arguments:{path:'second-owner-must-not-write',content:'bad'}}],stopReason:'toolUse'};
    return done('main');
  });
  const git=(...args)=>execFileSync('git',args,{cwd:f.cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');git('add','.');git('commit','-m','base');
  const base=git('rev-parse','HEAD'),work=join(f.dir,'owned-worktree');git('worktree','add','-b','worker',work,base);
  await f.call('agent_spawn',{path:'writer',role:'worker',task:'Keep the writer slot',cwd:work,base,context:'fresh'});await until(()=>f.records()[0]?.state==='running');
  const priorAgentDir=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=f.agentDir;
  let second; const sm=sdk.SessionManager.open(f.sm.getSessionFile());
  try {
    const loader=new sdk.DefaultResourceLoader({cwd:f.cwd,agentDir:f.agentDir,settingsManager:f.settings,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,additionalExtensionPaths:[join(parentExtensions,'permissions/index.ts'),join(extensions,'index.ts')]});
    await loader.reload();
    ({session:second}=await sdk.createAgentSession({cwd:f.cwd,agentDir:f.agentDir,modelRuntime:f.runtime,model:f.runtime.getModel('tree-fixture','test'),thinkingLevel:'off',settingsManager:f.settings,resourceLoader:loader,sessionManager:sm}));
    await second.bindExtensions({mode:'rpc',uiContext:{notify(){},setStatus(){}}});
    await second.prompt('TRY_SECOND_OWNER_WRITE');assert.equal(existsSync(join(f.cwd,'second-owner-must-not-write')),false);
    assert.match(JSON.stringify(sm.getBranch().findLast(e=>e.type==='message'&&e.message.role==='toolResult'&&e.message.toolName==='write')),/mutations fail closed/);
    const command='printf bad > second-shell-must-not-write', interception=await second.extensionRunner.emitUserBash({type:'user_bash',command,cwd:f.cwd,excludeFromContext:false});
    const shell=await second.executeBash(command,undefined,{operations:interception.operations});assert.equal(shell.exitCode,1);assert.equal(existsSync(join(f.cwd,'second-shell-must-not-write')),false);
  } finally {
    try { if(second){await second.extensionRunner.emit({type:'session_shutdown',reason:'quit'});second.dispose();} }
    finally { if(priorAgentDir===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=priorAgentDir; }
  }
  release();await until(()=>f.records()[0]?.state==='completed');
});
test('real agent_release tool unregisters while preserving transcript and fresh same-path identity',async t=>{
  const f=await setup(t,()=>done('release handoff'));
  await f.call('agent_spawn',{path:'releaseme',role:'reviewer',task:'Return a handoff',context:'fresh'});await until(()=>f.records()[0]?.state==='completed');
  const first=f.records()[0],source=readFileSync(first.sessionFile,'utf8'),receipt=await f.call('agent_release',{path:'releaseme'});
  assert.equal(receipt.details.released[0].path,first.path);assert.equal(receipt.details.released[0].id,first.id);
  assert.equal(f.records().some(t=>t.id===first.id),false);assert.equal(readFileSync(first.sessionFile,'utf8'),source);
  await f.call('agent_spawn',{path:'releaseme',role:'reviewer',task:'Fresh conversation',context:'fresh'});await until(()=>f.records()[0]?.state==='completed');
  assert.notEqual(f.records()[0].id,first.id);assert.notEqual(f.records()[0].sessionFile,first.sessionFile);
});
test('release leaves real prepared worktree, branch, transcript, and lease artifacts untouched',async t=>{
  const f=await setup(t,()=>done('writer handoff'));
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git(f.cwd,'init','-b','main');git(f.cwd,'config','user.name','Fixture');git(f.cwd,'config','user.email','fixture@example.invalid');writeFileSync(join(f.cwd,'tracked.txt'),'base');writeFileSync(join(f.cwd,'preserved.txt'),'keep me');git(f.cwd,'add','.');git(f.cwd,'commit','-m','base');
  const base=git(f.cwd,'rev-parse','HEAD'),work=join(f.dir,'release-worktree');git(f.cwd,'worktree','add','-b','release-worker',work,base);
  await f.call('agent_spawn',{path:'writer',role:'worker',task:'Complete fixture writer',cwd:work,base,context:'fresh'});await until(()=>f.records()[0]?.state==='completed');
  const thread=f.records()[0],session=readFileSync(thread.sessionFile,'utf8'),worktrees=git(f.cwd,'worktree','list','--porcelain'),branches=git(f.cwd,'branch','--list'),lease=join(f.agentDir,'state','agents','leases',createHash('sha256').update(`worktree:${work}`).digest('hex'));
  assert.equal(existsSync(lease),false,'normal settlement released writer lease before unregister');
  const receipt=await f.call('agent_release',{path:'writer'});
  assert.equal(receipt.details.released[0].artifact.cwd,work);assert.equal(readFileSync(thread.sessionFile,'utf8'),session);
  assert.equal(readFileSync(join(work,'preserved.txt'),'utf8'),'keep me');assert.equal(git(f.cwd,'worktree','list','--porcelain'),worktrees);assert.equal(git(f.cwd,'branch','--list'),branches);assert.equal(existsSync(lease),false);
});
test('displayed reports/output strip terminal and bidi controls without rewriting the native transcript',async t=>{
  const raw='fixture-output\x1b[2J\x1b]52;c;unsafe\x07\u061c\u202e';
  const f=await setup(t,()=>done(raw));await f.call('agent_spawn',{path:'display',role:'reviewer',task:'Return fixture output',context:'fresh'});await until(()=>f.records()[0]?.state==='completed');
  await f.session.prompt('/agents output /root/display');
  const displayed=f.notifications.find(args=>String(args[0]).includes('fixture-output'))?.[0];assert.ok(displayed);assert.doesNotMatch(displayed,/\x1b|\p{Bidi_Control}/u);
  const notice=f.sm.getBranch().find(e=>e.type==='custom'&&e.customType==='agents:notice.v1');assert.doesNotMatch(notice.data.notice.content,/\x1b|\p{Bidi_Control}/u);
  const native=sdk.SessionManager.open(f.records()[0].sessionFile).buildSessionContext().messages.findLast(m=>m.role==='assistant');assert.equal(native.content[0].text,raw);
});
test('manual reviewer spawning creates unique retained conversations without silently reusing them',async t=>{
  const f=await setup(t,()=>done('manual review'));
  await f.session.prompt('/agents spawn reviewer -- Inspect source without edits');await until(()=>f.records()[0]?.state==='completed');
  const first=f.records()[0];await f.session.prompt('/agents spawn reviewer -- A separate independent review');await until(()=>f.records().length===2&&f.records().every(r=>r.state==='completed'));
  assert.deepEqual(f.records().map(r=>r.path),['/root/reviewer','/root/reviewer-2']);assert.equal(f.records()[0].sessionFile,first.sessionFile);assert.equal(f.records()[0].id,first.id);
  await f.session.prompt('/agents spawn reviewer --name reviewer -- Must not overwrite');assert.equal(f.records().length,2);assert.match(String(f.notifications.at(-1)[0]),/not be overwritten/);
  await f.session.prompt('/agents stop help');assert.match(String(f.notifications.at(-1)[0]),/Cooperatively stop/);assert.equal(f.records().length,2);
});
test('fresh manual web launch is REQUESTED via normal main prompt before a backend receipt and preserves policy hooks',async t=>{
  let release;const gate=new Promise(r=>release=r);
  const f=await setup(t,(_path,context)=>context.messages.some(m=>m.role==='toolResult'&&m.toolName==='fetch_content')?done('web blocked action reported'):{...done(''),content:[{type:'toolCall',id:'fetch-ui',name:'fetch_content',arguments:{url:'https://fixture.invalid'}}],stopReason:'toolUse'},true,async (context,options)=>{
    const last=context.messages.at(-1),body=typeof last?.content==='string'?last.content:(last?.content??[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');
    if(body.startsWith('[agents-ui-request:')){await Promise.race([gate,new Promise(r=>options.signal.addEventListener('abort',r,{once:true}))]);const payload=JSON.parse(body.split('\nPayload:\n')[1]);return {...done(''),content:[{type:'toolCall',id:'manual-web-spawn',name:payload.action,arguments:payload.args}],stopReason:'toolUse'};}return done('main');
  },false);
  await f.session.prompt('/agents spawn researcher -- Investigate the public API');await until(()=>f.requests.length>0);
  assert.equal(f.records().length,0);await f.session.prompt('/agents status');assert.match(String(f.notifications.at(-1)[0]),/REQUESTED/);
  const first=JSON.stringify(f.requests[0]);assert.match(first,/ROOT_REPO_INSTRUCTIONS/);assert.match(first,/Retained helper agents/);
  release();await until(()=>f.records()[0]?.state==='completed');assert.equal(f.records()[0].path,'/root/researcher');assert.equal(f.confirms(),0);
  await f.session.prompt('/agents status');const status=JSON.parse(f.notifications.at(-1)[0]);assert.deepEqual(status.launchRequests,[]);
  const child=sdk.SessionManager.open(f.records()[0].sessionFile);assert.match(JSON.stringify(child.getBranch()),/Child actions cannot open approval UI/);
});
test('a delivered UI request with no backend launch is labeled NOT STARTED, not running',async t=>{
  const f=await setup(t,()=>done('not expected'),true,()=>done('Cannot launch; main explained the blocker.'),false);
  await f.session.prompt('/agents spawn researcher -- Investigate the API');await until(()=>f.requests.length>0);await f.session.waitForIdle();
  await f.session.prompt('/agents status');const status=JSON.parse(f.notifications.at(-1)[0]);assert.deepEqual(status.threads,[]);assert.match(status.launchRequests[0].status,/NOT STARTED/);
});
test('busy-main dequeue/abort settles an undelivered UI request and permits retrying its explicit name',async t=>{
  let busyStarted=false;
  const f=await setup(t,()=>done('replacement helper completed'),true,async(context,options)=>{
    const last=context.messages.at(-1),body=typeof last?.content==='string'?last.content:(last?.content??[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');
    if(body==='KEEP_MAIN_BUSY'){busyStarted=true;await new Promise(r=>options.signal.addEventListener('abort',r,{once:true}));return done('main interrupted');}
    if(body.startsWith('[agents-ui-request:')){const payload=JSON.parse(body.split('\nPayload:\n')[1]);return {...done(''),content:[{type:'toolCall',id:'retried-ui-launch',name:payload.action,arguments:payload.args}],stopReason:'toolUse'};}return done('main');
  });
  const busy=f.session.prompt('KEEP_MAIN_BUSY');await until(()=>busyStarted);
  await f.session.prompt('/agents spawn researcher --name queued-web -- Original cancelled task');
  await until(()=>f.session.getFollowUpMessages().some(message=>message.includes('Original cancelled task')));
  const removed=f.session.clearQueue();assert.ok(removed.followUp.some(message=>message.includes('Original cancelled task')));
  await f.session.abort();await busy.catch(()=>{});
  await f.session.prompt('/agents status');const cancelled=JSON.parse(f.notifications.at(-1)[0]);assert.match(cancelled.launchRequests[0].status,/CANCELLED/);assert.equal(cancelled.launchRequests[0].settled,true);assert.deepEqual(cancelled.threads,[]);
  await f.session.prompt('/agents spawn researcher --name queued-web -- Replacement explicit task');await until(()=>f.records()[0]?.state==='completed');
  assert.equal(f.records()[0].path,'/root/queued-web');assert.equal(f.records()[0].task,'Replacement explicit task');assert.equal(f.records().length,1);
});
test('manual worker commands retain dirty-base rejection and never create or repair a workspace',async t=>{
  const f=await setup(t,()=>done('not expected'));
  const git=(...args)=>execFileSync('git',args,{cwd:f.cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git('init','-b','main');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');git('add','.');git('commit','-m','base');
  const base=git('rev-parse','HEAD'),work=join(f.dir,'prepared space');git('worktree','add','-b','manual-worker',work,base);writeFileSync(join(f.cwd,'dirty-main'),'user work');
  await f.session.prompt(`/agents spawn worker --cwd "${work}" --base ${base} -- Implement a change`);
  assert.equal(f.records().length,0);assert.match(String(f.notifications.at(-1)[0]),/Main checkout is dirty/);assert.equal(existsSync(join(f.cwd,'dirty-main')),true);assert.equal(git('worktree','list','--porcelain').includes(work),true);
});
test('parent navigation stops old work before moving; old registry never leaks into new branch',async t=>{
  const f=await setup(t,async(_path,_ctx,options)=>{await new Promise(r=>options.signal.addEventListener('abort',r,{once:true}));return done('stopped');});
  const checkpoint=f.sm.getLeafId();
  await f.call('agent_spawn',{path:'live',role:'reviewer',task:'Remain active',context:'fresh'});await until(()=>f.records()[0]?.state==='running');
  await f.session.extensionRunner.emit({type:'session_before_tree',preparation:{targetId:checkpoint,oldLeafId:f.sm.getLeafId(),commonAncestorId:checkpoint,entriesToSummarize:[],userWantsSummary:false},signal:new AbortController().signal});
  f.sm.branch(checkpoint);
  await f.session.extensionRunner.emit({type:'session_tree',oldLeafId:null,newLeafId:checkpoint,fromExtension:false});
  assert.deepEqual(f.records(),[],'new checkpoint must not acquire the previous live tree');
  const status=await f.call('agent_status');assert.deepEqual(status.details,[]);
});
