import { active, cleanText, parentOf, pathFor, ROOT, type Role, type Thread } from "./types.ts";

export const COMMANDS = [
	{ name: "tree", usage: "tree [agent]", description: "Browse retained conversations, inspect transcripts, or start a new helper." },
	{ name: "spawn", usage: "spawn [role] [--name name] [--fork] -- task", description: "Create an independent helper. Omit the task for a guided existing/new chooser." },
	{ name: "send", usage: "send [agent] [message]", description: "Send direction to a live helper or follow up with an inactive conversation." },
	{ name: "resume", usage: "resume [agent]", description: "Resume already accepted pending input; adds no new message. Empty inbox? Use send." },
	{ name: "stop", usage: "stop [agent]", description: "Cooperatively stop a subtree, preserving conversations and checkout changes." },
	{ name: "status", usage: "status [agent]", description: "Show state, role, model, workspace and pending-input details; omit agent for all." },
	{ name: "output", usage: "output [agent] [offset]", description: "Read the last answer and transcript path, in character pages." },
	{ name: "reload", usage: "reload", description: "Reload role/limit settings for new launches; this does not reload extension code." },
	{ name: "forget", usage: "forget [agent]", description: "Confirm unregistering an inactive subtree. No sessions or checkout/legacy artifacts are deleted." },
	{ name: "acknowledge-stop", usage: "acknowledge-stop [agent]", description: "After process inspection, explicitly release an uncertain stopped-writer hold." },
	{ name: "help", usage: "help [command]", description: "Show command descriptions, usage, examples and role templates." },
] as const;
export type Verb = typeof COMMANDS[number]["name"];
export interface Suggestion { value: string; label: string; description?: string; }
export const oneLine = (value: string, limit = 120) => cleanText(value).replace(/\s+/g, " ").trim().slice(0, limit);
export const busy = (t: Thread) => active(t) || t.state === "queued" || t.state === "waiting";
export function stateLabel(t: Thread): string {
	if (t.uncertain) return "HOLD — inspect processes";
	if (t.state === "queued") return "QUEUED — not running";
	if (t.state === "waiting") return "WAITING — results/slot";
	return t.state.toUpperCase();
}
export function subtree(threads: readonly Thread[], t: Thread): Thread[] { return threads.filter(v => v.path === t.path || v.path.startsWith(`${t.path}/`)); }
export function eligible(verb: string, t: Thread, threads: readonly Thread[]): boolean {
	if (["tree", "status", "output"].includes(verb)) return true;
	if (verb === "send") return !t.uncertain && t.workspaceKind !== "legacy-worktree";
	if (verb === "resume") return !active(t) && t.state !== "queued" && t.pending.length > 0 && !t.uncertain && t.workspaceKind !== "legacy-worktree";
	if (verb === "stop") return subtree(threads, t).some(busy);
	if (verb === "forget") return subtree(threads, t).every(v => !busy(v) && (!v.uncertain || v.workspaceKind === "legacy-worktree"));
	return verb === "acknowledge-stop" && !active(t) && t.uncertain;
}
export function threadDescription(t: Thread): string { return `${t.role.name}${t.role.writer ? " · WRITER" : " · read-only"} · ${oneLine(t.task || t.status)}`; }
export function helpText(target: string | undefined, roles: readonly Role[]): string {
	const command = COMMANDS.find(c => c.name === target);
	if (target && !command) return `Unknown command: ${oneLine(target)}\n${helpText(undefined, roles)}`;
	if (command && target !== "help") {
		const extra = command.name === "spawn" ? "\nExamples:\n/agents spawn researcher -- Investigate the retry API\n/agents spawn reviewer --name auth-review -- Inspect src/auth\n/agents spawn worker -- Implement the approved change in the current checkout\nFresh is the default; --fork inherits chat history. In the guided task form, Tab toggles Fresh/Fork without losing the draft; Ctrl+G opens the configured external editor by default. Existing conversations are never overwritten. Writers use a shared checkout one at a time and preserve unrelated edits. Web startup may be REQUESTED via main, not yet started."
			: command.name === "send" ? "\nExample: /agents send /root/researcher Also check timeouts.\nOmit target/message to use a picker/editor. Running receives direction; retained receives a follow-up."
			: command.name === "resume" ? "\nOnly conversations with accepted pending input are eligible. To ask a completed helper another question, use send."
			: command.name === "stop" ? "\nStopping a parent stops its working descendants too. Escape/Alt+X in main does not stop independent helpers."
			: command.name === "acknowledge-stop" ? "\nNever acknowledge merely to clear an error: inspect external processes first. This command kills nothing."
			: "";
		return `/agents ${command.usage}\n${command.description}${extra}`;
	}
	return `Agent commands\n${COMMANDS.map(c => `/agents ${c.usage}\n  ${c.description}`).join("\n")}\n\nRole templates (not running conversations):\n${roles.map(r => `  ${r.name} [${r.writer ? "WRITER; shared checkout" : "read-only"}] — ${oneLine(r.description, 200)}`).join("\n")}\n\nUse /agents help <command>, /agents <command> help, or /agents <command> --help. Existing paths identify retained conversations; roles are templates for new ones.`;
}
export function splitCommand(args: string): { command: string; rest: string } {
	const match = /^\s*(\S+)(?:\s+([\s\S]*))?$/.exec(args);
	return { command: match?.[1] ?? "tree", rest: match?.[2] ?? "" };
}
export function helpTarget(args: string): string | null | undefined {
	const { command, rest } = splitCommand(args);
	if (command === "help") return rest.trim() || null;
	if (["help", "--help"].includes(rest.trim())) return command;
	return undefined;
}
const TARGETS = ["tree", "status", "send", "resume", "stop", "output", "forget", "acknowledge-stop"];
export function argumentSuggestions(prefix: string, threads: readonly Thread[], roles: readonly Role[]): Suggestion[] | null {
	const raw = prefix.trimStart(), match = /^(\S*)(?:\s+([\s\S]*))?$/.exec(raw)!;
	const command = match[1], rest = match[2];
	if (rest === undefined) return COMMANDS.filter(c => c.name.startsWith(command)).map(c => ({ value: `${c.name} `, label: c.name, description: `${c.description} Usage: ${c.usage}` }));
	if (command === "help") {
		if (/\s/.test(rest)) return null;
		return COMMANDS.filter(c => c.name.startsWith(rest)).map(c => ({ value: `help ${c.name} `, label: c.name, description: `${c.description} Usage: ${c.usage}` }));
	}
	if (command === "spawn") {
		if (/\s/.test(rest)) return null;
		return roles.filter(r => r.name.startsWith(rest)).map(r => ({ value: `spawn ${r.name} `, label: `+ ${r.name} [NEW ${r.writer ? "WRITER" : "READER"}]`, description: `${oneLine(r.description)} · ${threads.filter(t => t.role.name === r.name && busy(t)).length} live/queued · choose existing or new if task omitted` }));
	}
	if (!TARGETS.includes(command)) return null;
	// Never suggest paths inside an already typed message/offset; preserve free text.
	if (/\s/.test(rest)) return null;
	const query = rest.toLowerCase();
	return threads.filter(t => eligible(command, t, threads) && (t.path.toLowerCase().includes(query) || t.role.name.includes(query)))
		.slice().sort((a, b) => Number(busy(b)) - Number(busy(a)) || a.path.localeCompare(b.path))
		.map(t => ({ value: `${command} ${t.path} `, label: `${t.path} [${stateLabel(t)}]`, description: threadDescription(t) }));
}
export function commandHint(editorText: string, threads: readonly Thread[], roles: readonly Role[]): string | undefined {
	const match = /^\s*\/agents(?:\s+([\s\S]*))?$/.exec(editorText); if (!match) return;
	const raw = match[1] ?? "", { command, rest } = splitCommand(raw);
	const spec = COMMANDS.find(c => c.name === command);
	if (!spec || !raw.trim()) return "Agents: choose a command. Suggestions describe actions; /agents help lists all commands.";
	if (command === "help") { const target = COMMANDS.find(c => c.name === rest.trim()); return target ? `${target.usage} — ${target.description}` : "Help: choose the command whose behavior/usage you want to inspect."; }
	if (command === "spawn") {
		const name = rest.trimStart().split(/\s/)[0], role = roles.find(r => r.name === name);
		return role ? `NEW ${role.name} (${role.writer ? "writer: main's shared checkout; one writer at a time" : "read-only"}) — ${oneLine(role.description)}` : "Spawn: choose a role template, not a retained /root/path. Omit the task for the existing/new chooser.";
	}
	const path = rest.trimStart().split(/\s/)[0], thread = threads.find(t => t.path === path);
	return `${spec.usage} — ${thread ? `${stateLabel(thread)} · ${threadDescription(thread)}. ` : ""}${spec.description}`;
}
export interface SpawnDraft { role?: string; name?: string; task?: string; context: "fresh" | "fork"; }
/** Small header parser: flags precede --/task; task text itself is never shell-tokenized. */
function word(text: string, start: number): { value: string; end: number } | undefined {
	let i = start; while (/\s/.test(text[i] ?? "") && i < text.length) i++;
	if (i === text.length) return;
	let value = "", quote = "";
	for (; i < text.length; i++) {
		const c = text[i];
		if (!quote && /\s/.test(c)) break;
		if (c === quote) { quote = ""; continue; }
		if (!quote && (c === '"' || c === "'")) { quote = c; continue; }
		if (c === "\\" && quote === '"' && ['"', "\\"].includes(text[i + 1])) { value += text[++i]; continue; }
		value += c;
	}
	if (quote) throw new Error("Unclosed quote in spawn options");
	return { value, end: i };
}
export function parseSpawn(text: string): SpawnDraft {
	const first = word(text, 0), result: SpawnDraft = { role: first?.value, context: "fresh" };
	if (!first) return result;
	let end = first.end; const seen = new Set<string>();
	while (true) {
		let start = end; while (start < text.length && /\s/.test(text[start])) start++;
		if (start === text.length) return result;
		// Detect prose before tokenizing: What's / Don't / unmatched quotes in a
		// task are ordinary text, not an option-header quoting error.
		if (!text.startsWith("--", start)) { result.task = text.slice(start).trim(); return result; }
		const token = word(text, start)!;
		if (token.value === "--") { result.task = text.slice(token.end).trim() || undefined; return result; }
		if (!token.value.startsWith("--")) { result.task = text.slice(end).trim(); return result; }
		if (seen.has(token.value)) throw new Error(`Duplicate spawn option: ${token.value}`); seen.add(token.value);
		if (token.value === "--fork") { result.context = "fork"; end = token.end; continue; }
		const key = token.value === "--name" ? "name" : undefined;
		if (!key) throw new Error(`Unknown spawn option: ${token.value}. Put -- before task text beginning with dashes.`);
		const value = word(text, token.end); if (!value?.value || value.value.startsWith("--")) throw new Error(`${token.value} requires a value`);
		result[key] = value.value; end = value.end;
	}
}
export function newAgentPath(role: string, used: readonly string[], name?: string): string {
	if (name) {
		const path = pathFor(name); if (parentOf(path) !== ROOT) throw new Error("Manual spawning creates immediate children of /root only");
		if (used.includes(path)) throw new Error(`${path} already exists or is requested. Open/send to it, or choose a different --name; it will not be overwritten.`);
		return path;
	}
	if (!used.includes(`${ROOT}/${role}`)) return pathFor(role);
	for (let n = 2; ; n++) { const suffix = `-${n}`, path = `${ROOT}/${role.slice(0, 64 - suffix.length)}${suffix}`; if (!used.includes(path)) return pathFor(path); }
}
