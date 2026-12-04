import assert from 'node:assert/strict';
import test from 'node:test';
import { argumentSuggestions, commandHint, eligible, helpTarget, helpText, newAgentPath, parseSpawn } from '../commands.ts';
import { parseSettings } from '../config.ts';
import { fixture, reader, writer, flush, importTS, tuiModule, load } from './helpers.mjs';
const roles=Object.values(parseSettings({}).roles);
const {createAgentProvider}=await importTS('../completion.ts');
const {prepareLaunch,chooseTarget}=await importTS('../command-ui.ts');

test('described command help works in either order, including without an initialized tree',async t=>{
  assert.equal(helpTarget('send help'),'send');assert.equal(helpTarget('send --help'),'send');assert.equal(helpTarget('help send'),'send');assert.equal(helpTarget('send /root/a please help'),undefined);
  assert.match(helpText('send',roles),/running|live/i);assert.match(helpText('spawn',roles),/worktree/);
  const roleHelp=helpText(undefined,roles);assert.match(roleHelp,/researcher/);assert.match(roleHelp,/scout/);
  assert.ok(argumentSuggestions('spawn sc',[],roles)?.some(s=>s.value==='spawn scout '));
  const f=await load('../agents/index.ts');t.after(()=>f.close());await f.command('agents','send help');assert.match(f.notices.at(-1)[0],/Send direction/);
  await f.command('agents','help spawn');assert.match(f.notices.at(-1)[0],/Fresh is the default/);
  const completions=await f.extension.commands.get('agents').getArgumentCompletions('se');assert.ok(completions.every(c=>c.description));
});
test('state-aware path suggestions include completed parents with active descendants',async()=>{
  const f=fixture();await f.tree.spawn('/root',reader('parent'));await flush();await f.tree.spawn('/root/parent',reader('kid'));await flush();await f.finish('/root/parent');
  const all=f.tree.list(), parent=all.find(t=>t.path==='/root/parent');assert.equal(parent.state,'completed');assert.equal(eligible('stop',parent,all),true);assert.equal(eligible('forget',parent,all),false);
  const names=argumentSuggestions('stop ',all,roles);assert.ok(names.some(c=>c.value==='stop /root/parent '));assert.ok(names.every(c=>c.description));
  assert.equal(argumentSuggestions('send /root/parent message is already typed',all,roles),null);
  assert.match(commandHint('/agents send /root/parent ',all,roles),/COMPLETED/);assert.equal(commandHint('ordinary text',all,roles),undefined);
  parent.uncertain=true;assert.equal(eligible('send',parent,[parent]),false);assert.equal(eligible('acknowledge-stop',parent,[parent]),true);parent.uncertain=false;
  parent.pending=[];assert.equal(eligible('resume',parent,[parent]),false);parent.pending=[{id:'x',kind:'steer',text:'accepted'}];assert.equal(eligible('resume',parent,[parent]),true);
  await f.tree.suspend();
});
test('forced Tab completes logical agents, preserves message suffix/cursor, and delegates file completion inside messages',async()=>{
  const f=fixture();await f.tree.spawn('/root',reader('researcher'));await flush();
  const base=new tuiModule.CombinedAutocompleteProvider([{name:'agents',getArgumentCompletions:prefix=>argumentSuggestions(prefix,f.tree.list(),roles)}],'/tmp',null);
  let fallback=0;const previous={triggerCharacters:['#'],getSuggestions:async()=>{fallback++;return null;},applyCompletion:base.applyCompletion.bind(base),shouldTriggerFileCompletion:()=>true};
  const provider=createAgentProvider(previous,()=>({threads:f.tree.list(),roles}),()=>true),signal=new AbortController().signal;assert.deepEqual(provider.triggerCharacters,['#']);
  const line='/agents send /root/re existing message',cursor='/agents send /root/re'.length;
  const suggestions=await provider.getSuggestions([line],0,cursor,{signal,force:true});assert.equal(fallback,0);assert.equal(suggestions.prefix,'send /root/re');
  const chosen=suggestions.items[0];assert.match(chosen.label,/RUNNING/);const result=provider.applyCompletion([line],0,cursor,chosen,suggestions.prefix);
  assert.equal(result.lines[0],'/agents send /root/researcher  existing message');assert.equal(result.cursorCol,'/agents send /root/researcher '.length);
  await provider.getSuggestions(['/agents send /root/researcher @file'],0,36,{signal,force:true});assert.equal(fallback,1);
  const disabled=createAgentProvider(previous,()=>({threads:[],roles}),()=>false);await disabled.getSuggestions(['/agents se'],0,10,{signal,force:true});assert.equal(fallback,2);
  await f.tree.suspend();
});
test('spawn parser preserves task text and handles quoted worktree paths without shell evaluation',()=>{
  assert.deepEqual(parseSpawn('researcher Investigate  retries -- do not edit'),{role:'researcher',context:'fresh',task:'Investigate  retries -- do not edit'});
  for(const task of ["What's the retry policy?","Don't edit anything",'"Unclosed task quotation is prose'])assert.equal(parseSpawn(`researcher ${task}`).task,task);
  assert.deepEqual(parseSpawn('worker --name fix-auth --fork --cwd "/prepared worktree" --base abc -- Fix "auth"\nwithout changing scope'),{role:'worker',context:'fork',name:'fix-auth',cwd:'/prepared worktree',base:'abc',task:'Fix "auth"\nwithout changing scope'});
  for(const input of ['worker --cwd','reviewer --unknown x','reviewer --name a --name b','worker --cwd "unclosed'])assert.throws(()=>parseSpawn(input));
  assert.equal(newAgentPath('researcher',['/root/researcher']),'/root/researcher-2');assert.equal(newAgentPath('researcher',[], 'explicit'),'/root/explicit');
  assert.throws(()=>newAgentPath('researcher',['/root/researcher'],'researcher'),/not be overwritten/);
  assert.throws(()=>newAgentPath('researcher',[], '/root/parent/child'),/immediate/);
  assert.ok(newAgentPath('a'.repeat(64),['/root/'+ 'a'.repeat(64)]).split('/').at(-1).length<=64);
});
test('guided role choice can open an existing conversation or create independently, and cancels stale dialogs',async()=>{
  const f=fixture();await f.tree.spawn('/root',reader('existing'));await flush();
  let edits=0;const ctx={hasUI:true,ui:{select:async(_title,rows)=>rows.find(r=>r.startsWith('OPEN ')),editor:async()=>{edits++;return 'new task';}}};
  const existing=await prepareLaunch(ctx,{role:'planner',context:'fresh'},roles,f.tree.list(),()=>true);assert.deepEqual(existing,{kind:'view',path:'/root/existing'});assert.equal(edits,0);
  ctx.ui.select=async(title,rows)=>title.startsWith('Context')?rows[0]:rows.find(r=>r.startsWith('+ START NEW'));const fresh=await prepareLaunch(ctx,{role:'planner',context:'fresh'},roles,f.tree.list(),()=>true);assert.equal(fresh.kind,'spawn');assert.equal(fresh.draft.task,'new task');
  let valid=true;ctx.ui.select=async(_title,rows)=>{valid=false;return rows[0];};await assert.rejects(chooseTarget(ctx,'send',f.tree.list(),()=>valid),/session changed/i);
  await f.tree.suspend();
});
test('guided worker launch asks for prepared resources, never creates them',async()=>{
  const replies=['/already prepared','a'.repeat(40)],calls=[];
  const ctx={hasUI:true,ui:{select:async(_title,rows)=>rows[0],editor:async()=> 'bounded task',input:async title=>{calls.push(title);return replies.shift();}}};
  const result=await prepareLaunch(ctx,{role:'worker',context:'fresh'},roles,[],()=>true);assert.equal(result.draft.cwd,'/already prepared');assert.equal(result.draft.base,'a'.repeat(40));assert.equal(calls.length,2);
});
test('adding input to an already queued writer does not change its FIFO position',async()=>{
  const f=fixture();f.tree.mainGate('main-edit',true);await f.tree.spawn('/root',writer('first'));await f.tree.spawn('/root',writer('second'));
  const order=f.tree.get('/root','first').queueOrder;await f.tree.steer('/root','first','extra context');assert.equal(f.tree.get('/root','first').queueOrder,order);
  f.tree.mainDone('main-edit');await flush();assert.equal(f.tree.get('/root','first').state,'running');assert.equal(f.tree.get('/root','second').state,'queued');await f.tree.suspend();
});
