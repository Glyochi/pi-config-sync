import type { AutocompleteProvider } from "@earendil-works/pi-tui";
import { argumentSuggestions, COMMANDS } from "./commands.ts";
import type { Role, Thread } from "./types.ts";

/** Stack on Pi's public provider API. In particular, intercept forced Tab in
 * logical agent-path stages before it can become filesystem completion.
 * Free-text messages/tasks still delegate to normal @file/path completion.
 */
export function createAgentProvider(current: AutocompleteProvider, data: () => { threads: readonly Thread[]; roles: readonly Role[] }, enabled: () => boolean): AutocompleteProvider {
	return {
		triggerCharacters: current.triggerCharacters,
		async getSuggestions(lines, cursorLine, cursorCol, options) {
			const before = (lines[cursorLine] ?? "").slice(0, cursorCol);
			const match = /^\s*\/agents ([\s\S]*)$/.exec(before);
			if (!enabled() || cursorLine !== 0 || !match) return current.getSuggestions(lines, cursorLine, cursorCol, options);
			const prefix = match[1], { threads, roles } = data();
			const items = argumentSuggestions(prefix, threads, roles);
			if (items !== null) return items.length ? { items, prefix } : null;
			const verb = prefix.trimStart().split(/\s/)[0];
			if (["tree", "status", "stop", "resume", "output", "forget", "acknowledge-stop", "help"].includes(verb) || (COMMANDS.some(c => c.name === verb) && !["send", "spawn"].includes(verb))) return null;
			return current.getSuggestions(lines, cursorLine, cursorCol, options);
		},
		applyCompletion: (lines, cursorLine, cursorCol, item, prefix) => current.applyCompletion(lines, cursorLine, cursorCol, item, prefix),
		shouldTriggerFileCompletion(lines, cursorLine, cursorCol) {
			const before = (lines[cursorLine] ?? "").slice(0, cursorCol);
			if (enabled() && /^\s*\/agents /.test(before)) return true;
			return current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true;
		},
	};
}
