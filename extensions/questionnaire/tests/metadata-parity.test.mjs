import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTarget, root, target } from "./helpers.mjs";

const fixturePath = join(root, "tests/fixtures/public-metadata.json");

test("CONTRACT-01: public schemas, descriptions, guidance, exposure, and annotations match exactly", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	const actual = JSON.parse(JSON.stringify(Object.fromEntries(["ask_user_question", "learn_quiz"].map((name) => {
		const tool = f.tool(name);
		return [name, {
			label: tool.label,
			description: tool.description,
			promptSnippet: tool.promptSnippet,
			promptGuidelines: tool.promptGuidelines,
			parameters: tool.parameters,
			executionMode: tool.executionMode,
			exposure: tool.exposure,
			annotations: tool.annotations,
		}];
	}))));
	if (target === "current" && process.env.RECORD_CURRENT_METADATA === "1") writeFileSync(fixturePath, `${JSON.stringify(actual, null, 2)}\n`);
	const expected = JSON.parse(readFileSync(fixturePath, "utf8"));
	assert.deepEqual(actual, expected);
});
