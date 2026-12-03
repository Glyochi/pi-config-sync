import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	formatQuotaStatus,
	mergeQuotaWindows,
	parseCodexRateLimitEvent,
	parseCodexRateLimitHeaders,
	type QuotaWindows,
} from "./quota.ts";

const STATUS_KEY = "usage-footer";
const CODEX_PROVIDER = "openai-codex";
const COUNTDOWN_REFRESH_MS = 60_000;

/** Passive, reported-only Codex quota display; it makes no auth or network calls. */
export default function usageFooter(pi: ExtensionAPI): void {
	let activeProvider: string | undefined;
	let requestProvider: string | undefined;
	let sessionGeneration = 0;
	let activeContext: ExtensionContext | undefined;
	let windows: QuotaWindows = {};
	let countdownTimer: ReturnType<typeof setInterval> | undefined;

	const setStatus = (ctx: ExtensionContext | undefined, text: string | undefined): void => {
		if (!ctx || ctx.mode !== "tui") return;
		try {
			ctx.ui.setStatus(STATUS_KEY, text);
		} catch {
			// Footer presentation must not affect provider response handling.
		}
	};

	const stopCountdownTimer = (): void => {
		if (countdownTimer !== undefined) clearInterval(countdownTimer);
		countdownTimer = undefined;
	};

	const clearSnapshot = (ctx?: ExtensionContext): void => {
		windows = {};
		stopCountdownTimer();
		setStatus(ctx ?? activeContext, undefined);
	};

	const pruneExpiredWindows = (nowMs: number): void => {
		for (const key of ["primary", "secondary"] as const) {
			const resetAtMs = windows[key]?.resetAtMs;
			if (resetAtMs !== undefined && resetAtMs <= nowMs) delete windows[key];
		}
	};

	const renderStatus = (ctx: ExtensionContext | undefined, nowMs = Date.now()): void => {
		if (!ctx || ctx.mode !== "tui") return;
		pruneExpiredWindows(nowMs);
		setStatus(ctx, formatQuotaStatus(windows, nowMs));
	};

	const ensureCountdownTimer = (): void => {
		if (countdownTimer !== undefined || !activeContext || activeContext.mode !== "tui") return;
		const generation = sessionGeneration;
		countdownTimer = setInterval(() => {
			if (generation !== sessionGeneration) return;
			const ctx = activeContext;
			if (!ctx || ctx.mode !== "tui") {
				stopCountdownTimer();
				return;
			}
			const nowMs = Date.now();
			renderStatus(ctx, nowMs);
			if (![windows.primary, windows.secondary].some((window) => window?.resetAtMs !== undefined)) {
				stopCountdownTimer();
			}
		}, COUNTDOWN_REFRESH_MS);
	};

	const acceptWindows = (updates: ReturnType<typeof parseCodexRateLimitHeaders>, ctx: ExtensionContext): void => {
		if (updates.length === 0) return;
		activeContext = ctx;
		windows = mergeQuotaWindows(windows, updates);
		const nowMs = Date.now();
		pruneExpiredWindows(nowMs);
		renderStatus(ctx, nowMs);
		if ([windows.primary, windows.secondary].some((window) => window?.resetAtMs !== undefined)) {
			ensureCountdownTimer();
		}
	};

	pi.on("session_start", (_event, ctx) => {
		sessionGeneration++;
		stopCountdownTimer();
		activeContext = ctx.mode === "tui" ? ctx : undefined;
		activeProvider = ctx.model?.provider;
		requestProvider = undefined;
		windows = {};
		setStatus(ctx, undefined);
	});

	pi.on("model_select", (event, ctx) => {
		activeContext = ctx.mode === "tui" ? ctx : undefined;
		const previousProvider = activeProvider;
		activeProvider = event.model.provider;
		requestProvider = undefined;
		if (activeProvider !== previousProvider || activeProvider !== CODEX_PROVIDER) clearSnapshot(ctx);
	});

	// Track the provider for this response, but keep the last valid reading visible
	// while it refreshes. This event runs before either data source and ignores payload/auth.
	pi.on("before_provider_request", (_event, ctx) => {
		activeContext = ctx.mode === "tui" ? ctx : undefined;
		activeProvider = ctx.model?.provider;
		requestProvider = activeProvider;
		if (activeProvider !== CODEX_PROVIDER) clearSnapshot(ctx);
	});

	pi.on("after_provider_response", (event, ctx) => {
		if (
			ctx.mode !== "tui" ||
			activeProvider !== CODEX_PROVIDER ||
			requestProvider !== CODEX_PROVIDER ||
			ctx.model?.provider !== CODEX_PROVIDER
		) return;
		acceptWindows(parseCodexRateLimitHeaders(event.headers), ctx);
	});

	pi.on("provider_stream_event", (event, ctx) => {
		if (
			ctx.mode !== "tui" ||
			event.provider !== CODEX_PROVIDER ||
			activeProvider !== CODEX_PROVIDER ||
			requestProvider !== CODEX_PROVIDER
		) return;
		acceptWindows(parseCodexRateLimitEvent(event.data), ctx);
	});

	pi.on("session_shutdown", (_event, ctx) => {
		sessionGeneration++;
		stopCountdownTimer();
		requestProvider = undefined;
		activeProvider = undefined;
		windows = {};
		setStatus(ctx, undefined);
		activeContext = undefined;
	});
}
