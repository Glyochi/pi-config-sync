import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sdk, importTS, tuiModule } from './helpers.mjs';
const { promptTask, editorAvailable } = await importTS('../prompt.ts');
const { prepareLaunch } = await importTS('../command-ui.ts');
const { parseSettings } = await importTS('../config.ts');
sdk.initTheme('dark', false);
const theme = { fg: (_color, text) => text, bg: (_color, text) => text };
const originalBindings = tuiModule.getKeybindings();
function prompt(t, { initial = 'fresh', command = process.execPath, binding = 'ctrl+g', valid = () => true } = {}) {
  const kb = new tuiModule.KeybindingsManager({ ...tuiModule.TUI_KEYBINDINGS, 'app.editor.external': { defaultKeys: 'ctrl+g' } }, { 'app.editor.external': binding });
  tuiModule.setKeybindings(kb); t.after(() => tuiModule.setKeybindings(originalBindings));
  let component, completions = 0, stop = 0, start = 0, restart;
  const restarted = new Promise(resolve => restart = resolve);
  const tui = { terminal: { rows: 30, columns: 90 }, requestRender() {}, stop() { stop++; }, start() { start++; restart(); } };
  const ctx = { mode: 'tui', hasUI: true, ui: { custom: factory => new Promise(resolve => {
    component = factory(tui, theme, kb, result => { completions++; component.dispose(); resolve(result); });
  }) } };
  const result = promptTask(ctx, 'NEW reviewer · task', initial, valid, command);
  component.focused = true; component.render(80);
  t.after(() => component.dispose());
  return { ctx, component, result, restarted, completions: () => completions, stopped: () => stop, started: () => start };
}
test('Tab/Shift+Tab select Fresh/Fork without losing draft, cursor or focus', async t => {
  const p = prompt(t);
  assert.match(p.component.render(80).join('\n'), /\[Fresh\]/);
  p.component.handleInput('draft'); p.component.handleInput('\x1b[D');
  p.component.handleInput('\t');
  assert.match(p.component.render(80).join('\n'), /\[Fork\]/);
  assert.ok(p.component.render(80).some(line => line.includes(tuiModule.CURSOR_MARKER)));
  p.component.handleInput('X'); p.component.handleInput('\r');
  assert.deepEqual(await p.result, { task: 'drafXt', context: 'fork' });
  p.component.handleInput('\r'); assert.equal(p.completions(), 1);
  const q = prompt(t, { initial: 'fork' });
  q.component.handleInput('another task'); q.component.handleInput('\x1b[Z'); q.component.handleInput('\r');
  assert.deepEqual(await q.result, { task: 'another task', context: 'fresh' });
});
test('native multiline/word editing and bracketed pastes keep their original behavior', async t => {
  const p = prompt(t);
  p.component.handleInput('first'); p.component.handleInput('\n'); p.component.handleInput('remove'); p.component.handleInput('\x17');
  p.component.handleInput('\x1b[200~pasted'); p.component.handleInput('\t'); p.component.handleInput('\x07'); p.component.handleInput(' text\nsecond\x1b[201~');
  assert.equal(p.stopped(), 0, 'pasted Ctrl+G does not launch an editor');
  assert.equal(p.completions(), 0, 'paste does not submit');
  assert.match(p.component.render(80).join('\n'), /\[Fresh\]/);
  p.component.handleInput('\r');
  const result = await p.result;
  assert.equal(result.context, 'fresh'); assert.match(result.task, /^first\npasted[\s\S]* text\nsecond$/); assert.ok(!result.task.includes('remove'));
});
test('configured external-editor action really launches, imports the edit and keeps Fork selection', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-prompt-editor-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = join(dir, 'editor.mjs');
  writeFileSync(script, "import {appendFileSync} from 'node:fs'; appendFileSync(process.argv.at(-1), '\\nexternal edit');");
  const p = prompt(t, { command: `${process.execPath} ${script}`, binding: 'ctrl+e' });
  p.component.handleInput('original task'); p.component.handleInput('\t');
  p.component.handleInput('\x07'); assert.equal(p.stopped(), 0, 'remapped Ctrl+G is not hard-coded');
  p.component.handleInput('\x05'); await p.restarted;
  assert.equal(p.stopped(), 1); assert.equal(p.started(), 1);
  p.component.handleInput('\r');
  assert.deepEqual(await p.result, { task: 'original task\nexternal edit', context: 'fork' });
});
test('legacy and CSI-u Ctrl+G both invoke the configured native editor', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-prompt-keys-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = join(dir, 'editor.mjs'); writeFileSync(script, '// Successful, non-interactive editor fixture.\n');
  for (const key of ['\x07', '\x1b[103;5u']) {
    const p = prompt(t, { command: `${process.execPath} ${script}` });
    p.component.handleInput('task'); p.component.handleInput(key); await p.restarted;
    assert.equal(p.started(), 1); p.component.handleInput('\r'); assert.equal((await p.result).task, 'task');
  }
});
test('missing editor gives an actionable error and preserves the task rather than stopping TUI silently', async t => {
  const p = prompt(t, { command: '/no-such-pi-editor-for-test' });
  p.component.handleInput('keep my draft'); p.component.handleInput('\x07');
  assert.equal(p.stopped(), 0); assert.match(p.component.render(45).join('\n'), /External editor not found/);
  p.component.handleInput('\r'); assert.deepEqual(await p.result, { task: 'keep my draft', context: 'fresh' });
  assert.equal(editorAvailable(process.execPath), true); assert.equal(editorAvailable(''), false);
  const dir = mkdtempSync(join(tmpdir(), 'pi-prompt-path-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'not-an-editor')); assert.equal(editorAvailable(join(dir, 'not-an-editor')), false);
});
test('cancel/stale prompt cannot submit; resized output stays bounded and focus is forwarded', async t => {
  let current = true;
  const p = prompt(t, { valid: () => current }); p.component.handleInput('cancel me');
  for (const width of [0, 1, 4, 8, 20, 40, 80]) assert.ok(p.component.render(width).every(line => tuiModule.visibleWidth(line) <= width));
  p.component.focused = false; assert.ok(!p.component.render(80).some(line => line.includes(tuiModule.CURSOR_MARKER)));
  current = false; p.component.handleInput('\r'); assert.equal(await p.result, undefined);
  const q = prompt(t); q.component.handleInput('discard'); q.component.handleInput('\x1b'); assert.equal(await q.result, undefined);
});
test('selected context reaches the prepared launch; task-bearing CLI flags do not open a dialog', async t => {
  const roles = Object.values(parseSettings({}).roles), p = prompt(t);
  // Complete the fixture's first interaction, then reuse its public UI host.
  p.component.handleInput('\x1b'); await p.result;
  let active; const original = p.ctx.ui.custom;
  p.ctx.ui.custom = factory => original((...args) => { active = factory(...args); return active; });
  const prepared = prepareLaunch(p.ctx, { role: 'reviewer', context: 'fresh' }, roles, [], () => true, true, process.execPath);
  active.handleInput('review scoped change'); active.handleInput('\t'); active.handleInput('\r');
  assert.equal((await prepared).draft.context, 'fork');
  p.ctx.ui.custom = () => { throw new Error('CLI task should not prompt'); };
  const cli = await prepareLaunch(p.ctx, { role: 'reviewer', context: 'fork', task: 'explicit CLI task' }, roles, [], () => true);
  assert.equal(cli.draft.context, 'fork');
});
test('RPC uses a context picker and native editor; cancellation/session changes do not continue', async () => {
  let edits = 0, current = true;
  const ctx = { mode: 'rpc', hasUI: true, ui: { select: async (_title, rows) => rows[1], editor: async () => { edits++; return 'RPC task'; } } };
  assert.deepEqual(await promptTask(ctx, 'NEW reviewer', 'fresh', () => current), { task: 'RPC task', context: 'fork' });
  ctx.ui.select = async () => { current = false; return 'Fresh — independent conversation'; };
  assert.equal(await promptTask(ctx, 'NEW reviewer', 'fresh', () => current), undefined); assert.equal(edits, 1);
  current = true; ctx.ui.select = async () => undefined;
  assert.equal(await promptTask(ctx, 'NEW reviewer', 'fresh', () => current), undefined); assert.equal(edits, 1);
  ctx.ui.select = async () => 'unexpected response';
  assert.equal(await promptTask(ctx, 'NEW reviewer', 'fresh', () => current), undefined); assert.equal(edits, 1);
});
