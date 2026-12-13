import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { root } from "./helpers.mjs";

function productionFiles(directory) {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) return productionFiles(path);
		return /\.(?:ts|js|mjs)$/.test(entry.name) ? [path] : [];
	});
}

test("standalone package has no old-extension source imports or workflow-state superset", () => {
	const files = productionFiles(root).filter((path) => !path.includes(`${join(root, "tests")}`));
	assert.ok(files.length > 20);
	for (const file of files) {
		const source = readFileSync(file, "utf8");
		assert.doesNotMatch(source, /extensions\/(?:learn|agents|rpiv-ask-user-question)|\.\.\/\.\.\/agents\/tests/, file);
	}
	const ask = readFileSync(join(root, "ask-user-question.ts"), "utf8");
	const quiz = readFileSync(join(root, "engine/quiz-ui.ts"), "utf8");
	assert.match(ask, /runQuestionnaireSession/);
	assert.match(quiz, /runQuestionnaireSession/);
	const adapter = readFileSync(join(root, "adapters/learn-quiz.ts"), "utf8");
	assert.doesNotMatch(adapter, /let optionIndex|phase: "select"|function renderFeedback|const selected = new Map/);
	assert.match(adapter, /rng: \(\) => number = Math\.random/);
	assert.match(adapter, /shuffleOptions\(options, rng\)/);
	const policy = readFileSync(join(root, "engine/policies/quiz/policy.ts"), "utf8");
	assert.match(policy, /let optionIndex|phase: "select"|function renderFeedback/);
	assert.match(policy, /Math\.floor\(rng\(\) \* \(i \+ 1\)\)/);
	const state = readFileSync(join(root, "workflow/state.ts"), "utf8");
	assert.match(state, /multiSelectChecked: ReadonlySet<string>/);
	assert.match(state, /confirmedOptionIds: ReadonlyMap<number, string>/);
	const router = readFileSync(join(root, "workflow/key-router.ts"), "utf8");
	assert.match(router, /selectedIds: string\[\]/);
	const confirmed = readFileSync(join(root, "workflow/selectors/derivations.ts"), "utf8");
	assert.doesNotMatch(confirmed, /it\.label === prior\.answer/);
	const shell = readFileSync(join(root, "engine/session-shell.ts"), "utf8");
	assert.match(shell, /policy\?\.dispose\?\.\(\)/);
	assert.doesNotMatch(shell, /PreferenceOrQuizState|\bisQuiz\b|\bgraded\b|useQuizNotes/);
});
