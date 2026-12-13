import type { ExtensionContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import {
	isKeyRelease,
	isKeyRepeat,
	matchesKey,
	type Component,
	type OverlayHandle,
	type TUI,
} from "@earendil-works/pi-tui";
import { COLLAPSE_KEY_OFF, formatKeySpecForDisplay } from "../config.js";

/** A policy owns its semantic component; the shell owns only host/lifecycle mechanics. */
export interface QuestionnairePolicy {
	component: Component;
	setOverlayHandle?(handle: OverlayHandle): void;
	dispose?(): void;
}

export interface QuestionnaireSessionFactory<T, P extends QuestionnairePolicy> {
	tui: TUI;
	theme: Theme;
	keybindings: KeybindingsManager;
	done: (result: T | null) => void;
	canReopenWhileHidden: boolean;
}

/**
 * One composition/lifecycle engine shared by preference and quiz adapters.
 * Semantic state, grading, tabs, notes policy, and key routing remain in the
 * supplied policy. This shell only owns overlay construction, collapse input,
 * optional abort, and exact listener cleanup.
 */
export async function runQuestionnaireSession<T, P extends QuestionnairePolicy>(options: {
	ctx: ExtensionContext;
	signal?: AbortSignal;
	collapseKey: string;
	overlayOptions: NonNullable<Parameters<ExtensionContext["ui"]["custom"]>[1]>["overlayOptions"];
	factory: (args: QuestionnaireSessionFactory<T, P>) => P;
	onCollapse: (policy: P | undefined, handle: OverlayHandle) => void;
	hiddenNotification?: (collapseKey: string) => string;
}): Promise<T | null | undefined> {
	const { ctx, signal, collapseKey } = options;
	if (signal?.aborted || ctx.mode !== "tui") return null;
	let handle: OverlayHandle | undefined;
	let policy: P | undefined;
	let finish: ((result: T | null) => void) | undefined;
	let cancelled = false;
	let hasAnnouncedHide = false;
	const abort = () => { cancelled = true; finish?.(null); };
	const removeInput = collapseKey === COLLAPSE_KEY_OFF || typeof ctx.ui.onTerminalInput !== "function"
		? undefined
		: ctx.ui.onTerminalInput((data) => {
			if (!handle || (!handle.isHidden() && !handle.isFocused())) return undefined;
			if (!matchesKey(data, collapseKey as Parameters<typeof matchesKey>[1])) return undefined;
			if (isKeyRelease(data) || isKeyRepeat(data)) return { consume: true };
			options.onCollapse(policy, handle);
			if (handle.isHidden() && options.hiddenNotification && !hasAnnouncedHide) {
				hasAnnouncedHide = true;
				ctx.ui.notify?.(options.hiddenNotification(formatKeySpecForDisplay(collapseKey)), "info");
			}
			return { consume: true };
		});
	signal?.addEventListener("abort", abort, { once: true });
	try {
		return await ctx.ui.custom<T | null>((tui, theme, keybindings, done) => {
			finish = done;
			policy = options.factory({
				tui,
				theme,
				keybindings,
				done,
				canReopenWhileHidden: removeInput !== undefined,
			});
			if (cancelled || signal?.aborted) queueMicrotask(() => done(null));
			return policy.component;
		}, {
			overlay: true,
			overlayOptions: options.overlayOptions,
			onHandle: (value) => {
				handle = value;
				policy?.setOverlayHandle?.(value);
			},
		});
	} finally {
		signal?.removeEventListener("abort", abort);
		removeInput?.();
		policy?.dispose?.();
		finish = undefined;
		handle = undefined;
		policy = undefined;
	}
}
