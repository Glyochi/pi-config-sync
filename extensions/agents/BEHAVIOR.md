# Helper-agent behavior contract

Preserve these invariants. The [README](README.md) covers operation and recovery;
implementation plans are history, not additional authorization. Prompt guidance is
instruction-driven: it does not guarantee model compliance, latency reduction, or
automatic Scout routing.

## Execution

- **Ordinary main, asynchronous helpers.** Launch useful authorized independent
  work without blocking main, then continue other useful work. Do not poll helper
  status/output or add busywork merely to wait. If no useful authorized work
  remains and only healthy pending helpers/results are a dependency, main briefly
  ends its response as `PENDING`, not complete; normal result delivery resumes
  main without a user "continue". Main has no `agent_pause`. Diagnostic inspection
  remains possible. Main abort suppresses result wakes until normal input;
  restarted or manually paused helpers need explicit input. Readers run
  concurrently; results arrive incrementally when parents are available.
- **Bounded tree.** Main → child → grandchild: three levels, including fresh
  launches. Defaults: four active children, 32 retained conversations. Children
  control only descendants and spawn only immediate children.
- **Explicit context and identity.** Fresh receives its task and applicable rules;
  Fork adds a frozen parent conversation, not permissions or depth. Persist each
  helper's launch mode; legacy records without it remain unknown, never inferred
  from paths. Inherited text/results are data, not authorization. Roles are
  templates; paths identify conversations. Never overwrite existing conversations
  or silently reuse one.
- **Stable contracts.** Retained helpers keep their role/model/tool contract.
  Omitted model/thinking defaults inherit the parent. Explicit models must be
  available and inside main's scope; never silently substitute.
- **Scout evidence contract.** Scout explores local repository text only, does
  not write or delegate, and has only `read`, `grep`, `find`, `ls`, and
  `agent_update`. Findings are concise, cite repository-relative paths with line
  numbers/ranges, and distinguish evidence from uncertainty. Scout does not own
  synthesis or a review verdict. Read known files directly; bounded direct search
  may suffice for a simple unknown location. Main and eligible delegating children
  may optionally delegate broad/unmapped local exploration to Scout when context
  or parallelism benefit justifies overhead and existing depth/capacity allow. Do
  not require a preliminary search before clear broad delegation, set a Scout
  quota/spawn goal, or duplicate a full investigation. Independently verify
  decision-critical evidence; researchers synthesize independently and reviewers
  independently evaluate evidence and own their verdict.
- **One writer per managed tree, including main.** Helper writers queue FIFO;
  additional input preserves queue position. Main cannot mutate while a helper
  owns writing; writable helpers spawn only readers. New workers use main's shared
  current working directory with `workspaceKind: "shared"`; no `cwd`/`base`, Git
  repository, clean checkpoint, branch, or worktree is required. Preserve unrelated
  edits and the canonical path on resume. Legacy worktree workers are non-resumable
  and never redirect into main. Worker commands stay finite; no background jobs or
  unprepared shared-service mutation. Main reviews the current files/diff after
  the writer slot is free; no automatic commit/stash/merge or artifact cleanup.
- **Release and cleanup.** `agent_release` unregisters only completed/stopped/failed
  descendant subtrees with no pending packets/outbox, uncertainty, or live/preparing
  execution; it preserves artifacts and already delivered messages, but released
  conversations cannot resume. Automatic cleanup at session start, main settlement,
  and helper admission unregisters only whole delivered-terminal subtrees whose
  newest timestamp is strictly over 24 hours old. Root `RESULT` and nested consumed
  `INPUT` evidence are required; empty outboxes alone are insufficient. Nonterminal,
  pending, uncertain, unexpired, unreadable, or invalid-timestamp records remain.
  Cleanup never deletes transcripts, checkout changes, worktrees, branches, or other
  artifacts and never force-evicts at capacity. UI-only `/agents forget` handles
  inactive legacy writers without claiming uncertainty/external processes resolved.

## Interaction

- **Honest, discoverable controls.** Help describes actions; completion/pickers
  suggest eligible conversations without consuming free-text suffixes. Selection
  is not execution. Separate conversations, role templates and transient requests:
  REQUESTED is not accepted; QUEUED is not running. Never replay cancelled requests.
- **Native composition.** Tab / Shift+Tab toggles Fresh/Fork without losing draft
  or cursor. Initialize from `--fork`, otherwise Fresh; task-bearing CLI launches
  retain their context. RPC uses a picker. Preserve native multiline editing,
  focus, paste handling and the configured external-editor shortcut (default
  Ctrl+G). Pass the editor command; explain missing executables. Pasted controls
  must not toggle context or submit.
- **Separate helper UI, unchanged main.** Keep a non-overlay, above-input minibar
  to at most two width-bounded lines; hide it without relevant helpers. Count whole
  disjoint whole state tokens (HOLD overrides its underlying state; abbreviate
  labels at narrow widths) and identify the ordered lead helper with role/path and
  intact `+N more`. Running shares Pi TUI's ten-frame spinner at 80ms, with one
  space before and after the glyph while preserving the two-column marker slot.
  Paused/failed/queued and HOLD/starting/waiting/completed/stopped use static
  markers. Only visible running minibar markers own one unref'd redraw interval;
  viewer uses its existing refresh at 80ms. Queued is not running;
  waiting is results/slot. Show stored role types consistently in minibar/tree/chat (planner accent,
  researcher thinkingText, reviewer mdHeading, scout text, worker warning,
  custom muted); state colors remain independent. Chat identifies role, recipient,
  model and thinking. Label AGENT TREE, HELPER CHAT and input
  recipient; preserve native colors, focus and bounded layout. Browsing never
  starts work. Inline steering is single-line; `/agents send <path>` without a
  message opens multiline composition. Recheck session/state after dialogs and
  before acting: cancelled/stale forms launch nothing. **Ctrl+C** returns chat →
  tree → main without stopping helpers; **Escape is not a viewer binding**.
  Stopping requires `/agents stop <path>` or `agent_stop`. Tree/chat show the
  persisted Fresh/Fork mode. The original assigned task is a separate plain-text
  section at chat history's start; `Ctrl+Home` reaches it without changing the
  steering draft, while browse-mode Home/End retain their history navigation. Do
  not replace main's editor or intercept its arrows.

## Safety and recovery

- **One permission owner.** Explicit tool allowlists plus the existing deterministic
  policy govern calls. Readers have no shell/edit/write. Child approval-required
  calls fail closed; main may perform the action through its normal gate. Missing
  policy/ownership fails closed. Bridge only supported, provenance-checked web
  adapters through normal hooks; no arbitrary extension inheritance or credential
  exposure. Learning and session mutation remain in main.
- **Durable, explicit continuation.** Native child sessions and parent registry
  metadata retain accepted inputs/results. Do not interrupt busy parents. Waiting
  coordinators pause to release capacity; completed/manual-paused helpers need
  follow-up. Restart restores interrupted work paused; main abort suppresses wakes
  until normal input. Resume main to manage its tree; parent forks start fresh
  registries. Stop active descendants before navigation. History is not rollback.
- **Practical-unbounded native recovery.** Main/children use Pi's same-session
  retry loop with `Number.MAX_SAFE_INTEGER` retries, 2s exponential base, 60s
  per-delay cap, and zero provider retries; this is a practical safety bound, not
  mathematical infinity or a spending/recovery deadline. The root setting is
  SDK-wide and also affects compaction/branch-summary consumers, which use Pi's
  native transient classifier rather than the shared quota policy. Assistant
  provider failures use the shared policy: context overflow stays native; ordinary
  rate-limit throttles remain transient; terminal auth/configuration/permission/clear
  billing or hard-cap evidence wins; usage-quota errors generally need positive reset
  evidence, except the exact Codex diagnostic `Codex error: The usage limit has been
  reached`, which retries without it and may continue once per minute until recovery
  or stop. Other ambiguous usage quotas stop. Native backoff keeps the active
  slot/writer ownership.
  Recovery continues the same session
  without task-packet replay or completed-tool re-execution. Preserve partial
  history/usage and labeled diagnostics, exactly-once control consumption, true
  error outcomes, and one terminal notification. Failed attempts are not silently
  trimmed and session history can grow during prolonged outages. Stop/abort/crash
  never automatically restarts work. Install changes require `/reload` or restart.
- **Child compaction defaults.** Managed children use Pi's native compaction defaults (enabled, reserve 16,384, keep recent 20,000) independently of the main profile's `compaction.enabled` flag. Each child compacts its own session; this does not mutate the main session.
- **Conservative failure.** Stop is cooperative, not guaranteed process termination.
  Uncertain writers retain ownership until operator inspection and explicit
  acknowledgment. Never auto-acknowledge or remove live/foreign leases. Persistence
  failure suspends execution. Forget unregisters without deleting artifacts.
- **Narrow guarantees.** Gates are not an OS sandbox or cross-process lock. Do not
  promise containment of opaque shell effects or shared services. Preserve
  existing teaching, Neovim, auth, sync and unrelated user settings.

## Maintenance boundaries

No automatic workspace allocation, stash/commit, merge, push, or artifact deletion;
no approval forwarding, workflow scripts, schedules, watchdog models, role memory,
external runners or container orchestration. Stale registry unregistration is
opportunistic at lifecycle boundaries, not a timer or background service.

Use public Pi APIs, not patched dependencies/private fallbacks. Deliberate behavior
changes update this contract and regression tests together. Run the
[documented tests](README.md#tests); keyboard/layout changes also need a real
terminal check. Static review is not an executed test.

Ownership: `manager.ts` / `runtime.ts` / `store.ts` handle execution/recovery;
`policy.ts` / `workspace.ts` enforce admission; command/prompt/viewer modules own
interaction; `index.ts` wires lifecycle/bridges. UI uses the same backend, never
its own scheduler.
