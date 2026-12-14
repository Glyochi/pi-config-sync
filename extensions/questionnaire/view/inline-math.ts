/**
 * Display-only inline math conversion shared by both questionnaire adapters.
 *
 * The questionnaire uses plain Text/wrapping components rather than Markdown for
 * question and option text. Keep those fields as plain text and convert only
 * explicitly delimited inline math. Display-math spans and code spans are copied
 * unchanged. Pi TUI's renderLatex is the only math engine used.
 */
import { renderLatex } from "@earendil-works/pi-tui";

const MATH_COMMAND_RE = /\\[A-Za-z]+/;
const MATH_OPERATOR_RE = /[=<>+*/^_±−×÷≤≥≠≈∈→⇒∞∫∑√-]/u;
const SINGLE_ATOM_RE = /^(?:\\[A-Za-z]+|[\p{L}\p{N}\p{Sm}\p{So}])$/u;
const BARE_NUMERIC_ATOM_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/u;
const OPEN_TO_CLOSE: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const CLOSE_TO_OPEN: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function isEscaped(text: string, index: number): boolean {
	let slashes = 0;
	for (let i = index - 1; i >= 0 && text[i] === "\\"; i--) slashes++;
	return slashes % 2 === 1;
}

function runLength(text: string, index: number, character: string): number {
	let end = index;
	while (end < text.length && text[end] === character) end++;
	return end - index;
}

function isFenceOpener(text: string, index: number, count: number): boolean {
	if (count < 3) return false;
	const lineStart = text.lastIndexOf("\n", index - 1) + 1;
	const prefix = text.slice(lineStart, index);
	return prefix.length <= 3 && /^ *$/.test(prefix);
}

function findFenceEnd(text: string, index: number, count: number): number {
	const firstNewline = text.indexOf("\n", index);
	if (firstNewline < 0) return -1;
	let lineStart = firstNewline + 1;
	while (lineStart <= text.length) {
		const newline = text.indexOf("\n", lineStart);
		const lineEnd = newline < 0 ? text.length : newline;
		const line = text.slice(lineStart, lineEnd).replace(/\r$/, "");
		const close = /^ {0,3}(`{3,})[ \t]*$/.exec(line);
		if (close && close[1]!.length >= count) return newline < 0 ? text.length : newline + 1;
		if (newline < 0) break;
		lineStart = newline + 1;
	}
	return -1;
}

function findBacktickClose(text: string, start: number, count: number): number {
	for (let i = start; i < text.length;) {
		if (text[i] !== "`") {
			i++;
			continue;
		}
		// Inside a code span, backslashes are literal; they do not escape a
		// matching closing backtick run.
		const run = runLength(text, i, "`");
		if (run === count) return i;
		i += run;
	}
	return -1;
}

function findDisplayClose(text: string, start: number, delimiter: string): number {
	for (let i = start; i <= text.length - delimiter.length;) {
		if (text.startsWith(delimiter, i) && !isEscaped(text, i)) return i;
		i++;
	}
	return -1;
}

function findInlineClose(text: string, start: number, delimiter: "$" | "\\)"): number {
	for (let i = start; i < text.length && text[i] !== "\n" && text[i] !== "\r";) {
		if (text.startsWith(delimiter, i) && !isEscaped(text, i)) {
			if (delimiter === "$" && (text[i + 1] === "$" || text[i - 1] === "$")) {
				i += runLength(text, i, "$");
				continue;
			}
			return i;
		}
		i++;
	}
	return -1;
}

function hasBalancedGrouping(body: string): boolean {
	const stack: string[] = [];
	let sawGroup = false;
	for (let i = 0; i < body.length; i++) {
		if (body[i] === "\\" && i + 1 < body.length) {
			i++; // escaped TeX delimiters do not form scanner grouping pairs
			continue;
		}
		const character = body[i]!;
		const close = OPEN_TO_CLOSE[character];
		if (close) {
			stack.push(close);
			sawGroup = true;
			continue;
		}
		if (CLOSE_TO_OPEN[character]) {
			if (stack.pop() !== character) return false;
		}
	}
	return sawGroup && stack.length === 0;
}

function looksLikeMath(body: string): boolean {
	if (!body || /^\s|\s$/.test(body)) return false;
	return MATH_COMMAND_RE.test(body) || MATH_OPERATOR_RE.test(body) || SINGLE_ATOM_RE.test(body) || BARE_NUMERIC_ATOM_RE.test(body) || hasBalancedGrouping(body);
}

function renderSpan(raw: string, body: string): string {
	try {
		const rendered = renderLatex(body);
		// Inline math is a single-line surface. Leave structurally tall constructs
		// (for example matrices) in source form rather than corrupting row layout.
		if (typeof rendered !== "string" || rendered.includes("\n") || rendered.includes("\r")) return raw;
		// Pi's basic renderer leaves an uppercase transpose marker as ^T (and
		// \top as ^⊤). Project either form to the conventional Unicode superscript.
		return rendered.replace(/\^(?:T|⊤)/g, "ᵀ");
	} catch {
		return raw;
	}
}

/**
 * Render supported inline math in ordinary text without changing its stored
 * source. `$...$` uses a conservative math cue to avoid treating currency and
 * prose as formulas, while a fully paired standalone integer/decimal is treated
 * as explicit math; `\\(...\\)` is explicit. Display math and matched code
 * spans are opaque, so callers can keep using the existing Markdown preview for
 * tall equations.
 */
export function renderInlineMathText(text: string): string {
	let out = "";
	let index = 0;
	while (index < text.length) {
		// Inline/fenced code runs take precedence over math delimiters.
		if (text[index] === "`" && !isEscaped(text, index)) {
			const count = runLength(text, index, "`");
			if (isFenceOpener(text, index, count)) {
				const end = findFenceEnd(text, index, count);
				if (end < 0) {
					out += text.slice(index);
					break;
				}
				out += text.slice(index, end);
				index = end;
				continue;
			}
			const close = findBacktickClose(text, index + count, count);
			if (close >= 0) {
				const end = close + count;
				out += text.slice(index, end);
				index = end;
				continue;
			}
		}

		// Display math is intentionally not reformatted in question/option fields.
		// Shield through the matching delimiter, including any inline-looking text.
		if (text.startsWith("$$", index) && !isEscaped(text, index)) {
			const close = findDisplayClose(text, index + 2, "$$");
			if (close < 0) {
				out += text.slice(index);
				break;
			}
			const end = close + 2;
			out += text.slice(index, end);
			index = end;
			continue;
		}
		if (text.startsWith("\\[", index) && !isEscaped(text, index)) {
			const close = findDisplayClose(text, index + 2, "\\]");
			if (close < 0) {
				out += text.slice(index);
				break;
			}
			const end = close + 2;
			out += text.slice(index, end);
			index = end;
			continue;
		}

		if (text.startsWith("\\(", index) && !isEscaped(text, index)) {
			const close = findInlineClose(text, index + 2, "\\)");
			if (close >= 0) {
				const end = close + 2;
				const raw = text.slice(index, end);
				const body = text.slice(index + 2, close);
				out += body.trim().length > 0 ? renderSpan(raw, body) : raw;
				index = end;
				continue;
			}
			// An unmatched inline opener shields only the rest of this line; it
			// must not expose nested-looking delimiters to the scanner.
			let lineEnd = index + 2;
			while (lineEnd < text.length && text[lineEnd] !== "\n" && text[lineEnd] !== "\r") lineEnd++;
			out += text.slice(index, lineEnd);
			index = lineEnd;
			continue;
		}

		if (text[index] === "$" && !isEscaped(text, index)) {
			const close = findInlineClose(text, index + 1, "$");
			if (close >= 0) {
				const raw = text.slice(index, close + 1);
				const body = text.slice(index + 1, close);
				const next = text[close + 1] ?? "";
				const hasWordContinuation = /[\p{L}\p{N}_]/u.test(next);
				if (looksLikeMath(body) && !hasWordContinuation) {
					out += renderSpan(raw, body);
					index = close + 1;
					continue;
				}
			}
			// Do not consume a rejected candidate as one span. A later dollar may
			// begin real math, as in `$5 and $x^2$`.
			out += "$";
			index++;
			continue;
		}

		out += text[index]!;
		index++;
	}
	return out;
}
