// Public learn_quiz adapter. Interactive state and key routing live in the quiz policy.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { renderInlineMathText } from "../view/inline-math.js";
import {
	askMultiChoice,
	askSingleChoice,
	isCorrect,
	shuffleOptions,
	type OptionAnswer,
	type QuizOption,
	type QuizResponse,
} from "../engine/policies/quiz/policy.js";

interface DisplayedOption {
	index: number;
	label: string;
}

type QuizStatus = "answered" | "cancelled" | "unavailable";
type QuizMode = "single-select" | "multi-select";

interface QuizPendingDetails {
	status: "pending";
	question: string;
	context?: string;
	options: DisplayedOption[];
}

interface QuizResultDetails {
	status: QuizStatus;
	question: string;
	context?: string;
	mode: QuizMode;
	answers: OptionAnswer[];
	correctIndices: number[];
	options?: DisplayedOption[];
	correct?: boolean;
	dontKnow?: boolean;
	note?: string;
	explanation?: string;
	message?: string;
}

const OptionSchema = Type.Object({
	label: Type.String({ description: "Display label for the answer option." }),
	value: Type.Optional(Type.String({ description: "Optional machine-readable value returned for the option. Defaults to the label." })),
	description: Type.Optional(Type.String({ description: "Optional extra detail shown below the option." })),
});

const QuizParams = Type.Object({
	question: Type.String({ description: "The single quiz question to ask. Ask exactly one question per tool call." }),
	details: Type.Optional(Type.String({ description: "Optional extra context or instructions shown under the question." })),
	options: Type.Array(OptionSchema, {
		description: "The answer options (2 or more). Options only — there is no free-text mode. Give each option a stable `value`; you reference the correct one by that value in correctAnswer.",
		minItems: 2,
		maxItems: 8,
	}),
	multiSelect: Type.Optional(Type.Boolean({ description: "Set to true when more than one option is correct and the user must select all of them." })),
	correctAnswer: Type.Union([Type.String(), Type.Array(Type.String())], {
		description: 'REQUIRED. The correct answer as the option value(s) — the `value` field of the option you intend. Single-select: a single string (e.g. "mercury"). Multi-select: an array of strings (e.g. ["belize", "niue"]); the user is only correct if their selection matches this set exactly. Always pass the value, not a position number — this is self-checking and prevents miscounting.',
	}),
	explanation: Type.String({
		description: "REQUIRED. Explanation revealed AFTER the user answers (shown whether they got it right or wrong). Use it to reinforce why the correct answer is correct.",
		minLength: 1,
	}),
	shuffle: Type.Optional(Type.Boolean({
		description: "Defaults to true: options are randomly reordered before display so the correct answer isn't always in the same position. Set to false only when option order is meaningful (e.g. ordered numeric values, or an 'All/None of the above' option that must stay last).",
	})),
});

function normalizeOptions(options: Array<{ label: string; value?: string; description?: string }> | undefined): QuizOption[] {
	const seen = new Set<string>();
	return (options || [])
		.map((option) => ({
			label: option.label.trim(),
			value: option.value?.trim() || option.label.trim(),
			description: option.description?.trim() || undefined,
		}))
		.filter((option) => {
			if (option.label.length === 0) return false;
			if (seen.has(option.value)) throw new Error(`duplicate option value "${option.value}"`);
			seen.add(option.value);
			return true;
		});
}

function coerceCorrectAnswer(correctAnswer: string | string[]): string[] {
	if (Array.isArray(correctAnswer)) return correctAnswer;
	const trimmed = correctAnswer.trim();
	if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
		try {
			const parsed = JSON.parse(trimmed);
			if (Array.isArray(parsed)) return parsed.map((v) => String(v));
		} catch {
			// A plain string remains a single literal value.
		}
	}
	return [correctAnswer];
}

function resolveCorrect(correctAnswer: string | string[] | undefined, options: QuizOption[]): { indices: number[]; error?: string } {
	if (correctAnswer === undefined) return { indices: [], error: "correctAnswer is required" };
	const arr = coerceCorrectAnswer(correctAnswer);
	if (arr.length === 0) return { indices: [], error: "correctAnswer is required" };
	const byValue = new Map(options.map((o, i) => [o.value, i + 1]));
	const indices: number[] = [];
	for (const raw of arr) {
		const v = typeof raw === "string" ? raw.trim() : raw;
		const idx = byValue.get(v);
		if (idx === undefined) {
			const known = options.map((o) => `"${o.value}"`).join(", ");
			return { indices: [], error: `correctAnswer "${v}" does not match any option value (${known})` };
		}
		indices.push(idx);
	}
	return { indices: Array.from(new Set(indices)).sort((a, b) => a - b) };
}

function buildStructuredResult(
	status: QuizStatus,
	question: string,
	mode: QuizMode,
	answers: OptionAnswer[],
	correctIndices: number[],
	correct: boolean | undefined,
	explanation: string | undefined,
	context?: string,
	message?: string,
	options?: DisplayedOption[],
	dontKnow?: boolean,
	note?: string,
): QuizResultDetails {
	return { status, question, context, mode, answers, correctIndices, options, correct, dontKnow, note, explanation, message };
}

function cancelledResult(question: string, mode: QuizMode, correctIndices: number[], context?: string) {
	const message = "User cancelled the quiz";
	return {
		content: [{ type: "text" as const, text: message }],
		details: buildStructuredResult("cancelled", question, mode, [], [], undefined, undefined, context, message),
	};
}

function unavailableResult(question: string, mode: QuizMode, message: string, correctIndices: number[], context?: string) {
	return {
		content: [{ type: "text" as const, text: message }],
		details: buildStructuredResult("unavailable", question, mode, [], [], undefined, undefined, context, message),
	};
}

function formatOptionRef(options: QuizOption[], index: number): string {
	const opt = options.find((o, i) => i + 1 === index);
	return `${index}. ${opt ? opt.label : "(unknown)"}`;
}

function buildResult(
	question: string,
	context: string | undefined,
	mode: QuizMode,
	options: QuizOption[],
	response: QuizResponse,
	correctIndices: number[],
	explanation: string | undefined,
) {
	const { dontKnow, note, answers } = response;
	const selectedIndices = answers.map((a) => a.index);
	const correct = dontKnow ? false : isCorrect(selectedIndices, correctIndices);
	const correctStr = correctIndices.map((i) => formatOptionRef(options, i)).join(", ");
	const displayedOptions: DisplayedOption[] = options.map((o, i) => ({ index: i + 1, label: o.label }));
	let text: string;
	if (dontKnow) {
		text = `User selected "I don't know" — they did not attempt an answer (a genuine knowledge gap, not a wrong guess).`;
		text += `\nCorrect: ${correctStr}`;
		if (note) text += `\nUser's note: ${note}`;
	} else {
		const verdict = correct ? "correctly" : "incorrectly";
		const selectedStr = answers.map((a) => `${a.index}. ${a.label}`).join(", ");
		text = `User answered ${verdict}.\nSelected: ${selectedStr}\nCorrect: ${correctStr}`;
		if (note) text += `\nUser's note: ${note}`;
	}
	if (explanation) text += `\nExplanation: ${explanation}`;
	return {
		content: [{ type: "text" as const, text }],
		details: buildStructuredResult("answered", question, mode, answers, correctIndices, correct, explanation, context, undefined, displayedOptions, dontKnow, note),
	};
}

/** Production uses Math.random; tests may inject a deterministic internal RNG without changing the public schema. */
export default function quiz(pi: ExtensionAPI, rng: () => number = Math.random) {
	pi.registerTool<typeof QuizParams, QuizResultDetails | QuizPendingDetails>({
		name: "learn_quiz",
		label: "Learn quiz",
		executionMode: "sequential",
		exposure: "model-only",
		annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		description: "Only during an explicitly requested lesson or quiz: ask the user a GRADED question with a known correct answer, then instantly grade and give feedback. Unlike ask_user_question (which collects preferences/decisions with no right answer), learn_quiz always has a correct answer supplied by you, marks the user's selection right/wrong (✓/✗), reveals the correct answer, and can show an explanation. Use it to (1) assess what the learner already understands before teaching, and (2) run tight practice/retrieval loops after explaining, or probe understanding whenever you're unsure they've got it. Options-only: single-select or multi-select, plus an automatic 'I don't know' choice so the user can signal a genuine gap instead of guessing. An always-present optional note field (Tab to focus it) lets the user attach a free-text note to ANY answer; it reaches you only when non-empty. No free-text answers — for non-graded questions use ask_user_question instead.",
		promptSnippet: "During a requested lesson/quiz only: ask a graded question with a correct answer and explanation. Normal coding explanations must not trigger quizzes.",
		promptGuidelines: [
			"Use learn_quiz only when the user explicitly asks for a lesson, assessment, practice, or quiz; never turn an ordinary explanation into a quiz. Use /skill:learn-teach for the opt-in teaching workflow.",
			"learn_quiz is GRADED; ask_user_question is not. Within a requested lesson, if the question has a correct answer, use learn_quiz. For a preference, decision, or open-ended input, use ask_user_question.",
			'correctAnswer is REQUIRED and is the option value, not a position number. Single-select: one string (e.g. "mercury"). Multi-select: an array of strings (e.g. ["belize", "niue"]).',
			"Always pass the option's `value` string as correctAnswer — it is self-checking and prevents miscounting positions. A value that matches no option is a hard error.",
			"explanation is REQUIRED — always say why the correct answer is correct.",
			"Multi-select is graded as an exact-set match: the user is correct only if they select every correct option and no incorrect ones.",
			"There is no free-text mode. An 'I don't know' choice is ALWAYS added automatically — provide ONLY the real, gradable options (at least two). Never add your own uncertainty/opt-out option like 'I don't know', 'I'm not sure', or 'Not sure'; that is handled for you and a manual one would be redundant or gradable-as-wrong.",
			"If a result comes back as dontKnow, the user honestly did not know and did NOT guess — treat it as a genuine knowledge gap to teach into, not as a wrong answer.",
			"Any answer (right, wrong, or 'I don't know') may carry an optional free-text `note` the user typed in the always-present note field. When present it reflects what they were thinking or unsure about — read it and let it steer your follow-up. It is omitted entirely when empty.",
			"Treat each wrong answer (distractor) as a diagnostic probe, not just filler: make it a specific, believable mistake the user might actually hold — a common misconception, or an adjacent/easily-confused concept — so that WHICH wrong answer they pick reveals WHICH nuance of their understanding is off. You learn far more from a targeted wrong choice than from a binary right/wrong, and the choice tells you exactly which gap to teach into next (and what the explanation should address).",
			"Guardrail: every distractor must be unambiguously wrong on the intended reading — tempting, but a real error, not a defensible alternative. Don't drift into trick questions.",
			"Anti-guessing hygiene: don't let the correct answer stand out by form (longest, most precise, most hedged, or the only one in the right format). Keep options similar in length, specificity, and phrasing so it can't be picked from shape alone.",
			"Set multiSelect: true only when more than one option is correct.",
			"Options are shuffled before display by default, so don't worry about which position you list the correct answer in. Set shuffle: false only when option order is meaningful (ordered values, or an 'All/None of the above' option that must stay last).",
			"To probe nuance, ask several quick quiz questions and adapt each one based on the previous answers, rather than writing one giant question.",
			"Don't leak the answer through formatting: keep option phrasing/length even and don't hint which is correct.",
		],
		parameters: QuizParams,

		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const context = params.details?.trim() || undefined;
			const explanation = params.explanation.trim();
			const mode: QuizMode = params.multiSelect ? "multi-select" : "single-select";
			let options: QuizOption[];
			try {
				options = normalizeOptions(params.options);
			} catch (e) {
				return unavailableResult(params.question, mode, `learn_quiz ${(e as Error).message}`, [], context);
			}
			if (params.shuffle !== false) options = shuffleOptions(options, rng);
			const { indices: correctIndices, error: correctError } = resolveCorrect(params.correctAnswer as string | string[], options);
			if (signal?.aborted) return cancelledResult(params.question, mode, correctIndices, context);
			if (options.length < 2) return unavailableResult(params.question, mode, "learn_quiz requires at least two options", correctIndices, context);
			if (correctError) return unavailableResult(params.question, mode, `learn_quiz ${correctError}`, correctIndices, context);
			if (mode === "single-select" && correctIndices.length !== 1) return unavailableResult(params.question, mode, "single-select needs exactly one correct answer", [], context);
			if (!explanation) return unavailableResult(params.question, mode, "explanation must not be empty", [], context);
			if (!ctx.hasUI || ctx.mode !== "tui") return unavailableResult(params.question, mode, "learn_quiz requires Pi's interactive terminal; ask in chat on this host", [], context);
			onUpdate?.({
				content: [{ type: "text", text: "Awaiting user response..." }],
				details: { status: "pending", question: params.question, context, options: options.map((o, i) => ({ index: i + 1, label: o.label })) },
			});
			const response = mode === "single-select"
				? await askSingleChoice(ctx, params.question, context, options, correctIndices, explanation, signal)
				: await askMultiChoice(ctx, params.question, context, options, correctIndices, explanation, signal);
			if (!response) return cancelledResult(params.question, mode, [], context);
			return buildResult(params.question, context, mode, options, response, correctIndices, explanation);
		},

		renderCall(args, theme) {
			const options = Array.isArray(args.options) ? args.options : [];
			let text = theme.fg("toolTitle", theme.bold("learn_quiz ")) + theme.fg("muted", renderInlineMathText(args.question));
			if (args.multiSelect) text += theme.fg("dim", " [multi-select]");
			if (options.length > 0) text += theme.fg("dim", ` (${options.length} ${options.length === 1 ? "option" : "options"})`);
			return new Text(text, 0, 0);
		},

		renderResult(result, _options, theme) {
			const details = result.details as QuizResultDetails | QuizPendingDetails | undefined;
			if (!details) {
				const first = result.content[0];
				const text = first?.type === "text" ? first.text : "";
				return new Text(renderInlineMathText(text), 0, 0);
			}
			if (details.status === "pending") return new Text(theme.fg("muted", "Awaiting user response…"), 0, 0);
			if (details.status === "cancelled") return new Text(theme.fg("warning", renderInlineMathText(details.message || "Cancelled")), 0, 0);
			if (details.status === "unavailable") return new Text(theme.fg("warning", renderInlineMathText(details.message || "learn_quiz unavailable")), 0, 0);
			const correctSet = new Set(details.correctIndices);
			const selectedSet = new Set(details.answers.map((a) => a.index));
			const lines: string[] = [];
			const displayed = details.options && details.options.length > 0
				? details.options
				: details.answers.map((a) => ({ index: a.index, label: a.label }));
			for (const opt of displayed) {
				const isSelected = selectedSet.has(opt.index);
				const isKey = correctSet.has(opt.index);
				const label = renderInlineMathText(opt.label);
				let mark: string;
				let body: string;
				if (details.dontKnow) {
					mark = isKey ? theme.fg("success", "✓ ") : "  ";
					body = isKey ? theme.fg("success", `${opt.index}. ${label}`) : theme.fg("dim", `${opt.index}. ${label}`);
				} else if (isSelected && isKey) {
					mark = theme.fg("success", "✓ ");
					body = theme.fg("accent", `${opt.index}. ${label}`);
				} else if (isSelected && !isKey) {
					mark = theme.fg("error", "✗ ");
					body = theme.fg("error", `${opt.index}. ${label}`);
				} else if (!isSelected && isKey) {
					mark = theme.fg("success", "✓ ");
					body = theme.fg("success", `${opt.index}. ${label}`);
				} else {
					mark = "  ";
					body = theme.fg("dim", `${opt.index}. ${label}`);
				}
				lines.push(`${mark}${body}`);
			}
			lines.push("");
			const verdict = details.dontKnow
				? theme.fg("warning", "I don't know")
				: details.correct ? theme.fg("success", "Correct!") : theme.fg("error", "Incorrect");
			lines.push(verdict);
			if (details.note) lines.push(theme.fg("muted", renderInlineMathText(`Note: ${details.note}`)));
			if (details.explanation) lines.push(theme.fg("muted", renderInlineMathText(details.explanation)));
			return new Text(lines.join("\n"), 0, 0);
		},
	});
}
