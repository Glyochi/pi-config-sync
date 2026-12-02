import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { load } from '../extensions/learn/tests/helpers.mjs';

for (const gitMode of [false, true]) test(`retained undo/redo and tree restoration in ${gitMode ? 'Git' : 'non-Git'} workspace`, async t => {
  const f = await load('../../npm/node_modules/pi-undo-redo/src/extension.ts'); t.after(f.close);
  const file = join(f.ctx.cwd, 'file.txt'), sentinel = join(f.ctx.cwd, 'sentinel.txt');
  writeFileSync(file, 'before'); writeFileSync(sentinel, 'unrelated');
  mkdirSync(join(f.ctx.cwd, '.pi'));
  writeFileSync(join(f.ctx.cwd, '.pi/settings.json'), JSON.stringify({ undoRedo: { storageDir: join(f.ctx.cwd, 'snapshots') } }));
  if (gitMode) {
    execFileSync('git', ['init', '-q', f.ctx.cwd]);
    writeFileSync(join(f.ctx.cwd, '.gitignore'), 'snapshots/\n.pi/\n');
    execFileSync('git', ['-C', f.ctx.cwd, 'add', 'file.txt', 'sentinel.txt', '.gitignore']);
  }
  const originalIndex = gitMode ? execFileSync('git', ['-C', f.ctx.cwd, 'ls-files', '--stage'], { encoding: 'utf8' }) : undefined;
  f.branch.length = 0;
  let leaf = null, count = 0, editor = '';
  const append = value => { const entry = { ...value, id: `e${++count}`, parentId: leaf }; f.branch.push(entry); leaf = entry.id; return entry; };
  const getBranch = (id = leaf) => {
    const result = []; let entry;
    while (id && (entry = f.branch.find(e => e.id === id))) { result.unshift(entry); id = entry.parentId; }
    return result;
  };
  f.loaded.runtime.appendEntry = (customType, data) => append({ type: 'custom', customType, data });
  Object.assign(f.ctx.sessionManager, { getEntries: () => f.branch, getBranch, getLeafId: () => leaf, getEntry: id => f.branch.find(e => e.id === id) });
  f.ctx.waitForIdle = async () => {};
  f.ctx.navigateTree = async id => { leaf = id; return { cancelled: false }; };
  f.ctx.ui.setEditorText = text => { editor = text; };
  await f.emit('session_start');
  append({ type: 'message', message: { role: 'user', content: 'Initial context' } });
  const base = append({ type: 'message', message: { role: 'assistant', content: 'Ready' } }).id;
  append({ type: 'message', message: { role: 'user', content: 'Change file' } });
  await f.emit('before_agent_start', { prompt: 'Change file' });
  await f.emit('message_start', { message: { role: 'assistant' } });
  await f.emit('tool_call', { toolName: 'write', input: { path: file, content: 'after' } });
  writeFileSync(file, 'after');
  append({ type: 'message', message: { role: 'assistant', content: 'Changed' } });
  await f.emit('agent_end');
  assert.ok(f.branch.some(e => e.customType === 'pi-undo-redo'));
  await f.command('undo', '');
  assert.equal(readFileSync(file, 'utf8'), 'before'); assert.equal(editor, 'Change file');
  await f.command('redo', '');
  assert.equal(readFileSync(file, 'utf8'), 'after');
  writeFileSync(file, 'manual change');
  await f.command('undo', '');
  assert.equal(readFileSync(file, 'utf8'), 'manual change');
  assert.match(f.notices.at(-1)[0], /Dirty guard/);
  writeFileSync(file, 'after');
  // A new unchanged turn checkpoints the manually restored state. Do not rely on
  // Git's cached file stat information after an external same-content rewrite.
  append({ type: 'message', message: { role: 'user', content: 'Check restored state' } });
  await f.emit('before_agent_start', { prompt: 'Check restored state' });
  await f.emit('message_start', { message: { role: 'assistant' } });
  append({ type: 'message', message: { role: 'assistant', content: 'Confirmed' } });
  await f.emit('agent_end');
  const preparation = { targetId: base };
  for (const handler of f.extension.handlers.get('session_before_tree') ?? []) assert.equal(await handler({ preparation }, f.ctx), undefined, JSON.stringify(f.notices.at(-1)));
  const oldLeafId = leaf; leaf = base;
  await f.emit('session_tree', { newLeafId: base, oldLeafId });
  assert.equal(readFileSync(file, 'utf8'), 'before');
  assert.equal(readFileSync(sentinel, 'utf8'), 'unrelated');
  if (gitMode) assert.equal(execFileSync('git', ['-C', f.ctx.cwd, 'ls-files', '--stage'], { encoding: 'utf8' }), originalIndex);
  assert.ok(existsSync(join(f.ctx.cwd, 'snapshots/worktrees')));
});
