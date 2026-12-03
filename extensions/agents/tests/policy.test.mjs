import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { load } from './helpers.mjs';
import { policyCheck, childPolicyReason, supportedWebSource, webArguments, mainMayWrite } from '../policy.ts';
import { runChildCall } from '../../shared/child-calls.ts';

test('policy query is session scoped, tracks the owner reload, and fails closed without the owner',async t=>{
  const f=await load('../permissions/index.ts');const old=process.env.PI_PERMISSIONS_CONFIG_PATH;process.env.PI_PERMISSIONS_CONFIG_PATH=join(f.ctx.cwd,'policy.jsonc');writeFileSync(process.env.PI_PERMISSIONS_CONFIG_PATH,'{}');
  t.after(async()=>{await f.close();if(old===undefined)delete process.env.PI_PERMISSIONS_CONFIG_PATH;else process.env.PI_PERMISSIONS_CONFIG_PATH=old;});
  await f.emit('session_start');
  assert.equal(policyCheck(f.events,'lesson-test','read',{path:'source.ts'}).kind,'allow');
  assert.equal(policyCheck(f.events,'other-root','read',{path:'source.ts'}).kind,'block');
  assert.equal(policyCheck(f.events,'lesson-test','bash',{command:'git push origin main'}).kind,'ask');
  assert.equal(policyCheck(f.events,'lesson-test','bash',{command:'cat .env'}).kind,'block');
  writeFileSync(process.env.PI_PERMISSIONS_CONFIG_PATH,'{"bash":{"*":"deny"}}');await f.command('permissions','reload');
  assert.equal(policyCheck(f.events,'lesson-test','bash',{command:'echo test'}).kind,'block');
  await f.emit('session_shutdown');assert.equal(policyCheck(f.events,'lesson-test','read',{path:'x'}).kind,'block');
});
test('child call scope prevents dialogs across async boundaries, without affecting ordinary main approval',async t=>{
  const f=await load('../permissions/index.ts');t.after(()=>f.close());await f.emit('session_start');let confirms=0;f.ctx.ui.confirm=async()=>{confirms++;return true;};
  const gate=f.extension.handlers.get('tool_call')[0];
  const invoke=()=>gate({type:'tool_call',toolName:'bash',toolCallId:'x',input:{command:'git push origin main'}},f.ctx);
  const child=await runChildCall(f.events,'lesson-test','/root/r',async()=>{await Promise.resolve();return invoke();});
  assert.equal(child.block,true);assert.equal(confirms,0);assert.match(child.reason,/Child actions cannot/);
  assert.equal(await invoke(),undefined);assert.equal(confirms,1);
  await assert.rejects(runChildCall(f.events,'foreign','/root/r',invoke),/did not establish/);
});
test('known web adapter identity requires a real supported package, not only a familiar tool name',async t=>{
  const f=await load('../permissions/index.ts');t.after(()=>f.close());const dir=join(f.ctx.cwd,'package');mkdirSync(dir);const file=join(dir,'index.ts');writeFileSync(file,'fixture');
  assert.equal(supportedWebSource({sourceInfo:{path:file}}),false);
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'lookalike',version:'0.35.0'}));assert.equal(supportedWebSource({sourceInfo:{path:file}}),false);
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'pi-web-access',version:'0.35.0'}));assert.equal(supportedWebSource({sourceInfo:{path:file}}),true);
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'pi-web-access',version:'99.0.0'}));assert.equal(supportedWebSource({sourceInfo:{path:file}}),false);
  assert.equal(supportedWebSource({sourceInfo:{path:'<inline:fetch_content>'}}),false);
});
test('child web adapters cannot activate root curator/auth/local-file workflows',()=>{
  const input={query:'public documentation'};assert.deepEqual(webArguments('web_search',input),{query:'public documentation',workflow:'none'});assert.deepEqual(input,{query:'public documentation'});
  for(const workflow of ['summary-review','auto-summary'])assert.throws(()=>webArguments('web_search',{query:'x',workflow}),/stay in main/);
  for(const input of [{url:'file:///tmp/example'},{url:'/tmp/example'},{url:'https://user:password@example.invalid/'},{url:'https://example.invalid/',auth:true},{urls:['https://example.invalid/','file:///tmp/example']}])assert.throws(()=>webArguments('fetch_content',input),/main/);
  assert.deepEqual(webArguments('fetch_content',{url:'https://example.invalid/',auth:false}),{url:'https://example.invalid/',auth:false});
});
test('main mutability classification is conservative, not a shell parser or arbitrary annotation trust',()=>{
  for(const tool of ['read','grep','agent_status','ask_user_question','web_search'])assert.equal(mainMayWrite(tool),false,tool);
  for(const tool of ['bash','edit','write','unknown_mcp_mutation'])assert.equal(mainMayWrite(tool),true,tool);
  assert.match(childPolicyReason({kind:'ask',reason:'approval'}),/main.*normal gate/);
});
