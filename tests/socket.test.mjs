import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { load, root } from '../extensions/learn/tests/helpers.mjs';
test('retained pi-nvim socket delivers references to the owning session and cleans up', async t => {
  const sandbox = mkdtempSync(join(tmpdir(), 'pi-socket-test-')); t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  // Only substitute test paths. The installed package itself is not edited, and the
  // test never replaces production socket manifests or the production latest link.
  const source = readFileSync(join(root, '../../npm/node_modules/pi-nvim/index.ts'), 'utf8')
    .replace('const SOCKETS_DIR = "/tmp/pi-nvim-sockets";', `const SOCKETS_DIR = ${JSON.stringify(sandbox)};`)
    .replace('const LATEST_LINK = "/tmp/pi-nvim-latest.sock";', `const LATEST_LINK = ${JSON.stringify(join(sandbox, 'latest.sock'))};`);
  const fixture = join(sandbox, 'socket.ts'); writeFileSync(fixture, source);
  const f = await load(relative(root, fixture)); t.after(f.close);
  const sent = [];
  f.loaded.runtime.sendUserMessage = (message, options) => sent.push({ message, options });
  await f.emit('session_start');
  await new Promise(resolve => setImmediate(resolve));
  const hash = createHash('md5').update(f.ctx.cwd).digest('hex').slice(0, 12);
  const socketPath = join(sandbox, `${hash}-${process.pid}.sock`);
  const exchange = payload => new Promise((resolve, reject) => {
    const client = createConnection(socketPath);
    client.setTimeout(5_000, () => client.destroy(new Error('Socket test timed out')));
    client.on('error', reject);
    client.on('connect', () => client.write(JSON.stringify(payload) + '\n'));
    client.on('data', data => { client.end(); resolve(JSON.parse(data.toString())); });
  });
  assert.deepEqual(await exchange({ type: 'ping' }), { ok: true, type: 'pong' });
  const message = 'Explain this\n\nFrom @src/a.lua lines 3-5';
  const originalWrite = process.stdout.write;
  process.stdout.write = function(chunk, ...args) { if (chunk === '\x1b[?1049h\x1b[?1049l') return true; return originalWrite.call(this, chunk, ...args); };
  try { assert.deepEqual(await exchange({ type: 'prompt', message }), { ok: true }); }
  finally { process.stdout.write = originalWrite; }
  assert.deepEqual(sent, [{ message, options: { deliverAs: 'followUp' } }]);
  assert.equal(JSON.parse(readFileSync(socketPath + '.info', 'utf8')).cwd, f.ctx.cwd);
  await f.emit('session_shutdown');
  assert.equal(existsSync(socketPath), false);
  assert.equal(existsSync(socketPath + '.info'), false);
});
