import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sdk } from '../extensions/learn/tests/helpers.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
test('fresh and reloaded resource surfaces retain the normal main agent and constrained helpers', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'pi-surface-')); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const settings = JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'));
  assert.equal(settings.packages.length, 5);
  assert.ok(settings.packages.every(p => !/pi-subagents|pi-toggle-skills/.test(p)));
  assert.ok(settings.packages.includes('npm:pi-nvim@0.2.5'));
  assert.equal(settings.compaction.enabled, false);
  assert.equal(settings.followUpMode, 'all');
  const loader = new sdk.DefaultResourceLoader({ cwd, agentDir: root, settingsManager: sdk.SettingsManager.inMemory(settings), noContextFiles: true });
  for (let pass = 0; pass < 2; pass++) {
    await loader.reload();
    const loaded = loader.getExtensions();
    assert.deepEqual(loaded.errors, []);
    const commands = loaded.extensions.flatMap(e => [...e.commands.keys()]);
    const tools = loaded.extensions.flatMap(e => [...e.tools.keys()]);
    assert.equal(new Set(commands).size, commands.length, 'duplicate commands');
    assert.equal(new Set(tools).size, tools.length, 'duplicate tools');
    for (const name of ['agents', 'abort', 'pin-packages', 'permissions', 'undo', 'redo', 'undo-cleanup', 'gitsync', 'pi-nvim-info', 'learn-log', 'learn-unlog', 'learn-doctor']) assert.ok(commands.includes(name), name);
    for (const name of ['ask', 'plan', 'build', 'toggle-skills', 'run', 'council', 'parallel-review']) assert.ok(!commands.includes(name), name);
    for (const name of ['subagent', 'subagents_enable', 'bg_wait', 'subagent_supervisor', 'plan_create', 'plan_status']) assert.ok(!tools.includes(name), name);
    for (const name of ['agent_types', 'agent_spawn', 'agent_status', 'agent_steer', 'agent_stop', 'agent_output', 'ask_user_question', 'learn_quiz', 'learn_checkpoint', 'learn_status', 'learn_write_mermaid', 'learn_edit_mermaid', 'learn_render_mermaid', 'learn_write_svg', 'learn_edit_svg', 'learn_render_svg']) assert.ok(tools.includes(name), name);
    assert.equal(loader.getPrompts().prompts.length, 0);
    const { skills, diagnostics } = loader.getSkills();
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(skills.map(s => s.name).sort(), ['feature-consensus', 'grill-me', 'learn-teach', 'learn-visualize', 'map', 'vis-map']);
    for (const skill of skills) assert.equal(skill.disableModelInvocation, ['map', 'learn-teach', 'learn-visualize'].includes(skill.name), skill.name);
    for (const e of loaded.extensions) assert.ok(!e.path.includes('/retired/'), e.path);
  }
});
