import { AssistantMessageComponent, getMarkdownTheme, ToolExecutionComponent, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { Input, Markdown, Text, matchesKey, Key, truncateToWidth, visibleWidth, type Component, type Focusable } from "@earendil-works/pi-tui";
import type { AgentTree } from "./manager.ts";
import { oneLine, stateLabel, threadDescription } from "./commands.ts";
import { active, cleanText, ROOT, textOf, type Role, type Thread } from "./types.ts";
export { cleanText } from "./types.ts";
type PanelTheme = Pick<Theme, "fg" | "bg">;
type PanelColor = "accent" | "borderAccent";
type PanelBackground = "selectedBg" | "customMessageBg" | "userMessageBg";
type CategoryColor = "customMessageText" | "warning" | "success";
type TreeStatusColor = "error" | "mdHeading" | "success" | "warning" | "dim";
type RoleColor = "accent" | "thinkingText" | "mdHeading" | "text" | "warning" | "dim";
type StatusColor = TreeStatusColor;
const ROLE_COLORS: Record<string, RoleColor> = { planner: "accent", researcher: "thinkingText", reviewer: "mdHeading", scout: "text", worker: "warning" };
export function roleColor(role: string): RoleColor { return Object.prototype.hasOwnProperty.call(ROLE_COLORS, role) ? ROLE_COLORS[role] : "dim"; }
function minibarStatus(t: Thread): StatusColor { if (t.uncertain || t.state === "failed") return "error"; if (t.state === "starting") return "mdHeading"; if (t.state === "running") return "success"; if (["paused", "queued", "waiting"].includes(t.state)) return "warning"; return "dim"; }
const RUNNING_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;
const RUNNING_FRAME_MS = 80;
export function statusMarker(state: Thread["state"] | "HOLD", now = Date.now()): string {
	if (state === "HOLD") return "!!";
	if (state === "running") return `${RUNNING_FRAMES[Math.floor(Math.max(0, now) / RUNNING_FRAME_MS) % RUNNING_FRAMES.length]} `;
	switch (state) {
		case "paused": return "Ⅱ ";
		case "failed": return "✗ ";
		case "queued": return "… ";
		case "starting": return ">>";
		case "waiting": return "::";
		default: return "--";
	}
}
type CountGroup = { state: Thread["state"] | "HOLD"; label: string; count: number; color: StatusColor };
export interface MinibarLayout { lines: string[]; animatedMarkerVisible: boolean; }
function markerSlot(marker: string): string { return marker.endsWith(" ") ? marker : `${marker} `; }
function countLabel(state: CountGroup["state"], width: number): string {
	if (width >= 24) return state === "HOLD" ? "HOLD" : state;
	return ({ HOLD: "HOLD", failed: "fail", running: "run", starting: "start", paused: "pause", queued: "queue", waiting: "wait", completed: "done", stopped: "stop" } as Record<string,string>)[state] ?? state;
}
function minibarState(thread: Thread, width: number): string {
	if (thread.uncertain) return "HOLD";
	if (width < 32) return ({ running:"RUN", starting:"START", paused:"PAUSE", failed:"FAIL", queued:"QUEUE (not running)", waiting:"WAIT results/slot" } as Record<string,string>)[thread.state] ?? thread.state.toUpperCase();
	if (thread.state === "queued") return width < 48 ? "QUEUED (not running)" : stateLabel(thread);
	if (thread.state === "waiting") return width < 48 ? "WAITING results/slot" : stateLabel(thread);
	return thread.state.toUpperCase();
}
function leadLine(thread: Thread, overflow: string, width: number, theme: PanelTheme, now: number, markers: boolean): string | undefined {
	const state = cleanText(minibarState(thread, width)), role = cleanText(thread.role.name), path = cleanText(thread.path);
	const marker = markers ? markerSlot(statusMarker(thread.uncertain ? "HOLD" : thread.state, now)) : "";
	const prefixWidth = visibleWidth(`${marker ? ` ${marker}` : ""}${state} ${role}`);
	if (prefixWidth + visibleWidth(overflow) + (overflow ? 1 : 0) > width) return undefined;
	const room = Math.max(0, width - prefixWidth - (overflow ? visibleWidth(overflow) + 1 : 0) - 1);
	const clippedPath = truncateToWidth(path, room, "");
	const statePart = theme.fg(minibarStatus(thread), `${marker ? ` ${marker}` : ""}${state} `);
	const rolePart = theme.fg(roleColor(thread.role.name), role);
	return truncateToWidth(statePart + rolePart + (clippedPath ? ` ${clippedPath}` : "") + (overflow ? ` ${overflow}` : ""), width, "");
}
export function minibarLayout(threads: readonly Thread[], width: number, theme: PanelTheme, now = Date.now()): MinibarLayout {
	if (width <= 0) return { lines: [], animatedMarkerVisible: false };
	const included = threads.filter(t => t.uncertain || !["completed", "stopped"].includes(t.state));
	if (!included.length) return { lines: [], animatedMarkerVisible: false };
	const rank = (t: Thread) => t.uncertain || t.state === "failed" ? 0 : ["running", "starting"].includes(t.state) ? 1 : t.state === "paused" ? 2 : 3;
	const ordered = included.slice().sort((a,b) => rank(a)-rank(b) || a.path.localeCompare(b.path));
	const groups: CountGroup[] = [
		{ state: "HOLD", label: "HOLD", count: included.filter(t=>t.uncertain).length, color: "error" },
		{ state: "failed", label: "failed", count: included.filter(t=>t.state==="failed"&&!t.uncertain).length, color: "error" },
		{ state: "running", label: "running", count: included.filter(t=>t.state==="running"&&!t.uncertain).length, color: "success" },
		{ state: "starting", label: "starting", count: included.filter(t=>t.state==="starting"&&!t.uncertain).length, color: "mdHeading" },
		{ state: "paused", label: "paused", count: included.filter(t=>t.state==="paused"&&!t.uncertain).length, color: "warning" },
		{ state: "queued", label: "queued", count: included.filter(t=>t.state==="queued"&&!t.uncertain).length, color: "warning" },
		{ state: "waiting", label: "waiting", count: included.filter(t=>t.state==="waiting"&&!t.uncertain).length, color: "warning" },
	].filter(group=>group.count);
	const chosen: CountGroup[]=[]; let baseWidth=0;
	for(const group of groups){
		let token=`${group.count} ${countLabel(group.state,width)}`;
		if(visibleWidth(token)>width && (group.state==="HOLD"||group.state==="failed")) token=`${group.count} ${group.state==="HOLD"?"HOLD":"fail"}`;
		const cost=visibleWidth(token)+(chosen.length?3:0);
		if(baseWidth+cost>width) break;
		chosen.push(group);baseWidth+=cost;
	}
	const overflow=ordered.length>1?`+${ordered.length-1} more`:"";
	let markers=width>=24;
	const lead=ordered[0];
	const markedTokens=()=>chosen.map(g=>`${markerSlot(statusMarker(g.state,now))}${g.count} ${countLabel(g.state,width)}`);
	if(markers && markedTokens().reduce((n,s)=>n+visibleWidth(s),0)+Math.max(0,chosen.length-1)*3+(chosen.length?1:0)>width) markers=false;
	let second=leadLine(lead,overflow,width,theme,now,markers);
	if(!second && markers){markers=false;second=leadLine(lead,overflow,width,theme,now,false);}
	if(!second){
		// Keep state/role and overflow intact even when no path can fit.
		const compactState=cleanText(minibarState(lead,width));
		const compactPrefix=`${compactState} ${cleanText(lead.role.name)}`;
		if(visibleWidth(compactPrefix)+visibleWidth(overflow)+(overflow?1:0)<=width) second=`${theme.fg(minibarStatus(lead),compactState)} ${theme.fg(roleColor(lead.role.name),cleanText(lead.role.name))}${overflow?` ${overflow}`:""}`;
		else second=truncateToWidth(theme.fg(minibarStatus(lead),compactState),width,"");
	}
	const countTokens=chosen.map((g,index)=>{
		const prefix=markers?`${index===0?" ":""}${markerSlot(statusMarker(g.state,now))}`:"";
		return theme.fg(g.color,`${prefix}${g.count} ${countLabel(g.state,width)}`);
	});
	let first=countTokens.join(" · ");
	const hint="/agents";
	if(chosen.length===groups.length && first && visibleWidth(first)+3+visibleWidth(hint)<=width) first+=` · ${hint}`;
	else if(!first && groups.length===0 && visibleWidth(hint)<=width) first=hint;
	const animatedStates=new Set<Thread["state"]>(["running"]);
	const animatedMarkerVisible=markers && (chosen.some(g=>animatedStates.has(g.state as Thread["state"])) || (!lead.uncertain&&animatedStates.has(lead.state)));
	return {lines:[first,second].filter(Boolean).slice(0,2),animatedMarkerVisible};
}
export function minibarLines(threads: readonly Thread[], width: number, theme: PanelTheme, now = Date.now(), _legacyShowMarkers = true): string[] {
	return minibarLayout(threads,width,theme,now).lines;
}
export function minibarWidget(getThreads: () => readonly Thread[], valid: () => boolean, clock = { now: () => Date.now(), setInterval: (fn: () => void, ms: number) => setInterval(fn, ms), clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id) }) {
	return (tui: { requestRender(): void }, theme: PanelTheme) => {
		let timer: ReturnType<typeof setInterval> | undefined, disposed = false;
		const stop = () => { if (timer) clock.clearInterval(timer); timer = undefined; };
		return {
			render(width: number) {
				if (disposed || !valid()) { stop(); return []; }
				const layout = minibarLayout(getThreads(), width, theme, clock.now());
				const lines = layout.lines;
				const ticking = layout.animatedMarkerVisible;
				if (ticking && !timer) {
					timer = clock.setInterval(() => {
						if (disposed || !valid()) { stop(); return; }
						tui.requestRender();
					}, RUNNING_FRAME_MS);
					(timer as any).unref?.();
				}
				if (!ticking) stop();
				return lines;
			},
			invalidate() {},
			dispose() { disposed = true; stop(); },
		};
	};
}
function rowColor(row: ViewerRow): CategoryColor { return row.request ? "warning" : row.role ? "success" : "customMessageText"; }
function statusColor(thread: Thread): TreeStatusColor {
	if (thread.uncertain || thread.state === "failed") return "error";
	switch (thread.state) {
		case "starting": return "mdHeading";
		case "running": return "success";
		case "queued": case "waiting": return "warning";
		case "paused": return "warning";
		case "completed": case "stopped": return "dim";
		default: return "dim";
	}
}
function coloredRowLabel(theme: PanelTheme, row: ViewerRow, marker = "", width = Infinity): string {
	const categoryColor = rowColor(row);
	let label = cleanText(row.label), statusText = cleanText(row.statusBadge?.text ?? "");
	const rowMarker = cleanText(row.statusBadge?.marker ?? ""), role = row.role ?? row.roleName;
	let statusStart = row.statusBadge ? label.indexOf(statusText, cleanText(row.statusBadge.prefix).length) : -1;
	let roleStart = role ? label.indexOf(role, statusStart >= 0 ? statusStart + statusText.length : 0) : -1;
	const roleEnd = roleStart >= 0 ? roleStart + role.length : -1;
	if (rowMarker && statusText.startsWith(rowMarker) && Number.isFinite(width) && roleEnd >= 0 && visibleWidth(`${marker}${label.slice(0,roleEnd)}`) > width) {
		const state = statusText.slice(rowMarker.length).trim(), roleName = role ?? "";
		const context = /^\[([^\]]+)\]/.exec(cleanText(row.statusBadge?.prefix ?? ""))?.[0] ?? "";
		let contextText = context ? `${context} ` : "";
		const stateSpacing = roleName ? " " : "";
		if (visibleWidth(`${marker}${contextText}${roleName}${stateSpacing}${state}`) > width) contextText = "";
		const fixedWidth = visibleWidth(`${marker}${contextText}${roleName}${stateSpacing}${state}`);
		const path = cleanText(row.path ?? ""), pathRoom = Math.max(0, width - fixedWidth - (path ? 1 : 0));
		const clippedPath = truncateToWidth(path, pathRoom, "");
		return theme.fg(categoryColor, `${marker}${contextText}`) +
			(roleName ? theme.fg(roleColor(roleName), roleName) : "") +
			theme.fg(categoryColor, stateSpacing) + theme.fg(row.statusBadge!.color, state) +
			theme.fg(categoryColor, clippedPath ? ` ${clippedPath}` : "");
	}
	const boundaries = [{ start: roleStart, end: roleStart + (role?.length ?? 0), color: role ? roleColor(role) : categoryColor }, { start: statusStart, end: statusStart + statusText.length, color: row.statusBadge?.color ?? categoryColor }].filter(v=>v.start>=0).sort((a,b)=>a.start-b.start);
	let out="", cursor=0;
	for (const span of boundaries) { if (span.start<cursor) continue; out+=theme.fg(categoryColor,`${marker}${label.slice(cursor,span.start)}`)+theme.fg(span.color,label.slice(span.start,span.end)); cursor=span.end; marker=""; }
	return out+theme.fg(categoryColor,`${marker}${label.slice(cursor)}`);
}
function chatIdentity(thread: Thread, width: number, theme: PanelTheme, now = Date.now()): string {
	const role=cleanText(thread.role.name), state=cleanText(thread.uncertain?"HOLD":stateLabel(thread)), context=cleanText(contextBadge(thread)), path=cleanText(thread.path);
	const rolePart=theme.fg(roleColor(thread.role.name),role), statePart=theme.fg(statusColor(thread),state), marker=markerSlot(statusMarker(thread.uncertain?"HOLD":thread.state,now));
	const plainCore=`${role} · ${state}`, markedCore=`${role} · ${marker}${state}`;
	const showMarker=visibleWidth(markedCore)<=width;
	const coreWidth=visibleWidth(showMarker?markedCore:plainCore), suffix=` · [${context}] `, room=Math.max(0,width-coreWidth-visibleWidth(suffix));
	const pathPart=truncateToWidth(path,room,"");
	return rolePart+theme.fg("customMessageText",` · ${showMarker?marker:""}`)+statePart+theme.fg("customMessageText",`${suffix}${pathPart}`);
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
export interface ViewerRow { key: string; group: string; label: string; path?: string; role?: string; roleName?: string; request?: boolean; statusBadge?: { prefix: string; text: string; color: TreeStatusColor; marker?: string }; }
/** True depth-first order: late-spawned grandchildren stay under their parent. */
export function viewerRows(threads: readonly Thread[], roles: readonly Role[], requests: readonly LaunchRequestView[] = [], now = Date.now()): ViewerRow[] {
	const out: ViewerRow[] = [];
	const visit = (parent: string) => {
		for (const t of threads.filter(v => v.parent === parent).slice().sort((a, b) => a.path.localeCompare(b.path))) {
			const prefix = `[${contextBadge(t)}] ${"  ".repeat(Math.max(0, t.path.split("/").length - 3))}${t.path} `;
			const marker = markerSlot(statusMarker(t.uncertain ? "HOLD" : t.state, now)), text = `${marker}[${stateLabel(t)}]`;
			out.push({ key: `thread:${t.path}`, group: "EXISTING CONVERSATIONS", path: t.path, roleName: t.role.name, label: `${prefix}${text} · ${threadDescription(t)}`, statusBadge: { prefix, text, color: statusColor(t), marker } });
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
				this.timer = setInterval(() => { if (!valid()) this.finish(); else tui.requestRender(); }, RUNNING_FRAME_MS);
			}
			private rows(): ViewerRow[] {
				const rows = viewerRows([...tree.threads.values()], options.roles?.() ?? [], options.requests?.() ?? [], Date.now());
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
						summary = chatIdentity(thread, Math.max(0,width-4), theme);
						const metadata = cleanText(`${thread.model} · thinking ${thread.thinking}`);
						if (visibleWidth(summary) + visibleWidth(metadata) + 3 <= Math.max(0,width-4)) summary += theme.fg("customMessageText", ` · ${metadata}`);
						assignedTask = this.endMessage === 200 ? cleanText(thread.task) : undefined;
						input = this.steering && !thread.uncertain ? this.input.render(Math.max(1, width >= 4 ? width - 4 : width))[0] : thread.uncertain ? "HOLD — inspect processes" : "Browse helper · Tab to send";
					} catch (error) { summary = cleanText(String(error)); input = "Ctrl+C TREE"; }
				} else { const rows = this.rows(), row = rows[this.selection]; summary = `Helpers of /root · ${tree.threads.size} retained`; input = row ? coloredRowLabel(theme, row, "", height < 3 ? width : Math.max(0, width - 4)) : "No helpers"; }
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
				return [panelRule(theme, width, color, title, "top"), ...content.map(line => panelRow(theme, width, color, line)), panelRule(theme, width, color, this.selected ? "Ctrl+C TREE" : "Ctrl+C MAIN", "bottom")].slice(0, height);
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
						const coloredText = coloredRowLabel(theme, row, `${selected ? ">" : " "} `, inner);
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
					const count = Math.max(0, height - 6 - footer.length); this.pageSize = Math.max(1, count);
					this.lastLength = Math.max(0, this.bodyLines.length - count);
					const top = Math.min(this.lastLength, Number.isFinite(this.scroll) ? this.scroll : this.lastLength), body = this.bodyLines.slice(top, top + count);
					while (body.length < count) body.push("");
					return [panelRule(theme, columns, color, "HELPER CHAT · main continues separately", "top"),
						panelRow(theme, columns, color, chatIdentity(thread, inner, theme), "customMessageBg"),
						panelRow(theme, columns, color, theme.fg("customMessageText", cleanText(`${thread.model} · thinking ${thread.thinking}`)), "customMessageBg"),
						panelRow(theme, columns, color, theme.fg("dim", `${oneLine(thread.role.description)} · ${thread.pending.length} pending · ${thread.role.writer ? `workspace ${oneLine(thread.cwd)}` : "read-only"}`)),
						panelRow(theme, columns, color, theme.fg("dim", `Messages ${this.historyStart + 1}–${this.historyEnd}/${this.messageCount} · ${oneLine(thread.status)}`)),
						panelRule(theme, columns, color), ...body.map(line => panelRow(theme, columns, color, line)), ...footer].slice(0, height);
				} catch (error) { return [panelRule(theme, columns, color, "HELPER CHAT", "top"), panelRow(theme, columns, color, theme.fg("warning", cleanText(String(error)))), panelRow(theme, columns, color, "Ctrl+C TREE · helpers unaffected"), panelRule(theme, columns, color, "", "bottom")]; }
			}
		}
		return new Viewer();
	});
}
