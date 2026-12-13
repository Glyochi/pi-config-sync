import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { down, loadTarget, root, target } from "./helpers.mjs";
import { runQuiz } from "./quiz-driver.mjs";

const fixturePath = join(root, "tests/fixtures/key-render-trace.json");

test("RENDER-01: current and final key/render/result traces are identical", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	const single = await runQuiz(f, [down, "\r", "\r"]);
	const multi = await runQuiz(f, [" ", down, " ", down, down, "\r", "\r"], { multiSelect: true, correctAnswer: ["one", "two"] });
	const actual = JSON.parse(JSON.stringify({
		single: { renders: single.renders, updates: single.updates.map((u) => u.details), result: single.result.details },
		multi: { renders: multi.renders, updates: multi.updates.map((u) => u.details), result: multi.result.details },
	}));
	if (target === "current" && process.env.RECORD_CURRENT_TRACE === "1") {
		writeFileSync(fixturePath, `${JSON.stringify(actual, null, 2)}\n`);
	}
	const expected = JSON.parse(readFileSync(fixturePath, "utf8"));
	assert.deepEqual(actual, expected);
});
