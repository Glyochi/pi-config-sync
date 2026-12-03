import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sdk, importTS } from './helpers.mjs';
import { setup, assistant } from './runtime-fixture.mjs';
const { default: mainPolicy } = await importTS('../../transient-retries.ts');
const failure = (text, content=[]) => ({...assistant(content,'error'),errorMessage:text});
const success = () => assistant([{type:'text',text:'recovered'}]);
const waitFor = async condition => { for(let i=0;i<200&&!condition();i++) await new Promise(r=>setTimeout(r,2)); assert.ok(condition(),'bounded fixture wait'); };

// Main and retained children use real AgentSession + the same public hook.
async function fixture(t, script, mode, opts={}) {
  const f=await setup(t,script,false,opts);
  if(mode==='child') return {...f, run:()=>f.driver.run([...f.thread.pending]), messages:()=>f.driver.transcript(), abort:()=>f.controller.abort()};
  f.driver.dispose();
  const settings=sdk.SettingsManager.inMemory({packages:[],compaction:{enabled:false},...(opts.production?{}:{retry:{baseDelayMs:opts.delay??1,maxAgentDelayMs:opts.delay??1}})});
  const loader=new sdk.DefaultResourceLoader({cwd:f.main,agentDir:f.agentDir,settingsManager:settings,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,additionalExtensionPaths:[fileURLToPath(new URL('../../transient-retries.ts',import.meta.url))]});
  await loader.reload(); assert.deepEqual(loader.getExtensions().errors,[]);
  const {session}=await sdk.createAgentSession({cwd:f.main,agentDir:f.agentDir,modelRuntime:f.runtime,model:f.model,settingsManager:settings,resourceLoader:loader,sessionManager:f.root,tools:[]});
  await session.bindExtensions({mode:'print'}); t.after(()=>session.dispose());
  const events=[];session.subscribe(e=>events.push(e));
  return {...f,settings,session,events,run:()=>session.prompt('fixture assignment'),messages:()=>session.messages,abort:()=>session.abort()};
}
for(const mode of ['main','child']) {
  test(`${mode}: compatibility gate - wrapped terminal replacement feeds native retry and persistence without changing error outcome`,async t=>{
    const diagnostic='Provider returned error: 503 please retry; upstream 401 Unauthorized\nORIGINAL\u2603';
    const partial=[{type:'text',text:'partial answer'},{type:'toolCall',id:'incomplete',name:'read',arguments:{path:'source.txt'}}];
    const f=await fixture(t,()=>failure(diagnostic,partial),mode);
    await f.run().catch(()=>{});assert.equal(f.requests.length,1);
    const last=f.messages().findLast(m=>m.role==='assistant');
    assert.equal(last.stopReason,'error');assert.equal(last.role,'assistant');assert.deepEqual(last.content.slice(0,2),partial);
    assert.equal(last.content.at(-1).text,'Original provider diagnostic (verbatim):\n'+diagnostic);
    assert.equal(last.usage.input,10);assert.equal(last.usage.output,2);
    const file=mode==='main'?f.root.getSessionFile():f.thread.sessionFile;
    const history=sdk.SessionManager.open(file).buildSessionContext().messages;
    assert.deepEqual(history.findLast(m=>m.role==='assistant'),last);
    assert.equal(history.filter(m=>m.role==='toolResult').length,0,'incomplete calls must not execute');
  });
  for(const diagnostic of [
    'Provider returned error: 503 please retry: 403 forbidden',
    'Provider returned error: 503 please retry: invalid configuration',
    'Provider returned error: 503 please retry: API key is missing',
    'Provider returned error: 503 please retry: invalid request parameter',
    'Provider returned error: 503 please retry: permission denied',
    'Provider returned error: 503 please retry: insufficient_quota',
    'Provider returned error: 503 please retry: billing hard quota exceeded',
    'Provider returned error: 503; you exceeded your current quota; please retry',
    'Provider returned error: 503; quota has been exceeded; please retry',
    'Provider returned error: opaque failure please retry',
  ]) test(`${mode}: terminal/ambiguous is not retried: ${diagnostic}`,async t=>{
    const f=await fixture(t,()=>failure(diagnostic),mode);await f.run().catch(()=>{});assert.equal(f.requests.length,1);
    const last=f.messages().findLast(m=>m.role==='assistant');assert.equal(last.stopReason,'error');assert.ok(last.content.some(b=>b.text?.endsWith(diagnostic)));
  });
  for(const diagnostic of ['subscription_sharing_usage_unavailable','subscription_sharing_user_unavailable']) {
    for(const terminal of ['subscription_sharing_usage_limit_exceeded','hard quota exceeded','401 Unauthorized','monthly usage limit reached','you have hit your usage limit','usage limits have been exhausted']) {
      test(`${mode}: Codex transient ${diagnostic} cannot override ${terminal}`,async t=>{
        const original=`${diagnostic}: ${terminal}`;
        const f=await fixture(t,()=>failure(original),mode);await f.run().catch(()=>{});assert.equal(f.requests.length,1);
        const last=f.messages().findLast(m=>m.role==='assistant');assert.equal(last.stopReason,'error');
        assert.equal(last.content.at(-1).text,'Original provider diagnostic (verbatim):\n'+original);
      });
    }
  }
  for(const diagnostic of ['503 service unavailable','fetch failed: ECONNRESET','429 too many requests','subscription_sharing_usage_unavailable','subscription_sharing_user_unavailable','subscription_sharing_usage_unavailable: usage limits are temporarily unavailable','subscription_sharing_user_unavailable: usage limits are temporarily unavailable']) {
    test(`${mode}: ${diagnostic} recovers through native retry`,async t=>{
      const f=await fixture(t,(_ctx,n)=>n===1?failure(diagnostic):success(),mode);await f.run();assert.equal(f.requests.length,2);
      assert.equal(f.messages().findLast(m=>m.role==='assistant').stopReason,'stop');
      if(mode==='child') { assert.deepEqual(f.calls,['task-1']);assert.ok(f.activities.some(x=>x.startsWith('Retry 1/3')));assert.ok(f.activities.includes('Retry recovered')); }
    });
    test(`${mode}: ${diagnostic} exhausts exactly initial + 3 native retries`,async t=>{
      const f=await fixture(t,()=>failure(diagnostic),mode);await f.run().catch(()=>{});assert.equal(f.requests.length,4);
      assert.equal(f.messages().findLast(m=>m.role==='assistant').stopReason,'error');
      if(mode==='child') assert.equal(f.activities.filter(x=>x.startsWith('Retry stopped:')).length,1);
      else assert.equal(f.events.filter(x=>x.type==='auto_retry_end').length,1);
    });
  }
  test(`${mode}: structured 503 opaque diagnostic retries, request status resets before next request`,async t=>{
    const f=await fixture(t,async(_ctx,n,options)=>{
      if(n===1) await options.onResponse?.({status:503,headers:{'x-fixture':'yes'}},{});
      return failure(n===1?'opaque upstream failure':'Provider returned error: opaque failure');
    },mode);await f.run().catch(()=>{});assert.equal(f.requests.length,2,'second opaque error must not inherit prior 503');
    const file=mode==='main'?f.root.getSessionFile():f.thread.sessionFile;
    const raw=sdk.SessionManager.open(file).getBranch().filter(e=>e.type==='message').map(e=>e.message);
    assert.ok(raw.some(m=>m.role==='assistant'&&m.content.some(b=>b.text==='Original provider diagnostic (verbatim):\nopaque upstream failure')));
  });
  for(const diagnostic of ['Request timed out','network error: socket connection was closed','stream ended before a terminal response event']) {
    test(`${mode}: recognized timeout/stream-drop recovers: ${diagnostic}`,async t=>{
      const f=await fixture(t,(_ctx,n)=>n===1?failure(diagnostic):success(),mode);await f.run();assert.equal(f.requests.length,2);
    });
  }
  test(`${mode}: structured 408 timeout is transient, not a permanent 4xx`,async t=>{
    const f=await fixture(t,async(_ctx,n,options)=>{if(n===1) await options.onResponse?.({status:408,headers:{}},{});return n===1?failure('opaque upstream timeout'):success();},mode);
    await f.run();assert.equal(f.requests.length,2);
  });
  test(`${mode}: actual production native retry event uses 3 retries / 2s delay and provider retries zero`,async t=>{
    const f=await fixture(t,(_ctx,_n,options)=>{assert.equal(options.maxRetries??0,0);return failure('503 service unavailable');},mode,{production:true});
    const run=f.run().catch(()=>{});
    await waitFor(()=>mode==='child'?f.activities.includes('Retry 1/3 in 2s'):f.events.some(x=>x.type==='auto_retry_start'));
    if(mode==='main') { const event=f.events.find(x=>x.type==='auto_retry_start');assert.equal(event.maxAttempts,3);assert.equal(event.delayMs,2000); }
    await f.abort();await run;assert.equal(f.requests.length,1);
  });
  test(`${mode}: structured 401 overrides transient-looking prose`,async t=>{
    const f=await fixture(t,async(_ctx,_n,options)=>{await options.onResponse?.({status:401,headers:{}},{});return failure('503 please retry');},mode);
    await f.run().catch(()=>{});assert.equal(f.requests.length,1);
  });
  test(`${mode}: context overflow stays on native path`,async t=>{
    const diagnostic='prompt is too long: 200000 tokens > 100000 maximum';
    const f=await fixture(t,()=>failure(diagnostic),mode);await f.run().catch(()=>{});assert.equal(f.requests.length,1);
    assert.equal(f.messages().findLast(m=>m.role==='assistant').errorMessage,diagnostic);
  });
  test(`${mode}: stop during native backoff prevents further requests`,async t=>{
    const f=await fixture(t,()=>failure('503 service unavailable'),mode,{delay:1000});const run=f.run().catch(()=>{});
    await waitFor(()=>mode==='child'?f.activities.some(x=>x.startsWith('Retry 1/3')):f.events.some(x=>x.type==='auto_retry_start'));
    await f.abort();await run;assert.equal(f.requests.length,1);
    await new Promise(r=>setTimeout(r,10));assert.equal(f.requests.length,1);
  });
  test(`${mode}: stop during active retry request settles without later requests`,async t=>{
    const f=await fixture(t,async(_ctx,n,options)=>{
      if(n===1) return failure('503 service unavailable');
      await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));
      return {...failure('cancelled'),stopReason:'aborted'};
    },mode);const run=f.run().catch(()=>{});await waitFor(()=>f.requests.length===2);await f.abort();await run;assert.equal(f.requests.length,2);
    assert.equal(f.messages().findLast(m=>m.role==='assistant').stopReason,'aborted');
  });
}

test('child: completed tool is not replayed and partial failed attempt usage/history survives recovery',async t=>{
  const f=await fixture(t,(_ctx,n)=>n===1?assistant([{type:'toolCall',id:'read-once',name:'read',arguments:{path:'source.txt'}}],'toolUse'):n===2?failure('503 service unavailable',[{type:'text',text:'partial response'}]):success(),'child');
  await f.run();assert.equal(f.requests.length,3);assert.equal(f.activities.filter(x=>x==='Tool: read').length,1);assert.deepEqual(f.calls,['task-1']);
  const raw=sdk.SessionManager.open(f.thread.sessionFile).getBranch().filter(e=>e.type==='message').map(e=>e.message);
  const failed=raw.find(m=>m.role==='assistant'&&m.stopReason==='error');assert.equal(failed.content[0].text,'partial response');assert.equal(failed.usage.output,2);
  assert.equal(raw.filter(m=>m.role==='toolResult').length,1);
});

test('production child/main defaults are native 3 retries, 2s base, 60s cap and no provider retries; no settings file override',()=>{
  const settings=sdk.SettingsManager.inMemory({});const retry=settings.getRetrySettings();
  assert.equal(retry.enabled,true);assert.equal(retry.maxRetries,3);assert.equal(retry.baseDelayMs,2000);assert.equal(retry.maxAgentDelayMs,60000);assert.equal(settings.getProviderRetrySettings().maxRetries??0,0);
  const runtime=readFileSync(new URL('../runtime.ts',import.meta.url),'utf8');
  assert.match(runtime,/enabled: true, maxRetries: 3, baseDelayMs: options.retryDelayMs \?\? 2000, maxAgentDelayMs: options.retryDelayMs \?\? 60000, provider: \{ maxRetries: 0 \}/);
  const main=readFileSync(new URL('../../transient-retries.ts',import.meta.url),'utf8');assert.doesNotMatch(main,/setRetry|SettingsManager|settings.json/);
});

test('shared main/child hook resets request/session evidence; normalization is idempotent and non-error/tool outcomes untouched',async()=>{
  const handlers=new Map();mainPolicy({on(name,handler){handlers.set(name,handler);}});
  const emit=(name,event={})=>handlers.get(name)?.({type:name,...event});
  for(const boundary of ['before_provider_request','agent_start','session_start','session_shutdown']) {
    emit('after_provider_response',{status:503,headers:{}});emit(boundary);
    const result=emit('message_end',{message:failure('opaque failure')});
    assert.match(result.message.errorMessage,/unclassified/);
    assert.equal(emit('message_end',{message:result.message}),undefined,'normalization appends the diagnostic once');
  }
  for(const status of [401,403,429,503]) {
    emit('after_provider_response',{status,headers:{}});
    for(const stopReason of ['stop','aborted','length','deferred']) {
      const message={...failure('503 provider returned error'),stopReason};assert.equal(emit('message_end',{message}),undefined);assert.equal(message.content.length,0);
    }
    const tool={role:'toolResult',isError:true,content:[{type:'text',text:'503 provider returned error'}]};assert.equal(emit('message_end',{message:tool}),undefined);assert.equal(tool.isError,true);
  }
  for(const status of [400,404,409,422,501]) {
    emit('after_provider_response',{status,headers:{}});const result=emit('message_end',{message:failure('503 please retry')});assert.doesNotMatch(result.message.errorMessage,/503|retry|unavailable/);
  }
  emit('after_provider_response',{status:408,headers:{}});const result=emit('message_end',{message:failure('permission denied; timeout')});assert.match(result.message.errorMessage,/permanent/);
});
