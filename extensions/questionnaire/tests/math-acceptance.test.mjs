import assert from "node:assert/strict";
import test from "node:test";
import { importTarget, keybindings, loadTarget, terminal, theme, tuiModule } from "./helpers.mjs";
import { baseQuiz, runQuiz } from "./quiz-driver.mjs";

const { buildQuestionnaireResponse } = await importTarget("extensions/questionnaire/ask-user-question.ts");

const mathParams = {
	question: String.raw`Point $A$ has $x=240$ and details use \(f(x)\)?`,
	details: String.raw`Use $d=x_L-x_R$ and \(y^2\).`,
	options: [
		{ label: String.raw`$20$ pixels right`, value: String.raw`$d$`, description: String.raw`Use $x_R+20$` },
		{ label: String.raw`\(20\) pixels left`, value: "other", description: String.raw`Use $x_R-20$` },
	],
	correctAnswer: String.raw`$d$`,
	explanation: String.raw`Since $260-240=20$, the answer is $20$ pixels right.`,
	shuffle: false,
};

async function runAskTui(f, params, keys) {
	const renders = [];
	f.ctx.ui.onTerminalInput = () => () => {};
	f.ctx.ui.custom = (factory, customOptions) => new Promise((resolve) => {
		const component = factory(terminal(), theme, keybindings(), resolve);
		const handle = { hidden: false, focused: true, isHidden() { return this.hidden; }, isFocused() { return this.focused; }, setHidden(value) { this.hidden = value; } };
		customOptions.onHandle?.(handle);
		renders.push(component.render(100).join("\n"));
		for (const width of [100, 40, 12]) {
			component.invalidate();
			assert.ok(component.render(width).every((line) => tuiModule.visibleWidth(line) <= width));
		}
		for (const key of keys) {
			component.handleInput(key);
			renders.push(component.render(100).join("\n"));
		}
	});
	const result = await f.tool("ask_user_question").execute("ask-math", params, undefined, undefined, f.ctx);
	return { result, renders };
}

function assertQuizMathDisplay({ result, renders, quiz }, params) {
	const initial = renders[0];
	assert.ok(initial.includes("Point A has x = 240"), initial);
	assert.ok(initial.includes("details use f(x)"), initial);
	assert.ok(initial.includes("Use d = x_L-x_R"), initial);
	assert.ok(initial.includes("20 pixels right"), initial);
	assert.ok(initial.includes("Use x_R+20"), initial);
	assert.ok(!initial.includes(String.raw`$A$`), initial);
	assert.ok(!initial.includes(String.raw`\(20\)`), initial);
	const feedback = renders.at(-1);
	assert.ok(feedback.includes("Since 260-240 = 20"), feedback);
	assert.ok(feedback.includes("20 pixels right"), feedback);
	assert.ok(!feedback.includes(String.raw`$20$`), feedback);
	const call = quiz.renderCall(params, theme).render(100).join("\n");
	assert.ok(call.includes("Point A has x = 240"), call);
	const renderedResult = quiz.renderResult(result, {}, theme).render(100).join("\n");
	assert.ok(renderedResult.includes("Since 260-240 = 20"), renderedResult);
	assert.ok(renderedResult.includes("20 pixels right"), renderedResult);
	assert.ok(!renderedResult.includes(String.raw`$20$`), renderedResult);
	if (result.details.note) {
		assert.ok(feedback.includes("Your note: Reason z²"), feedback);
		assert.ok(renderedResult.includes("Reason z²"), renderedResult);
	}
}

function assertRawQuizResult({ result }, params) {
	assert.equal(result.details.correct, true);
	assert.equal(result.details.question, params.question);
	assert.equal(result.details.context, params.details);
	assert.equal(result.details.explanation, params.explanation);
	assert.equal(result.details.answers[0].label, params.options[0].label);
	assert.equal(result.details.answers[0].value, params.options[0].value);
	assert.equal(result.details.options[0].label, params.options[0].label);
	assert.ok(result.content[0].text.includes(params.options[0].label));
	assert.ok(result.content[0].text.includes(params.explanation));
}

test("MATH-02/04: single-select quiz displays inline math but returns raw LaTeX and raw grading values", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	const run = await runQuiz(f, ["\t", "Reason $z^2$", "\r", "\r", "\r"], mathParams);
	assert.equal(run.result.details.note, "Reason $z^2$");
	assert.ok(run.result.content[0].text.includes("Reason $z^2$"));
	assertRawQuizResult(run, mathParams);
	assertQuizMathDisplay(run, mathParams);
});

test("MATH-02/04: multi-select quiz math display preserves exact-set grading and raw values", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	const params = { ...mathParams, multiSelect: true, correctAnswer: [mathParams.options[0].value, "other"] };
	const run = await runQuiz(f, [" ", "\x1b[B", " ", "\x1b[B", "\x1b[B", "\r", "\r"], params);
	assertRawQuizResult(run, params);
	assert.deepEqual(run.result.details.answers.map((a) => a.value), [mathParams.options[0].value, "other"]);
	assertQuizMathDisplay(run, params);
});

test("MATH-02: quiz result fallbacks and status messages project math without mutating raw text", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	const quiz = f.tool("learn_quiz");
	const fallback = { content: [{ type: "text", text: String.raw`Fallback $20$ pixels and $x^2$.` }], details: undefined };
	const fallbackView = quiz.renderResult(fallback, {}, theme).render(100).join("\n");
	assert.ok(fallbackView.includes("Fallback 20 pixels and x²."), fallbackView);
	assert.equal(fallback.content[0].text, String.raw`Fallback $20$ pixels and $x^2$.`);

	const unavailable = await quiz.execute("math-unavailable", { ...baseQuiz, correctAnswer: String.raw`$x^2$` }, undefined, undefined, f.ctx);
	assert.equal(unavailable.details.status, "unavailable");
	const unavailableView = quiz.renderResult(unavailable, {}, theme).render(100).join("\n");
	assert.ok(unavailableView.includes("x²"), unavailableView);
	assert.ok(!unavailableView.includes(String.raw`$x^2$`), unavailableView);
	assert.ok(unavailable.details.message.includes(String.raw`$x^2$`));

	const cancelled = {
		content: [{ type: "text", text: String.raw`Cancelled near $x^2$` }],
		details: { status: "cancelled", message: String.raw`Cancelled near $x^2$` },
	};
	const cancelledView = quiz.renderResult(cancelled, {}, theme).render(100).join("\n");
	assert.ok(cancelledView.includes("x²"), cancelledView);
	assert.ok(!cancelledView.includes(String.raw`$x^2$`), cancelledView);
});

test("MATH-01/04: preference TUI selection, review, and result render paired numeric math without changing raw data", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	const rawQuestion = String.raw`Pick disparity $d=20$?`;
	const rawLabel = String.raw`$20$ pixels`;
	const rawPreview = String.raw`Preview: $z^2$`;
	let promptPayload;
	f.events.on("rpiv:ask-user:prompt", (payload) => { promptPayload = payload; });
	const params = { questions: [
		{ header: "Disparity", question: rawQuestion, options: [
			{ label: rawLabel, description: String.raw`A value of $20$ pixels`, preview: rawPreview },
			{ label: "Alternative", description: "Another choice." },
		] },
		{ header: "Next", question: "Continue?", options: [
			{ label: "Yes", description: "Continue." },
			{ label: "No", description: "Stop." },
		] },
	] };
	const { result, renders } = await runAskTui(f, params, ["\r", "\r", "\r"]);
	const tool = f.tool("ask_user_question");
	assert.ok(renders[0].includes("20 pixels"), renders[0]);
	assert.ok(!renders[0].includes(rawLabel), renders[0]);
	assert.ok(renders.at(-1).includes("20 pixels"), renders.at(-1));
	const displayed = tool.renderResult(result, {}, theme).render(100).join("\n");
	const displayedFlat = displayed.replace(/\s+/g, " ");
	assert.ok(displayedFlat.includes("d = 20"), displayed);
	assert.ok(displayedFlat.includes("20 pixels"), displayed);
	assert.ok(displayedFlat.includes(`selected preview: ${rawPreview}`), displayed);
	assert.ok(!displayed.includes(rawQuestion), displayed);
	assert.equal(result.details.answers[0].answer, rawLabel);
	assert.equal(result.details.answers[0].preview, rawPreview);
	assert.ok(result.content[0].text.includes(rawQuestion));
	assert.ok(result.content[0].text.includes(rawLabel));
	assert.ok(result.content[0].text.includes(rawPreview));
	assert.equal(promptPayload.questions[0].options[0].label, rawLabel);
});

test("MATH-01/04: RPC preference prompts display inline math while answers remain raw", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	f.ctx.mode = "rpc";
	let seenTitle = "";
	let seenOptions = [];
	f.ctx.ui.select = async (title, options) => { seenTitle = title; seenOptions = options; return options[0]; };
	f.ctx.ui.input = async () => { throw new Error("not requested"); };
	const params = { questions: [{ header: "Math", question: String.raw`Pick $A$?`, options: [
		{ label: String.raw`$20$ pixels`, description: String.raw`Use $x^2$` },
		{ label: "Other choice", description: "Plain" },
	] }] };
	const result = await f.tool("ask_user_question").execute("rpc-math", params, undefined, undefined, f.ctx);
	assert.ok(seenTitle.includes("Pick A?"), seenTitle);
	assert.ok(seenOptions[0].includes("20 pixels"), seenOptions[0]);
	assert.ok(!seenOptions[0].includes(String.raw`$20$`), seenOptions[0]);
	assert.ok(seenOptions[0].includes("Use x²"), seenOptions[0]);
	assert.equal(result.details.answers[0].question, params.questions[0].question);
	assert.equal(result.details.answers[0].answer, params.questions[0].options[0].label);
	assert.ok(result.content[0].text.includes(String.raw`$20$ pixels`));
	const displayed = f.tool("ask_user_question").renderResult(result, {}, theme).render(100).join("\n");
	assert.ok(displayed.includes("20 pixels"), displayed);
	assert.ok(!displayed.includes(String.raw`$20$`), displayed);
});

test("MATH-01/04: preference result projects notes but preserves raw values and Markdown preview", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	const rawQuestion = String.raw`Pick $x^2$?`;
	const rawAnswer = String.raw`$20$ pixels`;
	const rawNote = String.raw`Use \(y^2\)`;
	const rawPreview = String.raw`**Preview $z^2$**`;
	const rawGlobalNote = String.raw`Global $w^2$`;
	const params = { questions: [{ header: "Math", question: rawQuestion, options: [
		{ label: rawAnswer, description: "One", preview: rawPreview },
		{ label: "Other", description: "Two" },
	] }] };
	const result = buildQuestionnaireResponse({
		answers: [{ questionIndex: 0, question: rawQuestion, kind: "option", answer: rawAnswer, notes: rawNote, preview: rawPreview }],
		cancelled: false,
		globalNote: rawGlobalNote,
	}, params);
	const displayed = f.tool("ask_user_question").renderResult(result, {}, theme).render(100).join("\n");
	const displayedFlat = displayed.replace(/\s+/g, " ");
	assert.ok(displayedFlat.includes("Pick x²?"), displayed);
	assert.ok(displayedFlat.includes("20 pixels"), displayed);
	assert.ok(displayedFlat.includes("Use y²"), displayed);
	assert.ok(displayedFlat.includes("Global w²"), displayed);
	assert.ok(displayedFlat.includes(`selected preview: ${rawPreview}`), displayed);
	assert.ok(!displayedFlat.includes(rawQuestion), displayed);
	assert.equal(result.details.answers[0].answer, rawAnswer);
	assert.equal(result.details.answers[0].notes, rawNote);
	assert.equal(result.details.globalNote, rawGlobalNote);
	assert.equal(result.details.answers[0].preview, rawPreview);
	assert.ok(result.content[0].text.includes(rawQuestion));
	assert.ok(result.content[0].text.includes(rawAnswer));
	assert.ok(result.content[0].text.includes(rawNote));
	assert.ok(result.content[0].text.includes(rawGlobalNote));
	assert.ok(result.content[0].text.includes(rawPreview));

	const fallback = { content: [{ type: "text", text: String.raw`Fallback $x^2$` }], details: undefined };
	const fallbackView = f.tool("ask_user_question").renderResult(fallback, {}, theme).render(100).join("\n");
	assert.ok(fallbackView.includes("Fallback x²"), fallbackView);
	const cancelled = {
		content: [{ type: "text", text: "User declined to answer questions" }],
		details: { answers: [{ ...result.details.answers[0] }], cancelled: true },
	};
	const cancelledView = f.tool("ask_user_question").renderResult(cancelled, {}, theme).render(100).join("\n");
	assert.ok(cancelledView.includes("User declined to answer questions"), cancelledView);
	assert.ok(!cancelledView.includes("20 pixels"), cancelledView);
});
