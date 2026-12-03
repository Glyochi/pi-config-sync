import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from '../../learn/tests/helpers.mjs';

test('quota footer passively combines Codex headers and stream metadata and cleans up', async () => {
  const f = await load('../usage-footer/index.ts');
  const oldFetch = globalThis.fetch;
  const oldSetInterval = globalThis.setInterval;
  const oldClearInterval = globalThis.clearInterval;
  const oldNow = Date.now;
  const statusWrites = [];
  const intervals = new Map();
  let nextTimerId = 1;
  let now = 2_000_000_000_000 - 2 * 60 * 60 * 1_000;
  let fetchCalls = 0;
  let authCalls = 0;

  globalThis.fetch = () => { fetchCalls++; throw new Error('unexpected network request'); };
  globalThis.setInterval = (callback, interval) => {
    const id = nextTimerId++;
    intervals.set(id, { callback, interval });
    return id;
  };
  globalThis.clearInterval = id => { intervals.delete(id); };
  Date.now = () => now;
  f.ctx.ui.setStatus = (...args) => statusWrites.push(args);
  f.ctx.ui.setFooter = () => { throw new Error('must preserve built-in footer'); };
  f.ctx.ui.setWidget = () => { throw new Error('must not add a widget'); };
  f.ctx.model = { provider: 'openai-codex', id: 'gpt-6-luna' };
  f.ctx.modelRegistry = {
    getProviderAuth: () => { authCalls++; throw new Error('must not resolve auth'); },
    getApiKeyForProvider: () => { authCalls++; throw new Error('must not resolve auth'); },
  };

  const latestStatus = () => statusWrites.at(-1)?.[1];
  try {
    await f.emit('session_start', { reason: 'startup' });
    assert.equal(latestStatus(), undefined);

    await f.emit('before_provider_request', { payload: { ignored: true } });
    await f.emit('provider_stream_event', {
      provider: 'openai-codex',
      model: 'gpt-6-luna',
      data: {
        type: 'codex.rate_limits',
        rate_limits: {
          primary: { used_percent: 25, window_minutes: 300, reset_at: 2_000_000_000 },
          secondary: { used_percent: 60, window_minutes: 10080, reset_at: 2_000_086_400 },
        },
      },
    });
    assert.match(latestStatus(), /5h 75% left/);
    assert.match(latestStatus(), /7d 40% left/);
    assert.equal(intervals.size, 1);

    // Codex may emit quota metadata before Pi's message_start; it must survive.
    await f.emit('message_start', { message: { role: 'assistant', model: 'gpt-6-luna' } });
    assert.match(latestStatus(), /Codex/);

    // The HTTP source updates primary while retaining secondary from this same response.
    await f.emit('after_provider_response', {
      status: 200,
      headers: {
        'X-Codex-Primary-Used-Percent': '30',
        'X-Codex-Primary-Window-Minutes': '300',
        'X-Codex-Primary-Reset-At': '2000003600',
      },
    });
    assert.match(latestStatus(), /5h 70% left/);
    assert.match(latestStatus(), /7d 40% left/);

    // A partial stream report merges within the current request, but unrelated
    // stream events do not alter the displayed quota.
    await f.emit('provider_stream_event', {
      provider: 'openai-codex', model: 'gpt-6-luna', data: { type: 'response.created' },
    });
    assert.match(latestStatus(), /5h 70% left/);
    await f.emit('provider_stream_event', {
      provider: 'openai-codex',
      model: 'gpt-6-luna',
      data: { type: 'codex.rate_limits', rate_limits: { primary: { used_percent: 35 } } },
    });
    assert.match(latestStatus(), /5h 65% left/);
    assert.match(latestStatus(), /7d 40% left/);

    // Keep the last report visible while the next Codex response refreshes it.
    const previousStatus = latestStatus();
    await f.emit('before_provider_request');
    assert.equal(latestStatus(), previousStatus);
    assert.equal(intervals.size, 1);
    await f.emit('after_provider_response', { status: 200, headers: {} });
    await f.emit('provider_stream_event', {
      provider: 'openai-codex', model: 'gpt-6-luna', data: { type: 'response.created' },
    });
    assert.equal(latestStatus(), previousStatus);

    // A provider/model switch clears immediately and ignores later Codex data.
    await f.emit('model_select', {
      model: { provider: 'anthropic', id: 'claude-test' },
      previousModel: { provider: 'openai-codex', id: 'gpt-6-luna' },
      source: 'set',
    });
    assert.equal(latestStatus(), undefined);
    await f.emit('provider_stream_event', {
      provider: 'openai-codex',
      model: 'gpt-6-luna',
      data: { type: 'codex.rate_limits', rate_limits: { primary: { used_percent: 10 } } },
    });
    assert.equal(latestStatus(), undefined);

    await f.emit('model_select', {
      model: { provider: 'openai-codex', id: 'gpt-6-luna' },
      previousModel: { provider: 'anthropic', id: 'claude-test' },
      source: 'set',
    });
    await f.emit('before_provider_request');
    await f.emit('provider_stream_event', {
      provider: 'openai-codex',
      model: 'gpt-6-luna',
      data: { type: 'codex.rate_limits', rate_limits: { primary: { used_percent: 25, window_minutes: 300, reset_at: 2_000_000_000 } } },
    });
    assert.match(latestStatus(), /75% left/);
    assert.equal(intervals.size, 1);

    // The local countdown updates without polling; expired windows are removed.
    const timer = [...intervals.values()][0];
    now = 2_000_000_000_001;
    timer.callback();
    assert.equal(latestStatus(), undefined);
    assert.equal(intervals.size, 0);
    assert.equal(fetchCalls, 0);
    assert.equal(authCalls, 0);

    await f.emit('session_shutdown');
    assert.equal(latestStatus(), undefined);
    assert.equal(intervals.size, 0);
  } finally {
    await f.close();
    globalThis.fetch = oldFetch;
    globalThis.setInterval = oldSetInterval;
    globalThis.clearInterval = oldClearInterval;
    Date.now = oldNow;
  }
});

test('non-TUI modes do not publish footer status', async t => {
  const f = await load('../usage-footer/index.ts');
  t.after(f.close);
  const statusWrites = [];
  f.ctx.ui.setStatus = (...args) => statusWrites.push(args);
  f.ctx.mode = 'json';
  f.ctx.model = { provider: 'openai-codex', id: 'gpt-6-luna' };
  await f.emit('session_start', { reason: 'startup' });
  await f.emit('before_provider_request');
  await f.emit('provider_stream_event', {
    provider: 'openai-codex',
    model: 'gpt-6-luna',
    data: { type: 'codex.rate_limits', rate_limits: { primary: { used_percent: 25 } } },
  });
  await f.emit('session_shutdown');
  assert.deepEqual(statusWrites, []);
});
