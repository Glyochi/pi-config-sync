import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sdk, importTS, packageEntry } from './helpers.mjs';
import { setup, assistant } from './runtime-fixture.mjs';
import { INPUT } from '../types.ts';
const { default: mainPolicy } = await importTS('../../transient-retries.ts');
const failure = (text, content=[]) => ({...assistant(content,'error'),errorMessage:text});
const success = () => assistant([{type:'text',text:'recovered'}]);
const waitFor = async condition => { for(let i=0;i<200&&!condition();i++) await new Promise(r=>setTimeout(r,2)); assert.ok(condition(),'bounded fixture wait'); };

// Main and retained children use real AgentSession + the same public hook.
async function fixture(t, script, mode, opts={}) {
  const f=await setup(t,script,false,{...opts,disableChildCompaction:mode==='child'});
  if(mode==='child') return {...f, run:()=>f.driver.run([...f.thread.pending]), messages:()=>f.driver.transcript(), abort:()=>f.controller.abort()};
  f.driver.dispose();
  const rootRetry=JSON.parse(readFileSync(new URL('../../../settings.json',import.meta.url),'utf8')).retry;
  const settings=sdk.SettingsManager.inMemory({packages:[],compaction:{enabled:false},retry:{...rootRetry,...(opts.production?{}:{baseDelayMs:opts.delay??1,maxAgentDelayMs:opts.delay??1})}});
  const loader=new sdk.DefaultResourceLoader({cwd:f.main,agentDir:f.agentDir,settingsManager:settings,noExtensions:true,noSkills:true,noPromptTemplates:true,noThemes:true,additionalExtensionPaths:[fileURLToPath(new URL('../../transient-retries.ts',import.meta.url))]});
  await loader.reload(); assert.deepEqual(loader.getExtensions().errors,[]);
  const {session}=await sdk.createAgentSession({cwd:f.main,agentDir:f.agentDir,modelRuntime:f.runtime,model:f.model,settingsManager:settings,resourceLoader:loader,sessionManager:f.root,tools:[]});
  await session.bindExtensions({mode:'print'}); t.after(()=>session.dispose());
  const events=[];session.subscribe(e=>events.push(e));
  return {...f,settings,session,events,run:()=>session.prompt('fixture assignment'),messages:()=>session.messages,abort:()=>session.abort()};
}
for(const mode of ['main','child']) {
  test(`${mode}: wrapped terminal evidence stays terminal and preserves diagnostics/history`,async t=>{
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
    'invalid model',
    'Provider returned error: 503 please retry: permission denied',
    'rate limit exceeded; 401 Unauthorized',
    'rate_limit_exceeded; billing hard cap exceeded',
    'Provider returned error: 503 please retry: billing hard quota exceeded',
    'Provider returned error: 503; insufficient_quota; please retry',
    'Provider returned error: 503; you exceeded your current quota; please retry',
    'Provider returned error: 503; quota has been exceeded; please retry',
    'Provider returned error: 503 please retry; quota exceeded',
    'Provider returned error: 503 please retry; usage limit reached',
    'Other provider error: The usage limit has been reached',
    'quota exhausted; quoted Codex error: The usage limit has been reached',
    'HTTP 429; usage limit reached',
    'usage_not_included',
    'usage_limit_reached',
    'monthly token limit reached',
    'Provider returned error: opaque failure please retry',
  ]) test(`${mode}: terminal/ambiguous is not retried: ${diagnostic}`,async t=>{
    const f=await fixture(t,()=>failure(diagnostic),mode);await f.run().catch(()=>{});assert.equal(f.requests.length,1);
    const last=f.messages().findLast(m=>m.role==='assistant');assert.equal(last.stopReason,'error');assert.ok(last.content.some(b=>b.text?.endsWith(diagnostic)));
  });
  for(const diagnostic of ['subscription_sharing_usage_unavailable','subscription_sharing_user_unavailable']) {
    for(const terminal of ['subscription_sharing_usage_limit_exceeded: hard quota exceeded','hard quota exceeded','401 Unauthorized','monthly usage limit reached','you have hit your usage limit','usage limits have been exhausted']) {
      test(`${mode}: Codex transient ${diagnostic} cannot override ${terminal}`,async t=>{
        const original=`${diagnostic}: ${terminal}`;
        const f=await fixture(t,()=>failure(original),mode);await f.run().catch(()=>{});assert.equal(f.requests.length,1);
        const last=f.messages().findLast(m=>m.role==='assistant');assert.equal(last.stopReason,'error');
        assert.equal(last.content.at(-1).text,'Original provider diagnostic (verbatim):\n'+original);
      });
    }
  }
  for(const diagnostic of ['503 service unavailable','HTTP 503','Provider returned error: 503','fetch failed: ECONNRESET','429 too many requests','Codex error: The usage limit has been reached','rate limit exceeded','rate_limit_exceeded','subscription_sharing_usage_unavailable','subscription_sharing_user_unavailable','subscription_sharing_usage_unavailable: usage limits are temporarily unavailable','subscription_sharing_user_unavailable: usage limits are temporarily unavailable']) {
    test(`${mode}: ${diagnostic} recovers through native retry`,async t=>{
      const f=await fixture(t,(_ctx,n)=>n===1?failure(diagnostic):success(),mode);await f.run();assert.equal(f.requests.length,2);
      assert.equal(f.messages().findLast(m=>m.role==='assistant').stopReason,'stop');
      if(mode==='child') { assert.deepEqual(f.calls,['task-1']);assert.ok(f.activities.some(x=>x.startsWith(`Retry 1/${Number.MAX_SAFE_INTEGER}`)));assert.ok(f.activities.includes('Retry recovered')); }
    });
    if(['503 service unavailable','Codex error: The usage limit has been reached'].includes(diagnostic)) test(`${mode}: ${diagnostic} recovers after four failed requests without replaying the accepted prompt`,async t=>{
      const f=await fixture(t,(_ctx,n)=>n<=4?failure(diagnostic,[{type:'text',text:`partial ${n}`} ]):success(),mode);
      await f.run();assert.equal(f.requests.length,5);assert.equal(f.messages().findLast(m=>m.role==='assistant').stopReason,'stop');
      const file=mode==='main'?f.root.getSessionFile():f.thread.sessionFile;
      const raw=sdk.SessionManager.open(file).getBranch();
      const failed=raw.filter(e=>e.type==='message'&&e.message.role==='assistant'&&e.message.stopReason==='error');assert.equal(failed.length,4);
      if(mode==='child') {
        assert.deepEqual(f.calls,['task-1']);assert.ok(f.activities.some(x=>x.startsWith(`Retry 1/${Number.MAX_SAFE_INTEGER}`)));
        const inputs=raw.filter(e=>e.type==='custom_message'&&e.customType===INPUT);assert.equal(inputs.length,1);assert.deepEqual(inputs[0].details.ids,['task-1']);
      } else assert.equal(raw.filter(e=>e.type==='message'&&e.message.role==='user'&&JSON.stringify(e.message.content).includes('fixture assignment')).length,1);
    });
  }
  for(const [name,diagnostic,status] of [
    ['structured HTTP 429','quota exceeded',429],
    ['subscription sharing reset code','subscription_sharing_usage_limit_exceeded'],
    ['Go usage reset code','GoUsageLimitError'],
    ['free usage reset code','FreeUsageLimitError'],
    ['Codex usage reset window','usage_limit_reached; resets_at=2099-01-01T00:00:00Z'],
    ['Codex token reset window','monthly token limit reached; resets_at=2099-01-01T00:00:00Z'],
    ['token count 401 with periodic reset','monthly token limit exceeded: 401 tokens over cap; reset in 2 hours'],
    ['rate limit code with structured 429','rate_limit_exceeded',429],
    ['explicit quota reset window','quota exhausted; reset in 2 hours'],
  ]) test(`${mode}: positive resettable quota evidence survives four failures: ${name}`,async t=>{
    const responseStatuses=[];
    const f=await fixture(t,async(_ctx,n,options)=>{
      if(n<=4&&status) { responseStatuses.push(status);await options.onResponse?.({status,headers:{}},{}); }
      return n<=4?failure(diagnostic):success();
    },mode);
    await f.run();assert.equal(f.requests.length,5);assert.equal(f.messages().findLast(m=>m.role==='assistant').stopReason,'stop');
    const file=mode==='main'?f.root.getSessionFile():f.thread.sessionFile;
    const raw=sdk.SessionManager.open(file).getBranch();
    assert.equal(raw.filter(e=>e.type==='message'&&e.message.role==='assistant'&&e.message.stopReason==='error').length,4);
    if(status) assert.deepEqual(responseStatuses,[status,status,status,status]);
    if(mode==='child') {
      assert.deepEqual(f.calls,['task-1']);
      const inputs=raw.filter(e=>e.type==='custom_message'&&e.customType===INPUT);assert.equal(inputs.length,1);assert.deepEqual(inputs[0].details.ids,['task-1']);
    } else assert.equal(raw.filter(e=>e.type==='message'&&e.message.role==='user'&&JSON.stringify(e.message.content).includes('fixture assignment')).length,1);
  });
  test(`${mode}: textual Provider 503 cannot make generic quota resettable`,async t=>{
    const f=await fixture(t,()=>failure('quota exceeded; Provider returned error: 503'),mode);
    await f.run().catch(()=>{});assert.equal(f.requests.length,1);assert.match(f.messages().findLast(m=>m.role==='assistant').errorMessage,/unclassified/);
  });
  test(`${mode}: structured 503 cannot make generic quota resettable`,async t=>{
    const f=await fixture(t,async(_ctx,_n,options)=>{await options.onResponse?.({status:503,headers:{}},{});return failure('quota exceeded; 503 please retry');},mode);
    await f.run().catch(()=>{});assert.equal(f.requests.length,1);
    const last=f.messages().findLast(m=>m.role==='assistant');assert.match(last.errorMessage,/unclassified/);
    assert.equal(last.content.at(-1).text,'Original provider diagnostic (verbatim):\nquota exceeded; 503 please retry');
  });
  for(const diagnostic of ['401 Unauthorized','HTTP 401','API key expired','Codex error: The usage limit has been reached; hard cap exceeded','Codex error: The usage limit has been reached; billing hard cap exceeded','Codex error: The usage limit has been reached; usage is not included in your plan','insufficient_quota','You exceeded your current quota; check your plan and billing details','authentication rejected','authentication failed','failed authentication','expired auth token','expired credentials','revoked auth token','invalid authentication token','usage_not_included','billing hard cap exceeded','hard quota exceeded','account balance is insufficient','Payment required','billing account is past due','usage_not_included: this usage is not included in your plan','This usage is not included in your plan.','This usage is excluded by your plan.','This usage is not covered by your plan.']) test(`${mode}: terminal evidence beats structured 429 and reset wording: ${diagnostic}`,async t=>{
    const f=await fixture(t,async(_ctx,_n,options)=>{await options.onResponse?.({status:429,headers:{}},{});return failure(`${diagnostic}; try again in 5 minutes`);},mode);
    await f.run().catch(()=>{});assert.equal(f.requests.length,1);assert.match(f.messages().findLast(m=>m.role==='assistant').errorMessage,/permanent/);
  });
  for(const diagnostic of [
    'Model access is not included in your plan; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'This model is unavailable on your plan; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'This model is not available for your subscription; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'Your plan does not allow access to this model; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'Your plan does not allow access to this feature; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'Your plan does not make this model available; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'This model is not included in your plan; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'Your plan does not include this model; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'Your plan does not support this model; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'This model is not supported on your plan; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'This feature is not included in your plan; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'Your plan does not include this feature; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'Your plan does not include model access; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'Permanent billing cap reached; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
    'This usage is not allowed by your plan; 503 please retry; rate_limit_exceeded; try again in 5 minutes',
  ]) test(`${mode}: explicit entitlement/permanent-cap evidence beats structured 503 and rate-limit prose`,async t=>{
    const f=await fixture(t,async(_ctx,_n,options)=>{await options.onResponse?.({status:503,headers:{}},{});return failure(diagnostic);},mode);
    await f.run().catch(()=>{});assert.equal(f.requests.length,1);assert.match(f.messages().findLast(m=>m.role==='assistant').errorMessage,/permanent/);
  });
  for(const [diagnostic,status] of [['This usage is excluded by your plan; try again in 5 minutes',503],['This usage is not covered by your plan; rate_limit_exceeded; try again in 5 minutes']]) test(`${mode}: natural-language plan exclusion beats transient ${status===503?'503':'rate-limit'} evidence`,async t=>{
    const f=await fixture(t,async(_ctx,_n,options)=>{if(status) await options.onResponse?.({status,headers:{}},{});return failure(diagnostic);},mode);
    await f.run().catch(()=>{});assert.equal(f.requests.length,1);assert.match(f.messages().findLast(m=>m.role==='assistant').errorMessage,/permanent/);
  });
  for(const diagnostic of ['authentication service temporarily unavailable','authentication service failed temporarily','Authentication failed: authentication service is temporarily unavailable']) test(`${mode}: authentication service outage retries despite structured 503: ${diagnostic}`,async t=>{
    const f=await fixture(t,async(_ctx,n,options)=>{if(n===1) await options.onResponse?.({status:503,headers:{}},{});return n===1?failure(diagnostic):success();},mode);
    await f.run();assert.equal(f.requests.length,2);assert.equal(f.messages().findLast(m=>m.role==='assistant').stopReason,'stop');
  });
  for(const diagnostic of ['billing service temporarily unavailable','billing service failed temporarily','payment service temporarily unavailable','payment service failed temporarily','authentication service unavailable','Authentication failed: authentication service is temporarily unavailable','The server is under heavy load; please retry','server is busy; try again']) test(`${mode}: no-status service outage prose is retryable: ${diagnostic}`,async t=>{
    const f=await fixture(t,(_ctx,n)=>n===1?failure(diagnostic):success(),mode);
    await f.run();assert.equal(f.requests.length,2);assert.equal(f.messages().findLast(m=>m.role==='assistant').stopReason,'stop');
  });
  for(const diagnostic of ['billing service temporarily unavailable','billing service failed temporarily','payment service failed temporarily']) test(`${mode}: structured 503 service outage is retryable: ${diagnostic}`,async t=>{
    const f=await fixture(t,async(_ctx,n,options)=>{if(n===1) await options.onResponse?.({status:503,headers:{}},{});return n===1?failure(diagnostic):success();},mode);
    await f.run();assert.equal(f.requests.length,2);assert.equal(f.messages().findLast(m=>m.role==='assistant').stopReason,'stop');
  });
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
  test(`${mode}: actual production native retry event uses practical-unbounded retries / 2s delay and provider retries zero`,async t=>{
    const f=await fixture(t,(_ctx,_n,options)=>{assert.equal(options.maxRetries??0,0);return failure('503 service unavailable');},mode,{production:true});
    const run=f.run().catch(()=>{});
    await waitFor(()=>mode==='child'?f.activities.includes(`Retry 1/${Number.MAX_SAFE_INTEGER} in 2s`):f.events.some(x=>x.type==='auto_retry_start'));
    if(mode==='main') { const event=f.events.find(x=>x.type==='auto_retry_start');assert.equal(event.maxAttempts,Number.MAX_SAFE_INTEGER);assert.equal(event.delayMs,2000); }
    await f.abort();await run;assert.equal(f.requests.length,1);
  });
  for(const status of [401,403]) test(`${mode}: structured ${status} overrides transient-looking prose`,async t=>{
    const f=await fixture(t,async(_ctx,_n,options)=>{await options.onResponse?.({status,headers:{}},{});return failure('503 please retry');},mode);
    await f.run().catch(()=>{});assert.equal(f.requests.length,1);
  });
  for(const diagnostic of [
    'prompt is too long: 200000 tokens > 100000 maximum; monthly token limit exceeded: 401 tokens over cap; reset in 2 hours',
    'exceeded model token limit; reset in 2 hours',
  ]) test(`${mode}: genuine context/token overflow stays on native path: ${diagnostic}`,async t=>{
    const f=await fixture(t,()=>failure(diagnostic),mode);await f.run().catch(()=>{});assert.equal(f.requests.length,1);
    assert.equal(f.messages().findLast(m=>m.role==='assistant').errorMessage,diagnostic);
  });
  test(`${mode}: stop during native backoff prevents further requests`,async t=>{
    const f=await fixture(t,()=>failure('503 service unavailable'),mode,{delay:1000});const run=f.run().catch(()=>{});
    await waitFor(()=>mode==='child'?f.activities.some(x=>x.startsWith(`Retry 1/${Number.MAX_SAFE_INTEGER}`)):f.events.some(x=>x.type==='auto_retry_start'));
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

test('child: completed tool is not replayed and partial failed attempt history survives four failures then recovery',async t=>{
  const f=await fixture(t,(_ctx,n)=>n===1?assistant([{type:'toolCall',id:'read-once',name:'read',arguments:{path:'source.txt'}}],'toolUse'):n<=5?failure('503 service unavailable',[{type:'text',text:`partial response ${n}`} ]):success(),'child');
  await f.run();assert.equal(f.requests.length,6);assert.equal(f.activities.filter(x=>x==='Tool: read').length,1);assert.deepEqual(f.calls,['task-1']);
  const raw=sdk.SessionManager.open(f.thread.sessionFile).getBranch().filter(e=>e.type==='message').map(e=>e.message);
  const failed=raw.filter(m=>m.role==='assistant'&&m.stopReason==='error');assert.equal(failed.length,4);assert.equal(failed[0].content[0].text,'partial response 2');assert.equal(failed[0].usage.output,2);
  assert.equal(raw.filter(m=>m.role==='toolResult').length,1);
});

test('installed OpenAI Codex Responses adapter: fake 429 reset responses normalize and recover after four native retries',async()=>{
  const ai=await import(pathToFileURL(packageEntry('@earendil-works/pi-ai')).href);
  const aiDist=dirname(packageEntry('@earendil-works/pi-ai'));
  const {OPENAI_CODEX_MODELS}=await import(pathToFileURL(join(aiDist,'providers/openai-codex.models.js')).href);
  const codex=await import(pathToFileURL(join(aiDist,'api/openai-codex-responses.js')).href);
  const model=OPENAI_CODEX_MODELS['gpt-6-luna'];assert.ok(model);
  const handlers=new Map();mainPolicy({on(name,handler){handlers.set(name,handler);}});
  const retry=sdk.SettingsManager.inMemory({packages:[],retry:{enabled:true,maxRetries:Number.MAX_SAFE_INTEGER,baseDelayMs:1,maxAgentDelayMs:1,provider:{maxRetries:0}}});
  assert.equal(retry.getProviderRetrySettings().maxRetries??0,0);
  const statuses=[],normalized=[],scheduled=[];let fetchCalls=0;
  const item={id:'msg_fixture',type:'message',role:'assistant',phase:'final_answer',content:[{type:'output_text',text:'adapter recovered',annotations:[]}]};
  const completed={type:'response.completed',response:{id:'resp_fixture',status:'completed',output:[item],usage:{input_tokens:10,output_tokens:2,total_tokens:12}}};
  const okBody=[
    {type:'response.created',response:{id:'resp_fixture'}},
    {type:'response.output_item.added',output_index:0,item:{...item,content:[]}},
    {type:'response.output_text.delta',output_index:0,delta:'adapter recovered'},
    {type:'response.output_item.done',output_index:0,item},completed,
  ].map(event=>`data: ${JSON.stringify(event)}\n\n`).join('');
  const fakeFetch=async(url,init)=>{
    fetchCalls++;assert.match(String(url),/chatgpt\.com/);assert.equal(init.method,'POST');
    if(fetchCalls<=4) return new Response(JSON.stringify({error:{code:'usage_limit_reached',resets_at:Math.floor(Date.now()/1000)+3600}}),{status:429,statusText:'Too Many Requests'});
    return new Response(okBody,{status:200,headers:{'content-type':'text/event-stream'}});
  };
  const fakeToken=`fixture.${Buffer.from(JSON.stringify({'https://api.openai.com/auth':{chatgpt_account_id:'offline-fixture'}})).toString('base64url')}.fixture`;
  const context={messages:[{role:'user',content:[{type:'text',text:'offline adapter test'}],timestamp:1}]};
  const produce=async()=>{
    handlers.get('before_provider_request')?.({type:'before_provider_request'});
    const message=await codex.stream(model,context,{apiKey:fakeToken,transport:'sse',maxRetries:0,fetch:fakeFetch,onResponse(response){statuses.push(response.status);handlers.get('after_provider_response')?.({type:'after_provider_response',...response});}}).result();
    const normalizedMessage=handlers.get('message_end')?.({type:'message_end',message})?.message??message;
    if(message.stopReason==='error') normalized.push({original:message.errorMessage,normalized:normalizedMessage.errorMessage});
    return normalizedMessage;
  };
  const recovered=await ai.retryAssistantCall(produce,retry.getRetrySettings(),undefined,{onRetryScheduled(attempt,maxAttempts,delayMs,errorMessage){scheduled.push({attempt,maxAttempts,delayMs,errorMessage});}});
  assert.equal(recovered.stopReason,'stop');assert.equal(recovered.content[0].text,'adapter recovered');
  assert.equal(fetchCalls,5,'each call uses the actual adapter with provider retries disabled');assert.deepEqual(statuses,[429,429,429,429,200]);
  assert.equal(normalized.length,4);assert.match(normalized[0].original,/You have hit your ChatGPT usage limit.*Try again in/);
  assert.deepEqual(new Set(normalized.map(value=>value.normalized)),new Set(['Temporary service unavailable.']));
  assert.equal(scheduled.length,4);assert.ok(scheduled.every((event,index)=>event.attempt===index+1&&event.maxAttempts===Number.MAX_SAFE_INTEGER&&event.delayMs===1&&event.errorMessage==='Temporary service unavailable.'));
});

test('root SDK retry setting applies to native summary generation after four transient failures',async()=>{
  const rootRetry=JSON.parse(readFileSync(new URL('../../../settings.json',import.meta.url),'utf8')).retry;
  const settings=sdk.SettingsManager.inMemory({packages:[],retry:{...rootRetry,baseDelayMs:1,maxAgentDelayMs:1}});
  const retry=settings.getRetrySettings();assert.equal(retry.maxRetries,Number.MAX_SAFE_INTEGER);
  let attempts=0;const scheduled=[];
  const streamFn=async()=>({result:async()=>++attempts<=4?failure('socket hang up'):success()});
  const model={id:'fixture-summary',provider:'fixture',api:'openai-completions',baseUrl:'https://fixture.invalid/v1',reasoning:false,maxTokens:1024,contextWindow:4096,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}};
  const summary=await sdk.generateSummary([{role:'user',content:'offline summary input',timestamp:1}],model,128,'fixture-key',undefined,undefined,undefined,undefined,undefined,streamFn,undefined,retry,{onRetryScheduled(attempt,maxAttempts,delayMs){scheduled.push({attempt,maxAttempts,delayMs});}});
  assert.equal(summary,'recovered');assert.equal(attempts,5);assert.deepEqual(scheduled,Array.from({length:4},(_,i)=>({attempt:i+1,maxAttempts:Number.MAX_SAFE_INTEGER,delayMs:1})));
});

test('root and child retry settings are practical-unbounded, 2s / 60s, with provider retries zero',()=>{
  const root=JSON.parse(readFileSync(new URL('../../../settings.json',import.meta.url),'utf8'));
  assert.equal(root.defaultProvider,'openrouter');
  const settings=sdk.SettingsManager.inMemory({packages:[],retry:root.retry});const retry=settings.getRetrySettings();
  assert.equal(retry.enabled,true);assert.equal(retry.maxRetries,Number.MAX_SAFE_INTEGER);assert.equal(retry.baseDelayMs,2000);assert.equal(retry.maxAgentDelayMs,60000);assert.equal(settings.getProviderRetrySettings().maxRetries??0,0);
  const runtime=readFileSync(new URL('../runtime.ts',import.meta.url),'utf8');
  assert.match(runtime,/enabled: true, maxRetries: Number\.MAX_SAFE_INTEGER, baseDelayMs: options.retryDelayMs \?\? 2000, maxAgentDelayMs: options.retryDelayMs \?\? 60000, provider: \{ maxRetries: 0 \}/);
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
