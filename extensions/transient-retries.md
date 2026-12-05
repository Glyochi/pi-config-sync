# Main and child provider retries

`transient-retries.ts` auto-loads the shared public `message_end` policy; managed
children install the same helper inline. Activate newly installed code with
`/reload` or a restart when no active tree needs preserving.

Pi owns retry scheduling, same-session continuation, delay and cancellation. The
root `settings.json` and child in-memory settings use
`maxRetries: Number.MAX_SAFE_INTEGER` (a practical safety bound, not mathematical
infinity), a 2s exponential base, a 60s delay cap, and zero provider-level retries.
The root retry setting is SDK-wide: it also affects Pi's native compaction and
branch-summary retry consumers. Those summary paths use Pi's native transient
classifier; the shared quota policy described below applies to assistant provider
messages, not summaries. These are per-native-failure-episode limits, not a task
spending cap or recovery deadline; parallel helpers multiply costs.

Recognized non-quota HTTP 408/429/500/502/503/504/520/524, load,
transport/timeout/stream-drop failures, and ordinary rate-limit throttling (for
example `rate limit exceeded` or `rate_limit_exceeded`) remain eligible, including
when a throttle is reported only in prose. Usage/token quota exhaustion normally
requires positive reset evidence (for example a structured HTTP 429, recognized
resettable provider codes, or an explicit reset window). The exact Codex diagnostic
`Codex error: The usage limit has been reached` is a narrow exception and retries
even without reset evidence, using the same practically-unbounded native loop. After
backoff reaches its 60s cap, it can continue retrying once per minute until recovery
or stop. Text merely quoting 429/503, other generic quota errors, and
`usage_not_included` alone are not reset evidence. Clear auth, permission, invalid
configuration/request/model, plan exclusion, billing, balance, and hard-cap evidence
wins over any transient status or reset signal. Other ambiguous usage-quota failures
and unrecognized errors stop conservatively.
Structured response status precedes prose; request/session boundaries clear it.
Context overflow is left to Pi's native handling.

Rejected errors retain `role: assistant` and `stopReason: error`; only their
retry-classification diagnostic is normalized. Original diagnostic text is appended
verbatim under `Original provider diagnostic (verbatim):`, preserving partial
content, tool blocks and usage. A known transient with opaque prose is likewise
normalized only if the native classifier otherwise misses it. Native history
retains failed attempts even when Pi omits them from subsequent model context.
Tools and successful/aborted/length outcomes are not rewritten.

There is no manager restart or whole-task replay. Completed tools do not run
again merely because a later request fails. Stop cancels native backoff/requests;
no abort/crash restart is added. A recovered request continues the same session
without a new user prompt. Main's eligible failures keep retrying natively until
recovery, stop, or the practical safety bound; terminal/ambiguous errors retain
the ordinary failed-turn outcome. Managed children keep the active slot and any
writer lease during retries, then remain failed on a terminal outcome with one
final notice. Explicit stop, abort/crash and uncertain-shell safeguards are
unchanged; see [agents operation](agents/README.md#temporary-provider-failures).

Every failed attempt remains in the native session history, including partial
content and usage. A long outage can therefore grow session files; failed-attempt
history is intentionally not silently trimmed.
