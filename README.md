# Personal Pi configuration

One ordinary main agent with an explicitly activated teaching workflow and a
small local retained-helper extension. No task-mode framework, main-agent persona
switching, workflow scripting, or skill-toggle menu. Use a fresh process or a
normal `/reload` to load source changes; restarting pauses, rather than restarts,
managed helper work.

## Active packages

- `pi-config-sync@0.3.0`: automatic config sync and `/gitsync`.
- `pi-web-access@0.35.0`: all existing web features/defaults unchanged.
- `pi-undo-redo@0.1.3`: conversation/file recovery, snapshots and dirty guards.
- `extensions/questionnaire/`: standalone preference/quiz toolkit derived from the local rpiv fork and learning quiz, with one shared session shell and display-only inline math across both adapters.
- `pi-nvim@0.2.5`: unchanged socket/editor integration.

Personal entry points: `agents/`, `permissions/`, `chatbox-status/`, `usage-footer/`,
`learn/`, `questionnaire/`, `abort.ts`, and `pin-packages.ts`. `shared/` is support code, not another extension.
The helper implementation is local; neither upstream subagent package is loaded.

## Behavior

- Current model/provider/scope/thinking overrides, theme, fullscreen UI, hidden
  thinking, and cache notices are preserved. Native optional integrations are not
  disabled or configured with new servers. Automatic compaction is enabled for
  main sessions via the profile (reserve 16,384; keep recent 20,000); managed
  helpers use Pi defaults independently of that profile flag. Queued follow-ups
  use `all`.
- Alt+X interrupts main; `/abort` is the typed fallback. Independent helpers use
  `/agents stop <path>` (or pause on process shutdown). Alt+J/K scroll half pages.
- Ctrl+G opens the configured Neovim external editor (`externalEditor: "nvim"`)
  in main and native multiline dialogs. Save/quit with `:wq` to return to Pi;
  the Linux fallback nano is not installed in the image.
- Keep generation-time annotations and preference-questionnaire Escape protection;
  no custom mode/plan/permission composer display remains. Ctrl+C and questionnaire
  collapse/expand still work; other dialogs are unchanged.
- `extensions/usage-footer/` passively displays Codex quota windows from normal HTTP
  response headers and `codex.rate_limits` stream events. It keeps the last valid
  reading visible while a new response refreshes it, clearing on provider/session
  change or reset expiry. It makes no quota/auth requests; before any report arrives,
  no quota status is shown. The provider reports percentages, not a remaining-token count.
- `/permissions status|reload|check` uses the existing deterministic rules without
  a classifier, modes, bypasses, repetition state, audit logging, or delegated
  approval forwarding. Supported helper calls query that same policy; child asks
  fail closed and are handed back to main. See `PI-PERMISSIONS.md`.
- `/pin-packages [--dry-run]` is manual-only. Versions are not rewritten at startup.
- Automatic config sync and the existing container pull/reset refresh are retained.
  Startup can replace unpushed container-local changes; use the existing refresh
  overrides when necessary. No new sync/refresh implementation is introduced.
- Neovim mirror split, file/range reference prompts, socket sending, ping, and
  session selection are unchanged. No profile or multi-agent router is added.
- Undo/redo still restores files when navigating `/tree`. Non-Git coverage is
  limited to supported explicit write/edit paths, not arbitrary shell/custom-tool
  side effects. It is not a complete backup or transaction rollback.

## Retained helper agents

`extensions/agents/` provides asynchronous research/review/planning readers and
shared-checkout implementation helpers, with one writer across the tree. Workers
use main's current directory directly, preserve unrelated edits, and require no
`cwd`/`base`, clean commit, Git repository, or worktree. Main reviews their changes
after the writer slot is free. New helper transcripts live outside native session
discovery; delivered-terminal registry records are automatically unregistered
strictly after 24 hours at lifecycle boundaries, without deleting transcripts or
checkout changes.
Main may end a response as `PENDING` when only healthy helper results remain;
normal result delivery resumes it without a user `continue` (restarted/paused
helpers and aborted main turns still need explicit input). Known files are read
directly; bounded search may suffice for simple unknowns, with Scout optional for
broad/unmapped exploration when its benefit and available capacity warrant it.
Prompt guidance is instruction-driven, not a guarantee of model compliance, lower
latency, or automatic routing. Start maintenance with its [behavior contract](extensions/agents/BEHAVIOR.md).

Use `/agents tree`, `/agents help [command]` or `/agents spawn [role]`.
The task form toggles Fresh/Fork with Tab without losing the draft. Role settings
live in `extensions/agents/settings.json`; the [operating reference](extensions/agents/README.md)
covers commands, limits, policy, shared-checkout coordination and recovery.

## Skills and teaching

`feature-consensus` is the adaptive planning/review workflow for nontrivial
feature work. The global `AGENTS.md` routes applicable requests to it; main keeps
a separate planner and issue ledger, coordinates criterion-specific Fresh
reviewers, and checks the same final artifact before reporting consensus. A plan
PASS does not pass implementation; relevant Fresh reviewers assess the final code
and validation evidence. Small changes use proportionate review, while unresolved
blocking disagreements are surfaced rather than reported as consensus. This is
instruction-driven and uses the existing helper extension; it adds no workflow
automation or scheduler.

`grill-me`, `vis-map`, and `learn-explain` are advertised. `map`, `learn-teach`,
and `learn-visualize` remain explicit-only. There are no active prompt templates
from the removed upstream subagent package.

Run `/skill:learn-explain <concept or code reference>` for one focused, flowing
article: each idea builds on the last through a running example, with inspected
source references for code. It can also be selected for requests primarily about
understanding—not implementation, debugging, or review with incidental explanation.
No mandatory probes, quizzes, plan approval, or pause loops; no automatic notes or
progress companion. Automatic selection and article quality are instruction-driven,
not guaranteed by discovery tests.

Run `/skill:learn-teach <topic>` for the retained foundation-first probe/plan/teach
pedagogy. Full quizzes, linked-note logging, TOC, progress roadmap, revision checks,
and rendered visuals remain. Across learning skills, prefer Mermaid; helpers may
optionally draft diagram source or illustrative scripts. Main retains teaching,
learning controls, script review/execution decisions, and managed render–inspect–
publish work. No teaching-specific roles, delegated learning controls, or helper
permission changes are added. See `extensions/learn/README.md`.

`/learn-log <existing-note.md>` mirrors/backfills the linked conversation branch;
it does not infer lesson-only spans. `/learn-unlog` stops it. Use native separate
conversations if coding should not enter a lesson note. Notes/images stay outside
synced config. Historical mode state no longer pauses learning writes.

## Verification

Node.js 22.19+ and the installed Pi SDK are required. Tests use only local fixture
providers, not external model/API calls or config sync. Rendering dependencies are installed separately through the
setup repository's `install_pi_learn.sh --system-deps` (locked npm dependencies,
no lifecycle scripts or downloaded Puppeteer browser).

```sh
# Full active config suite; real renderer checks are opt-in.
bash ~/.pi/agent/tests/check.sh
PI_LEARN_RENDER_SMOKE=1 bash ~/.pi/agent/tests/check.sh
# Exact single-file examples:
node --experimental-strip-types --test ~/.pi/agent/extensions/permissions/tests/lib.test.ts
node --experimental-strip-types --test ~/.pi/agent/extensions/learn/tests/quiz.test.mjs
node --experimental-strip-types --test ~/.pi/agent/extensions/agents/tests/integration.test.mjs
node --experimental-strip-types --test ~/.pi/agent/extensions/agents/tests/commands.test.mjs
node --experimental-strip-types --test ~/.pi/agent/extensions/usage-footer/tests/quota.test.ts ~/.pi/agent/extensions/usage-footer/tests/runtime.test.mjs
```

The suite covers captured before-policy decisions, actual SDK-loaded hooks and
resources, reload discovery, absence of removed tools/commands, explicit skills,
questionnaire/timing behavior, passive Codex quota headers/stream events without
additional auth or network calls, logging/progress integrity, direct visual tools,
and the constrained helper lifecycle, isolated native persistence, policy,
shared-checkout writer-ownership, cleanup boundaries, and viewer contracts.
Use the render-enabled run for real SVG/Mermaid rendering. The setup repository's
existing installer/launcher and Neovim checks remain separate.

## Preservation and rollback

`retired/` holds portable old mode/permission/support/agent source outside auto-
discovery. Do not move it under active roots. Runtime sessions, plans, notes,
authentication, snapshots, logs, missions, schedules, and worktrees are not deleted.
Old timing entries remain readable and old mode entries are ignored by retained
consumers. Existing installed-but-unconfigured package caches need not be deleted.

Portable rollback snapshots are separate from auth and runtime data. Restore a
coherent source/settings snapshot and restart, rather than mixing old mode
consumers with new producers. Do not permanently discard retired source until the
new setup has been tried and accepted.
