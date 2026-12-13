import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sdk } from '../extensions/learn/tests/helpers.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
test('static prompt and skill wording contracts (not evidence that models follow instructions)', () => {
  const guidance = readFileSync(join(root, 'extensions/agents/index.ts'), 'utf8');
  const skill = readFileSync(join(root, 'skills/feature-consensus/SKILL.md'), 'utf8');
  const docs = [
    readFileSync(join(root, 'extensions/agents/BEHAVIOR.md'), 'utf8'),
    readFileSync(join(root, 'extensions/agents/README.md'), 'utf8'),
    readFileSync(join(root, 'README.md'), 'utf8'),
  ];
  assert.match(guidance, /only remaining dependency is healthy pending helper work\/results/i);
  assert.match(guidance, /briefly end it as PENDING, not task-complete/i);
  assert.match(guidance, /automatic result delivery can resume this main task without the user saying continue/i);
  assert.match(guidance, /Main has no agent_pause/i);
  assert.match(guidance, /Restart\/navigation leaves helpers paused until explicit input/i);
  assert.match(guidance, /read known files directly/i);
  assert.match(guidance, /Optionally delegate broad\/unmapped local exploration to Scout/i);
  assert.match(guidance, /Do not force a search stage before clear broad delegation/i);
  assert.match(skill, /separate planner/i);
  assert.match(skill, /fresh independent\s+reviewers/i);
  assert.match(skill, /issue ledger/i);
  assert.match(skill, /sends the planner\s+findings only when they require planning\/design\/requirements\/tradeoff decisions\s+or present a dispute\/unresolved objection/i);
  assert.match(skill, /Send unambiguous code\/test repairs within the approved plan\s+directly to the \*\*existing\*\* worker, without a planner turn/i);
  assert.doesNotMatch(skill, /sends the planner a concise, actionable report/i);
  assert.doesNotMatch(skill, /Send the planner concise issue reports/i);
  assert.match(skill, /Do not seek an\s+empty planner acknowledgement/i);
  assert.match(skill, /a plan PASS\s+never passes the implementation/i);
  assert.match(skill, /artifact, requirements, criterion\/rubric,\s+and material evidence are unchanged/i);
  assert.match(skill, /same final artifact version/i);
  for (const doc of docs) {
    assert.match(doc, /PENDING/i);
    assert.match(doc, /Scout/i);
    assert.match(doc, /model compliance/i);
  }
});

test('fresh and reloaded resource surfaces retain the normal main agent and constrained helpers', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'pi-surface-')); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const settings = JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'));
  assert.equal(settings.packages.length, 4);
  assert.ok(settings.packages.every(p => !p.includes('rpiv-ask-user-question')));
  assert.ok(settings.packages.every(p => !/pi-subagents|pi-toggle-skills/.test(p)));
  assert.ok(settings.packages.includes('npm:pi-nvim@0.2.5'));
  assert.equal(settings.compaction.enabled, false);
  assert.equal(settings.followUpMode, 'all');
  const loader = new sdk.DefaultResourceLoader({ cwd, agentDir: root, settingsManager: sdk.SettingsManager.inMemory(settings), noContextFiles: true });
  for (let pass = 0; pass < 2; pass++) {
    await loader.reload();
    const loaded = loader.getExtensions();
    assert.deepEqual(loaded.errors, []);
    assert.ok(loaded.extensions.some(e => e.path.includes('/extensions/questionnaire/')), 'standalone questionnaire toolkit loaded');
    const commands = loaded.extensions.flatMap(e => [...e.commands.keys()]);
    const tools = loaded.extensions.flatMap(e => [...e.tools.keys()]);
    assert.equal(new Set(commands).size, commands.length, 'duplicate commands');
    assert.equal(new Set(tools).size, tools.length, 'duplicate tools');
    assert.equal(tools.filter(name => name === 'ask_user_question').length, 1, 'exactly one preference adapter');
    assert.equal(tools.filter(name => name === 'learn_quiz').length, 1, 'exactly one quiz adapter');
    for (const name of ['agents', 'abort', 'pin-packages', 'permissions', 'undo', 'redo', 'undo-cleanup', 'gitsync', 'pi-nvim-info', 'learn-log', 'learn-unlog', 'learn-doctor']) assert.ok(commands.includes(name), name);
    for (const name of ['ask', 'plan', 'build', 'toggle-skills', 'run', 'council', 'parallel-review']) assert.ok(!commands.includes(name), name);
    for (const name of ['subagent', 'subagents_enable', 'bg_wait', 'subagent_supervisor', 'plan_create', 'plan_status']) assert.ok(!tools.includes(name), name);
    for (const name of ['agent_types', 'agent_spawn', 'agent_status', 'agent_steer', 'agent_stop', 'agent_output', 'ask_user_question', 'learn_quiz', 'learn_checkpoint', 'learn_status', 'learn_write_mermaid', 'learn_edit_mermaid', 'learn_render_mermaid', 'learn_write_svg', 'learn_edit_svg', 'learn_render_svg']) assert.ok(tools.includes(name), name);
    assert.equal(loader.getPrompts().prompts.length, 0);
    const { skills, diagnostics } = loader.getSkills();
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(skills.map(s => s.name).sort(), ['feature-consensus', 'grill-me', 'learn-explain', 'learn-teach', 'learn-visualize', 'map', 'vis-map']);
    for (const skill of skills) assert.equal(skill.disableModelInvocation, ['map', 'learn-teach', 'learn-visualize'].includes(skill.name), skill.name);
    for (const e of loaded.extensions) assert.ok(!e.path.includes('/retired/'), e.path);
  }
});
