import type { ExtensionContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, truncateToWidth, type Component, type TUI } from "@earendil-works/pi-tui";
import { runQuestionnaireSession } from "./session-shell.js";

/** Quiz-specific bounded viewport composed inside the generic session shell. */
export async function showQuizUI<T>(
	ctx: ExtensionContext,
	signal: AbortSignal | undefined,
	factory: (tui: TUI, theme: Theme, kb: KeybindingsManager, done: (result: T | null) => void) => Component,
): Promise<T | null> {
	const result = await runQuestionnaireSession<T, { component: Component }>({
		ctx,
		signal,
		collapseKey: "ctrl+]",
		overlayOptions: { anchor: "bottom-center", width: "100%", maxHeight: "80%" },
		onCollapse: (_policy, handle) => handle.setHidden(!handle.isHidden()),
		factory: ({ tui, theme, keybindings, done }) => {
			const child = factory(tui, theme, keybindings, done);
			let offset = 0;
			let viewport = 10;
			const component: Component = {
				render(width) {
					const lines = child.render(width);
					viewport = Math.max(1, Math.floor(tui.terminal.rows * 0.8) - 2);
					offset = Math.max(0, Math.min(offset, lines.length - viewport));
					const hint = " Ctrl+] hide/show • PgUp/PgDn scroll";
					return [truncateToWidth(theme.fg("dim", hint), width), ...lines.slice(offset, offset + viewport),
						truncateToWidth(theme.fg("dim", lines.length > viewport ? ` ${offset + 1}–${Math.min(lines.length, offset + viewport)} / ${lines.length}` : ""), width)];
				},
				handleInput(data) {
					if (matchesKey(data, Key.pageUp)) offset = Math.max(0, offset - viewport);
					else if (matchesKey(data, Key.pageDown)) offset += viewport;
					else child.handleInput?.(data);
					tui.requestRender();
				},
				invalidate() { child.invalidate(); },
			};
			return { component };
		},
	});
	return result ?? null;
}
