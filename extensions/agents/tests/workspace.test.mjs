import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { tmpdir, hostname } from 'node:os';
import { join } from 'node:path';
import { acquireLease, safeWritePath } from '../workspace.ts';

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'pi-agents-workspace-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return {dir};
}
test('path guard rejects traversal and symlink escapes, preserving normal nested writes', t => {
  const f=fixture(t), main=join(f.dir,'main'), outside=join(f.dir,'outside');mkdirSync(main);mkdirSync(outside);
  assert.equal(safeWritePath(main,'nested/new.txt'),true);assert.equal(safeWritePath(main,'../escape'),false);
  symlinkSync(outside,join(main,'link'),'dir');assert.equal(safeWritePath(main,'link/file.txt'),false);
});
test('root lease scopes conflicts to one manager and releases normally', t => {
  const f=fixture(t), release=acquireLease(f.dir,'root:first');
  const other=acquireLease(f.dir,'root:second');
  assert.throws(()=>acquireLease(f.dir,'root:first'),/already owned/);
  other();release();acquireLease(f.dir,'root:first')();
});
test('provably dead root owner is reclaimed without touching unrelated live roots', t => {
  const f=fixture(t), key='root:dead', hash=createHash('sha256').update(key).digest('hex');
  const dir=join(f.dir,'state','agents','leases',hash);mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'owner.json'),JSON.stringify({pid:999999,host:hostname(),token:'dead'}));
  const release=acquireLease(f.dir,key);assert.throws(()=>acquireLease(f.dir,key),/already owned/);release();
});

test('concurrent stale reclaimers cannot delete a newly acquired live lease',async t=>{
  const f=fixture(t),key='root:race',hash=createHash('sha256').update(key).digest('hex');
  const dir=join(f.dir,'state','agents','leases',hash),ownerPath=join(dir,'owner.json');mkdirSync(dir,{recursive:true});
  writeFileSync(ownerPath,JSON.stringify({pid:999999,host:hostname(),token:'dead'}));
  const moduleUrl=new URL('../workspace.ts',import.meta.url).href,ready=new Int32Array(new SharedArrayBuffer(4));
  const source=`const {parentPort,workerData}=require('node:worker_threads');
    const {readFileSync}=require('node:fs');
    (async()=>{const {acquireLease}=await import(workerData.moduleUrl);try {
      const release=acquireLease(workerData.agentDir,workerData.key,{beforeReclaim(){
        Atomics.add(workerData.ready,0,1);while(Atomics.load(workerData.ready,0)<2)Atomics.wait(workerData.ready,0,1,100);
      }});
      const owner=JSON.parse(readFileSync(workerData.ownerPath,'utf8'));parentPort.postMessage({ok:true,token:owner.token});
      setTimeout(()=>{release();parentPort.postMessage({released:true});},250);
    } catch(error){parentPort.postMessage({ok:false,error:String(error)});}})();`;
  const run=()=>new Promise((resolve,reject)=>{
    const worker=new Worker(source,{eval:true,workerData:{moduleUrl,agentDir:f.dir,key,ownerPath,ready}}),messages=[];
    worker.on('message',message=>{messages.push(message);if(messages.length===1)resolve({worker,result:message});});worker.on('error',reject);
  });
  const [first,second]=await Promise.all([run(),run()]),results=[first.result,second.result];
  assert.equal(results.filter(result=>result.ok).length,1,JSON.stringify(results));
  const winner=results.find(result=>result.ok),owner=JSON.parse(readFileSync(ownerPath,'utf8'));assert.equal(owner.token,winner.token);
  assert.throws(()=>acquireLease(f.dir,key),/already owned/);
  await new Promise(resolve=>setTimeout(resolve,350));acquireLease(f.dir,key)();
  await Promise.all([first.worker.terminate(),second.worker.terminate()]);
});
