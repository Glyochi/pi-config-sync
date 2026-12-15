# Retained helper agents

A local Pi 1.0 SDK extension for a **constrained coding tree**, not a workflow platform. It is auto-discovered from this directory; neither `pi-subagents` nor `pi-subagent-manager` needs to be installed. No new runtime npm dependencies are required. Prompt guidance is instruction-driven; it does not guarantee model compliance, lower latency, or automatic Scout routing. Do not enable a second subagent extension alongside it: command collisions and independently managed writers are unsupported.

**Maintainers:** start with the concise [behavior contract](BEHAVIOR.md): intended
semantics, safety invariants, non-goals and code ownership. This README covers
operation, configuration and recovery.

## Scope

- One normal main conversation, with autonomous delegation when useful.
- **Three levels total:** main → child → grandchild. Fresh context never resets depth.
- **Four active child sessions, 32 retained conversations** by default. Main is not an active-child slot; starting children count, paused/completed/waiting coordinators do not. Active-reader capacity exhaustion fails clearly; writer contention uses a small FIFO queue.
- Fresh task briefs or frozen parent-conversation snapshots; role model/thinking defaults with exact per-launch overrides.
- Non-blocking launches, incremental results, live steering and follow-ups, native persisted conversations, and a command-opened tree/transcript viewer.
- **One writer across main and every descendant.** Readers can run concurrently. A writer's descendants must remain read-only.
- Writers use main's shared working directory one at a time. Dirty and non-Git directories are supported; no `cwd`/`base`, commit, branch, or worktree is required. Preserve unrelated edits; no automatic commit, stash, merge, or cleanup.

## Roles and models

Built-ins: `researcher`, `reviewer`, `scout`, and `planner` are read-only; `worker` can write. Scout is a local-repository evidence gatherer with default model `openai-codex/gpt-6-luna` and thinking `low`. Its exact tools are `read`, `grep`, `find`, `ls`, and `agent_update`; it does not edit, execute commands, use web adapters, or delegate. Scout returns concise findings with repository-relative paths and line numbers/ranges, distinguishing evidence from uncertainty. Read known files directly; a bounded direct search may suffice for a simple unknown location. Main and eligible delegating children may optionally send broad/unmapped local exploration to Scout when context or parallelism benefit justifies the overhead and existing depth/capacity allow; no preliminary-search stage, Scout quota, or duplicate full investigation is required. Independently verify decision-critical evidence; researchers synthesize independently, while reviewers independently evaluate evidence and own their verdict. Edit [`settings.json`](settings.json), then `/agents reload` for new launches. Retained conversations keep their original role/model/tool contract.

```json
{
  "maxActive": 4,
  "maxRetained": 32,
  "roles": {
    "reviewer": {
      "model": "your-provider/exact-model-id",
      "thinking": "high",
      "tools": ["read", "grep", "find", "ls", "agent_update", "agent_pause"]
    }
  }
}
```

Omitted model/thinking defaults inherit the immediate parent; per-launch values override role defaults. The chosen model must have configured credentials and belong to main's current `/scoped-models` when scoped. Unsupported/unavailable models fail, without fallback. The SDK clamps thinking to model support. Usage/cost counters belong to each child; they do not automatically change Pi's native parent footer/session totals. Native file-backed provider configuration and registered providers are supported; virtual routing or provider hooks requiring a whole extension instance need a separate tested adapter and otherwise fail clearly. No arbitrary extension inheritance, skills, or prompt-template discovery occurs in children.

Supported role fields: `description`, `prompt`, `writer`, `tools`, `model`, `thinking`. Built-in role patches inherit unspecified fields; a new role needs description/prompt/writer/tools. Read-only roles cannot receive `bash`, `edit`, or `write`. Unknown settings/tools fail closed. Role prompts are trusted personal configuration, not project-imported agents.

## Tools

Main has `agent_types`, `agent_spawn`, `agent_status`, `agent_steer`, `agent_stop`, `agent_output`, and `agent_release`. Release is terminal-only: completed/stopped/failed packet-free subtrees can be unregistered, but cannot be resumed afterward; artifacts remain. Children additionally have `agent_update`, `agent_pause`, and (for working coordinators) `agent_release` when their role allows them. Caller identity is bound by the backend, never supplied by a model. Children address only descendants and spawn only immediate children.

Examples are model-tool inputs, not shell commands:

```js
agent_spawn({ path: "auth-review", role: "reviewer", context: "fresh", task: "Review the authentication diff; return concrete defects with file/line evidence." })
agent_spawn({ path: "api-research", role: "researcher", context: "fork", task: "Investigate the API question from our discussion and cite sources." })
agent_steer({ path: "/root/auth-review", message: "Also check malformed-token handling." })
agent_output({ path: "/root/auth-review", offset: 0, limit: 8000 })
```

Launch useful independent jobs asynchronously, then continue other useful authorized work. Main does not wait for every helper or repeatedly check status/output to fill time. If no useful work remains and only healthy pending helpers/results are a dependency, main can briefly end its response as `PENDING`, not complete; normal automatic result delivery resumes the task without the user saying continue. Diagnostic inspection remains available when useful. Busy coordinators are not interrupted. A child coordinating descendants should call `agent_pause({ reason: "Waiting for evidence", waitForChildren: true })` rather than poll; it frees its active slot and may continue as results arrive. `waitForChildren: false` pauses for explicit input. Restarted helpers and already completed/manual-paused parents are not silently restarted by results; they need explicit input. `agent_update` changes the shared status visible in the viewer/`agent_status`; it does not inject every progress line into main's chat or wake a model.

There is no blocking `agent_wait`, workflow scripting, polling loop, schedule, watchdog, or housekeeping model. Main's interrupt binding (Alt+X in this config) stops its own generation, not independent children; explicit helper stop uses `agent_stop` or `/agents stop`. After a main-generation abort, automatic wakes are suppressed until the next normal input. Result delivery is durable/incorporation-tracked; incorporation is not a guarantee of successful model action.

## Temporary provider failures

Main and managed children share the [conservative retry policy](../transient-retries.md).
Pi's **native** same-session retry loop uses `Number.MAX_SAFE_INTEGER` retries (a
practical safety bound, not mathematical infinity), a **2s** exponential base, a
**60s per-delay cap**, and **zero provider-level retries**. Main's setting is
SDK-wide and also affects native compaction and branch-summary retry consumers;
those summary paths use Pi's native transient classifier, not the shared quota
classifier. Children use the same retry bounds in memory. Reload (`/reload`) or
restart Pi after installing these files; do not reload an active tree just to
activate the policy.

Recognized temporary HTTP/load/network/timeout failures and ordinary rate-limit
throttles (including prose such as `rate limit exceeded` or
`rate_limit_exceeded`) can recover in the same conversation without a new user
prompt, replaying the task packet, or re-running completed tools. Usage/token quota
retries generally require positive reset evidence; the exact Codex diagnostic
`Codex error: The usage limit has been reached` is an exception and retries without
reset evidence, potentially once per minute until recovery or stop. Authentication,
configuration, permission, clear plan/billing exclusion and hard-cap evidence wins
over transient-looking wrappers. Other generic/ambiguous usage-quota errors stop.
Original diagnostics and partial failed responses remain in native history;
normalized diagnostics are labeled as verbatim assistant text. Context overflow
and compaction remain on Pi's native path. Managed child sessions use Pi's
compaction defaults (enabled; reserve 16,384; keep recent 20,000) independently of
the main profile's `compaction.enabled` flag. Native retry attempt/delay and
recovery appear in activity.

Backoff still occupies the active-child slot and any writer ownership. Explicit stop
cancels native backoff/requests, not arbitrary external processes; uncertain shell
stops still require inspection and explicit acknowledgment. A permanent or
ambiguous failure leaves the child **failed** with one final notification; inspect
`agent_output`, resolve the cause, then send explicit `agent_steer`/`/agents send`
follow-up. There is no automatic task restart, task-packet replay, or restart after
abort/crash. Accepted steering/results are consumed once through the existing
mailbox. At terminal failure, native steering/follow-up queues are cleared before
Pi can continue from them; their unconsumed packet IDs remain durable in the
manager for explicit manual resume (including message-less resume). Late controls
accepted during terminal settlement likewise remain pending, not auto-run.

Failed attempts (including partial output and usage) intentionally remain in
native session history, which can grow during a prolonged provider outage; no
history trimming is performed.

These are **per-episode limits**, not a whole-task spending cap or overall recovery
request deadline. Later independent failures get their own native budget; parallel
helpers multiply cost. Native retries may repeat an incomplete model generation,
not a completed tool's side effects.

## Commands, autocomplete and manual launch

```text
/agents help
/agents help send
/agents send help
/agents spawn
/agents spawn researcher -- Investigate the retry API and cite sources
/agents spawn reviewer --name auth-review -- Inspect src/auth without edits
/agents spawn planner --fork -- Plan the change using our discussion
```

Help includes descriptions/usage/examples and works even when tree initialization fails. Suggestions show descriptions as you type, plus a short contextual hint below the editor. Tab completes logical agent paths rather than treating `/root/...` as filesystem paths; ordinary file completion remains available inside message/task text. Descriptions can truncate in narrow terminals; use help for the full text. Completion/selection does not execute an action.

`send`, `stop`, `resume`, `output`, `forget`, and `acknowledge-stop` offer an eligible-agent picker when their target is omitted. Suggestions include each conversation's role, state and task. For example, stop includes completed parents with active descendants; resume requires pending input; uncertain holds are not suggested for send. Backend state is revalidated after selection.

`spawn` without a task opens a small guided chooser/editor. If that role has retained conversations, you can **open an existing conversation or start independently**. Clicking `+ NEW` in the viewer goes directly to the new-task form. In that task editor, **Tab / Shift+Tab toggles Fresh ↔ Fork** without changing the draft or cursor. Fresh starts independently with the task and applicable rules; Fork inherits a frozen copy of the current conversation, not extra tools or permissions. The visible selection starts from the CLI flag (`--fork`, otherwise Fresh) and applies when submitted. RPC uses a context picker instead. An explicit CLI spawn with task always creates a new conversation: default `/root/<role>`, then `<role>-2`, `<role>-3`, etc. `--name` supplies a specific immediate-child name; a collision is an error, never an overwrite or silent follow-up. Existing roles/models remain frozen.

The task form composes Pi's native multiline editor, preserving text-editing keys, Shift+Enter / Ctrl+J newlines, cancellation and the configured **`app.editor.external`** shortcut (Ctrl+G by default). This config sets **`externalEditor: "nvim"`** in the agent-level `settings.json`; close Neovim with `:wq` to return the edited text to Pi, then submit in Pi. Otherwise Pi resolves VISUAL → EDITOR → nano on Linux; aliases do not count and nano is not installed in this image. The new-task form shows an actionable error for a missing editor executable rather than silently doing nothing. Editor commands use Pi's literal space-separated executable/arguments, not a shell; shell aliases, expansion and quoted arguments are unsupported.

Shortcuts are focus-specific: Ctrl+G advances a fullscreen transcript search while that search overlay has focus (Escape closes it). In a Neovim mirror, enter terminal-input mode before typing. The inline helper-chat field is a single-line control, not the full main editor; `/agents send <path>` with no message opens the native multiline editor, including Ctrl+G. The shipped tmux config does not bind Ctrl+G; Docker's attach escape concerns Ctrl+P/Ctrl+Q, and the launcher uses Compose exec.

Flags go before `--`/the task. Supported flags: `--name` and `--fork`; quote header values containing spaces. Task text after `--` is preserved as text, not shell-tokenized. Workers need only a task and inherit main's current working directory. Per-launch model overrides still use main's normal agent tools; this is not a configuration editor.

Native/local manual actions use the existing backend directly when ready. A truly fresh parent needs a normal main prompt to initialize instructions; web roles additionally need a supported main tool bridge. In those cases the action is **REQUESTED via main**, not yet started/accepted by a helper. Main uses the normal `agent_spawn`/`agent_steer` path; no fabricated tool context or hook bypass. Only a backend receipt creates an agent row; queued is still not running. If main finishes without the action, the transient request is labeled **NOT STARTED**. Requests are UI acknowledgments, not durable jobs or automatic retries; they clear on reload/navigation. Dequeued/interrupted undelivered follow-ups are marked CANCELLED and release their UI-only name reservation at the next main settlement, without replaying the cancelled task. Check for an actual retained conversation before repeating an interrupted request.

| Command | Behavior |
| --- | --- |
| `/agents` or `/agents tree [path]` | Browse existing conversations and new role templates; an optional path opens that transcript. |
| `/agents help [command]` | Describe actions/usage/examples; `<command> help` and `<command> --help` are aliases. |
| `/agents spawn [role] [options] -- [task]` | Open existing/new choices when interactive, or explicitly create a unique new helper. |
| `/agents status [path]` | Text status, including workspace, model, queued input, usage/cost, and uncertain-stop state. |
| `/agents send <path> <message>` | Same steering/resume backend as `agent_steer`. |
| `/agents resume <path>` | Explicitly resume already accepted pending input without adding a new control message. |
| `/agents stop <path>` | Cooperatively stop that subtree; keep conversations and checkout changes. |
| `/agents output <path> [offset]` | Page the final answer; full native session path is included. |
| `/agents reload` | Reload role/limit settings for new launches; never auto-resume interrupted work. |
| `agent_release({path})` | Unregister an eligible terminal descendant subtree, freeing retained capacity; no resume afterward. Preserves artifacts and delivered messages. |
| `/agents forget <path>` | Confirm unregistering an inactive subtree; delete neither transcripts nor checkout/worktree artifacts. Legacy uncertain writers require this explicit UI-only discard path. |
| `/agents acknowledge-stop <path>` | After inspecting processes, explicitly confirm that an uncertain writer is no longer writing. No process is killed by this command. |

The main chat includes a non-overlay minibar immediately above input (at most two width-bounded lines), hidden when no active/paused/failed/held helpers remain. Running uses the shared ten-frame Pi TUI spinner at 80ms (` ⠋ RUNNING`); paused (` Ⅱ PAUSED`), failed (` ✗ FAILED`), queued (` … QUEUED`), HOLD (` !! HOLD`), starting (` >>`), waiting (` ::`), completed/stopped (` --`) are static. Running glyphs have exactly one space before and after; the existing two-column marker slot is preserved. The viewer reuses its existing refresh at 80ms; only a visible running minibar marker owns one unref'd redraw interval, which is disposed with the widget. It shows whole prioritized, disjoint state-count tokens (HOLD overrides its underlying state; narrow labels shorten, e.g. running to `run` and failed to `fail`) and an ordered lead helper with role/path/intact `+N more`; the optional `/agents` hint never displaces counts. Queued is not running; waiting means results/slot. The explicit viewer remains visually separate from main: a theme-colored **AGENT TREE** frame and **HELPER CHAT** frame. Role labels consistently use planner `accent`, researcher `thinkingText`, reviewer `mdHeading`, scout `text`, worker `warning`, and custom muted `dim`. The minibar and tree retain the stored role name. Only role-name spans use role colors; tree category colors remain `customMessageText` for conversations, `success` for role templates, and `warning` for requests, including selected rows in full and compact views. Existing-conversation status badges use `error` for uncertain HOLD/failed, `mdHeading` for starting, `success` for running, `warning` for queued/waiting/paused, and `dim` for completed/stopped; request status text is not an agent status badge. Marker frames are consistent across the minibar, tree, and full/compact chat; labels and colors remain stable. Helper-chat identity budgets role and semantic state before clipping a long path; model and thinking appear together on their own metadata row when space permits. Recipient and subdued workspace/activity details remain secondary. The selected full-view row retains its `selectedBg`; transcript/tool colors remain unchanged. The input has its own **TO /root/…** divider so typing cannot be mistaken for main chat. Ctrl+C hints explicitly lead back to tree/main without affecting helpers. Small terminals use a compact labeled card rather than overflowing.

Browser sections distinguish **EXISTING CONVERSATIONS**, **LAUNCH REQUESTS — NOT AGENTS**, and **START NEW — ROLE TEMPLATES**. Existing subtrees are displayed depth-first. Each helper shows its persisted **FRESH** or **FORK** launch badge in the tree and chat; older records without mode metadata display **MODE UNKNOWN · legacy** rather than guessing. Thread/role identity, not row number, keeps selection stable when another helper arrives.

Tree: ↑/↓ selects, Enter opens a conversation or chooses creation, **Ctrl+C closes to main**. Transcript/steering: Tab switches send/browse focus, PgUp/PgDn scroll, **Ctrl+C returns to the tree** (press again for main). **Escape is not a viewer binding. Back/exit never stops or cancels helpers**; use `/agents stop <path>` or `agent_stop` explicitly. The exact original assigned task appears in a separate plain-text block at the start of chat history, distinct from later steering/follow-ups. **Ctrl+Home** jumps to that top section from steering without changing the input draft; in browse mode, ↑/↓ scroll, Home/End go to old/latest history, `[`/`]` page the 200-message window, Ctrl+O expands thinking/tool details. The input is labeled **Send direction** for live work, **Append queued input (not running)** for queues, and **Follow-up / restart** for inactive work. Uncertain writer holds disable submission. Steering text is submitted with Enter; paste alone does not submit. There is no editor replacement, main-input arrow interception, role editor, or settings editor.

The viewer uses native/generic Markdown/tool components, strips untrusted terminal controls/bidi changes, and shows image placeholders. Layout is cached by width/thread/history state rather than re-highlighting unchanged completed transcripts on every refresh. Displayed handoffs and text output are sanitized too; raw native transcripts are preserved. It never invokes arbitrary extension renderers, takes ownership of the child session, or starts a model turn merely by observing. RPC/JSON/print mode uses explicit status/output tools instead of pretending a terminal viewer exists.

## Shared-checkout writer contract

Workers edit and test directly in main's current working directory. `agent_spawn` and `/agents spawn` accept no `cwd` or `base`; the manager assigns main's canonical path internally. A retained shared worker resumes only when that path still matches main. Existing dirty files are allowed and must be preserved. Worker `edit`/`write` remains confined to that directory, including symlink resolution. Shell commands must be finite; no background jobs, shared-service mutation, publishing, pushing, or approval bypasses.

```js
agent_spawn({
  path: "implement-auth",
  role: "worker",
  context: "fresh",
  task: "Implement the approved change in the current checkout. Preserve unrelated edits. Return changed files, actual test results, and remaining risks."
})
```

Only one writer runs across main and helpers. Main cannot execute shell, edit/write, or unknown potentially mutating tools while a child owns the writer slot. Main may read/search/research/coordinate. Interactive/RPC user bash is gated too. Main write operations reserve the slot while executing; an independently running user shell is not released merely because a model turn settles. Adding input to an already queued writer preserves its FIFO position. Additional writers queue FIFO, including resumed workers, and native retry/backoff retains the slot.

The worker returns changed files, tests actually run, and remaining risks. Main reviews the current files/diff only after the slot is free. There is no automatic integration, commit, stash, merge, or cleanup service. These are coordination gates, not an OS sandbox: opaque shell effects, external processes, other native sessions using the same checkout, and shared services are not fully contained.

Legacy records without `workspaceKind: "shared"` are classified as `legacy-worktree`; they never redirect into main or resume. Existing worktrees/branches/transcripts remain untouched. Inspect or explicitly discard those records, then launch a new shared worker with a self-contained brief.

## Permissions and supported adapters

[`../permissions/`](../permissions/README.md) remains the only policy engine. A session-scoped `permissions:check.v1` query evaluates each supported child call against the owner's current loaded policy, including `/permissions reload`. A missing/mismatched owner blocks child execution.

An `ask` in a child is **not a dialog and not approval**: it fails closed and must be reported/paused. Main can perform the needed action through its ordinary human gate, then send a follow-up. No runtime bypass or model-based approval is introduced.

The only external adapters are `web_search`, `source_check`, `fetch_content`, and `get_search_content` from the enabled, callable **`pi-web-access@0.35.0`** package. Package origin/version is checked; lookalike names, hidden/model-only tools, unsupported versions, arbitrary MCP/extension tools, questionnaires, learning controls, and session mutation are not bridged. Enable web tools in main first. Missing adapters are omitted from the child and reported by `agent_types`. Search adapters force `workflow:none`; curator/summary workflows, browser-auth profiles, credentialed URLs, and local-file/media retrieval stay in main. Fetch adapters accept only non-credentialed HTTP(S) URLs; this is not a network/SSRF sandbox or an authorization to send private source to search services. Main's web settings/features remain unchanged.

A restored viewer-only session must establish the root execution bridge through a main `agent_*` tool call before web execution; otherwise the adapter fails closed.

Bridged calls go through the root's public `executeTool()` pipeline. The permissions owner establishes its own asynchronous `permissions:child-call.v1` scope so even nested approval-required root calls cannot open a dialog on a child's behalf. This avoids relying on shared module-cache identity across independently loaded extensions. The viewer and child tool hooks use the same backend; no private SDK execution fallback exists.

Policy and writer ownership are convenience/coordination gates, **not an OS sandbox, shell parser, secret-content scanner, or proof of read-only external-tool behavior**. Existing credential matcher limitations remain. Direct file edits are checked for working-directory/symlink escape; opaque worker shell commands cannot be constrained equivalently. The guarantees cover supported model calls and host user-bash dispatch—not arbitrary Node code, raw `AgentTool.execute`/`AgentSession.executeBash` calls that bypass host dispatch, other processes, or user-entered commands outside Pi. The writer slot is per managed tree, not a project-wide/host-wide lock across independent Pi sessions. Other extension internals (including existing config sync) are not sandboxed by this gate; config sync behavior is unchanged.

## Persistence, navigation, cancellation and cleanup

New child sessions are ordinary Pi JSONL files under `<agent-dir>/state/agents/sessions/<root-id>/`, outside native session discovery. This prevents a newer helper from winning `pi --continue`. Legacy transcripts remain in their original locations. The parent stores branch-local `agents:registry.v1` snapshots / `agents:delta.v1` patches. Accepted inputs remain in metadata until their IDs appear in native child transcript messages. Sixteen pending external control inputs are allowed; internal results do not consume those slots. A durable sender outbox retains results until delivery; nested outbox-to-inbox movement uses one registry delta. Notification failure does not stop writer admission. Notification delivery may retry on later admission/settlement without rerunning a model. A full control mailbox can be drained explicitly with `/agents resume <path>` (or `agent_steer` without a message). Full outputs/transcripts stay in the child file; status previews are bounded. No separate job database or runtime state is synced as config.

Resume the **main** session to retain management. New helpers stay outside native session discovery; legacy helpers may still appear in the picker until deliberately cleaned. Opening a child file directly is an unmanaged session, not a managed resume—do not do it while the parent owns that child. A parent fork gets a fresh registry; checkpoint navigation restores the corresponding child transcript leaves. Before switch/tree/fork, active children stop and the viewer closes. Main in-flight writes or uncertain shell stops prevent navigation. Restarted running/queued/waiting work restores paused and needs explicit input; active writer crash checkpoints conservatively restore an uncertain hold.

**Conversation history is not a filesystem rollback.** Navigating an old checkpoint does not revert shared-checkout edits. Inspect the current diff before resuming a writer and describe any intervening main/operator changes in the follow-up. The extension never silently rewinds files or deletes checkout/user artifacts.

One Pi process owns a tree; local root lease files under `<agent-dir>/state/agents/leases/` refuse a second live manager. Root leases with provably dead local PIDs can be reclaimed. Foreign/invalid/uncertain owners fail closed. This is not cross-machine ownership, live takeover, or a service. Until root ownership and restored writer state are established, main mutations fail closed because another manager could have an active writer. Once this runtime owns the root lease, unrelated helper configuration failures do not block main when no writer hold exists. Root ownership is released in `finally` during teardown, including suspension failure. Resolve genuine ownership issues, then `/agents reload`; never remove a live owner's lease.

Stop is cooperative. If shell execution was open when cancelled, keep an uncertain writer hold until the user inspects processes and explicitly acknowledges it. No hard kill or total recovery deadline is promised; eligible provider failures receive the practical-unbounded native retries described above. Never acknowledge just to clear an error. Artifacts stay until explicit cleanup. `agent_release` unregisters only a fully settled terminal subtree and preserves artifact files/checkout changes/legacy worktrees/branches/leases and delivered messages; the conversation cannot be resumed afterward. `/agents forget` is the explicit UI-only discard path for other inactive legacy writers; it does not claim external processes stopped or uncertainty was resolved.

Automatic cleanup is **unregistration, never transcript deletion**. At `session_start`, `agent_settled`, and new-helper admission, a whole subtree is eligible only when every member is terminal, settled, packet-free, non-uncertain, and fully incorporated (`RESULT` at root or consumed `INPUT` for nested delivery), and its newest `updatedAt` is strictly more than 24 hours old. Exactly 24 hours is retained. Empty mailboxes alone are not incorporation evidence; missing/unreadable evidence and invalid timestamps preserve the subtree. Expired subtrees are unregistered oldest-first without changing JSONLs or checkout artifacts. No timer or forced eviction exists; if capacity remains exhausted, admission fails clearly.

## Tests

Node 22.19+ and the installed Pi SDK are required. Local fixture providers exercise the real SDK without external model/API calls, real credentials, Git repositories, or config sync.

```sh
# Focused agent suite:
node --experimental-strip-types --test ~/.pi/agent/extensions/agents/tests/*.test.mjs
# Exact single-file examples:
node --experimental-strip-types --test ~/.pi/agent/extensions/agents/tests/integration.test.mjs
node --experimental-strip-types --test ~/.pi/agent/extensions/agents/tests/commands.test.mjs
node --experimental-strip-types --test ~/.pi/agent/extensions/agents/tests/prompt.test.mjs
# Full active config suite (includes agents and existing policy/learning/editor checks):
bash ~/.pi/agent/tests/check.sh
```

Coverage follows the [behavior contract](BEHAVIOR.md): lifecycle/delivery, policy
and writer ownership, shared-checkout confinement, cleanup triggers/boundaries, commands/composition, viewer geometry
and resource discovery. Fixtures use no real provider responses. Keyboard/layout
changes still need acceptance in a real terminal.

Architectural references: [pi-subagent-manager 1.16.0](https://github.com/championswimmer/pi-subagent-manager/tree/6d77bcb5aebe8550c548685e3b7a1a8caa14d2e9) and [pi-subagents 0.90.0](https://github.com/nicobailon/pi-subagents/tree/f8248a7d0851df3dec8313764bd0be89d261003d). This is a focused local implementation, not either package installed under another name.
