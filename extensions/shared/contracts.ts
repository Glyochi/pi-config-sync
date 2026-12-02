/** Retained cross-extension input event and durable timing entry. Unknown legacy fields are ignored. */
export const CHATBOX_TIMING_ENTRY_TYPE = "chatbox-status-timing";
export const ASK_USER_BLOCKED_EVENT = "rpiv:ask-user:blocked";
export interface TimingEntryData {
	schemaVersion: 1;
	durationMs: number;
	outcome: "completed" | "aborted" | "error";
	model?: string;
	thinkingLevel?: string;
}
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isNonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}
export function isTimingEntryData(value: unknown): value is TimingEntryData {
	return isRecord(value) && value.schemaVersion === 1 && typeof value.durationMs === "number" &&
		Number.isFinite(value.durationMs) && value.durationMs >= 0 &&
		(value.outcome === "completed" || value.outcome === "aborted" || value.outcome === "error") &&
		(value.model === undefined || isNonEmptyString(value.model)) &&
		(value.thinkingLevel === undefined || isNonEmptyString(value.thinkingLevel));
}
export function isAskUserBlockedEventPayload(value: unknown): value is { active: boolean } {
	return isRecord(value) && typeof value.active === "boolean";
}
