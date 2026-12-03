/** Small live contracts. Unknown legacy timing fields are ignored. */
export const CHATBOX_TIMING_ENTRY_TYPE = "chatbox-status-timing";
export const ASK_USER_BLOCKED_EVENT = "rpiv:ask-user:blocked";
/** Synchronous, session-scoped query to the existing deterministic policy owner. */
export const PERMISSIONS_CHECK_EVENT = "permissions:check.v1";
export const PERMISSIONS_CHILD_CALL_EVENT = "permissions:child-call.v1";
export interface PermissionChildCall {
	schemaVersion: 1;
	sessionId: string;
	path: string;
	execute: () => Promise<unknown>;
	respond: (result: Promise<unknown>) => void;
}
export function isPermissionChildCall(value: unknown): value is PermissionChildCall {
	return isRecord(value) && value.schemaVersion === 1 && isNonEmptyString(value.sessionId) && isNonEmptyString(value.path) &&
		typeof value.execute === "function" && typeof value.respond === "function";
}
export type PermissionAnswer = { kind: "allow" } | { kind: "ask" | "block"; reason: string };
export interface PermissionQuery {
	schemaVersion: 1;
	sessionId: string;
	toolName: string;
	input: Record<string, unknown>;
	respond: (answer: PermissionAnswer) => void;
}
export function isPermissionQuery(value: unknown): value is PermissionQuery {
	return isRecord(value) && value.schemaVersion === 1 && isNonEmptyString(value.sessionId) &&
		isNonEmptyString(value.toolName) && isRecord(value.input) && typeof value.respond === "function";
}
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
