import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from '../../learn/tests/helpers.mjs';

async function fixture(t) {
  const f = await load('../permissions/index.ts');
  const previous = process.env.PI_PERMISSIONS_CONFIG_PATH;
  process.env.PI_PERMISSIONS_CONFIG_PATH = join(f.ctx.cwd, 'permissions.jsonc');
  writeFileSync(process.env.PI_PERMISSIONS_CONFIG_PATH, '{}');
  f.ctx.ui.confirm = async () => { throw new Error('Unexpected approval'); };
  f.ctx.sessionManager.getBranch = () => { throw new Error('Policy must not read historical modes'); };
  Object.defineProperty(f.ctx, 'modelRegistry', { get() { throw new Error('Policy must not call a model'); } });
  await f.emit('session_start');
  const handlers = f.extension.handlers.get('tool_call');
  f.gate = (toolName, input) => handlers[0]({ type: 'tool_call', toolName, toolCallId: 'test', input }, f.ctx);
  t.after(async () => { await f.close(); if (previous === undefined) delete process.env.PI_PERMISSIONS_CONFIG_PATH; else process.env.PI_PERMISSIONS_CONFIG_PATH = previous; });
  return f;
}
test('local reads/writes and repeated calls do not prompt or read mode state', async t => {
  const f = await fixture(t);
  for (let i = 0; i < 5; i++) assert.equal(await f.gate('bash', { command: 'git -C /workspace status --short' }), undefined);
  assert.equal(await f.gate('write', { path: join(f.ctx.cwd, 'ordinary.txt'), content: 'x' }), undefined);
  assert.equal(f.extension.handlers.has('before_agent_start'), false);
  assert.equal(f.extension.handlers.has('tool_result'), false);
});
test('approval is one-shot, cancellation/failure blocks, and headless calls fail closed', async t => {
  const f = await fixture(t);
  let prompts = 0;
  f.ctx.ui.confirm = async () => { prompts++; return true; };
  for (let i = 0; i < 2; i++) assert.equal(await f.gate('bash', { command: 'git push origin main' }), undefined);
  assert.equal(prompts, 2);
  f.ctx.ui.confirm = async () => false;
  assert.equal((await f.gate('bash', { command: 'git push origin main' })).block, true);
  f.ctx.ui.confirm = async () => { throw new Error('Cancelled'); };
  assert.equal((await f.gate('bash', { command: 'git push origin main' })).block, true);
  f.ctx.hasUI = false;
  assert.match((await f.gate('bash', { command: 'git push origin main' })).reason, /No interactive UI/);
});
test('blocked calls do not prompt; removed control commands cannot bypass protections', async t => {
  const f = await fixture(t);
  for (const command of ['off', 'yolo on', 'jev on', 'threshold 0', 'mode']) {
    await f.command('permissions', command);
    assert.match(f.notices.at(-1)[0], /Usage:/);
    assert.equal((await f.gate('bash', { command: 'cat .env' })).block, true);
    assert.equal((await f.gate('bash', { command: 'rm -rf /usr' })).block, true);
  }
  await f.command('permissions', 'check bash "git push origin main"');
  assert.match(f.notices.at(-1)[0], /-> ask/);
  await f.command('permissions', 'status');
  assert.match(f.notices.at(-1)[0], /active · deterministic rules/);
});
test('reload applies explicit rule changes without runtime state and malformed JSON retains safeguards', async t => {
  const f = await fixture(t);
  writeFileSync(process.env.PI_PERMISSIONS_CONFIG_PATH, '{"bash":{"*":"deny"}}');
  await f.command('permissions', 'reload');
  assert.equal((await f.gate('bash', { command: 'echo ok' })).block, true);
  writeFileSync(process.env.PI_PERMISSIONS_CONFIG_PATH, '{malformed');
  await f.command('permissions', 'reload');
  assert.equal((await f.gate('bash', { command: 'cat .env' })).block, true);
  assert.equal(await f.gate('bash', { command: 'echo ok' }), undefined);
});
