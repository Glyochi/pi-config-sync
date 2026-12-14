import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importTarget, target, tuiModule } from "./helpers.mjs";

const { renderInlineMathText } = await importTarget("extensions/questionnaire/view/inline-math.ts");
const { QuestionTabStrategy, SubmitTabStrategy } = await importTarget("extensions/questionnaire/view/tab-content-strategy.ts");
const { WrappingSelect } = await importTarget("extensions/questionnaire/view/components/wrapping-select.ts");
const { MultiSelectView } = await importTarget("extensions/questionnaire/view/components/multi-select-view.ts");
const { routeKey } = await importTarget("extensions/questionnaire/workflow/key-router.ts");
const configModule = await importTarget("extensions/questionnaire/config.ts");

function stripped(text) {
	return text.replace(/\x1b\[[0-9;]*m/g, "");
}

function renderPlain(text) {
	return renderInlineMathText(text);
}

test("local config adapter preserves XDG loading and guidance validation", (t) => {
	const directory = mkdtempSync(join(tmpdir(), "rpiv-question-config-"));
	const previous = process.env.XDG_CONFIG_HOME;
	t.after(() => {
		if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
		else process.env.XDG_CONFIG_HOME = previous;
		rmSync(directory, { recursive: true, force: true });
	});
	process.env.XDG_CONFIG_HOME = directory;
	const configDirectory = join(directory, "rpiv-ask-user-question");
	mkdirSync(configDirectory, { recursive: true });
	writeFileSync(join(configDirectory, "config.json"), JSON.stringify({ collapseKey: "alt+o" }), "utf8");
	assert.equal(configModule.loadConfig().collapseKey, "alt+o");
	assert.deepEqual(configModule.validateGuidanceFields({ promptSnippet: "", promptGuidelines: ["ok", 7], description: "guide" }), { description: "guide" });
});

test("converts supported inline math and preserves non-math text", () => {
	assert.equal(renderPlain("Area: $\\pi r^2$"), "Area: π r²");
	assert.equal(renderPlain("Function $f(x)$"), "Function f(x)");
	assert.equal(renderPlain("Inline \\(x^2\\)"), "Inline x²");
	assert.equal(renderPlain("$\\frac{1}{2}$"), "1/2");
	assert.equal(renderPlain("Disparity: $20$ pixels"), "Disparity: 20 pixels");
	assert.equal(renderPlain("Rate: $12.5$ Hz"), "Rate: 12.5 Hz");
});

test("renders transpose markers as upright superscript T inside explicit inline math", () => {
	assert.equal(renderPlain(String.raw`Column \((u_i,v_i,1)^T\)`), "Column (uᵢ,vᵢ,1)ᵀ");
	assert.equal(renderPlain(String.raw`Column $x^{\mathsf T}$`), "Column xᵀ");
	assert.equal(renderPlain(String.raw`Column \((u_i,v_i,1)^\top\)`), "Column (uᵢ,vᵢ,1)ᵀ");
	assert.equal(renderPlain("(uᵢ,vᵢ,1)^T"), "(uᵢ,vᵢ,1)^T");
});

test("keeps currency, code, escaped delimiters, and display-math blocks literal", () => {
	for (const source of ["$20", "$5.00", "$20.00", "$5 and $10", "$5-$10", "$5–$10", "$5 to $10", String.raw`\$20$`, String.raw`\$20\$`, "`$20$`", "```ts\n$20$\n```", "```tex\n$x^2$\n````", "$$x^2$$", "$$20$$", "$$\n$x^2$\n$$", "\\[\n$x^2$\n\\]", "\\[20\\]"]) {
		assert.equal(renderPlain(source), source, source);
	}
	const backslashBeforeCloser = "`$x^2$" + "\\" + "`";
	assert.equal(renderPlain(backslashBeforeCloser), backslashBeforeCloser);
});

test("reconsiders a rejected currency opener so a later inline formula renders", () => {
	assert.equal(renderPlain("$5 and $x^2$"), "$5 and x²");
	assert.equal(renderPlain("$$\n$x^2$\n$$ and $y^2$"), "$$\n$x^2$\n$$ and y²");
});

test("leaves unmatched, unsupported, and multi-row inline spans verbatim", () => {
	for (const source of [
		"Unmatched $x^2",
		"Unmatched \\(x^2",
		"$\\unknowncommand{x}$",
		String.raw`$\begin{pmatrix}a&b\\c&d\end{pmatrix}$`,
	]) {
		assert.equal(renderPlain(source), source, source);
	}
});

test("question heading uses the display formatter without changing question data", () => {
	const question = { question: "What is $x^2$?", header: "Math", options: [] };
	const strategy = new QuestionTabStrategy({
		theme: { bold: (text) => text, fg: (_color, text) => text, bg: (_color, text) => text },
		questions: [question],
		getPreviewPane: () => new tuiModule.Text("preview", 0, 0),
		tabsByIndex: [],
		notesInput: new tuiModule.Text("", 0, 0),
		isMulti: true,
		getCurrentBodyHeight: () => 0,
		collapseKey: "off",
	});
	const rows = strategy.headingRows({ currentTab: 0 });
	assert.match(stripped(rows[0].render(48).join("")), /What is x²\?/);
	assert.equal(question.question, "What is $x^2$?");
});

test("submit answer summary displays inline math without mutating the answer", () => {
	const rawAnswer = "Computed value: $x^2$";
	const rawNotes = String.raw`Note: \(y^2\)`;
	const rawGlobalNote = String.raw`Global: $z^2$`;
	const answer = { kind: "option", answer: rawAnswer, notes: rawNotes };
	const question = { question: "Compute x squared", header: "Result", options: [] };
	const strategy = new SubmitTabStrategy({
		theme: { fg: (_color, text) => text, bold: (text) => text },
		questions: [question],
		submitPicker: undefined,
		notesInput: new tuiModule.Text("", 0, 0),
	});
	const state = { answers: new Map([[0, answer]]), notesByTab: new Map([[1, rawGlobalNote]]), notesVisible: false };
	const rendered = stripped(strategy.bodyComponent(state).render(60).join("\n"));
	assert.match(rendered, /Computed value: x²/);
	assert.match(rendered, /notes: Note: y²/);
	assert.match(rendered, /Global: z²/);
	assert.equal(state.answers.get(0).answer, rawAnswer);
	assert.equal(state.answers.get(0).notes, rawNotes);
	assert.equal(state.notesByTab.get(1), rawGlobalNote);
});

test("single- and multi-select rows display math while retaining raw option values and safe widths", () => {
	const theme = {
		selectedText: (text) => text,
		description: (text) => text,
		scrollInfo: (text) => text,
		fg: (_color, text) => text,
		bold: (text) => text,
	};
	const options = [
		{ kind: "option", label: "Answer $20$ pixels", description: "Use $0.5$ and $f(x)$ here." },
		{ kind: "option", label: "Cost $5 and $10", description: "Literal currency." },
	];
	const single = new WrappingSelect(options, 4, theme);
	const singleLines = single.render(40);
	assert.match(stripped(singleLines.join("\n")), /Answer 20 pixels/);
	assert.match(stripped(singleLines.join("\n")), /Use 0\.5 and f\(x\) here/);
	assert.match(stripped(singleLines.join("\n")), /Cost \$5 and \$10/);
	for (const width of [12, 40]) {
		const lines = single.render(width);
		assert.ok(lines.every((line) => tuiModule.visibleWidth(line) <= width));
		const [focusStart, focusEnd] = single.focusedItemRowRange(width);
		assert.ok(focusEnd > focusStart && focusEnd <= lines.length);
	}

	const question = { multiSelect: true, options: options.map(({ label, description }) => ({ label, description })) };
	const multi = new MultiSelectView(theme, question);
	multi.setProps({
		rows: [{ checked: false, active: true }, { checked: false, active: false }],
		other: { active: false, inputMode: false, inputBuffer: "", inputCursorOffset: undefined },
		nextActive: false,
		nextLabel: "Next",
	});
	const multiLines = multi.render(40);
	assert.match(stripped(multiLines.join("\n")), /Answer 20 pixels/);
	assert.match(stripped(multiLines.join("\n")), /Use 0\.5 and f\(x\) here/);
	assert.match(stripped(multiLines.join("\n")), /Cost \$5 and \$10/);
	for (const width of [12, 40]) {
		const lines = multi.render(width);
		assert.ok(lines.every((line) => tuiModule.visibleWidth(line) <= width));
		assert.equal(multi.naturalHeight(width), lines.length);
		const [focusStart, focusEnd] = multi.focusedItemRowRange(width);
		assert.ok(focusEnd > focusStart && focusEnd <= lines.length);
	}
	assert.deepEqual(question.options, options.map(({ label, description }) => ({ label, description })));
});

test("selection actions still return raw LaTeX labels", () => {
	const rawLabel = "$20$ pixels";
	const state = {
		currentTab: 0, optionIndex: 0, inputMode: false, notesVisible: false,
		answers: new Map(), multiSelectChecked: new Set(), customDraftsByTab: new Map(),
		notesByTab: new Map(), submitChoiceIndex: 0, notesDraft: "", collapsed: false,
	};
	const question = { question: "Pick $20$ pixels?", options: [{ label: rawLabel, description: "Equation" }], multiSelect: false };
	const item = { kind: "option", optionId: "question:0:option:0", label: rawLabel, description: "Equation" };
	const action = routeKey("enter", state, {
		keybindings: { matches: (data, name) => data === "enter" && ["tui.select.confirm", "tui.input.submit"].includes(name) },
		questions: [question], isMulti: false, currentItem: item, items: [item], inputBuffer: "",
		canMoveInputUp: false, canMoveInputDown: false, collapseKey: "off",
	});
	assert.equal(action.kind, "confirm");
	assert.equal(action.answer.question, "Pick $20$ pixels?");
	assert.equal(action.answer.answer, rawLabel);
});

test("multi-select actions preserve raw option identity", () => {
	const rawLabel = "$x^2$";
	const state = {
		currentTab: 0, optionIndex: 2, inputMode: false, notesVisible: false,
		answers: new Map(), multiSelectChecked: new Set(target === "current" ? [0] : ["question:0:option:0"]), customDraftsByTab: new Map(),
		notesByTab: new Map(), submitChoiceIndex: 0, notesDraft: "", collapsed: false,
	};
	const question = { question: "Choose expressions?", options: [{ label: rawLabel, description: "Equation" }], multiSelect: true };
	const option = { kind: "option", optionId: "question:0:option:0", label: rawLabel, description: "Equation" };
	const next = { kind: "next", label: "Next" };
	const action = routeKey("enter", state, {
		keybindings: { matches: (data, name) => data === "enter" && ["tui.select.confirm", "tui.input.submit"].includes(name) },
		questions: [question], isMulti: false, currentItem: next, items: [option, { kind: "other", label: "Type something." }, next],
		inputBuffer: "", canMoveInputUp: false, canMoveInputDown: false, collapseKey: "off",
	});
	assert.equal(action.kind, "multi_confirm");
	if (target === "current") assert.deepEqual(action.selected, [rawLabel]);
	else assert.deepEqual(action.selectedIds, ["question:0:option:0"]);
});
