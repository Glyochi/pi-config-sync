# Personal Pi configuration

One ordinary agent with an explicitly activated teaching workflow. No task-mode
framework, role profiles, subagents, delegated workflows, or skill-toggle menu.
Use a fresh Pi process after the overhaul; do not reload the process that is still
owning the migration plan halfway through cutover.

## Active packages

- `pi-config-sync@0.3.0`: automatic config sync and `/gitsync`.
- `pi-web-access@0.35.0`: all existing web features/defaults unchanged.
- `pi-undo-redo@0.1.3`: conversation/file recovery, snapshots and dirty guards.
- `@juicesharp/rpiv-ask-user-question@2.12.0`: one preference questionnaire.
- `pi-nvim@0.2.5`: unchanged socket/editor integration.

Personal entry points: `permissions/`, `chatbox-status/`, `learn/`, `abort.ts`,
and `pin-packages.ts`. `shared/` is support code, not another extension.

## Behavior

- Current model/provider/scope/thinking overrides, theme, fullscreen UI, hidden
  thinking, and cache notices are preserved. Native optional integrations are not
  disabled or configured with new servers. Automatic compaction is enabled and
  queued follow-ups use `all`.
- Alt+X interrupts; `/abort` is the typed fallback. Alt+J/K scroll half pages.
- Keep generation-time annotations and preference-questionnaire Escape protection;
  no custom mode/plan/permission composer display remains. Ctrl+C and questionnaire
  collapse/expand still work; other dialogs are unchanged.
- `/permissions status|reload|check` uses the existing deterministic rules without
  a classifier, modes, bypasses, repetition state, audit logging, or forwarding.
  See `PI-PERMISSIONS.md` for the exact scope and limitations.
- `/pin-packages [--dry-run]` is manual-only. Versions are not rewritten at startup.
- Automatic config sync and the existing container pull/reset refresh are retained.
  Startup can replace unpushed container-local changes; use the existing refresh
  overrides when necessary. No new sync/refresh implementation is introduced.
- Neovim mirror split, file/range reference prompts, socket sending, ping, and
  session selection are unchanged. No profile or multi-agent router is added.
- Undo/redo still restores files when navigating `/tree`. Non-Git coverage is
  limited to supported explicit write/edit paths, not arbitrary shell/custom-tool
  side effects. It is not a complete backup or transaction rollback.

## Skills and teaching

`grill-me` and `vis-map` remain advertised. `map`, `learn-teach`, and
`learn-visualize` are explicit-only. There are no active prompt templates from the
removed subagent package, and no custom helper agents.

Run `/skill:learn-teach <topic>` for the retained foundation-first probe/plan/teach
pedagogy. The main agent now does research and managed Mermaid/SVG render–inspect–
publish work directly. Full quizzes, linked-note logging, TOC, progress roadmap,
revision checks, and rendered visuals remain. See `extensions/learn/README.md`.

`/learn-log <existing-note.md>` mirrors/backfills the linked conversation branch;
it does not infer lesson-only spans. `/learn-unlog` stops it. Use native separate
conversations if coding should not enter a lesson note. Notes/images stay outside
synced config. Historical mode state no longer pauses learning writes.

## Verification

Node.js 22.19+ and the installed Pi SDK are required. No test makes model/API calls
or runs config sync. Rendering dependencies are installed separately through the
setup repository's `install_pi_learn.sh --system-deps` (locked npm dependencies,
no lifecycle scripts or downloaded Puppeteer browser).

```sh
# Full active config suite; real renderer checks are opt-in.
bash ~/.pi/agent/tests/check.sh
PI_LEARN_RENDER_SMOKE=1 bash ~/.pi/agent/tests/check.sh
# Exact single-file examples:
node --experimental-strip-types --test ~/.pi/agent/extensions/permissions/tests/lib.test.ts
node --experimental-strip-types --test ~/.pi/agent/extensions/learn/tests/quiz.test.mjs
```

The suite covers captured before-policy decisions, actual SDK-loaded hooks and
resources, reload discovery, absence of removed tools/commands, explicit skills,
questionnaire/timing behavior, logging/progress integrity, and direct visual tools.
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
