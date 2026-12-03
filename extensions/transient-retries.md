# Main and child provider retries

`transient-retries.ts` auto-loads the shared public `message_end` policy; managed
children install the same helper inline. Activate newly installed code with
`/reload` or a restart when no active tree needs preserving. No settings.json,
model, compaction, tool or main UI changes are made.

Pi owns retry scheduling/cancellation. Main retains its native settings (defaults:
three retries after the initial failure, 2s exponential base, 60s delay cap,
provider retries zero). Children explicitly use those retry values. Limits apply
per native failure episode, not per task or total spending; parallel helpers
multiply costs. Neither the delay cap nor the retry count is a total request or
recovery deadline.

Known HTTP 408/429/500/502/503/504/520/524, load and transport/timeout/stream-drop
failures are eligible. Structured response status precedes prose; request/session
boundaries clear it. Auth, permission, invalid configuration/request and hard
quota/billing evidence overrides transient-looking wrappers. Other HTTP failures
and ambiguous prose stop conservatively; arbitrary provider prose cannot be
classified perfectly. Context overflow is left to native handling.

Rejected errors retain `role: assistant` and `stopReason: error`; only their
retry-classification diagnostic is normalized. Original diagnostic text is appended
verbatim under `Original provider diagnostic (verbatim):`, preserving partial
content, tool blocks and usage. A known transient with opaque prose is likewise
normalized only if the native classifier otherwise misses it. Native history
retains failed attempts even when Pi omits them from subsequent model context.
Tools and successful/aborted/length outcomes are not rewritten.

There is no extra retry loop or whole-task replay. Completed tools do not run
again merely because a later request fails. Stop cancels native backoff/requests;
no abort/crash restart is added. Main retains ordinary native failed-turn behavior;
inspect the diagnostic and submit explicit follow-up after resolving a permanent
failure/exhaustion. Managed children remain failed pending manual steering with
one final notice, preserving writer ownership/uncertain-stop rules; see
[agents operation](agents/README.md#temporary-provider-failures).
