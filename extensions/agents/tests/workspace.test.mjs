import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireLease, clearAcknowledgedLease, safeWritePath, validateWorkspace } from '../workspace.ts';
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
export function repository(t) {
  const dir=mkdtempSync(join(tmpdir(),'pi-agents-git-')), main=join(dir,'main'), work=join(dir,'work'); mkdirSync(main);
  git(main,'init','-b','main'); git(main,'config','user.name','Fixture'); git(main,'config','user.email','fixture@example.invalid');
  writeFileSync(join(main,'file.txt'),'base\n'); git(main,'add','.'); git(main,'commit','-m','base');
  const base=git(main,'rev-parse','HEAD'); git(main,'worktree','add','-b','worker',work,base);
  t.after(()=>rmSync(dir,{recursive:true,force:true})); return {dir,main,work,base,git};
}
test('writer contract accepts a registered separate clean-base worktree and never prepares one', async t => {
  const f=repository(t), ws=await validateWorkspace(f.main,f.work,f.base);
  assert.equal(ws.cwd,f.work); assert.equal(ws.branch,'refs/heads/worker');
  await assert.rejects(validateWorkspace(f.main,f.main,f.base),/separate worktree/);
  await assert.rejects(validateWorkspace(f.main,f.work,'HEAD'),/full base/);
  await assert.rejects(validateWorkspace(f.main,'relative',f.base),/absolute/);
  writeFileSync(join(f.main,'dirty'),'user work'); await assert.rejects(validateWorkspace(f.main,f.work,f.base),/Main checkout is dirty/);
  assert.equal(git(f.main,'status','--porcelain'),'?? dirty');
});
test('new dirty writers fail; explicit retained continuation can preserve its existing edits', async t => {
  const f=repository(t); writeFileSync(join(f.work,'file.txt'),'partial implementation\n');
  await assert.rejects(validateWorkspace(f.main,f.work,f.base),/start clean/);
  await validateWorkspace(f.main,f.work,f.base,true);
  assert.equal(git(f.work,'diff','--stat').includes('file.txt'),true);
});
test('a different repository or stale clean base is rejected', async t => {
  const f=repository(t), other=join(f.dir,'other'); mkdirSync(other); git(other,'init','-b','main');
  await assert.rejects(validateWorkspace(other,f.work,f.base),/main repository/);
  writeFileSync(join(f.main,'new'),'change'); git(f.main,'add','.'); git(f.main,'commit','-m','new base');
  await assert.rejects(validateWorkspace(f.main,f.work,f.base),/stale-base/);
});
test('path guard rejects traversal and symlink escapes, preserving normal nested writes', t => {
  const f=repository(t); assert.equal(safeWritePath(f.work,'nested/new.txt'),true); assert.equal(safeWritePath(f.work,'../escape'),false);
  symlinkSync(f.main,join(f.work,'link'),'dir'); assert.equal(safeWritePath(f.work,'link/file.txt'),false);
});
test('local lease refuses a second live owner; only explicit acknowledgment clears a retained hold', t => {
  const f=repository(t), release=acquireLease(f.dir,'root:test');
  assert.throws(()=>acquireLease(f.dir,'root:test'),/already owned/); release();
  const release2=acquireLease(f.dir,'root:test'); clearAcknowledgedLease(f.dir,'root:test'); release2();
  acquireLease(f.dir,'root:test')();
});
