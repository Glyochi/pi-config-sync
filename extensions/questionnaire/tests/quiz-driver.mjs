import assert from "node:assert/strict";
import { keybindings, terminal, theme, tuiModule } from "./helpers.mjs";

export const baseQuiz = {
	question: "Which number is even?", shuffle: false,
	options: [{ label: "One", value: "one" }, { label: "Two", value: "two" }],
	correctAnswer: "two", explanation: "Two is divisible by two.",
};

export async function runQuiz(fixture, keys, overrides = {}, quizOverride) {
	const params = { ...baseQuiz, ...overrides };
	const updates = [];
	let removed = 0;
	const renders = [];
	fixture.ctx.ui.onTerminalInput = () => () => { removed++; };
	fixture.ctx.ui.custom = (factory, options) => new Promise((resolve) => {
		assert.equal(options.overlay, true);
		const component = factory(terminal(), theme, keybindings(), resolve);
		options.onHandle?.({ isHidden: () => false, isFocused: () => true, setHidden() {} });
		for (const width of [100, 40, 12]) {
			component.invalidate();
			const lines = component.render(width);
			assert.ok(lines.length <= 24);
			assert.ok(lines.every((line) => tuiModule.visibleWidth(line) <= width));
		}
		const before = component.render(100).join("\n");
		assert.ok(!before.includes(params.explanation));
		renders.push(before);
		const sequence = typeof keys === "function" ? keys(updates.at(-1).details.options) : keys;
		for (const key of sequence) {
			component.handleInput(key);
			renders.push(component.render(100).join("\n"));
		}
	});
	const quiz = quizOverride ?? fixture.tool("learn_quiz");
	const result = await quiz.execute("quiz-parity", params, new AbortController().signal, (update) => updates.push(update), fixture.ctx);
	assert.equal(removed, 1);
	assert.equal(quiz.executionMode, "sequential");
	assert.equal(quiz.exposure, "model-only");
	for (const update of updates) {
		assert.equal(update.details.correctIndices, undefined);
		assert.equal(update.details.explanation, undefined);
		assert.doesNotThrow(() => quiz.renderResult(update, {}, theme).render(60));
	}
	return { params, result, updates, renders, quiz };
}
