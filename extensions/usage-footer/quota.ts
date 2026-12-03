export type QuotaWindowKey = "primary" | "secondary";

export interface QuotaWindow {
	key: QuotaWindowKey;
	usedPercent: number;
	windowMinutes?: number;
	resetAtMs?: number;
}

export type QuotaWindows = Partial<Record<QuotaWindowKey, QuotaWindow>>;

const WINDOW_KEYS: QuotaWindowKey[] = ["primary", "secondary"];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseNumber(value: unknown): number | undefined {
	if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
	if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) return undefined;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

function parsePercent(value: unknown): number | undefined {
	const parsed = parseNumber(value);
	return parsed !== undefined && parsed >= 0 && parsed <= 100 ? parsed : undefined;
}

function parsePositiveInteger(value: unknown): number | undefined {
	const parsed = parseNumber(value);
	return parsed !== undefined && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function parseResetTimestamp(value: unknown): number | undefined {
	const seconds = parsePositiveInteger(value);
	if (seconds === undefined) return undefined;
	const milliseconds = seconds * 1_000;
	return Number.isFinite(milliseconds) && milliseconds <= 8_640_000_000_000_000 ? milliseconds : undefined;
}

function findHeader(headers: Record<string, unknown>, target: string): unknown {
	for (const key of Object.keys(headers)) {
		if (key.toLowerCase() === target) return headers[key];
	}
	return undefined;
}

function createWindow(
	key: QuotaWindowKey,
	usedPercentValue: unknown,
	windowMinutesValue: unknown,
	resetAtValue: unknown,
): QuotaWindow | undefined {
	const usedPercent = parsePercent(usedPercentValue);
	if (usedPercent === undefined) return undefined;
	const windowMinutes = parsePositiveInteger(windowMinutesValue);
	const resetAtMs = parseResetTimestamp(resetAtValue);
	return {
		key,
		usedPercent,
		...(windowMinutes !== undefined ? { windowMinutes } : {}),
		...(resetAtMs !== undefined ? { resetAtMs } : {}),
	};
}

/** Parse only the Codex quota headers; unrelated response headers are ignored. */
export function parseCodexRateLimitHeaders(headers: unknown): QuotaWindow[] {
	if (!isRecord(headers)) return [];
	const result: QuotaWindow[] = [];
	for (const key of WINDOW_KEYS) {
		const window = createWindow(
			key,
			findHeader(headers, `x-codex-${key}-used-percent`),
			findHeader(headers, `x-codex-${key}-window-minutes`),
			findHeader(headers, `x-codex-${key}-reset-at`),
		);
		if (window) result.push(window);
	}
	return result;
}

/** Parse the passive Codex stream metadata event; ignore every other event shape. */
export function parseCodexRateLimitEvent(payload: unknown): QuotaWindow[] {
	if (!isRecord(payload) || payload.type !== "codex.rate_limits" || !isRecord(payload.rate_limits)) return [];
	const result: QuotaWindow[] = [];
	for (const key of WINDOW_KEYS) {
		const rawWindow = payload.rate_limits[key];
		if (!isRecord(rawWindow)) continue;
		const window = createWindow(key, rawWindow.used_percent, rawWindow.window_minutes, rawWindow.reset_at);
		if (window) result.push(window);
	}
	return result;
}

/** Merge partial reports within one provider response; callers reset between requests. */
export function mergeQuotaWindows(current: QuotaWindows, updates: QuotaWindow[]): QuotaWindows {
	const merged: QuotaWindows = { ...current };
	for (const update of updates) {
		const previous = merged[update.key];
		merged[update.key] = {
			...update,
			...(update.windowMinutes === undefined && previous?.windowMinutes !== undefined
				? { windowMinutes: previous.windowMinutes }
				: {}),
			...(update.resetAtMs === undefined && previous?.resetAtMs !== undefined
				? { resetAtMs: previous.resetAtMs }
				: {}),
		};
	}
	return merged;
}

function formatWindowLabel(window: QuotaWindow): string {
	const minutes = window.windowMinutes;
	if (minutes === undefined) return window.key;
	if (minutes % 1_440 === 0) return `${minutes / 1_440}d`;
	if (minutes % 60 === 0) return `${minutes / 60}h`;
	return `${minutes}m`;
}

function formatPercent(percent: number): string {
	const rounded = Math.round(percent * 10) / 10;
	return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatResetCountdown(resetAtMs: number | undefined, nowMs: number): string | undefined {
	if (resetAtMs === undefined || !Number.isFinite(resetAtMs) || resetAtMs <= nowMs) return undefined;
	const totalMinutes = Math.ceil((resetAtMs - nowMs) / 60_000);
	if (totalMinutes < 60) return `${totalMinutes}m`;
	const totalHours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	if (totalHours < 24) return `${totalHours}h${minutes > 0 ? ` ${minutes}m` : ""}`;
	const days = Math.floor(totalHours / 24);
	const hours = totalHours % 24;
	return `${days}d${hours > 0 ? ` ${hours}h` : ""}`;
}

/** Format reported quota for the compact footer; never infers token counts. */
export function formatQuotaStatus(windows: QuotaWindows, nowMs: number): string | undefined {
	const visibleWindows = WINDOW_KEYS
		.map((key) => windows[key])
		.filter((window): window is QuotaWindow => Boolean(window))
		.filter((window) => window.resetAtMs === undefined || window.resetAtMs > nowMs);
	if (visibleWindows.length === 0) return undefined;
	const details = visibleWindows.map((window) => {
		const remainingPercent = formatPercent(100 - window.usedPercent);
		const label = formatWindowLabel(window);
		const reset = formatResetCountdown(window.resetAtMs, nowMs);
		return `${label} ${remainingPercent}% left${reset ? ` (reset ${reset})` : ""}`;
	});
	return `| Codex · ${details.join(" · ")}`;
}
