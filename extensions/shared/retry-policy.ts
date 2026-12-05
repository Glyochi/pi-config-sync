import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isContextOverflow, isRetryableAssistantError } from "@earendil-works/pi-ai";

// Deliberately narrower than Pi's native wrapper-text classifier. Explicit
// terminal evidence always wins, including when a gateway wraps it in 503 prose.
const terminal = new RegExp([
	"\\b(?:(?:http|response)\\s+status|http|status(?:\\s+code)?)\\s*(?:=|:)?\\s*(?:400|401|402|403|404|405|407|410|422)\\b",
	"unauthori[sz]ed|forbidden|permission (?:denied|required|rejected|invalid)|access.denied",
	"invalid[ _-]?(?:api[ _-]?key|credentials?|config(?:uration)?|request|argument|parameter|model)",
	"missing[ _-]?(?:api[ _-]?key|credentials?|config(?:uration)?)|configuration error|invalid URL|unknown (?:model|provider)|unsupported model|model not found",
	"(?:api[ _-]?key|credentials?).{0,32}(?:invalid|expired|missing|not (?:found|set|configured)|required)|no api[ _-]?key",
	"insufficient[ _-]?(?:quota|funds|credits)|hard[ _-]?(?:quota|limit)|hard cap|out of (?:budget|credits)|available balance|negative balance|(?:insufficient|low|zero|negative).{0,24}balance|balance.{0,24}(?:insufficient|too low|exhausted|zero|negative|unavailable)",
	"\\b(?:quota|usage[ _-]?limits?|tokens?[ _-]?limits?).{0,80}(?:check|review|verify).{0,48}(?:plan|billing)|(?:check|review|verify).{0,48}(?:plan|billing).{0,64}\\b(?:quota|usage[ _-]?limits?|tokens?[ _-]?limits?)\\b",
	"\\bbilling\\b.{0,48}(?:hard cap|hard quota|past[ _-]?due|unpaid|overdue|declined|disabled|inactive|suspended|permanent|insufficient (?:funds|credits)|no (?:balance|credits))",
	"\\bpermanent\\b.{0,32}\\bbilling\\b.{0,32}\\b(?:cap|quota|limit)\\b",
	"\\bpayment\\b.{0,48}(?:required|declined|past[ _-]?due|overdue|expired|insufficient)",
	"\\busage_not_included\\b",
	"(?:quota|usage[ _-]?limits?).{0,48}(?:hard cap|permanent|non[ _-]?resetting|cannot reset)",
	"\\busage_not_included\\b.{0,96}(?:not included in (?:the |your |this )?plan|not covered by (?:the |your )?plan|excluded by (?:the |your )?plan|plan exclusion)",
	"\\busage_not_included\\b.{0,64}(?:plan|billing|subscription).{0,40}(?:not included|excluded|does not include|doesn't include|does not cover|doesn't cover|unavailable)",
	"\\busage\\b.{0,32}\\b(?:not included in|not covered by|not allowed by|not allowed under|excluded (?:from|by)) (?:the |your |this )?(?:plan|billing|subscription)\\b",
	"\\b(?:model|feature|service|account|resource|entitlement) access\\b.{0,48}\\b(?:not included in|not covered by|excluded from|not available under) (?:the |your |this )?(?:plan|subscription)\\b",
	"\\b(?:model|feature)\\b.{0,32}\\b(?:not included in|not covered by|excluded from|not available under|not available on|not available for|unavailable on|not supported on|not supported by) (?:the |your |this )?(?:plan|subscription)\\b",
	"\\b(?:plan|subscription)\\b.{0,48}\\b(?:does not include|doesn't include|does not cover|doesn't cover|excludes|does not allow|doesn't allow|does not support|doesn't support)\\b.{0,32}\\b(?:model|feature)\\b",
	"\\b(?:plan|subscription)\\b.{0,48}\\b(?:does not|doesn't) make\\b.{0,24}\\bmodel\\b.{0,24}\\bavailable\\b",
	"\\b(?:plan|subscription)\\b.{0,48}\\b(?:does not include|doesn't include|does not cover|doesn't cover|excludes|does not allow|doesn't allow)\\b.{0,32}\\b(?:model|feature|service|account|resource|entitlement) access\\b",
	"(?:plan|billing|subscription).{0,64}(?:does not include|doesn't include|does not cover|doesn't cover|excludes|not included|not covered).{0,40}\\busage\\b",
].join("|"), "i");
const authenticationFailed = /\b(?:authentication\s+(?:failed|failure)|(?:failed|failure)\s+authentication)\b/i;
const terminalAuthenticationCredentials = /\b(?:authentication\s+(?:required|rejected|invalid|expired)|(?:required|rejected|invalid|expired)\s+authentication|(?:invalid|expired|revoked|rejected)\s+(?:authentication|auth|credentials?)(?:[ _-]?(?:token|key|credential)s?)?|(?:authentication|auth|credentials?)(?:[ _-]?(?:token|key|credential)s?)?\s+(?:invalid|expired|revoked|rejected))\b/i;
const temporaryAuthenticationServiceOutage = /\bauthentication service\b.{0,48}\b(?:temporarily unavailable|unavailable|failed temporarily|currently unavailable)\b/i;
const quota = /\b(?:quota|insufficient[ _-]?quota|usage[ _-]?limits?|tokens?[ _-]?limits?|usage_not_included|usage_limit_reached)\b|\b(?:GoUsageLimitError|FreeUsageLimitError|subscription_sharing_usage_limit_exceeded)\b/i;
const resetWindow = /\bresets?_at\b|\breset(?:s|ting)?\s+(?:at|in|after|within|every|window)\b|\breset window\b|\btry again\b.{0,48}\b(?:in|after|at)\b.{0,24}(?:~?\s*\d+|a|one).{0,12}\b(?:seconds?|secs?|minutes?|mins?|hours?|days?)\b|\bavailable again\b.{0,48}\b(?:in|after|at)\b/i;
const resettableCodes = /\b(?:subscription_sharing_usage_limit_exceeded|GoUsageLimitError|FreeUsageLimitError)\b/i;
const codexResettableUsageLimit = /\busage_limit_reached\b/i;
// This exact Codex denial is retryable without reset metadata; other generic
// quota messages still require positive reset evidence.
const codexUsageLimitReached = /^\s*codex error:\s*the usage limit has been reached\b/i;
const codexTemporary = /\bsubscription_sharing_(?:usage_unavailable|user_unavailable)\b/i;
const temporaryUsageAvailability = /\busage[ _-]?limits?.{0,48}temporarily unavailable\b/i;
const resettableUsageTokenWindow = /\b(?:monthly|weekly|daily|hourly|rolling|5h|1d)[ _-]+(?:usage|tokens?)[ _-]+(?:limits?|quotas?|caps?)\b/i;
const explicitContextOverflow = /\b(?:prompt (?:is )?too long|context (?:window|length|size).{0,32}(?:too long|exceeded|maximum|full)|maximum context (?:window|length|size))\b/i;
const transientStatusText = /\b(?:(?:http|response)\s+status|http|status(?:\s+code)?)\s*(?:=|:)?\s*(?:408|429|500|502|503|504|520|524)\b|\bprovider returned error\s*[:#-]?\s*(?:http\s*)?(?:408|429|500|502|503|504|520|524)\b/i;
const temporary = new RegExp([
	"overloaded|currently experiencing high demand",
	"rate[ _-]?limit|too many requests|service[ _-]?unavailable|service.{0,32}(?:temporarily unavailable|failed temporarily)|(?:authentication|auth) service.{0,32}(?:temporarily unavailable|unavailable|failed temporarily)|\\bserver\\b.{0,24}\\b(?:under\\s+(?:very\\s+)?heavy\\s+load|busy)\\b|internal[ _-]?(?:server[ _-]?)?error",
	"ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|ENOTFOUND|getaddrinfo|fetch failed|network error",
	"connection (?:error|reset|refused|lost|closed|terminated)|socket hang up|socket connection was closed|other side closed",
	"upstream connect|reset before headers|\\btimeout\\b|\\btimed? out\\b|websocket (?:closed|error)",
	"stream ended (?:without|before (?:message_stop|a terminal response event))|http2 request did not get a response",
].join("|"), "i");
const rejected = "Request failed: permanent provider rejection.";
const ambiguous = "Request failed: unclassified provider failure.";
const label = "Original provider diagnostic (verbatim):\n";
const temporaryStatuses = new Set([408, 429, 500, 502, 503, 504, 520, 524]);

/** Public lifecycle hooks only; native Pi owns attempts, delay and cancellation. */
export function installRetryPolicy(pi: ExtensionAPI) {
	let status: number | undefined;
	const reset = () => { status = undefined; };
	pi.on("session_start", reset);
	pi.on("session_shutdown", reset);
	pi.on("agent_start", reset);
	pi.on("before_provider_request", reset);
	pi.on("after_provider_response", event => { status = event.status; });
	pi.on("message_end", event => {
		const message = event.message;
		if (message.role !== "assistant") return;
		const requestStatus = status;
		reset();
		if (message.stopReason !== "error" || !message.errorMessage || [rejected, ambiguous].includes(message.errorMessage)) return;
		const diagnostic = message.errorMessage;
		// Keep native context overflow handling first, except where a reset-window
		// usage/token quota is so explicit that Pi's generic token-limit detector
		// would otherwise mistake it for context size exhaustion.
		const resettableTokenWindow = resettableUsageTokenWindow.test(diagnostic) && resetWindow.test(diagnostic) && !explicitContextOverflow.test(diagnostic);
		if (isContextOverflow(message) && !resettableTokenWindow) return;
		const statusFailure = requestStatus !== undefined && requestStatus >= 400;
		const permanentStatus = statusFailure && requestStatus < 500 && !temporaryStatuses.has(requestStatus);
		const authenticationRejection = terminalAuthenticationCredentials.test(diagnostic) ||
			(authenticationFailed.test(diagnostic) && !temporaryAuthenticationServiceOutage.test(diagnostic));
		const permanent = permanentStatus || terminal.test(diagnostic) || authenticationRejection;
		// A response status is trusted only when received through the structured
		// callback. Text quoting "429" or "503" cannot manufacture reset evidence.
		const resettableQuota = requestStatus === 429 || resettableCodes.test(diagnostic) || resetWindow.test(diagnostic) ||
			(codexResettableUsageLimit.test(diagnostic) && resetWindow.test(diagnostic));
		const retryableQuota = resettableQuota || codexUsageLimitReached.test(diagnostic);
		const temporaryCodexUsageUnavailable = codexTemporary.test(diagnostic) && temporaryUsageAvailability.test(diagnostic);
		const quotaFailure = quota.test(diagnostic) && !temporaryCodexUsageUnavailable;
		const transientCodexUnavailable = codexTemporary.test(diagnostic) && (!quota.test(diagnostic) || temporaryCodexUsageUnavailable);
		const eligible = !permanent && (transientCodexUnavailable || (quotaFailure
			? retryableQuota
			: statusFailure ? temporaryStatuses.has(requestStatus) : (temporary.test(diagnostic) || transientStatusText.test(diagnostic))));
		if (eligible && isRetryableAssistantError(message)) return;
		// Structured status (or a known transport code) may be more specific than
		// opaque prose. Translate only when needed for the native classifier.
		return { message: { ...message, errorMessage: eligible ? "Temporary service unavailable." : permanent ? rejected : ambiguous,
			content: [...message.content, { type: "text" as const, text: label + diagnostic }],
		} };
	});
}
