import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { eligible, oneLine, stateLabel, threadDescription, type SpawnDraft } from "./commands.ts";
import type { Role, Thread } from "./types.ts";
import { promptTask } from "./prompt.ts";

export function assertCurrent(valid: () => boolean): void { if (!valid()) throw new Error("Main session changed; the action was cancelled before execution."); }
export async function chooseTarget(ctx: ExtensionCommandContext, verb: string, threads: readonly Thread[], valid: () => boolean): Promise<string | undefined> {
	const candidates = threads.filter(t => eligible(verb, t, threads));
	if (!candidates.length) throw new Error(`No eligible agent for ${verb}. Use /agents help ${verb} for the required state.`);
	if (!ctx.hasUI) throw new Error(`Specify an agent path: /agents ${verb} /root/task-name`);
	const rows = candidates.map(t => ({ path: t.path, label: `${t.path} [${stateLabel(t)}] — ${threadDescription(t)}` }));
	const selected = await ctx.ui.select(`Choose agent to ${verb}`, rows.map(r => r.label)); assertCurrent(valid);
	return rows.find(r => r.label === selected)?.path;
}
export type PreparedLaunch = { kind: "view"; path: string } | { kind: "spawn"; draft: SpawnDraft & { role: string; task: string } };
/** A small launcher, not a settings editor. No backend operation runs before all
 * dialogs finish and session identity has been rechecked.
 */
export async function prepareLaunch(ctx: ExtensionCommandContext, draft: SpawnDraft, roles: readonly Role[], threads: readonly Thread[], valid: () => boolean, forceNew = false, externalEditor?: string): Promise<PreparedLaunch | undefined> {
	let name = draft.role;
	if (!name) {
		if (!ctx.hasUI) throw new Error("Specify a role and task: /agents spawn <role> -- <task>");
		const rows = roles.map(r => ({ name: r.name, label: `${r.name} [${r.writer ? "WRITER — prepared worktree required" : "read-only"}] — ${oneLine(r.description)} · ${threads.filter(t => t.role.name === r.name).length} retained` }));
		const selected = await ctx.ui.select("Choose a role template (not an existing conversation)", rows.map(r => r.label)); assertCurrent(valid);
		name = rows.find(r => r.label === selected)?.name; if (!name) return;
	}
	const role = roles.find(r => r.name === name); if (!role) throw new Error(`Unknown role: ${oneLine(name)}`);
	if (!role.writer && (draft.cwd || draft.base)) throw new Error("Worktree/base options are writer-only");
	const existing = threads.filter(t => t.role.name === role.name);
	if (!draft.task && !draft.name && !forceNew && existing.length) {
		if (!ctx.hasUI) throw new Error("Specify a new task, or use /agents send <existing-path> <message>");
		const create = `+ START NEW ${role.name} — independent conversation; keep existing ones`;
		const rows = existing.map(t => ({ path: t.path, label: `OPEN ${t.path} [${stateLabel(t)}] — ${threadDescription(t)}` }));
		const selected = await ctx.ui.select("Existing conversation or start new?", [...rows.map(r => r.label), create]); assertCurrent(valid);
		if (!selected) return;
		if (selected !== create) { const path = rows.find(r => r.label === selected)?.path; return path ? { kind: "view", path } : undefined; }
	}
	let task = draft.task, context = draft.context, cwd = draft.cwd, base = draft.base;
	if (!task) {
		if (!ctx.hasUI) throw new Error("Task required: /agents spawn <role> -- <task>");
		const brief = await promptTask(ctx, `NEW ${role.name} · task`, context, valid, externalEditor); assertCurrent(valid);
		if (!brief) return;
		({ task, context } = brief);
	}
	if (role.writer && !cwd) {
		if (!ctx.hasUI) throw new Error("Writer needs --cwd /absolute/prepared-worktree and --base FULL_SHA");
		cwd = await ctx.ui.input("Absolute prepared worktree path (nothing is created)", "/absolute/prepared-worktree"); assertCurrent(valid);
		if (!cwd?.trim()) return;
	}
	if (role.writer && !base) {
		if (!ctx.hasUI) throw new Error("Writer needs an explicit full --base SHA");
		base = await ctx.ui.input("Full clean base commit SHA (main/worktree must match)", "40 or 64 hex characters"); assertCurrent(valid);
		if (!base?.trim()) return;
	}
	return { kind: "spawn", draft: { ...draft, role: role.name, task, context, cwd: cwd?.trim(), base: base?.trim() } };
}
