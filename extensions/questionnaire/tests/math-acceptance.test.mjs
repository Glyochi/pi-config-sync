import assert from "node:assert/strict";
import test from "node:test";
import { loadTarget, theme } from "./helpers.mjs";
import { runQuiz } from "./quiz-driver.mjs";

const mathParams = {
	question: String.raw`Point $A$ has $x=240$ and details use \(f(x)\)?`,
	details: String.raw`Use $d=x_L-x_R$ and \(y^2\).`,
	options: [
		{ label: String.raw`\(20\) pixels right`, value: String.raw`$d$`, description: String.raw`Use $x_R+20$` },
		{ label: String.raw`\(20\) pixels left`, value: "other", description: String.raw`Use $x_R-20$` },
	],
	correctAnswer: String.raw`$d$`,
	explanation: String.raw`Since $260-240=20$, the answer is \(20\) pixels right.`,
	shuffle: false,
};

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
	const call = quiz.renderCall(params, theme).render(100).join("\n");
	assert.ok(call.includes("Point A has x = 240"), call);
	const renderedResult = quiz.renderResult(result, {}, theme).render(100).join("\n");
	assert.ok(renderedResult.includes("Since 260-240 = 20"), renderedResult);
}

function assertRawQuizResult({ result }, params) {
	assert.equal(result.details.correct, true);
	assert.equal(result.details.question, params.question);
	assert.equal(result.details.context, params.details);
	assert.equal(result.details.explanation, params.explanation);
	assert.equal(result.details.answers[0].label, params.options[0].label);
	assert.equal(result.details.answers[0].value, params.options[0].value);
	assert.equal(result.details.options[0].label, params.options[0].label);
	assert.ok(result.content[0].text.includes(params.explanation));
}

test("MATH-02/04: single-select quiz displays inline math but returns raw LaTeX and raw grading values", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	const run = await runQuiz(f, ["\r", "\r"], mathParams);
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

test("MATH-01/04: RPC preference prompts display inline math while answers remain raw", async (t) => {
	const f = await loadTarget(); t.after(f.close);
	f.ctx.mode = "rpc";
	let seenTitle = "";
	let seenOptions = [];
	f.ctx.ui.select = async (title, options) => { seenTitle = title; seenOptions = options; return options[0]; };
	f.ctx.ui.input = async () => { throw new Error("not requested"); };
	const params = { questions: [{ header: "Math", question: String.raw`Pick $A$?`, options: [
		{ label: String.raw`\(20\) pixels`, description: String.raw`Use $x^2$` },
		{ label: "Other choice", description: "Plain" },
	] }] };
	const result = await f.tool("ask_user_question").execute("rpc-math", params, undefined, undefined, f.ctx);
	assert.ok(seenTitle.includes("Pick A?"), seenTitle);
	assert.ok(seenOptions[0].includes("20 pixels"), seenOptions[0]);
	assert.ok(seenOptions[0].includes("Use x²"), seenOptions[0]);
	assert.equal(result.details.answers[0].question, params.questions[0].question);
	assert.equal(result.details.answers[0].answer, params.questions[0].options[0].label);
});
