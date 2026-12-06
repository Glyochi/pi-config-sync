import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { branchBlocks } from "../log-format.ts";
import { load, root, sdk } from "./helpers.mjs";

const agentDir = resolve(root, "../..");

test("all toolkit commands, tools, and the extension package share the learn prefix", async (t) => {
	const f = await load(); t.after(f.close);
	assert.equal(basename(root), "learn");
	assert.deepEqual([...f.extension.commands.keys()].sort(), ["learn-doctor", "learn-log", "learn-unlog"]);
	assert.deepEqual([...f.extension.tools.keys()].sort(), ["learn_checkpoint", "learn_edit_mermaid", "learn_edit_svg", "learn_quiz", "learn_render_mermaid", "learn_render_svg", "learn_status", "learn_write_mermaid", "learn_write_svg"]);
	for (const { definition } of f.extension.tools.values()) assert.ok(definition.label.startsWith("Learn "));
	const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
	assert.equal(manifest.name, "learn-toolkit");
	assert.equal(lock.name, manifest.name);
	assert.equal(lock.packages[""].name, manifest.name);
	const info = await f.tool("learn_status").execute("info", {}, undefined, undefined, f.ctx);
	assert.ok(info.details.teachingSkillPath.endsWith(join("skills", "learn-teach", "SKILL.md")));
});

test("prefixed skills are discoverable with article advertised and interactive skills explicit-only", async (t) => {
	const f = await load(); t.after(f.close);
	const loader = new sdk.DefaultResourceLoader({
		cwd: f.ctx.cwd, agentDir: join(f.ctx.cwd, "agent"),
		settingsManager: sdk.SettingsManager.inMemory({ packages: [] }),
		noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
		additionalSkillPaths: ["learn-explain", "learn-teach", "learn-visualize"].map((name) => join(agentDir, "skills", name)),
	});
	await loader.reload();
	const { skills, diagnostics } = loader.getSkills();
	assert.deepEqual(diagnostics, []);
	assert.deepEqual(skills.map((skill) => skill.name).sort(), ["learn-explain", "learn-teach", "learn-visualize"]);
	for (const skill of skills) {
		assert.equal(Boolean(skill.disableModelInvocation), skill.name !== "learn-explain");
		assert.equal(basename(dirname(skill.filePath)), skill.name);
	}
});

test("the main agent owns visual tools while skills allow bounded source drafting", async (t) => {
	const f = await load(); t.after(f.close);
	for (const kind of ["mermaid", "svg"]) {
		for (const verb of ["write", "edit", "render"]) {
			const tool = f.tool(`learn_${verb}_${kind}`);
			assert.equal(tool.executionMode, "sequential");
			assert.doesNotMatch(tool.description, /child|subagent/);
		}
	}
	for (const name of ["learn-explain", "learn-teach", "learn-visualize"]) {
		const skill = readFileSync(join(agentDir, "skills", name, "SKILL.md"), "utf8");
		assert.doesNotMatch(skill, /learn\.researcher|maker subagent|subagents_enable|subagent\(/);
		assert.match(skill, /prefer (?:\*\*)?Mermaid/i);
		assert.match(skill, /helpers may draft diagram source or illustrative-script text/i);
		assert.match(skill, /Main (?:retains|owns|reviews)/);
		assert.match(skill, /writer\/worktree rules/);
		assert.match(skill, /drafting is not (?:permission to execute scripts|permission to run them|execution authorization)/i);
	}
});

test("article instruction contracts preserve progressive prose and avoid interactive lesson setup (not model-compliance tests)", () => {
	const article = readFileSync(join(agentDir, "skills/learn-explain/SKILL.md"), "utf8");
	assert.match(article, /one complete, tightly scoped explanation in a single response/i);
	assert.match(article, /one running example/i);
	assert.match(article, /one new idea at a time/i);
	assert.match(article, /Read the actual code before explaining it/);
	assert.match(article, /real file\/symbol references/);
	assert.match(article, /without mandatory probes, quizzes/);
	assert.match(article, /Do not turn implementation, debugging, or review into an article/);
	assert.match(article, /Do not start quizzes, logging, or progress companions/);
	assert.match(article, /No `learn_status` call is required for a prose-only article/);
	const teaching = readFileSync(join(agentDir, "skills/learn-teach/SKILL.md"), "utf8");
	assert.match(teaching, /do not apply this skill's mandatory phases to that article/);
	const status = readFileSync(join(root, "index.ts"), "utf8");
	assert.match(status, /Do not activate that workflow for ordinary coding explanations or learn-explain articles/);
});

test("historical quiz results retain identical note marker keys after the tool rename", () => {
	const result = (toolName) => [{ type: "message", message: {
		role: "toolResult", toolName, toolCallId: "same-call", details: {
			status: "answered", question: "A or B?", options: [{ index: 1, label: "A" }, { index: 2, label: "B" }],
			answers: [{ index: 1, label: "A" }], correctIndices: [1], correct: true, explanation: "A is correct.",
		},
	} }];
	const legacy = branchBlocks(result("quiz"));
	assert.equal(legacy.length, 2);
	assert.deepEqual(branchBlocks(result("learn_quiz")), legacy);
});
