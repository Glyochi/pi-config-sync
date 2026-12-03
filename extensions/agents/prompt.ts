import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join, sep } from "node:path";
import { ExtensionEditorComponent, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, Text, truncateToWidth, type Component, type Focusable } from "@earendil-works/pi-tui";
import { oneLine } from "./commands.ts";

export interface TaskBrief { task: string; context: "fresh" | "fork"; }
/** Match the native editor's executable resolution, without starting a process. */
export function editorAvailable(command: string): boolean {
	const executable = command.split(" ")[0];
	if (!executable) return false;
	const paths = executable.includes(sep) ? [executable] : (process.env.PATH ?? "/usr/bin:/bin").split(delimiter).map(dir => join(dir, executable));
	return paths.some(path => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } });
}

/** Compose data only; the caller rechecks session identity before any launch. */
export async function promptTask(ctx: ExtensionCommandContext, title: string, initial: TaskBrief["context"], valid: () => boolean, configuredEditor?: string): Promise<TaskBrief | undefined> {
	if (ctx.mode !== "tui") {
		const choices = initial === "fresh" ? ["Fresh — independent conversation", "Fork — inherit current conversation"] : ["Fork — inherit current conversation", "Fresh — independent conversation"];
		const selected = await ctx.ui.select("Context for the new helper", choices);
		if (!valid() || !choices.includes(selected ?? "")) return;
		const context = selected === choices[0] ? initial : initial === "fresh" ? "fork" : "fresh";
		const task = await ctx.ui.editor(`${title} · ${context} context`);
		return valid() && task?.trim() ? { task, context } : undefined;
	}
	const setting = typeof configuredEditor === "string" && configuredEditor.trim() ? configuredEditor : undefined;
	const command = setting || process.env.VISUAL || process.env.EDITOR || (process.platform === "win32" ? "notepad" : "nano");
	return ctx.ui.custom<TaskBrief | undefined>((tui, theme, kb, done) => {
		class TaskPrompt implements Component, Focusable {
			private context = initial;
			private finished = false;
			private paste = "";
			private error = "";
			private editor = new ExtensionEditorComponent(tui, kb, title, undefined, task => {
				this.finish(valid() && task.trim() ? { task, context: this.context } : undefined);
			}, () => this.finish(), undefined, command);
			get focused() { return this.editor.focused; }
			set focused(value: boolean) { this.editor.focused = value; }
			private finish(result?: TaskBrief) { if (!this.finished) { this.finished = true; done(result); } }
			dispose() { this.finished = true; this.paste = ""; }
			invalidate() { this.editor.invalidate(); }
			handleInput(data: string) {
				if (this.finished) return;
				if (!valid()) { this.finish(); return; }
				// Keep pasted tabs/control bytes inside the native paste handler,
				// including when bracketed-paste payloads arrive in separate chunks.
				if (this.paste || data.includes("\x1b[200~")) {
					this.paste += data;
					if (!this.paste.includes("\x1b[201~")) return;
					data = this.paste; this.paste = "";
				} else if (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab"))) {
					this.context = this.context === "fresh" ? "fork" : "fresh";
					tui.requestRender(); return;
				} else if (kb.matches(data, "app.editor.external") && !editorAvailable(command)) {
					this.error = `External editor not found: ${oneLine(command)}. Set Pi's externalEditor, VISUAL or EDITOR to an installed executable.`;
					tui.requestRender(); return;
				}
				this.editor.handleInput(data);
				tui.requestRender();
			}
			render(width: number) {
				if (width < 1) return [];
				const fresh = this.context === "fresh";
				const label = theme.fg("muted", "Context: ") + theme.fg(fresh ? "accent" : "dim", fresh ? "[Fresh]" : " Fresh ") + "  " + theme.fg(fresh ? "dim" : "accent", fresh ? " Fork " : "[Fork]") + theme.fg("muted", "  · Tab: toggle");
				const description = fresh ? "Independent chat: task + applicable rules; no parent conversation." : "Inherit a frozen copy of the current chat; same tools and policy limits.";
				const compact = width < 60 || tui.terminal.rows < 20;
				return [
					truncateToWidth(compact ? theme.fg("accent", ` ${fresh ? "Fresh" : "Fork"} context · Tab: toggle`) : ` ${label}`, width),
					...(!compact ? [truncateToWidth(theme.fg("dim", ` ${description}`), width)] : []),
					...this.editor.render(width),
					...(this.error ? new Text(theme.fg("error", this.error), 1, 0).render(width) : []),
				].map(line => truncateToWidth(line, width, ""));
			}
		}
		return new TaskPrompt();
	});
}
