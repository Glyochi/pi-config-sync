import assert from "node:assert/strict";
import test from "node:test";
import { importTarget, keybindings, target, terminal, theme } from "./helpers.mjs";

test("quiz policy exposes deterministic pure ordering and exact-set transitions", async (t) => {
	if (target === "current") return t.skip("direct policy boundary is new");
	const { isCorrect, shuffleOptions } = await importTarget("extensions/questionnaire/engine/policies/quiz/policy.ts");
	assert.equal(isCorrect([2, 1], [1, 2]), true);
	assert.equal(isCorrect([1], [1, 2]), false);
	const options = [{ label: "A", value: "a" }, { label: "B", value: "b" }, { label: "C", value: "c" }];
	const values = [0.1, 0.8];
	assert.deepEqual(shuffleOptions(options, () => values.shift() ?? 0).map((o) => o.value), ["c", "b", "a"]);
	assert.deepEqual(options.map((o) => o.value), ["a", "b", "c"]);
});

test("quiz policy drives single-select feedback without loading the public adapter", async (t) => {
	if (target === "current") return t.skip("direct policy boundary is new");
	const { askSingleChoice } = await importTarget("extensions/questionnaire/engine/policies/quiz/policy.ts");
	const ctx = { mode: "tui", ui: {
		onTerminalInput: () => () => {},
		custom: (factory, options) => new Promise((resolve) => {
			const component = factory(terminal(), theme, keybindings(), resolve);
			options.onHandle?.({ isHidden: () => false, isFocused: () => true, setHidden() {} });
			component.handleInput("\x1b[B");
			component.handleInput("\r");
			component.handleInput("\r");
		}),
	} };
	const options = [{ label: "One", value: "one" }, { label: "Two", value: "two" }];
	const result = await askSingleChoice(ctx, "Question?", undefined, options, [2], "Two is correct.");
	assert.equal(result.dontKnow, false);
	assert.deepEqual(result.answers, [{ label: "Two", value: "two", index: 2 }]);
});
