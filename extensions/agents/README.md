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
- Writers use explicitly prepared, separate clean-base Git worktrees. No automatic worktree allocation, environment setup, merge, or cleanup.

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
remains on Pi's native compaction path (child compaction stays disabled). Native
retry attempt/delay and recovery appear in activity.

Backoff still occupies the active-child slot and any writer lease. Explicit stop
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

Flags go before `--`/the task. Supported flags: `--name`, `--fork`, `--cwd`, `--base`; quote header values containing spaces. Task text after `--` is preserved as text, not shell-tokenized. Missing worker workspace/base fields prompt for already prepared resources; **nothing is allocated**. Per-launch model overrides still use main's normal agent tools; this is not a configuration editor.

Native/local manual actions use the existing backend directly when ready. A truly fresh parent needs a normal main prompt to initialize instructions; web roles additionally need a supported main tool bridge. In those cases the action is **REQUESTED via main**, not yet started/accepted by a helper. Main uses the normal `agent_spawn`/`agent_steer` path; no fabricated tool context or hook bypass. Only a backend receipt creates an agent row; queued is still not running. If main finishes without the action, the transient request is labeled **NOT STARTED**. Requests are UI acknowledgments, not durable jobs or automatic retries; they clear on reload/navigation. Dequeued/interrupted undelivered follow-ups are marked CANCELLED and release their UI-only name reservation at the next main settlement, without replaying the cancelled task. Check for an actual retained conversation before repeating an interrupted request.

| Command | Behavior |
| --- | --- |
| `/agents` or `/agents tree [path]` | Browse existing conversations and new role templates; an optional path opens that transcript. |
| `/agents help [command]` | Describe actions/usage/examples; `<command> help` and `<command> --help` are aliases. |
| `/agents spawn [role] [options] -- [task]` | Open existing/new choices when interactive, or explicitly create a unique new helper. |
| `/agents status [path]` | Text status, including workspace, model, queued input, usage/cost, and uncertain-stop state. |
| `/agents send <path> <message>` | Same steering/resume backend as `agent_steer`. |
| `/agents resume <path>` | Explicitly resume already accepted pending input without adding a new control message. |
| `/agents stop <path>` | Cooperatively stop that subtree; keep conversations and worktrees. |
| `/agents output <path> [offset]` | Page the final answer; full native session path is included. |
| `/agents reload` | Reload role/limit settings for new launches; never auto-resume interrupted work. |
| `agent_release({path})` | Unregister an eligible terminal descendant subtree, freeing retained capacity; no resume afterward. Preserves artifacts and delivered messages. |
| `/agents forget <path>` | Confirm unregistering an inactive subtree; delete neither transcripts nor worktrees. |
| `/agents acknowledge-stop <path>` | After inspecting processes, explicitly confirm that an uncertain writer is no longer writing. No process is killed by this command. |

The main chat includes a non-overlay minibar immediately above input (at most two width-bounded lines), hidden when no active/paused/failed/held helpers remain. Running uses the shared ten-frame Pi TUI spinner at 80ms (` ⠋ RUNNING`); paused (` Ⅱ PAUSED`), failed (` ✗ FAILED`), queued (` … QUEUED`), HOLD (` !! HOLD`), starting (` >>`), waiting (` ::`), completed/stopped (` --`) are static. Running glyphs have exactly one space before and after; the existing two-column marker slot is preserved. The viewer reuses its existing refresh at 80ms; only a visible running minibar marker owns one unref'd redraw interval, which is disposed with the widget. It shows whole prioritized, disjoint state-count tokens (HOLD overrides its underlying state; narrow labels shorten, e.g. running to `run` and failed to `fail`) and an ordered lead helper with role/path/intact `+N more`; the optional `/agents` hint never displaces counts. Queued is not running; waiting means results/slot. The explicit viewer remains visually separate from main: a theme-colored **AGENT TREE** frame and **HELPER CHAT** frame. Role labels consistently use planner `accent`, researcher `thinkingText`, reviewer `mdHeading`, scout `text`, worker `warning`, and custom muted `dim`. The minibar and tree retain the stored role name. Only role-name spans use role colors; tree category colors remain `customMessageText` for conversations, `success` for role templates, and `warning` for requests, including selected rows in full and compact views. Existing-conversation status badges use `error` for uncertain HOLD/failed, `mdHeading` for starting, `success` for running, `warning` for queued/waiting/paused, and `dim` for completed/stopped; request status text is not an agent status badge. Marker frames are consistent across the minibar, tree, and full/compact chat; labels and colors remain stable. Helper-chat identity budgets role and semantic state before clipping a long path; model and thinking appear together on their own metadata row when space permits. Recipient and subdued workspace/activity details remain secondary. The selected full-view row retains its `selectedBg`; transcript/tool colors remain unchanged. The input has its own **TO /root/…** divider so typing cannot be mistaken for main chat. Ctrl+C hints explicitly lead back to tree/main without affecting helpers. Small terminals use a compact labeled card rather than overflowing.

Browser sections distinguish **EXISTING CONVERSATIONS**, **LAUNCH REQUESTS — NOT AGENTS**, and **START NEW — ROLE TEMPLATES**. Existing subtrees are displayed depth-first. Each helper shows its persisted **FRESH** or **FORK** launch badge in the tree and chat; older records without mode metadata display **MODE UNKNOWN · legacy** rather than guessing. Thread/role identity, not row number, keeps selection stable when another helper arrives.

Tree: ↑/↓ selects, Enter opens a conversation or chooses creation, **Ctrl+C closes to main**. Transcript/steering: Tab switches send/browse focus, PgUp/PgDn scroll, **Ctrl+C returns to the tree** (press again for main). **Escape is not a viewer binding. Back/exit never stops or cancels helpers**; use `/agents stop <path>` or `agent_stop` explicitly. The exact original assigned task appears in a separate plain-text block at the start of chat history, distinct from later steering/follow-ups. **Ctrl+Home** jumps to that top section from steering without changing the input draft; in browse mode, ↑/↓ scroll, Home/End go to old/latest history, `[`/`]` page the 200-message window, Ctrl+O expands thinking/tool details. The input is labeled **Send direction** for live work, **Append queued input (not running)** for queues, and **Follow-up / restart** for inactive work. Uncertain writer holds disable submission. Steering text is submitted with Enter; paste alone does not submit. There is no editor replacement, main-input arrow interception, role editor, or settings editor.

The viewer uses native/generic Markdown/tool components, strips untrusted terminal controls/bidi changes, and shows image placeholders. Layout is cached by width/thread/history state rather than re-highlighting unchanged completed transcripts on every refresh. Displayed handoffs and text output are sanitized too; raw native transcripts are preserved. It never invokes arbitrary extension renderers, takes ownership of the child session, or starts a model turn merely by observing. RPC/JSON/print mode uses explicit status/output tools instead of pretending a terminal viewer exists.

## Explicit writer workspace contract

The operator or main agent prepares a worktree **as a deliberate separate action through normal tools/policy**, not as an automatic launch side effect. Do not auto-commit/stash user changes to make a launch pass. If main is dirty, report that a clean checkpoint must be chosen explicitly.

Git cleanliness concerns saved on-disk state, not unsaved editor buffers. Save or otherwise resolve those explicitly; no buffer snapshot is captured.

A new worker needs:

1. An absolute path to a separate registered worktree root in the same Git common repository as main.
2. An explicit full base commit SHA (40 or 64 hex characters).
3. A local worktree branch, clean worktree, clean main checkout, and both HEADs equal to that base.

```js
agent_spawn({
  path: "implement-auth",
  role: "worker",
  context: "fresh",
  cwd: "/absolute/path/to/already-prepared-worktree",
  base: "FULL_COMMIT_SHA_HERE",
  task: "Implement the approved authentication change. Return base, changed files, actual test results and remaining risks. Do not integrate or clean up."
})
```

This is illustrative: replace the path and SHA; a symbolic `HEAD` or placeholder is rejected. No workspace is created by this call. New writer launches revalidate at admission, not just when queued. Failed attempts do not count as successful initial startup: a retry still performs all initial clean-base checks until a writer runtime has actually opened successfully. Resuming the same retained writer allows its existing partial edits and commits descending from the saved base, but requires the same branch/repository identity. Missing/replaced/unsupported workspaces fail rather than being recreated.

Main cannot execute shell, edit/write, or unknown potentially mutating tools while a child owns the writer slot. Main may read/search/research/coordinate. Interactive/RPC user bash dispatch is also gated through the public `user_bash` operation hook. Main write operations reserve the slot while executing; an independently running user shell is not released merely because a model turn settles. Adding input to an already queued writer preserves its FIFO position. Additional writers queue FIFO, including resumed old workers. The model must not deliberately evade this coordination through user shell aliases, raw SDK calls, or extension internals.

The worker leaves a normal handoff. Main reviews the branch/diff, applies it through ordinary tools when the slot is free, and validates the combined result. There is no automatic integration service, forced conflict resolution, automatic commit/push, or artifact deletion. Worktrees separate working copies—not databases, services, ports, credentials, or OS permissions. Shared-service mutation is unsupported unless explicitly prepared. Reader roles have no shell; worker shell commands must be finite, not background jobs/daemons.

## Permissions and supported adapters

[`../permissions/`](../permissions/README.md) remains the only policy engine. A session-scoped `permissions:check.v1` query evaluates each supported child call against the owner's current loaded policy, including `/permissions reload`. A missing/mismatched owner blocks child execution.

An `ask` in a child is **not a dialog and not approval**: it fails closed and must be reported/paused. Main can perform the needed action through its ordinary human gate, then send a follow-up. No runtime bypass or model-based approval is introduced.

The only external adapters are `web_search`, `source_check`, `fetch_content`, and `get_search_content` from the enabled, callable **`pi-web-access@0.35.0`** package. Package origin/version is checked; lookalike names, hidden/model-only tools, unsupported versions, arbitrary MCP/extension tools, questionnaires, learning controls, and session mutation are not bridged. Enable web tools in main first. Missing adapters are omitted from the child and reported by `agent_types`. Search adapters force `workflow:none`; curator/summary workflows, browser-auth profiles, credentialed URLs, and local-file/media retrieval stay in main. Fetch adapters accept only non-credentialed HTTP(S) URLs; this is not a network/SSRF sandbox or an authorization to send private source to search services. Main's web settings/features remain unchanged.

A restored viewer-only session must establish the root execution bridge through a main `agent_*` tool call before web execution; otherwise the adapter fails closed.

Bridged calls go through the root's public `executeTool()` pipeline. The permissions owner establishes its own asynchronous `permissions:child-call.v1` scope so even nested approval-required root calls cannot open a dialog on a child's behalf. This avoids relying on shared module-cache identity across independently loaded extensions. The viewer and child tool hooks use the same backend; no private SDK execution fallback exists.

Policy and writer ownership are convenience/coordination gates, **not an OS sandbox, shell parser, secret-content scanner, or proof of read-only external-tool behavior**. Existing credential matcher limitations remain. Direct file edits are checked for worktree/symlink escape; opaque worker shell commands cannot be constrained equivalently. The guarantees cover supported model calls and host user-bash dispatch—not arbitrary Node code, raw `AgentTool.execute`/`AgentSession.executeBash` calls that bypass host dispatch, other processes, or user-entered commands outside Pi. The writer slot is per managed tree, not a project-wide/host-wide lock across independent Pi sessions. Other extension internals (including existing config sync) are not sandboxed by this gate; config sync behavior is unchanged.

## Persistence, navigation, cancellation and cleanup

Child sessions are ordinary Pi JSONL files next to the main session. The parent stores branch-local `agents:registry.v1` snapshots / `agents:delta.v1` patches. Accepted inputs remain in metadata until their IDs appear in native child transcript messages. Sixteen pending external control inputs are allowed; internal results do not consume those slots. A durable sender outbox retains results until delivery; nested outbox-to-inbox movement uses one registry delta. Notification failure does not stop writer admission. Notification delivery may retry on later admission/settlement without rerunning a model. A full control mailbox can be drained explicitly with `/agents resume <path>` (or `agent_steer` without a message). Full outputs/transcripts stay in the child file; status previews are bounded. No separate job database or runtime state is synced as config.

Resume the **main** session to retain management. `pi --continue` may select a recently active child; use `pi --resume` to choose main. Opening a child file directly is an unmanaged session, not a managed resume—do not do it while the parent owns that child. A parent fork gets a fresh registry; checkpoint navigation restores the corresponding child transcript leaves. Before switch/tree/fork, active children stop and the viewer closes. Main in-flight writes or uncertain shell stops prevent navigation. Restarted running/queued/waiting work restores paused and needs explicit input; active writer crash checkpoints conservatively restore an uncertain hold.

**Conversation history is not a filesystem rollback.** Navigating an old checkpoint does not revert worktree edits. Inspect the current diff before resuming a writer and describe any intervening main/operator changes in the follow-up. The extension never silently rewinds files or deletes a retained workspace.

One Pi process owns a tree; local lease files under `<agent-dir>/state/agents/leases/` refuse a second live owner. Root leases with provably dead local PIDs can be reclaimed; interrupted writer-worktree leases require explicit inspection/acknowledgment. Foreign/invalid/uncertain owners fail closed. This is not cross-machine ownership, live takeover, or a service. If ownership/configuration cannot be established, main mutation tools and host-dispatched user shell also fail closed; disabling the tree does not silently disable its safety gate. Resolve the owner/configuration issue, then `/agents reload` to retry. Do not remove a live owner's lease. Foreign/uncertain lease inspection/removal, if required, is an explicit operator action outside the blocked model path.

Stop is cooperative. If shell execution was open when cancelled, keep an uncertain writer hold until the user inspects processes and explicitly acknowledges it. No hard kill or total recovery deadline is promised; eligible provider failures receive the practical-unbounded native retries described above. Never acknowledge just to clear an error. Artifacts stay until explicit cleanup. `agent_release` unregisters only a fully settled terminal subtree and preserves artifact files/worktrees/branches/leases and delivered messages; the conversation cannot be resumed afterward. Main owns cleanup after integration, tests, preservation, dependency checks, and inspection; use ordinary non-forced cleanup only when authorized and safe. `forget` remains explicit abandonment for inactive threads. For implementation iterations, preserve handoffs first; retain planner/worker through final review and release eligible conversations. If storage persistence fails, execution is suspended rather than continuing without a registry.

## Tests

Node 22.19+ and the installed Pi SDK are required. Local fixture providers exercise the real SDK without external model/API calls, real credentials, or config sync. Git tests use disposable repositories, not your checkout.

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
and writer ownership, prepared workspaces, commands/composition, viewer geometry
and resource discovery. Fixtures use no real provider responses. Keyboard/layout
changes still need acceptance in a real terminal.

Architectural references: [pi-subagent-manager 1.16.0](https://github.com/championswimmer/pi-subagent-manager/tree/6d77bcb5aebe8550c548685e3b7a1a8caa14d2e9) and [pi-subagents 0.90.0](https://github.com/nicobailon/pi-subagents/tree/f8248a7d0851df3dec8313764bd0be89d261003d). This is a focused local implementation, not either package installed under another name.
