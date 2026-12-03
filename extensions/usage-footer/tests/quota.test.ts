import assert from "node:assert/strict";
import test from "node:test";
import {
	formatQuotaStatus,
	formatResetCountdown,
	mergeQuotaWindows,
	parseCodexRateLimitEvent,
	parseCodexRateLimitHeaders,
} from "../quota.ts";

const NOW = 2_000_000_000_000 - 2 * 60 * 60 * 1_000;
const RESET_AT_SECONDS = 2_000_000_000;

test("HTTP quota headers are case-insensitive and only recognized fields are read", () => {
	const windows = parseCodexRateLimitHeaders({
		"X-Codex-Primary-Used-Percent": "25.5",
		"X-Codex-Primary-Window-Minutes": "300",
		"X-Codex-Primary-Reset-At": String(RESET_AT_SECONDS),
		"x-codex-secondary-used-percent": "60",
		"x-codex-secondary-window-minutes": "10080",
		"x-codex-secondary-reset-at": String(RESET_AT_SECONDS + 86_400),
		Authorization: "must not be used",
		"x-codex-plan-type": "plus",
	});

	assert.deepEqual(windows, [
		{ key: "primary", usedPercent: 25.5, windowMinutes: 300, resetAtMs: RESET_AT_SECONDS * 1_000 },
		{ key: "secondary", usedPercent: 60, windowMinutes: 10080, resetAtMs: (RESET_AT_SECONDS + 86_400) * 1_000 },
	]);
});

test("invalid percentages are rejected while valid partial windows remain usable", () => {
	assert.deepEqual(parseCodexRateLimitHeaders({
		"x-codex-primary-used-percent": "101",
		"x-codex-primary-window-minutes": "300",
		"x-codex-secondary-used-percent": "40",
		"x-codex-secondary-window-minutes": "0",
		"x-codex-secondary-reset-at": "not-a-timestamp",
	}), [{ key: "secondary", usedPercent: 40 }]);

	assert.deepEqual(parseCodexRateLimitHeaders({ "x-codex-primary-used-percent": "NaN" }), []);
	assert.deepEqual(parseCodexRateLimitHeaders(null), []);
});

test("only codex.rate_limits stream events are parsed", () => {
	assert.deepEqual(parseCodexRateLimitEvent({ type: "response.created" }), []);
	assert.deepEqual(parseCodexRateLimitEvent({
		type: "codex.rate_limits",
		plan_type: "plus",
		rate_limits: {
			primary: { used_percent: 12, window_minutes: 300, reset_at: RESET_AT_SECONDS },
			secondary: { used_percent: 55, window_minutes: 10080, reset_at: RESET_AT_SECONDS + 86_400 },
		},
	}), [
		{ key: "primary", usedPercent: 12, windowMinutes: 300, resetAtMs: RESET_AT_SECONDS * 1_000 },
		{ key: "secondary", usedPercent: 55, windowMinutes: 10080, resetAtMs: (RESET_AT_SECONDS + 86_400) * 1_000 },
	]);
});

test("partial reports merge by window only within the caller's current response", () => {
	const complete = mergeQuotaWindows({}, parseCodexRateLimitHeaders({
		"x-codex-primary-used-percent": "20",
		"x-codex-primary-window-minutes": "300",
		"x-codex-primary-reset-at": String(RESET_AT_SECONDS),
		"x-codex-secondary-used-percent": "50",
		"x-codex-secondary-window-minutes": "10080",
		"x-codex-secondary-reset-at": String(RESET_AT_SECONDS + 86_400),
	}));
	const partial = mergeQuotaWindows(complete, parseCodexRateLimitEvent({
		type: "codex.rate_limits",
		rate_limits: { primary: { used_percent: 35 } },
	}));

	assert.equal(partial.primary?.usedPercent, 35);
	assert.equal(partial.primary?.resetAtMs, RESET_AT_SECONDS * 1_000);
	assert.equal(partial.secondary?.usedPercent, 50);
});

test("footer displays remaining percent and reported reset countdowns, not token estimates", () => {
	const windows = mergeQuotaWindows({}, parseCodexRateLimitEvent({
		type: "codex.rate_limits",
		rate_limits: {
			primary: { used_percent: 25.5, window_minutes: 300, reset_at: RESET_AT_SECONDS },
			secondary: { used_percent: 60, window_minutes: 10080, reset_at: RESET_AT_SECONDS + 86_400 },
		},
	}));

	assert.equal(formatQuotaStatus(windows, NOW), "| Codex · 5h 74.5% left (reset 2h) · 7d 40% left (reset 1d 2h)");
	assert.equal(formatQuotaStatus({}, NOW), undefined);
	assert.equal(formatResetCountdown(undefined, NOW), undefined);
	assert.equal(formatResetCountdown(NOW - 1, NOW), undefined);
});

test("expired windows disappear; missing reset data has no invented countdown", () => {
	const windows = mergeQuotaWindows({}, [
		{ key: "primary", usedPercent: 100, windowMinutes: 300, resetAtMs: NOW - 1 },
		{ key: "secondary", usedPercent: 10 },
	]);

	assert.equal(formatQuotaStatus(windows, NOW), "| Codex · secondary 90% left");
});
