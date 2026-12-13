// Quiz-only interaction policy: selection state, uncertainty, notes, key routing, and feedback.
import {
	Editor,
	type EditorTheme,
	Key,
	matchesKey,
	truncateToWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { showQuizUI } from "../../quiz-ui.js";
import { renderInlineMathText } from "../../../view/inline-math.js";

export interface QuizOption {
	label: string;
	value: string;
	description?: string;
}

interface DisplayOption extends QuizOption {
	id: string;
	index: number;
	isSubmit?: boolean;
}

export interface OptionAnswer {
	label: string;
	value: string;
	index: number;
}

export interface QuizResponse {
	dontKnow: boolean;
	note?: string;
	answers: OptionAnswer[];
}

const DONT_KNOW_VALUE = "__dont_know__";
const DONT_KNOW_LABEL = "I don't know";
const DONT_KNOW_INDEX = 0;

export function shuffleOptions(options: QuizOption[], rng: () => number = Math.random): QuizOption[] {
	const out = [...options];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

export function isCorrect(selectedIndices: number[], correctIndices: number[]): boolean {
	if (selectedIndices.length !== correctIndices.length) return false;
	const a = [...selectedIndices].sort((x, y) => x - y);
	const b = [...correctIndices].sort((x, y) => x - y);
	return a.every((v, i) => v === b[i]);
}

function createEditorTheme(theme: any): EditorTheme {
	return {
		borderColor: (s) => theme.fg("accent", s),
		selectList: {
			selectedPrefix: (t) => theme.fg("accent", t),
			selectedText: (t) => theme.fg("accent", t),
			description: (t) => theme.fg("muted", t),
			scrollInfo: (t) => theme.fg("dim", t),
			noMatch: (t) => theme.fg("warning", t),
		},
	};
}

function addWrapped(lines: string[], text: string, width: number, indent = ""): void {
	const contentWidth = Math.max(1, width - indent.length);
	for (const line of wrapTextWithAnsi(text, contentWidth)) lines.push(truncateToWidth(`${indent}${line}`, width));
}

function formatDisplayOptionRef(options: QuizOption[], index: number): string {
	const opt = options.find((o, i) => i + 1 === index);
	return renderInlineMathText(`${index}. ${opt ? opt.label : "(unknown)"}`);
}

function renderFeedback(
	lines: string[],
	theme: any,
	width: number,
	options: QuizOption[],
	selectedIndices: number[],
	correctIndices: number[],
	explanation: string | undefined,
	dontKnow = false,
	note?: string,
): void {
	const add = (text: string) => lines.push(truncateToWidth(text, width));
	const correct = !dontKnow && isCorrect(selectedIndices, correctIndices);
	const selectedSet = new Set(selectedIndices);
	const correctSet = new Set(correctIndices);
	lines.push("");
	for (let i = 0; i < options.length; i++) {
		const index = i + 1;
		const opt = options[i];
		const isSelected = selectedSet.has(index);
		const isKey = correctSet.has(index);
		let marker: string;
		let color: string;
		if (dontKnow) {
			marker = isKey ? "✓" : " ";
			color = isKey ? "success" : "dim";
		} else if (isSelected && isKey) {
			marker = "✓";
			color = "success";
		} else if (isSelected && !isKey) {
			marker = "✗";
			color = "error";
		} else if (!isSelected && isKey) {
			marker = "✓";
			color = "success";
		} else {
			marker = " ";
			color = "dim";
		}
		add(theme.fg(color, ` ${marker} ${index}. ${renderInlineMathText(opt.label)}`));
	}
	lines.push("");
	if (dontKnow) {
		add(theme.fg("warning", " · You said: I don't know"));
		const correctStr = correctIndices.map((i) => formatDisplayOptionRef(options, i)).join(", ");
		addWrapped(lines, theme.fg("muted", `Correct answer: ${correctStr}`), width, " ");
	} else if (correct) {
		add(theme.fg("success", " ✓ Correct!"));
	} else {
		add(theme.fg("error", " ✗ Incorrect."));
		const correctStr = correctIndices.map((i) => formatDisplayOptionRef(options, i)).join(", ");
		addWrapped(lines, theme.fg("muted", `Correct answer: ${correctStr}`), width, " ");
	}
	if (note) addWrapped(lines, theme.fg("muted", renderInlineMathText(`Your note: ${note}`)), width, " ");
	if (explanation) {
		lines.push("");
		addWrapped(lines, theme.fg("text", renderInlineMathText(explanation)), width, " ");
	}
	lines.push("");
	add(theme.fg("dim", " Enter/Esc to continue"));
}

function pushHeader(lines: string[], theme: any, width: number, question: string, context: string | undefined): void {
	lines.push(truncateToWidth(theme.fg("accent", "─".repeat(width)), width));
	addWrapped(lines, theme.fg("text", renderInlineMathText(question)), width, " ");
	if (context) {
		lines.push("");
		addWrapped(lines, theme.fg("muted", renderInlineMathText(context)), width, " ");
	}
}

function pushDontKnowRow(lines: string[], theme: any, width: number, focused: boolean): void {
	lines.push("");
	const prefix = focused ? theme.fg("accent", "> ") : "  ";
	const styled = focused ? theme.fg("accent", DONT_KNOW_LABEL) : theme.fg("dim", DONT_KNOW_LABEL);
	lines.push(truncateToWidth(`${prefix}${styled}`, width));
}

function pushNoteField(lines: string[], theme: any, width: number, editor: Editor, focused: boolean): void {
	lines.push("");
	const label = focused ? theme.fg("accent", "Note (optional):") : theme.fg("muted", "Note (optional):");
	addWrapped(lines, label, width, " ");
	for (const line of editor.render(width)) lines.push(line);
}

function makeNoteEditor(tui: any, theme: any): Editor {
	const editor = new Editor(tui, createEditorTheme(theme));
	editor.focused = false;
	editor.disableSubmit = true;
	return editor;
}

/** Shared note/focus/feedback/cache mechanics; selection semantics stay in each policy below. */
function createInteraction(tui: any, theme: any) {
	const editor = makeNoteEditor(tui, theme);
	const state: { kind: "select" | "feedback" } = { kind: "select" };
	let focus: "options" | "note" = "options";
	let cachedLines: string[] | undefined;
	let cachedWidth = -1;
	const refresh = () => {
		cachedLines = undefined;
		tui.requestRender();
	};
	const noteText = () => {
		const text = editor.getText().trim();
		return text.length ? text : undefined;
	};
	const toOptions = () => {
		focus = "options";
		editor.focused = false;
		refresh();
	};
	return {
		state,
		editor,
		refresh,
		noteText,
		get focus() { return focus; },
		setFocus(value: "options" | "note") { focus = value; },
		getCached(width: number) { return cachedLines && cachedWidth === width ? cachedLines : undefined; },
		storeCached(lines: string[], width: number) {
			if (focus !== "note") {
				cachedLines = lines;
				cachedWidth = width;
			}
		},
		invalidate() {
			cachedLines = undefined;
			editor.invalidate();
		},
		handleCommon(data: string, response: () => QuizResponse, done: (result: QuizResponse | null) => void): boolean {
			if (state.kind === "feedback") {
				if (matchesKey(data, Key.enter) || matchesKey(data, Key.escape)) done(response());
				return true;
			}
			if (matchesKey(data, Key.tab)) {
				focus = focus === "options" ? "note" : "options";
				editor.focused = focus === "note";
				refresh();
				return true;
			}
			if (focus === "note") {
				if (matchesKey(data, Key.enter) || matchesKey(data, Key.escape)) {
					toOptions();
					return true;
				}
				editor.handleInput(data);
				tui.requestRender();
				return true;
			}
			return false;
		},
	};
}

export async function askSingleChoice(
	ctx: any,
	question: string,
	context: string | undefined,
	options: QuizOption[],
	correctIndices: number[],
	explanation: string | undefined,
	signal?: AbortSignal,
): Promise<QuizResponse | null> {
	const allOptions: DisplayOption[] = options.map((option, index) => ({ ...option, id: `option:${index}`, index: index + 1 }));
	const dontKnowNav = allOptions.length;
	return showQuizUI<QuizResponse>(ctx, signal, (tui, theme, _kb, done) => {
		const interaction = createInteraction(tui, theme);
		let optionIndex = 0;
		let chosen: OptionAnswer | null = null;
		let dontKnow = false;
		const response = () => ({
			dontKnow,
			note: interaction.noteText(),
			answers: dontKnow || !chosen ? [] : [chosen],
		});
		const handleInput = (data: string) => {
			if (interaction.handleCommon(data, response, done)) return;
			if (matchesKey(data, Key.up)) {
				optionIndex = Math.max(0, optionIndex - 1);
				interaction.refresh();
				return;
			}
			if (matchesKey(data, Key.down)) {
				optionIndex = Math.min(dontKnowNav, optionIndex + 1);
				interaction.refresh();
				return;
			}
			if (matchesKey(data, Key.enter)) {
				if (optionIndex === dontKnowNav) {
					dontKnow = true;
					chosen = null;
				} else {
					const selected = allOptions[optionIndex];
					chosen = { label: selected.label, value: selected.value, index: selected.index };
					dontKnow = false;
				}
				interaction.state.kind = "feedback";
				interaction.refresh();
				return;
			}
			if (matchesKey(data, Key.escape)) done(null);
		};
		const render = (width: number) => {
			const cached = interaction.getCached(width);
			if (cached) return cached;
			const lines: string[] = [];
			const add = (text: string) => lines.push(truncateToWidth(text, width));
			pushHeader(lines, theme, width, question, context);
			if (interaction.state.kind === "feedback") {
				renderFeedback(lines, theme, width, options, chosen ? [chosen.index] : [], correctIndices, explanation, dontKnow, interaction.noteText());
				add(theme.fg("accent", "─".repeat(width)));
				interaction.storeCached(lines, width);
				return lines;
			}
			lines.push("");
			for (let i = 0; i < allOptions.length; i++) {
				const option = allOptions[i];
				const selected = interaction.focus === "options" && i === optionIndex;
				const prefix = selected ? theme.fg("accent", "> ") : "  ";
				const label = `${option.index}. ${renderInlineMathText(option.label)}`;
				const styled = selected ? theme.fg("accent", label) : theme.fg("text", label);
				add(`${prefix}${styled}`);
				if (option.description) addWrapped(lines, theme.fg("muted", renderInlineMathText(option.description)), width, "     ");
			}
			pushDontKnowRow(lines, theme, width, interaction.focus === "options" && optionIndex === dontKnowNav);
			pushNoteField(lines, theme, width, interaction.editor, interaction.focus === "note");
			lines.push("");
			if (interaction.focus === "note") add(theme.fg("dim", " Type note • Ctrl+J newline • Enter back to options • Tab options • Esc back"));
			else add(theme.fg("dim", " ↑↓ navigate • Enter answer • Tab note • Esc cancel"));
			add(theme.fg("accent", "─".repeat(width)));
			interaction.storeCached(lines, width);
			return lines;
		};
		return { render, invalidate: interaction.invalidate, handleInput };
	});
}

export async function askMultiChoice(
	ctx: any,
	question: string,
	context: string | undefined,
	options: QuizOption[],
	correctIndices: number[],
	explanation: string | undefined,
	signal?: AbortSignal,
): Promise<QuizResponse | null> {
	const DONT_KNOW_ID = "dont-know";
	const choiceItems: DisplayOption[] = options.map((option, index) => ({ ...option, id: `option:${index}`, index: index + 1 }));
	const dontKnowItem: DisplayOption = { id: DONT_KNOW_ID, label: DONT_KNOW_LABEL, value: DONT_KNOW_VALUE, index: DONT_KNOW_INDEX };
	const submitItem: DisplayOption = { id: "submit", label: "Submit", value: "__submit__", index: -1, isSubmit: true };
	const allItems = [...choiceItems, dontKnowItem, submitItem];
	return showQuizUI<QuizResponse>(ctx, signal, (tui, theme, _kb, done) => {
		const interaction = createInteraction(tui, theme);
		let optionIndex = 0;
		const selected = new Map<string, OptionAnswer>();
		const choseDontKnow = () => selected.has(DONT_KNOW_ID);
		const realAnswers = () => Array.from(selected.values()).filter((a) => a.index !== DONT_KNOW_INDEX).sort((a, b) => a.index - b.index);
		const response = () => ({ dontKnow: choseDontKnow(), note: interaction.noteText(), answers: choseDontKnow() ? [] : realAnswers() });
		const toggleOption = (item: DisplayOption) => {
			if (item.id === DONT_KNOW_ID) {
				if (selected.has(DONT_KNOW_ID)) selected.delete(DONT_KNOW_ID);
				else {
					selected.clear();
					selected.set(DONT_KNOW_ID, { label: item.label, value: item.value, index: item.index });
				}
			} else {
				selected.delete(DONT_KNOW_ID);
				if (selected.has(item.id)) selected.delete(item.id);
				else selected.set(item.id, { label: item.label, value: item.value, index: item.index });
			}
			interaction.refresh();
		};
		const handleInput = (data: string) => {
			if (interaction.handleCommon(data, response, done)) return;
			if (matchesKey(data, Key.up)) {
				optionIndex = Math.max(0, optionIndex - 1);
				interaction.refresh();
				return;
			}
			if (matchesKey(data, Key.down)) {
				optionIndex = Math.min(allItems.length - 1, optionIndex + 1);
				interaction.refresh();
				return;
			}
			const current = allItems[optionIndex];
			if (matchesKey(data, Key.space)) {
				if (!current.isSubmit) toggleOption(current);
				return;
			}
			if (matchesKey(data, Key.enter)) {
				if (current.isSubmit) {
					if (selected.size > 0) {
						interaction.state.kind = "feedback";
						interaction.refresh();
					}
					return;
				}
				toggleOption(current);
				return;
			}
			if (matchesKey(data, Key.escape)) done(null);
		};
		const render = (width: number) => {
			const cached = interaction.getCached(width);
			if (cached) return cached;
			const lines: string[] = [];
			const add = (text: string) => lines.push(truncateToWidth(text, width));
			pushHeader(lines, theme, width, question, context);
			if (interaction.state.kind === "feedback") {
				renderFeedback(lines, theme, width, options, realAnswers().map((a) => a.index), correctIndices, explanation, choseDontKnow(), interaction.noteText());
				add(theme.fg("accent", "─".repeat(width)));
				interaction.storeCached(lines, width);
				return lines;
			}
			lines.push("");
			for (let i = 0; i < allItems.length; i++) {
				const item = allItems[i];
				const isFocused = interaction.focus === "options" && i === optionIndex;
				const prefix = isFocused ? theme.fg("accent", "> ") : "  ";
				if (item.isSubmit) {
					const label = selected.size > 0 ? `✓ ${item.label} (${selected.size} selected)` : `○ ${item.label}`;
					const styled = isFocused ? theme.fg("accent", label) : theme.fg(selected.size > 0 ? "success" : "dim", label);
					add(`${prefix}${styled}`);
					continue;
				}
				if (item.id === DONT_KNOW_ID) {
					lines.push("");
					const checked = selected.has(item.id);
					const label = `${checked ? "[x]" : "[ ]"} ${item.label}`;
					const styled = isFocused ? theme.fg("accent", label) : theme.fg(checked ? "warning" : "dim", label);
					add(`${prefix}${styled}`);
					continue;
				}
				const checked = selected.has(item.id);
				const marker = checked ? "[x]" : "[ ]";
				const label = `${marker} ${item.index}. ${renderInlineMathText(item.label)}`;
				const styled = isFocused ? theme.fg("accent", label) : theme.fg(checked ? "success" : "text", label);
				add(`${prefix}${styled}`);
				if (item.description) addWrapped(lines, theme.fg("muted", renderInlineMathText(item.description)), width, "     ");
			}
			pushNoteField(lines, theme, width, interaction.editor, interaction.focus === "note");
			lines.push("");
			if (selected.size === 0) add(theme.fg("warning", " Select at least one answer before submitting."));
			if (interaction.focus === "note") add(theme.fg("dim", " Type note • Ctrl+J newline • Enter back to options • Tab options • Esc back"));
			else add(theme.fg("dim", " ↑↓ navigate • Space toggle • Enter submit • Tab note • Esc cancel"));
			add(theme.fg("accent", "─".repeat(width)));
			interaction.storeCached(lines, width);
			return lines;
		};
		return { render, invalidate: interaction.invalidate, handleInput };
	});
}
