import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { down, importTarget, keybindings, loadTarget, temporary, terminal, theme, tuiModule } from "./helpers.mjs";
import { baseQuiz, runQuiz } from "./quiz-driver.mjs";

const askParams = {
	questions: [{
		header: "Choice", question: "Choose one?",
		options: [{ label: "Alpha", description: "First" }, { label: "Beta", description: "Second", preview: "raw **preview**" }],
	}],
};

async function fixture(t) {
	const f = await loadTarget();
	t.after(f.close);
	return f;
}

async function runAskTui(f, params, keys, options = {}) {
	let removed = 0;
	const renders = [];
	let rawInput;
	f.ctx.ui.onTerminalInput = (handler) => { rawInput = handler; return () => { removed++; }; };
	f.ctx.ui.custom = (factory, customOptions) => new Promise((resolve) => {
		const component = factory(terminal(), theme, keybindings(), resolve);
		const handle = { hidden: false, focused: true, isHidden() { return this.hidden; }, isFocused() { return this.focused; }, setHidden(value) { this.hidden = value; } };
		customOptions.onHandle?.(handle);
		options.inspect?.({ rawInput, handle, component });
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
	const result = await f.tool("ask_user_question").execute("ask-parity", params, undefined, undefined, f.ctx);
	assert.equal(removed, 1);
	return { result, renders, rawInput };
}

test("CONTRACT-01/02: public tools and preference validation retain their contracts", async (t) => {
	const f = await fixture(t);
	assert.deepEqual([...f.tools.keys()].sort(), ["ask_user_question", "learn_quiz"]);
	const ask = f.tool("ask_user_question");
	assert.equal(ask.parameters.properties.questions.maxItems, 4);
	assert.equal(ask.parameters.properties.questions.items.properties.options.maxItems, 4);
	f.ctx.ui.custom = () => { throw new Error("validation must not open UI"); };
	const invalid = await ask.execute("invalid", { questions: [] }, undefined, undefined, f.ctx);
	assert.equal(invalid.details.cancelled, true);
	assert.equal(invalid.details.error, "no_questions");
	const reserved = await ask.execute("reserved", { questions: [{ ...askParams.questions[0], options: [{ label: "Other", description: "x" }, { label: "Beta", description: "y" }] }] }, undefined, undefined, f.ctx);
	assert.equal(reserved.details.error, "reserved_label");
});

test("CONTRACT-03/QUIZ-04: invalid quiz and host paths fail safely without UI or secrets", async (t) => {
	const f = await fixture(t);
	f.ctx.ui.custom = () => { throw new Error("must not open UI"); };
	const quiz = f.tool("learn_quiz");
	for (const override of [{ correctAnswer: "missing" }, { correctAnswer: ["one", "two"] }, { explanation: " " }, { options: [{ label: "One", value: "a" }, { label: "Two", value: "a" }] }]) {
		const result = await quiz.execute("invalid", { ...baseQuiz, ...override }, undefined, undefined, f.ctx);
		assert.equal(result.details.status, "unavailable");
		assert.deepEqual(result.details.correctIndices, []);
		assert.ok(!JSON.stringify(result).includes(baseQuiz.explanation));
	}
	f.ctx.mode = "rpc";
	const result = await quiz.execute("rpc", baseQuiz, undefined, undefined, f.ctx);
	assert.equal(result.details.status, "unavailable");
});

test("QUIZ-01/05: single-select grades correctly and renders feedback without changing raw results", async (t) => {
	const f = await fixture(t);
	const { result, renders, quiz } = await runQuiz(f, [down, "\r", "\r"]);
	assert.equal(result.details.correct, true);
	assert.deepEqual(result.details.correctIndices, [2]);
	assert.equal(result.details.answers[0].label, "Two");
	assert.equal(result.details.answers[0].value, "two");
	assert.ok(renders.at(-1).includes("Two is divisible by two."));
	assert.doesNotThrow(() => quiz.renderResult(result, {}, theme).render(40));
});

test("QUIZ-01: shuffled options grade by value rather than author position", async (t) => {
	const f = await fixture(t);
	const { result } = await runQuiz(f, (options) => [...Array(options.findIndex((o) => o.label === "Two")).fill(down), "\r", "\r"], { shuffle: true });
	assert.equal(result.details.correct, true);
	assert.equal(result.details.options[result.details.correctIndices[0] - 1].label, "Two");
});

test("QUIZ-02/03: multi-select exact-set grading, uncertainty, and notes remain distinct", async (t) => {
	const f = await fixture(t);
	const correct = await runQuiz(f, ["\t", "reasoning", "\r", " ", down, " ", down, down, "\r", "\r"], { multiSelect: true, correctAnswer: ["one", "two"] });
	assert.equal(correct.result.details.correct, true);
	assert.equal(correct.result.details.note, "reasoning");
	const partial = await runQuiz(f, [" ", down, down, down, "\r", "\r"], { multiSelect: true, correctAnswer: ["one", "two"] });
	assert.equal(partial.result.details.correct, false);
	const unknown = await runQuiz(f, [down, down, "\r", "\r"]);
	assert.equal(unknown.result.details.dontKnow, true);
	assert.deepEqual(unknown.result.details.answers, []);
});

test("QUIZ-02: multi-select uncertainty is exclusive in both directions", async (t) => {
	const f = await fixture(t);
	const multi = { multiSelect: true, correctAnswer: ["one", "two"] };
	const unknown = await runQuiz(f, [" ", down, down, " ", down, "\r", "\r"], multi);
	assert.equal(unknown.result.details.dontKnow, true);
	assert.deepEqual(unknown.result.details.answers, []);
	const real = await runQuiz(f, [down, down, " ", "\x1b[A", "\x1b[A", " ", down, down, down, "\r", "\r"], multi);
	assert.equal(real.result.details.dontKnow, false);
	assert.deepEqual(real.result.details.answers.map((a) => a.value), ["one"]);
});

test("CONTRACT-03: JSON-string correctAnswer retains exact-set coercion", async (t) => {
	const f = await fixture(t);
	const { result } = await runQuiz(f, [" ", down, " ", down, down, "\r", "\r"], { multiSelect: true, correctAnswer: '["one","two"]' });
	assert.equal(result.details.correct, true);
	assert.deepEqual(result.details.answers.map((a) => a.value), ["one", "two"]);
});

test("QUIZ-06: PgUp/PgDn scroll the bounded quiz viewport without changing selection", async (t) => {
	const f = await fixture(t);
	const options = Array.from({ length: 8 }, (_, i) => ({ label: `Option ${i + 1}`, value: `v${i + 1}`, description: `Description ${i + 1} with additional wrapping text` }));
	const run = await runQuiz(f, ["\x1b[6~", "\x1b[5~", "\r", "\r"], { options, correctAnswer: "v1" });
	assert.equal(run.result.details.correct, true);
	assert.notEqual(run.renders[1], run.renders[2]);
	assert.equal(run.result.details.answers[0].value, "v1");
});

test("QUIZ-04: cancellation never reveals the answer", async (t) => {
	const f = await fixture(t);
	const { result } = await runQuiz(f, ["\x1b"]);
	assert.equal(result.details.status, "cancelled");
	assert.deepEqual(result.details.correctIndices, []);
	assert.equal(result.details.explanation, undefined);
});

test("ASK-01/06: TUI option selection preserves raw answer and preview", async (t) => {
	const f = await fixture(t);
	const { result } = await runAskTui(f, askParams, [down, "\r"]);
	assert.equal(result.details.cancelled, false);
	assert.equal(result.details.answers[0].kind, "option");
	assert.equal(result.details.answers[0].answer, "Beta");
	assert.equal(result.details.answers[0].preview, "raw **preview**");
	assert.ok(result.content[0].text.includes("selected preview: raw **preview**"));
});

test("ASK-02: two question tabs reach review and submit in order", async (t) => {
	const f = await fixture(t);
	const params = { questions: [askParams.questions[0], { ...askParams.questions[0], header: "Second", question: "Choose again?" }] };
	const { result, renders } = await runAskTui(f, params, ["\r", "\r", "\r"]);
	assert.equal(result.details.cancelled, false);
	assert.deepEqual(result.details.answers.map((a) => a.questionIndex), [0, 1]);
	assert.ok(renders.some((text) => text.includes("Review")));
});

test("ASK-03: multi-select toggles in authored order and commits on Next", async (t) => {
	const f = await fixture(t);
	const params = { questions: [{ ...askParams.questions[0], multiSelect: true }] };
	const { result } = await runAskTui(f, params, [" ", down, " ", down, down, "\r"]);
	assert.equal(result.details.answers[0].kind, "multi");
	assert.deepEqual(result.details.answers[0].selected, ["Alpha", "Beta"]);
});

test("ASK-04/05: custom drafts and per-question notes remain raw", async (t) => {
	const f = await fixture(t);
	const { result } = await runAskTui(f, askParams, ["n", "note text", "\r", down, down, "raw text", "\r"]);
	assert.equal(result.details.answers[0].kind, "custom");
	assert.equal(result.details.answers[0].answer, "raw text");
	assert.equal(result.details.answers[0].notes, "note text");
});

test("ASK-07: collapse raw-input focus and press/repeat/release guards remain stable", async (t) => {
	const f = await fixture(t);
	const press = "\x1b[93;5u", repeat = "\x1b[93;5:2u", release = "\x1b[93;5:3u";
	const { result } = await runAskTui(f, askParams, ["\x1b"], {
		inspect: ({ rawInput, handle }) => {
			assert.deepEqual(rawInput(press), { consume: true });
			assert.equal(handle.hidden, true);
			assert.deepEqual(rawInput(repeat), { consume: true });
			assert.equal(handle.hidden, true);
			assert.deepEqual(rawInput(release), { consume: true });
			assert.equal(handle.hidden, true);
			assert.deepEqual(rawInput(press), { consume: true });
			assert.equal(handle.hidden, false);
			handle.focused = false;
			assert.equal(rawInput(press), undefined);
			assert.equal(handle.hidden, false);
			handle.focused = true;
		},
	});
	assert.equal(result.details.cancelled, true);
});

test("ASK-05: Submit-tab global notes preserve raw text", async (t) => {
	const f = await fixture(t);
	const params = { questions: [askParams.questions[0], { ...askParams.questions[0], header: "Second", question: "Choose again?" }] };
	const { result } = await runAskTui(f, params, ["\r", "\r", "n", "global note", "\r", "\r"]);
	assert.equal(result.details.globalNote, "global note");
	assert.ok(result.content[0].text.includes("global note: global note."));
});

test("ASK-08: no-custom-UI backstop retains its structured error", async (t) => {
	const f = await fixture(t);
	f.ctx.ui.custom = async () => undefined;
	const result = await f.tool("ask_user_question").execute("no-custom-ui", askParams, undefined, undefined, f.ctx);
	assert.equal(result.details.cancelled, true);
	assert.equal(result.details.error, "no_custom_ui");
	assert.ok(result.content[0].text.includes("user never saw the questions"));
});

test("ASK-08/09: RPC single, custom, multi, dismissal, events, and raw envelopes", async (t) => {
	const f = await fixture(t);
	f.ctx.mode = "rpc";
	const eventTrace = [];
	f.events.on("rpiv:ask-user:prompt", (payload) => eventTrace.push(["prompt", payload.questions.length]));
	f.events.on("rpiv:ask-user:blocked", (payload) => eventTrace.push(["blocked", payload.active]));
	f.ctx.ui.select = async (_title, options) => options[1];
	f.ctx.ui.input = async () => { throw new Error("not requested"); };
	const single = await f.tool("ask_user_question").execute("rpc-single", askParams, undefined, undefined, f.ctx);
	assert.equal(single.details.answers[0].answer, "Beta");
	assert.equal(single.details.answers[0].preview, "raw **preview**");
	assert.deepEqual(eventTrace, [["prompt", 1], ["blocked", true], ["blocked", false]]);

	f.ctx.ui.select = async (_title, options) => options.at(-1);
	f.ctx.ui.input = async () => "typed raw";
	const custom = await f.tool("ask_user_question").execute("rpc-custom", askParams, undefined, undefined, f.ctx);
	assert.equal(custom.details.answers[0].kind, "custom");
	assert.equal(custom.details.answers[0].answer, "typed raw");

	f.ctx.ui.input = async () => "2, 1,2";
	const multi = await f.tool("ask_user_question").execute("rpc-multi", { questions: [{ ...askParams.questions[0], multiSelect: true }] }, undefined, undefined, f.ctx);
	assert.deepEqual(multi.details.answers[0].selected, ["Beta", "Alpha"]);
	f.ctx.ui.input = async () => "";
	const empty = await f.tool("ask_user_question").execute("rpc-empty", { questions: [{ ...askParams.questions[0], multiSelect: true }] }, undefined, undefined, f.ctx);
	assert.deepEqual(empty.details.answers[0].selected, []);
	f.ctx.ui.select = async () => undefined;
	const dismissed = await f.tool("ask_user_question").execute("rpc-dismiss", askParams, undefined, undefined, f.ctx);
	assert.equal(dismissed.details.cancelled, true);
});

test("EDIT-01/02: external-editor success replaces raw draft and pending input is locked", async (t) => {
	const f = await fixture(t);
	const { QuestionnaireSession } = await importTarget("extensions/questionnaire/workflow/questionnaire-session.ts");
	let resolveEditor;
	let launches = 0;
	const edited = new Promise((resolve) => { resolveEditor = resolve; });
	const items = [[{ kind: "option", label: "Alpha" }, { kind: "option", label: "Beta" }, { kind: "other", label: "Type something." }]];
	let outcome;
	const session = new QuestionnaireSession({
		tui: terminal(), theme, params: askParams, itemsByTab: items, done: (result) => { outcome = result; }, keybindings: keybindings(),
		editInput: () => { launches++; return edited; }, collapseKey: "ctrl+]", canReopenWhileHidden: true,
	});
	session.component.handleInput(down);
	session.component.handleInput(down);
	session.component.handleInput("draft");
	session.component.handleInput("\x07");
	session.component.handleInput("locked");
	session.component.handleInput("\r");
	session.component.handleInput("\x07");
	session.toggleCollapsedExternal();
	assert.equal(launches, 1);
	assert.equal(outcome, undefined);
	resolveEditor("edited $x^2$");
	await new Promise((resolve) => setImmediate(resolve));
	session.component.handleInput("\r");
	assert.equal(outcome.answers[0].answer, "edited $x^2$");
});

test("EDIT-03: rejected external editing retains the original draft and restores input", async (t) => {
	const { QuestionnaireSession } = await importTarget("extensions/questionnaire/workflow/questionnaire-session.ts");
	let rejectEditor;
	const edited = new Promise((_resolve, reject) => { rejectEditor = reject; });
	const items = [[{ kind: "option", label: "Alpha" }, { kind: "option", label: "Beta" }, { kind: "other", label: "Type something." }]];
	let outcome;
	const session = new QuestionnaireSession({
		tui: terminal(), theme, params: askParams, itemsByTab: items, done: (result) => { outcome = result; }, keybindings: keybindings(),
		editInput: () => edited, collapseKey: "ctrl+]", canReopenWhileHidden: true,
	});
	session.component.handleInput(down); session.component.handleInput(down); session.component.handleInput("draft"); session.component.handleInput("\x07");
	rejectEditor(new Error("failed")); await new Promise((resolve) => setImmediate(resolve));
	session.component.handleInput("\r");
	assert.equal(outcome.answers[0].answer, "draft");
});

test("EDIT-03: public adapter reports editor failure and retains the custom draft", async (t) => {
	const f = await fixture(t);
	const failureScript = join(f.ctx.cwd, "fail-editor.mjs");
	writeFileSync(failureScript, "process.exit(9)");
	mkdirSync(join(f.ctx.cwd, ".pi"));
	writeFileSync(join(f.ctx.cwd, ".pi", "settings.json"), JSON.stringify({ externalEditor: `${process.execPath} ${failureScript}` }));
	f.ctx.ui.custom = (factory, customOptions) => new Promise((resolve) => {
		void (async () => {
			const tui = { ...terminal(), stop() {}, start() {} };
			const component = factory(tui, theme, keybindings(), resolve);
			customOptions.onHandle?.({ isHidden: () => false, isFocused: () => true, setHidden() {} });
			component.handleInput(down);
			component.handleInput(down);
			component.handleInput("draft");
			component.handleInput("\x07");
			for (let i = 0; i < 100 && !f.notices.some(([message]) => String(message).includes("External editor failed")); i++) {
				await new Promise((wait) => setTimeout(wait, 5));
			}
			assert.ok(f.notices.some(([message, severity]) => String(message).includes("External editor failed") && severity === "error"));
			component.handleInput("\r");
		})().catch((error) => { throw error; });
	});
	const result = await f.tool("ask_user_question").execute("editor-failure", askParams, undefined, undefined, f.ctx);
	assert.equal(result.details.answers[0].kind, "custom");
	assert.equal(result.details.answers[0].answer, "draft");
});

test("EDIT-04/05/06: actual helper preserves launch order, initial content, newline, and temp-directory cleanup", async (t) => {
	const { editWithExternalEditor } = await importTarget("extensions/questionnaire/workflow/external-editor.ts");
	const directory = temporary(); t.after(() => import("node:fs").then(({ rmSync }) => rmSync(directory, { recursive: true, force: true })));
	const capture = join(directory, "captured.json");
	const lifecycle = join(directory, "lifecycle-state");
	const script = join(directory, "editor.mjs");
	writeFileSync(script, "import fs from 'node:fs'; const file=process.argv[2]; fs.writeFileSync(process.env.CAPTURE, JSON.stringify({file,initial:fs.readFileSync(file,'utf8'),state:fs.readFileSync(process.env.LIFECYCLE,'utf8')})); fs.writeFileSync(file, process.env.OUTPUT);");
	const previous = { CAPTURE: process.env.CAPTURE, OUTPUT: process.env.OUTPUT, LIFECYCLE: process.env.LIFECYCLE };
	t.after(() => { for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value; });
	process.env.CAPTURE = capture;
	process.env.LIFECYCLE = lifecycle;
	const makeTui = (calls) => ({
		stop: () => { calls.push("stop"); writeFileSync(lifecycle, "stopped"); },
		start: () => { calls.push("start"); writeFileSync(lifecycle, "started"); },
		requestRender: (force) => calls.push(`render:${force}`),
	});
	for (const [input, expected] of [["raw", "raw"], ["raw\n", "raw"], ["raw\r\n", "raw"], ["raw\n\n", "raw\n"], ["raw $x^2$\n", "raw $x^2$"]]) {
		process.env.OUTPUT = input;
		const calls = [];
		assert.equal(await editWithExternalEditor(makeTui(calls), `${process.execPath} ${script}`, "draft"), expected);
		assert.deepEqual(calls, ["stop", "start", "render:true"]);
		const recorded = JSON.parse(readFileSync(capture, "utf8"));
		assert.equal(recorded.initial, "draft");
		assert.equal(recorded.state, "stopped");
		assert.equal(existsSync(dirname(recorded.file)), false);
	}
	process.env.OUTPUT = "unused";
	const failureScript = join(directory, "fail.mjs");
	writeFileSync(failureScript, "import fs from 'node:fs'; const file=process.argv[2]; fs.writeFileSync(process.env.CAPTURE, JSON.stringify({file,initial:fs.readFileSync(file,'utf8'),state:fs.readFileSync(process.env.LIFECYCLE,'utf8')})); process.exit(7);");
	const calls = [];
	await assert.rejects(editWithExternalEditor(makeTui(calls), `${process.execPath} ${failureScript}`, "draft"), /exit code 7/);
	assert.deepEqual(calls, ["stop", "start", "render:true"]);
	const failed = JSON.parse(readFileSync(capture, "utf8"));
	assert.equal(failed.initial, "draft");
	assert.equal(failed.state, "stopped");
	assert.equal(existsSync(dirname(failed.file)), false);
});
