import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { sdk, importTS, tuiModule, fixture, reader, flush } from './helpers.mjs';
const { cleanText, transcriptComponents, openViewer, viewerRows, panelRule, panelRow }=await importTS('../ui.ts');
sdk.initTheme('dark',false);
const theme={fg:(_color,text)=>text,bg:(_color,text)=>text};
const tui={terminal:{rows:24},requestRender(){}};
function resolvedTheme(name){
  const source=JSON.parse(readFileSync(new URL(`../../../themes/${name}.json`,import.meta.url),'utf8'));
  const color=token=>{const value=source.colors[token];return source.vars[value]??value;};
  const code=(mode,token)=>{const hex=color(token);assert.match(hex,/^#[\da-f]{6}$/i,`${name}.${token} resolves to a concrete RGB color`);const rgb=hex.slice(1).match(/../g).map(part=>parseInt(part,16));return `\x1b[${mode};2;${rgb.join(';')}m`;};
  return {color,fgCode:token=>code(38,token),bgCode:token=>code(48,token),fg:(token,text)=>`${code(38,token)}${text}\x1b[39m`,bg:(token,text)=>`${code(48,token)}${text}\x1b[49m`};
}
function visibleText(value){return value.replace(/\x1b\[[\d;]*m/g,'');}
test('viewer sanitizes terminal/bidi content and uses bounded native tool renderers',()=>{
  assert.equal(cleanText('\x1b[2Junsafe\x1b]0;title\x07\u202etext'),'unsafetext');
  const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}};
  const messages=[{role:'user',content:'Question 日本語'}, {role:'assistant',content:[{type:'text',text:'**Answer** \x1b[2J'},{type:'toolCall',id:'r',name:'read',arguments:{path:'code.ts'}}],api:'openai-completions',provider:'fixture',model:'test',stopReason:'toolUse',timestamp:1,usage}, {role:'toolResult',toolName:'read',toolCallId:'r',content:[{type:'text',text:'const answer = 42;\n'.repeat(12)}],isError:false,timestamp:2}];
  const original=structuredClone(messages), components=transcriptComponents(messages,tui,'/tmp',false);
  for(const width of [12,40,80]){
    const lines=components.flatMap(c=>c.render(width));assert.ok(lines.length);assert.ok(lines.every(l=>tuiModule.visibleWidth(l)<=width));assert.ok(lines.every(l=>!l.includes('\x1b[2J')));
  }
  assert.deepEqual(messages,original);
});
test('explicit viewer navigates tree/transcript and steering without changing session ownership',async()=>{
  const f=fixture();await f.tree.spawn('/root',reader('review'));await flush();let component, complete;
  const ctx={mode:'tui',ui:{custom:async factory=>{await new Promise(resolve=>{complete=resolve;component=factory(tui,theme,{},()=>resolve());});},notify(){}}};
  let transcriptReads=0;
  const viewing=openViewer(ctx,f.tree,()=>{transcriptReads++;return [{role:'user',content:'task'},{role:'assistant',content:[{type:'text',text:'live answer'}],api:'openai-completions',provider:'fixture',model:'test',stopReason:'stop',timestamp:1}];},()=>true);
  component.focused=true;assert.match(component.render(60).join('\n'),/review/);
  component.handleInput('\r');assert.match(component.render(60).join('\n'),/Message:/);component.render(60);assert.equal(transcriptReads,1,'unchanged transcript layout is cached');
  component.handleInput('inspect edge case');component.handleInput('\r');await flush();
  assert.equal(f.drivers.get('/root/review').enqueued.at(-1).text,'inspect edge case');
  component.handleInput('\x03');assert.match(component.render(60).join('\n'),/AGENT TREE/);
  component.handleInput('\x03');await viewing;component.dispose();await f.tree.suspend();
});
test('chat keeps the exact assigned task separate and Ctrl+Home preserves the steering draft',async t=>{
  const f=fixture(),task='Inspect  the exact task.\n  Keep this line.';
  await f.tree.spawn('/root',{...reader('review','fork'),task});await flush();let component;
  t.after(async()=>{component?.dispose();await f.tree.suspend();});
  const ctx={mode:'tui',ui:{custom:factory=>new Promise(resolve=>{component=factory(tui,theme,{},resolve);}),notify(){}}};
  const history=Array.from({length:250},(_,i)=>({role:'user',content:i===0?'later steering':`history ${i}`}));
  const viewing=openViewer(ctx,f.tree,()=>history,()=>true);
  component.focused=true;component.handleInput('\r');
  assert.doesNotMatch(component.render(100).join('\n'),/ORIGINAL ASSIGNED TASK/);
  component.handleInput('draft remains unchanged');
  component.handleInput('\x1b[1;5H');
  let lines=component.render(100).join('\n');
  assert.match(lines,/\[FORK\]/);assert.match(lines,/draft remains unchanged/);
  let start=lines.indexOf('ORIGINAL ASSIGNED TASK'),end=lines.indexOf('END ORIGINAL ASSIGNED TASK');assert.ok(start>=0&&end>start);
  let taskPanel=lines.slice(start,end);
  assert.ok(taskPanel.includes('Inspect  the exact task.'));assert.ok(taskPanel.includes('  Keep this line.'));
  const taskStart=component.bodyLines.findIndex(line=>line.startsWith('ORIGINAL ASSIGNED TASK')),taskEnd=component.bodyLines.findIndex(line=>line.startsWith('END ORIGINAL ASSIGNED TASK'));
  assert.ok(taskStart>=0&&taskEnd>taskStart);assert.deepEqual(component.bodyLines.slice(taskStart+1,taskEnd),new tuiModule.Text(task,0,0).render(96));
  assert.doesNotMatch(taskPanel,/draft remains unchanged|later steering/);
  const rows=tui.terminal.rows;try{tui.terminal.rows=12;const compact=component.render(40);assert.match(compact.join('\n'),/ORIGINAL ASSIGNED TASK/);assert.match(compact.join('\n'),/Inspect  the exact task\./);assert.ok(compact.every(line=>tuiModule.visibleWidth(line)<=40));}finally{tui.terminal.rows=rows;}
  component.handleInput('\r');await flush();
  assert.equal(f.drivers.get('/root/review').enqueued.at(-1).text,'draft remains unchanged');
  assert.equal(f.tree.get('/root','review').task,task);
  component.handleInput('\t');component.handleInput('\x1b[H');
  lines=component.render(100).join('\n');assert.match(lines,/later steering/);assert.match(lines,/ORIGINAL ASSIGNED TASK/);
  start=lines.indexOf('ORIGINAL ASSIGNED TASK');end=lines.indexOf('END ORIGINAL ASSIGNED TASK');taskPanel=lines.slice(start,end);
  assert.ok(taskPanel.includes('Inspect  the exact task.'));assert.ok(taskPanel.includes('  Keep this line.'));
  component.handleInput('\x03');component.handleInput('\x03');await viewing;
});

test('viewer separates retained threads, requests and new roles, preserving real hierarchy',async()=>{
  const f=fixture();await f.tree.spawn('/root',reader('a'));await f.tree.spawn('/root',reader('b','fork'));await flush();await f.tree.spawn('/root/a',reader('late'));await flush();
  const roles=Object.values(f.tree.options.settings.roles),rows=viewerRows(f.tree.list(),roles,[{id:'req',path:'/root/requested',role:'researcher',status:'REQUESTED'}]);
  assert.deepEqual(rows.filter(r=>r.path).map(r=>r.path),['/root/a','/root/a/late','/root/b']);
  assert.match(rows.find(r=>r.path==='/root/a').label,/\[FRESH\]/);assert.match(rows.find(r=>r.path==='/root/b').label,/\[FORK\]/);
  const legacy={...f.tree.get('/root','a'),path:'/root/legacy',id:'legacy'};delete legacy.contextMode;
  const legacyRow=viewerRows([...f.tree.list(),legacy],roles).find(r=>r.path==='/root/legacy');assert.match(legacyRow.label,/MODE UNKNOWN · legacy/);assert.doesNotMatch(legacyRow.label,/\[(FRESH|FORK)\]/);
  assert.equal(rows.filter(r=>r.role).length,5);assert.ok(rows.find(r=>r.role==='scout'));assert.ok(rows.find(r=>r.request).group.includes('NOT AGENTS'));assert.ok(rows.filter(r=>r.role).every(r=>r.group.includes('START NEW')));
  await f.tree.suspend();
});
test('tree category headings and selected rows use distinct resolved colors in both shipped themes',async t=>{
  const f=fixture();await f.tree.spawn('/root',reader('existing'));await flush();let component;
  t.after(async()=>{if(component){component.handleInput('\x03');component.dispose();}await f.tree.suspend();});
  const roles=Object.values(f.tree.options.settings.roles),requests=[{id:'request',path:'/root/pending',role:'researcher',status:'REQUESTED'}];
  const rows=viewerRows(f.tree.list(),roles,requests),categories=[
    {row:rows.find(row=>row.path),token:'customMessageText'},
    {row:rows.find(row=>row.request),token:'warning'},
    {row:rows.find(row=>row.role),token:'success'},
  ];
  assert.ok(categories.every(category=>category.row));
  assert.equal(categories[1].row.statusBadge,undefined,'request status is not an agent status badge');
  assert.equal(categories[1].row.label,'/root/pending [REQUESTED] · researcher · via main');
  for(const name of ['neon-green','opencode']){
    const palette=resolvedTheme(name),categoryColors=categories.map(category=>palette.color(category.token)),selectedBg=palette.color('selectedBg');
    assert.equal(new Set(categoryColors).size,3,`${name} category colors resolve distinctly`);
    assert.ok(!categoryColors.includes(selectedBg),`${name} selected background differs from category foregrounds`);
    const ctx={mode:'tui',ui:{custom:factory=>new Promise(resolve=>{component=factory(tui,palette,{},resolve);}),notify(){}}};
    const viewing=openViewer(ctx,f.tree,()=>[],()=>true,{roles:()=>roles,requests:()=>requests});
    const full=component.render(240);
    for(const {row,token} of categories){
      const heading=full.find(line=>line.includes(row.group));
      assert.ok(heading?.includes(`${palette.fgCode(token)}${row.group}`),`${name} colors ${row.group} with resolved ${palette.color(token)}`);
    }
    const oldRows=tui.terminal.rows;
    try{
      for(let index=0;index<categories.length;index++){
        const {row,token}=categories[index],label=cleanText(row.label),selected=component.render(240).find(line=>visibleText(line).includes(`> ${label}`));
        assert.ok(selected,`${name} selected ${row.group} row preserves its visible marker and full label`);
        assert.ok(selected.includes(`${palette.fgCode(token)}> `),`${name} selected ${row.group} keeps its category foreground outside any status badge`);
        if(row.statusBadge){
          const prefix=cleanText(row.statusBadge.prefix),badge=cleanText(row.statusBadge.text),suffix=label.slice(prefix.length+badge.length);
          assert.ok(selected.includes(`${palette.fgCode(token)}> ${prefix}`),`${name} category foreground styles the row label before its badge`);
          assert.ok(selected.includes(`${palette.fgCode(row.statusBadge.color)}${badge}`),`${name} selected conversation status uses ${palette.color(row.statusBadge.color)}`);
          assert.ok(selected.includes(`${palette.fgCode(token)}${suffix}`),`${name} category foreground resumes after its status badge`);
        }
        assert.ok(selected.includes(palette.bgCode('selectedBg')),`${name} selected ${row.group} row keeps the resolved selected background ${selectedBg}`);
        tui.terminal.rows=12;
        const compact=component.render(40),compactSelection=compact.find(line=>line.includes(`${palette.fgCode(token)}${label.slice(0,6)}`));
        assert.ok(compactSelection,`${name} compact selection displays ${row.group} in resolved foreground ${palette.color(token)}`);
        tui.terminal.rows=24;
        if(index<categories.length-1)component.handleInput('\x1b[B');
      }
    }finally{tui.terminal.rows=oldRows;}
    component.handleInput('\x03');await viewing;component.dispose();component=undefined;
  }
});
test('conversation status badges use distinct resolved colors and preserve labels in full and compact selection',async t=>{
  const f=fixture();await f.tree.spawn('/root',reader('source'));await flush();let component;
  t.after(async()=>{if(component){component.handleInput('\x03');component.dispose();}await f.tree.suspend();});
  const source=[...f.tree.threads.values()][0];
  const states=[
    ['starting','mdHeading'],['running','success'],['queued','warning'],['waiting','warning'],
    ['paused','dim'],['completed','dim'],['stopped','dim'],['failed','error'],
  ];
  const threads=states.map(([state])=>({...source,id:state,path:`/root/${state}`,state,uncertain:false}));
  threads.push({...source,id:'uncertain',path:'/root/uncertain',state:'running',uncertain:true});
  const tree={threads:new Map(threads.map(thread=>[thread.path,thread]))};
  const requests=[{id:'request',path:'/root/requested',role:'researcher',status:'REQUESTED'}];
  const rows=viewerRows(threads,[],requests),conversationRows=rows.filter(row=>row.path),requestRow=rows.find(row=>row.request);
  assert.equal(conversationRows.length,states.length+1);
  assert.match(conversationRows.find(row=>row.path==='/root/uncertain').statusBadge.text,/HOLD/,'uncertain conversation retains the HOLD label');
  assert.equal(requestRow.statusBadge,undefined,'launch request status is not an agent state');
  assert.equal(requestRow.label,'/root/requested [REQUESTED] · researcher · via main');
  const expectedColor=row=>row.path==='/root/uncertain'?'error':states.find(([state])=>row.path===`/root/${state}`)[1];
  for(const name of ['neon-green','opencode']){
    const palette=resolvedTheme(name),statusColors=[...new Set(states.map(([,token])=>palette.color(token)).concat(palette.color('error')))];
    assert.equal(statusColors.length,5,`${name} resolves all five status classes distinctly`);
    const ctx={mode:'tui',ui:{custom:factory=>new Promise(resolve=>{component=factory(tui,palette,{},resolve);}),notify(){}}};
    const viewing=openViewer(ctx,tree,()=>[],()=>true,{requests:()=>requests});
    const oldRows=tui.terminal.rows;
    try{
      tui.terminal.rows=30;
      for(let index=0;index<conversationRows.length;index++){
        const row=conversationRows[index],badge=row.statusBadge,token=expectedColor(row),label=cleanText(row.label);
        assert.ok(badge);assert.equal(badge.color,token,`${row.path} status mapping`);
        const prefix=cleanText(badge.prefix),text=cleanText(badge.text),suffix=label.slice(prefix.length+text.length);
        assert.equal(label.slice(prefix.length,prefix.length+text.length),text,'status badge retains its original label text');
        const full=component.render(240),selected=full.find(line=>visibleText(line).includes(`> ${label}`));
        assert.ok(selected,`${row.path} selected full row preserves its exact label`);
        assert.ok(selected.includes(`${palette.fgCode('customMessageText')}> ${prefix}`),`${row.path} retains category foreground before status`);
        assert.ok(selected.includes(`${palette.fgCode(token)}${text}`),`${row.path} uses resolved status foreground ${palette.color(token)}`);
        assert.ok(selected.includes(`${palette.fgCode('customMessageText')}${suffix}`),`${row.path} resumes category foreground after status`);
        assert.ok(selected.includes(palette.bgCode('selectedBg')),`${row.path} retains selected background ${palette.color('selectedBg')}`);
        assert.ok(full.every(line=>tuiModule.visibleWidth(line)<=240));
        tui.terminal.rows=12;
        const compact=component.render(60),compactLine=compact.find(line=>line.includes(`${palette.fgCode(token)}${text}`));
        assert.ok(compactLine,`${row.path} compact selection colors its status badge`);
        assert.ok(compactLine.includes(`${palette.fgCode('customMessageText')}${prefix}`),`${row.path} compact selection retains category color`);
        assert.ok(compact.every(line=>tuiModule.visibleWidth(line)<=60),`${row.path} compact width stays bounded`);
        tui.terminal.rows=30;
        if(index<conversationRows.length-1)component.handleInput('\x1b[B');
      }
      component.handleInput('\x1b[B');
      const requestLine=component.render(240).find(line=>visibleText(line).includes(`> ${requestRow.label}`));
      assert.ok(requestLine);assert.ok(requestLine.includes(`${palette.fgCode('warning')}> ${requestRow.label}`));
      assert.equal(requestLine.split(palette.fgCode('warning')).length-1,1,'request [status] receives only its category style, not a status-badge style');
    }finally{tui.terminal.rows=oldRows;}
    component.handleInput('\x03');await viewing;component.dispose();component=undefined;
  }
});
test('new-role selection closes the viewer before launching any task dialog',async()=>{
  const f=fixture();let component;
  const ctx={mode:'tui',ui:{custom:factory=>new Promise(resolve=>{component=factory(tui,theme,{},resolve);}),notify(){}}};
  const viewing=openViewer(ctx,f.tree,()=>[],()=>true,{roles:()=>[f.tree.options.settings.roles.reviewer]});
  assert.match(component.render(80).join('\n'),/NEW READ-ONLY/);component.handleInput('\r');assert.deepEqual(await viewing,{kind:'spawn',role:'reviewer'});component.dispose();assert.equal(f.tree.list().length,0);
});
for(const [encoding,back] of [['legacy','\x03'],['CSI-u','\x1b[99;5u']])test(`viewer uses ${encoding} Ctrl+C only for back/exit and leaves helpers running`,async t=>{
  const f=fixture();await f.tree.spawn('/root',reader('review'));await flush();let component,closed=0;
  t.after(async()=>{component?.dispose();await f.tree.suspend();});
  const ctx={mode:'tui',ui:{custom:factory=>new Promise(resolve=>{component=factory(tui,theme,{},result=>{closed++;component.dispose();resolve(result);});}),notify(){}}};
  const viewing=openViewer(ctx,f.tree,()=>[],()=>true),before=structuredClone(f.tree.list()),driver=f.drivers.get('/root/review');
  component.focused=true;
  const unchanged=()=>{assert.deepEqual(f.tree.list(),before);assert.equal(driver.disposed,false);assert.equal(driver.enqueued.length,0);};
  for(const escape of ['\x1b','\x1b[27u']){component.handleInput(escape);assert.match(component.render(80)[0],/AGENT TREE/);assert.equal(closed,0);}
  assert.match(component.render(80).join('\n'),/Ctrl\+C MAIN.*helpers unaffected/);
  component.handleInput('\r');component.handleInput('unsent draft');
  for(const escape of ['\x1b','\x1b[27u']){
    component.handleInput(escape);const text=component.render(80).join('\n');
    assert.match(text,/HELPER CHAT/);assert.match(text,/unsent draft/);assert.equal(closed,0);
  }
  assert.match(component.render(80).join('\n'),/Ctrl\+C TREE.*helpers unaffected/);unchanged();
  component.handleInput('\t');assert.match(component.render(80).join('\n'),/BROWSE HELPER/);
  component.handleInput('\x1b');assert.match(component.render(80).join('\n'),/BROWSE HELPER/);
  component.handleInput(back);assert.match(component.render(80)[0],/AGENT TREE/);assert.equal(closed,0);unchanged();
  const rows=tui.terminal.rows;try{tui.terminal.rows=12;assert.match(component.render(40).join('\n'),/Ctrl\+C MAIN/);}finally{tui.terminal.rows=rows;}
  component.handleInput('\r');assert.match(component.render(80)[0],/HELPER CHAT/);
  component.handleInput(back);assert.match(component.render(80)[0],/AGENT TREE/);unchanged();
  component.handleInput(back);assert.equal(await viewing,undefined);assert.equal(closed,1);unchanged();
  assert.equal(f.tree.get('/root','review').state,'running');
});
test('theme-native frame padding handles ANSI, CJK and narrow widths',()=>{
  const calls=[],palette={fg:(color,text)=>{calls.push(['fg',color]);return text;},bg:(color,text)=>{calls.push(['bg',color]);return text;}};
  for(const width of [0,1,2,3,4,8,20,80]){
    for(const edge of ['top','middle','bottom'])assert.ok(tuiModule.visibleWidth(panelRule(palette,width,'accent','AGENT TREE 日本語',edge))<=width);
    const line=panelRow(palette,width,'borderAccent','\x1b[31m日本語🙂 colored\x1b[39m','customMessageBg');assert.ok(tuiModule.visibleWidth(line)<=width);if(width>=4)assert.equal(tuiModule.visibleWidth(line),width);
  }
  assert.ok(calls.some(([kind,color])=>kind==='bg'&&color==='customMessageBg'));
});
test('tree/chat frames stay within resized viewports, distinguish targets and preserve input focus',async()=>{
  const f=fixture();await f.tree.spawn('/root',reader('researcher'));await flush();let component;
  const colors=[],palette={fg:(color,text)=>{colors.push(color);return text;},bg:(color,text)=>{colors.push(color);return text;}};
  const ctx={mode:'tui',ui:{custom:factory=>new Promise(resolve=>{component=factory(tui,palette,{},resolve);}),notify(){}}};
  const viewing=openViewer(ctx,f.tree,()=>[{role:'user',content:'Question 日本語'},{role:'assistant',content:[{type:'text',text:'A bounded helper answer.'}],api:'openai-completions',provider:'fixture',model:'test',stopReason:'stop',timestamp:1}],()=>true);
  component.focused=true;
  let treeLines=component.render(80);assert.match(treeLines[0],/AGENT TREE/);assert.match(treeLines.join('\n'),/not main chat/);assert.match(treeLines.join('\n'),/\[FRESH\]/);assert.ok(treeLines.every(line=>tuiModule.visibleWidth(line)===80));assert.ok(colors.includes('selectedBg'));
  component.handleInput('\r');const chatLines=component.render(80);assert.match(chatLines[0],/HELPER CHAT/);assert.match(chatLines.join('\n'),/\[FRESH\]/);assert.match(chatLines.join('\n'),/TO \/root\/researcher/);assert.ok(colors.includes('borderAccent'));assert.ok(chatLines.some(line=>line.includes(tuiModule.CURSOR_MARKER)));
  for(const rows of [1,3,5,8,12,16,24])for(const width of [0,1,3,4,8,12,20,40,80]){
    tui.terminal.rows=rows;const lines=component.render(width);assert.ok(lines.length<=Math.max(1,rows-3),`${width}x${rows}: too many lines`);assert.ok(lines.every(line=>tuiModule.visibleWidth(line)<=width),`${width}x${rows}: too wide`);
  }
  tui.terminal.rows=24;component.handleInput('\t');assert.match(component.render(80).join('\n'),/BROWSE HELPER/);component.handleInput('\x03');assert.match(component.render(80)[0],/AGENT TREE/);
  for(const rows of [1,5,12,24]){tui.terminal.rows=rows;assert.ok(component.render(40).length<=Math.max(1,rows-3));}
  tui.terminal.rows=24;component.handleInput('\x03');await viewing;component.dispose();await f.tree.suspend();
});
test('non-TUI viewer falls back to explicit data tools instead of claiming a custom UI',async()=>{
  let notice='';await openViewer({mode:'rpc',ui:{notify:v=>notice=v}},fixture().tree,()=>[],()=>true);assert.match(notice,/agent_status/);
});
