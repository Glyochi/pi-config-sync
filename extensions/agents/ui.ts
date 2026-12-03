import { AssistantMessageComponent, getMarkdownTheme, ToolExecutionComponent, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { Input, Markdown, Text, matchesKey, Key, truncateToWidth, visibleWidth, type Component, type Focusable } from "@earendil-works/pi-tui";
import type { AgentTree } from "./manager.ts";
import { oneLine, stateLabel, threadDescription } from "./commands.ts";
import { active, cleanText, ROOT, textOf, type Role, type Thread } from "./types.ts";
export { cleanText } from "./types.ts";
type PanelTheme = Pick<Theme, "fg" | "bg">;
type PanelColor = "accent" | "borderAccent";
type PanelBackground = "selectedBg" | "customMessageBg" | "userMessageBg";
type TreeRowColor = "customMessageText" | "warning" | "success";
type TreeStatusColor = "error" | "mdHeading" | "success" | "warning" | "dim";
function rowColor(row: ViewerRow): TreeRowColor {
	return row.request ? "warning" : row.role ? "success" : "customMessageText";
}
function statusColor(thread: Thread): TreeStatusColor {
	if (thread.uncertain || thread.state === "failed") return "error";
	switch (thread.state) {
		case "starting": return "mdHeading";
		case "running": return "success";
		case "queued": case "waiting": return "warning";
		case "paused": case "completed": case "stopped": return "dim";
		default: return "dim";
	}
}
function coloredRowLabel(theme: PanelTheme, row: ViewerRow, marker = ""): string {
	const categoryColor = rowColor(row), label = cleanText(row.label);
	if (!row.statusBadge) return theme.fg(categoryColor, `${marker}${label}`);
	const prefix = cleanText(row.statusBadge.prefix), badge = cleanText(row.statusBadge.text), start = label.indexOf(badge, prefix.length);
	if (start < 0) return theme.fg(categoryColor, `${marker}${label}`);
	const end = start + badge.length;
	return theme.fg(categoryColor, `${marker}${label.slice(0, start)}`) + theme.fg(row.statusBadge.color, label.slice(start, end)) + theme.fg(categoryColor, label.slice(end));
}
function pad(line: string, width: number): string {
	const clipped = truncateToWidth(line, Math.max(0, width), "");
	return clipped + " ".repeat(Math.max(0, width - visibleWidth(clipped)));
}
/** Theme-native chrome; native transcript/tool colors remain inside the frame. */
export function panelRule(theme: PanelTheme, width: number, color: PanelColor, title = "", edge: "top" | "middle" | "bottom" = "middle"): string {
	if (width < 2) return truncateToWidth(title, Math.max(0, width), "");
	const inner = width - 2, label = truncateToWidth(title ? ` ${title} ` : "", inner, "");
	const [left, right] = edge === "top" ? ["╭", "╮"] : edge === "bottom" ? ["╰", "╯"] : ["├", "┤"];
	return theme.fg(color, `${left}${label}${"─".repeat(Math.max(0, inner - visibleWidth(label)))}${right}`);
}
export function panelRow(theme: PanelTheme, width: number, color: PanelColor, content = "", background?: PanelBackground): string {
	if (width < 4) return truncateToWidth(content, Math.max(0, width), "");
	const line = ` ${pad(content, width - 4)} `;
	return theme.fg(color, "│") + (background ? theme.bg(background, line) : line) + theme.fg(color, "│");
}
function safe(value: any, depth = 0): any {
	if (typeof value === "string") return cleanText(value);
	if (depth > 12) return "[nested content omitted]";
	if (Array.isArray(value)) return value.map(v => safe(v, depth + 1));
	if (value && typeof value === "object") {
		if (value.type === "image") return { type: "text", text: "[image: inspect the saved session separately]" };
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, safe(v, depth + 1)]));
	}
	return value;
}
export function transcriptComponents(messages: any[], tui: any, cwd: string, expanded: boolean): Component[] {
	const clean = messages.map(m => safe(m));
	const results = new Map(clean.filter(m => m.role === "toolResult").map(m => [m.toolCallId, m]));
	const out: Component[] = [];
	for (const message of clean) {
		if (message.role === "system" || message.role === "toolResult") continue;
		if (message.role === "assistant") {
			out.push(new AssistantMessageComponent(message, !expanded, getMarkdownTheme(), undefined, 0));
			for (const call of message.content ?? []) if (call.type === "toolCall") {
				// Native/generic renderers only: never execute an extension's custom renderer.
				const component = new ToolExecutionComponent(call.name, call.id, call.arguments, { showImages: false }, undefined, tui, cwd);
				component.setArgsComplete(); component.markExecutionStarted(); component.setExpanded(expanded);
				const result = results.get(call.id); if (result) component.updateResult(result);
				out.push(component);
			}
		} else {
			const content = textOf(message.content) || message.summary || message.output || "";
			out.push(new Text(`[${message.role}${message.customType ? `: ${message.customType}` : ""}]`, 0, 0));
			out.push(new Markdown(content, 0, 0, getMarkdownTheme()));
		}
	}
	return out;
}
function contextBadge(thread: Thread): string {
	if (thread.contextMode === "fresh") return "FRESH";
	if (thread.contextMode === "fork") return "FORK";
	return "MODE UNKNOWN · legacy";
}
export interface LaunchRequestView { id: string; path: string; role: string; status: string; }
export type ViewerAction = { kind: "spawn"; role: string };
export interface ViewerOptions {
	roles?: () => readonly Role[];
	requests?: () => readonly LaunchRequestView[];
	initialPath?: string;
	send?: (path: string, message: string) => Promise<{ requested: boolean }>;
}
export interface ViewerRow { key: string; group: string; label: string; path?: string; role?: string; request?: boolean; statusBadge?: { prefix: string; text: string; color: TreeStatusColor }; }
/** True depth-first order: late-spawned grandchildren stay under their parent. */
export function viewerRows(threads: readonly Thread[], roles: readonly Role[], requests: readonly LaunchRequestView[] = []): ViewerRow[] {
	const out: ViewerRow[] = [];
	const visit = (parent: string) => {
		for (const t of threads.filter(v => v.parent === parent).slice().sort((a, b) => a.path.localeCompare(b.path))) {
			const prefix = `[${contextBadge(t)}] ${"  ".repeat(Math.max(0, t.path.split("/").length - 3))}${t.path} `;
			const text = `[${stateLabel(t)}]`;
			out.push({ key: `thread:${t.path}`, group: "EXISTING CONVERSATIONS", path: t.path, label: `${prefix}${text} · ${threadDescription(t)}`, statusBadge: { prefix, text, color: statusColor(t) } });
			visit(t.path);
		}
	};
	visit(ROOT);
	for (const r of requests) out.push({ key: `request:${r.id}`, group: "LAUNCH REQUESTS — NOT AGENTS", request: true, label: `${r.path} [${r.status}] · ${r.role} · via main` });
	for (const r of roles) out.push({ key: `role:${r.name}`, group: "START NEW — ROLE TEMPLATES", role: r.name, label: `+ ${r.name} [NEW ${r.writer ? "WRITER; prepared worktree required" : "READ-ONLY"}] · ${threads.filter(t => t.role.name === r.name && ["starting", "running", "queued", "waiting"].includes(t.state)).length} live/queued · ${oneLine(r.description)}` });
	return out;
}
export async function openViewer(ctx: ExtensionContext, tree: AgentTree, messages: (t: Thread) => unknown[], valid: () => boolean, options: ViewerOptions = {}): Promise<ViewerAction | undefined> {
	if (ctx.mode !== "tui") { ctx.ui.notify("Use agent_status/agent_output or /agents status outside TUI mode.", "info"); return; }
	return ctx.ui.custom<ViewerAction | undefined>((tui, theme, _kb, done) => {
		class Viewer implements Component, Focusable {
			private input = new Input({ prompt: "Message: " });
			private selection = 0;
			private selectionKey: string | undefined;
			private selected: string | null = options.initialPath ?? null;
			private steering = !!options.initialPath;
			private scroll = Infinity;
			private endMessage = Infinity;
			private expanded = false;
			private error = "";
			private finished = false;
			private timer: ReturnType<typeof setInterval>;
			private _focused = false;
			private lastLength = 0;
			private pageSize = 10;
			private messageCount = 0;
			private bodyKey = "";
			private bodyLines: string[] = [];
			private historyStart = 0;
			private historyEnd = 0;
			get focused() { return this._focused; }
			set focused(value: boolean) { this._focused = value; this.input.focused = value && this.steering; }
			constructor() {
				this.input.onSubmit = value => {
					if (!value.trim() || !this.selected || !valid()) return;
					const path = this.selected;
					try { if (tree.get(ROOT, path).uncertain) { this.error = "Writer hold: inspect processes and acknowledge-stop before sending."; return; } }
					catch (error) { this.error = String(error); return; }
					const sent = options.send ? options.send(path, value) : tree.steer(ROOT, path, value).then(() => ({ requested: false }));
					void sent.then(result => { if (valid() && !this.finished) { this.input.setValue(""); this.error = result.requested ? "REQUESTED via main — not yet accepted by the helper." : "Input accepted (not proof of compliance)."; } }).catch(error => { if (valid() && !this.finished) this.error = String(error); }).finally(() => { if (valid() && !this.finished) tui.requestRender(); });
				};
				this.timer = setInterval(() => { if (!valid()) this.finish(); else tui.requestRender(); }, 300);
			}
			private rows(): ViewerRow[] {
				const rows = viewerRows([...tree.threads.values()], options.roles?.() ?? [], options.requests?.() ?? []);
				const kept = rows.findIndex(r => r.key === this.selectionKey);
				this.selection = kept >= 0 ? kept : Math.min(this.selection, Math.max(0, rows.length - 1));
				this.selectionKey = rows[this.selection]?.key;
				return rows;
			}
			finish(action?: ViewerAction) { if (!this.finished) { this.finished = true; clearInterval(this.timer); done(action); } }
			dispose() { this.finished = true; clearInterval(this.timer); }
			invalidate() { this.bodyKey = ""; this.input.invalidate(); }
			handleInput(data: string) {
				// Viewer navigation only; stopping helpers requires an explicit stop action.
				if (matchesKey(data, Key.ctrl("c"))) {
					if (this.selected) { this.selected = null; this.steering = false; this.focused = this._focused; }
					else this.finish();
				} else if (this.selected && matchesKey(data, Key.tab)) { this.steering = !this.steering; this.focused = this._focused; }
				else if (this.selected && matchesKey(data, Key.ctrl("home"))) { this.endMessage = 200; this.scroll = 0; }
				else if (this.selected && matchesKey(data, Key.pageUp)) this.scroll = Math.max(0, (Number.isFinite(this.scroll) ? this.scroll : this.lastLength) - this.pageSize);
				else if (this.selected && matchesKey(data, Key.pageDown)) this.scroll = Math.min(this.lastLength, (Number.isFinite(this.scroll) ? this.scroll : this.lastLength) + this.pageSize);
				else if (this.selected && this.steering) this.input.handleInput(data);
				else if (this.selected) {
					if (matchesKey(data, Key.up)) this.scroll = Math.max(0, (Number.isFinite(this.scroll) ? this.scroll : this.lastLength) - 1);
					else if (matchesKey(data, Key.down)) this.scroll = Math.min(this.lastLength, (Number.isFinite(this.scroll) ? this.scroll : this.lastLength) + 1);
					else if (matchesKey(data, Key.home)) { this.endMessage = 200; this.scroll = 0; }
					else if (matchesKey(data, Key.end)) { this.endMessage = Infinity; this.scroll = Infinity; }
					else if (data === "[") { this.endMessage = Math.max(200, (Number.isFinite(this.endMessage) ? this.endMessage : this.messageCount) - 100); this.scroll = 0; }
					else if (data === "]") { this.endMessage = Math.min(this.messageCount, this.endMessage + 100); this.scroll = 0; }
					else if (matchesKey(data, Key.ctrl("o"))) this.expanded = !this.expanded;
				} else {
					const rows = this.rows();
					if (matchesKey(data, Key.up)) this.selection = Math.max(0, this.selection - 1);
					else if (matchesKey(data, Key.down)) this.selection = Math.min(Math.max(0, rows.length - 1), this.selection + 1);
					else if (matchesKey(data, Key.enter)) {
						const row = rows[this.selection];
						if (row?.role) this.finish({ kind: "spawn", role: row.role });
						else if (row?.path) { this.selected = row.path; this.steering = true; this.scroll = Infinity; this.endMessage = Infinity; this.focused = this._focused; }
						else if (row?.request) this.error = "This is a main-mediated request, not a running conversation. See main's response; no agent is started until its backend receipt appears.";
					}
					this.selectionKey = rows[this.selection]?.key;
				}
				tui.requestRender();
			}
			private compact(width: number, height: number, color: PanelColor): string[] {
				let summary: string, input: string, assignedTask: string | undefined;
				if (this.selected) {
					try {
						const thread = tree.get(ROOT, this.selected);
						summary = `[${contextBadge(thread)}] ${thread.path} [${stateLabel(thread)}]`;
						assignedTask = this.endMessage === 200 ? cleanText(thread.task) : undefined;
						input = this.steering && !thread.uncertain ? this.input.render(Math.max(1, width >= 4 ? width - 4 : width))[0] : thread.uncertain ? "HOLD — inspect processes" : "Browse helper · Tab to send";
					} catch (error) { summary = cleanText(String(error)); input = "Ctrl+C TREE"; }
				} else { const rows = this.rows(), row = rows[this.selection]; summary = `Helpers of /root · ${tree.threads.size} retained`; input = row ? coloredRowLabel(theme, row) : "No helpers"; }
				const title = this.selected ? `HELPER CHAT · ${this.selected}` : "AGENT TREE";
				if (width < 4 || height < 3) return (height === 1 ? [input] : [title, input]).slice(0, height).map(line => truncateToWidth(line, width, ""));
				const available = height - 2;
				let content: string[];
				if (this.selected && assignedTask !== undefined && available >= 3) {
					const taskLines = ["ORIGINAL ASSIGNED TASK", ...new Text(assignedTask, 0, 0).render(Math.max(1, width - 4)), "END ORIGINAL ASSIGNED TASK"];
					const visible = Math.max(1, available - 2); this.pageSize = visible; this.lastLength = Math.max(0, taskLines.length - visible);
					const top = Math.min(this.lastLength, Number.isFinite(this.scroll) ? this.scroll : 0);
					content = [summary, ...taskLines.slice(top, top + visible), input].slice(0, available);
				} else content = available === 1 ? [input] : [summary, input, this.selected ? "Ctrl+C TREE · Tab send/browse" : "Enter open/new · Ctrl+C MAIN"].slice(0, available);
				return [panelRule(theme, width, color, title, "top"), ...content.map(line => panelRow(theme, width, color, line)), panelRule(theme, width, color, this.selected ? "Ctrl+C TREE" : "Ctrl+C MAIN", "bottom")];
			}
			render(width: number): string[] {
				if (width <= 0) return [];
				const columns = Math.max(1, Math.floor(width)), height = Math.max(1, Math.floor(tui.terminal.rows ?? 24) - 3);
				const inner = Math.max(1, columns - 4), color: PanelColor = this.selected ? "borderAccent" : "accent";
				if (height < 11 || columns < 8) { this.pageSize = 1; return this.compact(columns, height, color); }
				if (!this.selected) {
					const rows = this.rows(), flat: { line: string; selected: boolean }[] = [];
					let group = "";
					for (const [i, row] of rows.entries()) {
						const categoryColor = rowColor(row);
						if (row.group !== group) { group = row.group; flat.push({ line: theme.fg(categoryColor, group), selected: false }); }
						const selected = i === this.selection;
						const coloredText = coloredRowLabel(theme, row, `${selected ? ">" : " "} `);
						flat.push({ line: selected ? theme.bg("selectedBg", pad(coloredText, inner)) : coloredText, selected });
					}
					if (!flat.length) flat.push({ line: "No retained conversations or available role templates.", selected: false });
					const count = height - 6 - (this.error ? 1 : 0), selectedLine = Math.max(0, flat.findIndex(line => line.selected));
					const start = Math.max(0, selectedLine - count + 1), body = flat.slice(start, start + count).map(line => line.line);
					while (body.length < count) body.push("");
					const threads = [...tree.threads.values()];
					return [panelRule(theme, columns, color, "AGENT TREE", "top"),
						panelRow(theme, columns, color, theme.fg("customMessageText", `Helpers of /root · ${threads.filter(active).length} active · ${threads.length} retained · not main chat`), "customMessageBg"),
						panelRule(theme, columns, color), ...body.map(line => panelRow(theme, columns, color, line)),
						panelRule(theme, columns, color), panelRow(theme, columns, color, theme.fg("dim", "Ctrl+C MAIN · helpers unaffected · ↑/↓ select · Enter open/new")),
						...(this.error ? [panelRow(theme, columns, color, theme.fg("warning", cleanText(this.error)))] : []), panelRule(theme, columns, color, "", "bottom")];
				}
				try {
					const thread = tree.get(ROOT, this.selected);
					const key = JSON.stringify([thread.path, thread.contextMode, thread.task, thread.leaf, thread.updatedAt, thread.status, thread.run, inner, this.endMessage, this.expanded]);
					if (key !== this.bodyKey) {
						const all = messages(thread) as any[]; this.messageCount = all.length;
						this.historyEnd = Math.min(all.length, Number.isFinite(this.endMessage) ? this.endMessage : all.length); this.historyStart = Math.max(0, this.historyEnd - 200);
						const assignedTask = this.historyStart === 0 ? [new Text("ORIGINAL ASSIGNED TASK", 0, 0), new Text(cleanText(thread.task), 0, 0), new Text("END ORIGINAL ASSIGNED TASK", 0, 0)] : [];
						this.bodyLines = [...assignedTask, ...transcriptComponents(all.slice(this.historyStart, this.historyEnd), tui, thread.cwd, this.expanded)].flatMap(c => c.render(inner)); this.bodyKey = key;
					}
					const mode = thread.uncertain ? "HOLD — inspect/acknowledge-stop" : active(thread) ? "Send direction" : thread.state === "queued" ? "Append queued input (not running)" : "Follow-up / restart";
					const footer = [panelRule(theme, columns, color, this.steering ? `TO ${thread.path} · ${mode}` : "BROWSE HELPER · Tab to send")];
					if (this.steering) footer.push(thread.uncertain
						? panelRow(theme, columns, color, theme.fg("warning", "Sending disabled until processes are inspected and the hold is acknowledged."))
						: panelRow(theme, columns, color, this.input.render(inner)[0], "userMessageBg"));
					footer.push(panelRow(theme, columns, color, theme.fg("dim", "Ctrl+C TREE · helpers unaffected · Ctrl+Home top · Tab send/browse · PgUp/Dn")));
					if (this.error) footer.push(panelRow(theme, columns, color, theme.fg("warning", cleanText(this.error))));
					footer.push(panelRule(theme, columns, color, "", "bottom"));
					const count = Math.max(0, height - 5 - footer.length); this.pageSize = Math.max(1, count);
					this.lastLength = Math.max(0, this.bodyLines.length - count);
					const top = Math.min(this.lastLength, Number.isFinite(this.scroll) ? this.scroll : this.lastLength), body = this.bodyLines.slice(top, top + count);
					while (body.length < count) body.push("");
					return [panelRule(theme, columns, color, "HELPER CHAT · main continues separately", "top"),
						panelRow(theme, columns, color, theme.fg("customMessageText", cleanText(`[${contextBadge(thread)}] ${thread.path} [${stateLabel(thread)}] · ${thread.model}`)), "customMessageBg"),
						panelRow(theme, columns, color, theme.fg("dim", `${oneLine(thread.role.description)} · ${thread.pending.length} pending · ${thread.role.writer ? `workspace ${oneLine(thread.cwd)}` : "read-only"}`)),
						panelRow(theme, columns, color, theme.fg("dim", `Messages ${this.historyStart + 1}–${this.historyEnd}/${this.messageCount} · ${oneLine(thread.status)}`)),
						panelRule(theme, columns, color), ...body.map(line => panelRow(theme, columns, color, line)), ...footer];
				} catch (error) { return [panelRule(theme, columns, color, "HELPER CHAT", "top"), panelRow(theme, columns, color, theme.fg("warning", cleanText(String(error)))), panelRow(theme, columns, color, "Ctrl+C TREE · helpers unaffected"), panelRule(theme, columns, color, "", "bottom")]; }
			}
		}
		return new Viewer();
	});
}
