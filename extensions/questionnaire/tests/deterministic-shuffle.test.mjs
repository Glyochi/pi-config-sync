import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { down, importTarget, loadTarget, root, target } from "./helpers.mjs";
import { runQuiz } from "./quiz-driver.mjs";

const expected = JSON.parse(readFileSync(join(root, "tests/fixtures/deterministic-shuffle-trace.json"), "utf8"));
const params = {
	question: "Which letter is Beta?", shuffle: true,
	options: [{ label: "Alpha", value: "a" }, { label: "Beta", value: "b" }, { label: "Charlie", value: "c" }],
	correctAnswer: "b", explanation: "Beta is the supplied answer.",
};

function rng() {
	const values = [...expected.rng];
	return () => values.shift() ?? 0;
}

test("QUIZ-01: fixed RNG produces the same display indices and raw grading trace", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	let quiz;
	if (target === "current") {
		quiz = f.tool("learn_quiz");
		const original = Math.random;
		Math.random = rng();
		t.after(() => { Math.random = original; });
	} else {
		const { default: registerLearnQuizTool } = await importTarget("extensions/questionnaire/adapters/learn-quiz.ts");
		const pi = { registerTool(definition) { quiz = definition; } };
		registerLearnQuizTool(pi, rng());
		assert.ok(quiz, "quiz adapter did not register");
	}
	const run = await runQuiz(f, [down, "\r", "\r"], params, quiz);
	assert.deepEqual(run.updates[0].details.options.map((o) => o.label), expected.display.map((o) => o.label));
	assert.deepEqual(run.result.details.options, expected.display.map(({ index, label }) => ({ index, label })));
	assert.deepEqual(run.result.details.correctIndices, expected.correctIndices);
	assert.deepEqual(run.result.details.answers, [expected.answer]);
	assert.equal(run.result.details.correct, true);
});
