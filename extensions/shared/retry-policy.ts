import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isContextOverflow, isRetryableAssistantError } from "@earendil-works/pi-ai";

// Deliberately narrower than Pi's native wrapper-text classifier. Terminal
// evidence wins even when a gateway adds "503 / please retry" around it.
const terminal = new RegExp([
	"\\b(?:400|401|402|403|404|405|407|410|422)\\b",
	"unauthori[sz]ed|forbidden|permission|access.denied|authentication",
	"invalid[ _-]?(?:api[ _-]?key|credentials?|config(?:uration)?|request|argument|parameter|model)",
	"missing[ _-]?(?:api[ _-]?key|credentials?|config(?:uration)?)|configuration error|invalid URL|unknown (?:model|provider)|unsupported model|model not found",
	"(?:api[ _-]?key|credentials?).{0,32}(?:invalid|missing|not (?:found|set|configured)|required)|no api[ _-]?key",
	"billing|insufficient[ _-]?(?:quota|funds|credits)|hard[ _-]?(?:quota|limit)|out of (?:budget|credits)",
	"\\b(?:quota.{0,48}(?:exceeded|exhausted|depleted)|(?:exceeded|exhausted|depleted).{0,48}quota)\\b",
	"(?:usage[ _-]?limits?.{0,48}(?:reached|exceeded|exhausted|hit)|(?:reached|exceeded|exhausted|hit).{0,48}usage[ _-]?limits?)",
	"available balance|GoUsageLimitError|FreeUsageLimitError|subscription_sharing_usage_limit_exceeded",
].join("|"), "i");
const temporary = new RegExp([
	"\\bsubscription_sharing_(?:usage_unavailable|user_unavailable)\\b",
	"\\b(?:408|429|500|502|503|504|520|524)\\b|overloaded|currently experiencing high demand",
	"rate[ _-]?limit|too many requests|service[ _-]?unavailable|internal[ _-]?(?:server[ _-]?)?error",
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
		// Use the public SDK detector rather than maintaining a divergent overflow
		// vocabulary. Leave its native compaction/recovery path entirely untouched.
		if (isContextOverflow(message)) return;
		const diagnostic = message.errorMessage;
		const statusFailure = requestStatus !== undefined && requestStatus >= 400;
		const permanent = (statusFailure && requestStatus < 500 && !temporaryStatuses.has(requestStatus)) || terminal.test(diagnostic);
		const eligible = !permanent && (statusFailure ? temporaryStatuses.has(requestStatus) : temporary.test(diagnostic));
		if (eligible && isRetryableAssistantError(message)) return;
		// Structured status (or a known transport code) may be more specific than
		// opaque prose. Translate only when needed for the native classifier.
		return { message: { ...message, errorMessage: eligible ? "Temporary service unavailable." : permanent ? rejected : ambiguous,
			content: [...message.content, { type: "text" as const, text: label + diagnostic }],
		} };
	});
}
