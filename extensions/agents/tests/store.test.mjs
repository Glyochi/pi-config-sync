import assert from 'node:assert/strict';
import test from 'node:test';
import { RegistryWriter, restoreRegistry, inheritMessages } from '../store.ts';
import { parseSettings } from '../config.ts';
import { fixture, flush, reader } from './helpers.mjs';

test('native registry deltas omit unchanged prompts and restore only the active root/branch', async () => {
  const entries=[]; const writer=new RegistryWriter('root-a',(customType,data)=>entries.push({type:'custom',customType,data:structuredClone(data)}));
  const f=fixture(); await f.tree.spawn('/root',reader('r')); await flush(); const record=f.tree.list()[0];
  writer.write([record]); writer.write([{...record,status:'new'}]); writer.write([{...record,status:'new'}]);
  assert.equal(entries.length,2); assert.deepEqual(Object.keys(entries[1].data.changes[0].patch),['status']);
  assert.equal(restoreRegistry(entries,'root-a')[0].status,'new'); assert.equal(restoreRegistry(entries.slice(0,1),'root-a')[0].status,record.status);
  assert.deepEqual(restoreRegistry(entries,'forked-root'),[]);
  writer.write([]); assert.deepEqual(restoreRegistry(entries,'root-a'),[]); await f.tree.suspend();
});
test('registry round-trips launch mode and leaves old records explicitly unmarked', async () => {
  const f=fixture();await f.tree.spawn('/root',reader('fresh'));await f.tree.spawn('/root',reader('fork','fork'));await flush();
  const entries=[],writer=new RegistryWriter('root-a',(customType,data)=>entries.push({type:'custom',customType,data:structuredClone(data)}));
  writer.write(f.tree.list());
  const restored=restoreRegistry(entries,'root-a');
  assert.deepEqual(restored.map(thread=>[thread.path,thread.contextMode]),[['/root/fresh','fresh'],['/root/fork','fork']]);
  const legacy=structuredClone(restored[0]);delete legacy.contextMode;
  const oldEntries=[],oldWriter=new RegistryWriter('root-old',(customType,data)=>oldEntries.push({type:'custom',customType,data:structuredClone(data)}));
  oldWriter.write([legacy]);assert.equal(restoreRegistry(oldEntries,'root-old')[0].contextMode,undefined);
  await f.tree.suspend();
});

test('fork history removes loadouts, thinking, controls and orphaned tool calls/results', () => {
  const original=[{role:'system',content:'root system'},{role:'user',content:'question'},
    {role:'assistant',content:[{type:'thinking',thinking:'private'},{type:'text',text:'evidence'},{type:'toolCall',id:'yes',name:'read',arguments:{}},{type:'toolCall',id:'missing',name:'read',arguments:{}},{type:'toolCall',id:'spawn',name:'agent_spawn',arguments:{}}]},
    {role:'toolResult',toolCallId:'yes',toolName:'read',content:[]},{role:'toolResult',toolCallId:'spawn',toolName:'agent_spawn',content:[]},{role:'toolResult',toolCallId:'orphan',toolName:'read',content:[]},
    {role:'custom',customType:'agents:result.v1',content:'control'},{role:'compactionSummary',summary:'summary'}];
  const copy=structuredClone(original), out=inheritMessages(original);
  assert.deepEqual(original,copy); assert.deepEqual(out.map(m=>m.role),['user','assistant','toolResult','user']);
  assert.deepEqual(out[1].content.map(c=>c.type),['text','toolCall']); assert.match(out.at(-1).content,/summary/);
});
test('role settings fail closed rather than widening tool or model access', () => {
  assert.equal(parseSettings({}).maxActive,4); assert.equal(parseSettings({}).maxRetained,32);
  for(const raw of [{maxLevels:99},{maxActive:0},{maxRetained:1},{roles:{reviewer:{tools:['bash']}}},{roles:{reviewer:{tools:['ask_user_question']}}},{roles:{worker:{model:'ambiguous'}}},{roles:{worker:{thinking:'bogus'}}}]) assert.throws(()=>parseSettings(raw));
  const settings=parseSettings({roles:{reviewer:{model:'fixture/test',thinking:'high',tools:['read']}}});
  assert.equal(settings.roles.reviewer.model,'fixture/test'); assert.deepEqual(settings.roles.reviewer.tools,['read']);
});
