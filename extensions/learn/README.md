# Opt-in learning toolkit

Personal integration of [amosblomqvist/learn](https://github.com/amosblomqvist/learn),
reviewed at commit `7cfd8942f82ab9476e63572387e1fe9bcea5082c`.
The upstream teaching philosophy, quiz implementation, and maker/researcher prompts
are adapted here; logging, Linux rendering, and integration are locally maintained.
Upstream did not include a license file at that revision; no new license or
redistribution permission is asserted by this integration. Review upstream's terms
before redistributing these adaptations.

## One agent, explicit teaching

Use `/skill:learn-teach <topic and goal>` or explicitly request a structured lesson.
The foundation-first probe → plan → teach methodology is retained. Normal coding
explanations are not lessons and must not trigger graded quizzes.

The same main agent now researches and authors/renders/inspects diagrams directly.
There are no researcher or maker agents and no dependency on pi-subagents. The six
managed visual tools are registered alongside quiz, status, and checkpoint tools;
they are for explicitly requested lesson visuals or standalone visualizations.

| Surface | Names |
| --- | --- |
| Commands | `/learn-doctor`, `/learn-log`, `/learn-unlog` |
| Skills | `/skill:learn-teach`, `/skill:learn-visualize` (both explicit-only) |
| Main tools | `learn_status`, `learn_quiz`, `learn_checkpoint` |
| Direct visual tools | `learn_write_mermaid`, `learn_edit_mermaid`, `learn_render_mermaid`, and matching `learn_*_svg` tools |

The existing rpiv `ask_user_question` is the single preference/decision tool.
`learn_quiz` grades known-answer questions only. Native sequential execution keeps
mixed question/quiz batches serialized; there is no private cross-extension mutex.
The quiz supports shuffled value-based answers, an uncertainty choice, optional
notes, scrolling, and Ctrl+] collapse. It never reveals answers on cancellation.

## Notes and logging

Run Pi inside the Obsidian vault, or mount that vault so the host app and container
see the same files. `/learn-log <existing-note.md>` explicitly links a note and
appends a deduplicated backfill of the active conversation branch. `/learn-unlog`
stops mirroring. Linking never creates the source note.

Logging mirrors user/assistant prose and questionnaire/quiz Q&A, not thinking or
arbitrary tool output. **It is whole-linked-conversation logging, not automatic
lesson filtering.** Coding mixed into that branch can enter the note. Use native
separate conversations for clean lessons, or unlink deliberately. Review notes
before sharing. Session/branch linking state remains compatible with existing logs.

Deleted, invalid, or unwritable notes pause logging rather than being recreated.
Repair and relink deliberately. Preserve the hidden `pi-learn` message markers;
those make backfill/resume idempotent. Branch navigation appends newly visited
material instead of rewriting previous prose.

## Progress and navigation

A linked lesson may maintain both ordinary Markdown views:

```text
Lesson.md       # chronological conversation, numbered headings, generated TOC
Lesson.goal.md  # goal, current topic, next step, evidence, native Mermaid roadmap
```

Call `learn_status`, read existing progress, and pass its `progressRevision` as
`expectedRevision` to `learn_checkpoint`. Initialize a companion only with consent.
The versioned authoritative snapshot lives in the source note's generated TOC;
the companion is a derived view, not a separate competing database.

- Stable topic IDs; prerequisite DAG; at most one Current topic.
- Completed requires evidence of demonstrated understanding, not a single score.
- Upsert changed topics only; omitted evidence/dependencies remain.
- Start headings at conceptual milestones; revisits append chronological sections.
- Historical section backfill is separately requested and uses exact message IDs.
- Stale revisions fail; read status and reconcile rather than blindly retrying.
- Unknown companions are never adopted/overwritten. Missing companions require
  consent before rebuilding; `rebuildProgressNote` only refreshes the derived view.
- Large status results point back to the complete note state instead of truncating
  stored progress. Resume from the roadmap rather than restarting the lesson.

Generated regions use `pi-learn-toc` and `pi-learn-goal` markers; topic sections
have `pi-learn-section` metadata. Keep personal writing outside generated regions.
The skill retains the detailed checkpoint contract and teaching process.

## Direct visuals

Read `skills/learn-visualize/SKILL.md`. Use `learn_status.outputDirectory`, normally
`<linked-note-directory>/viz` or `<cwd>/viz`. Author in a managed temporary source,
render a preview, **look at the PNG**, correct it, then publish with `save_as` and
`output_dir`. Inspect the published PNG before claiming verification. A renderer
cannot prove conceptual correctness. Publish one idea with few elements, not a
crammed decorative picture.

Embed the returned unique filename as `![[viz-…png|500]]`. Keep output inside the
mounted vault when Obsidian needs to display it. Temporary previews are cleaned
on session shutdown; published images remain. Sources are isolated per registration,
not shared globally between sessions. Cancellation and deadlines stop renderer
processes. SVG must be self-contained; Mermaid uses strict security mode.

## Integrity and compatibility

- Note/image outputs are refused inside synced Pi configuration or historical
  `.pi/plans` storage. Existing ancestors are resolved to catch symlink escapes.
- File-mutation queues and per-note locks coordinate cooperating writers. Detected
  editor changes fail instead of overwriting them; generated regions should not
  be edited concurrently. Remove a stale lock only after its owner has stopped.
- Source note and progress companion are not an atomic pair. Partial failures report
  the authoritative saved revision; refresh an existing stale projection or obtain
  permission to rebuild a deleted one.
- Historical task-mode entries no longer pause logging, checkpoints, or rendering.
  There are no `/ask`, `/plan`, or `/build` prerequisites. `fileWritesPaused: false`
  remains in status for old consumers; the field no longer reads mode state.
- No auth, lesson content, images, logs, renderer node_modules, or previews are synced.
- Undo/redo in a non-Git vault does not automatically cover these custom tools' writes.
  Keep backups/version control; toolkit locks are not an OS sandbox or global undo.

## Dependencies and tests

The setup repository owns `install_pi_learn.sh` and Docker provisioning. The Pi
config repository owns this toolkit, skills, locks, and tests.

```sh
# From linux-quick-setup:
bash install_pi_learn.sh
bash install_pi_learn.sh --system-deps
```

`PI_CODING_AGENT_DIR` selects the config root. The helper installs locked npm
packages with `--ignore-scripts --legacy-peer-deps` and no Puppeteer browser download.
Mermaid uses locked CLI/Puppeteer plus system Chromium; SVG uses `rsvg-convert`.
`PI_LEARN_CHROME` may select a browser. Chromium sandboxing stays enabled on hosts;
the existing Docker detection/`PI_LEARN_CHROME_NO_SANDBOX` override is retained.

```sh
npm test --prefix ~/.pi/agent/extensions/learn
PI_LEARN_RENDER_SMOKE=1 npm test --prefix ~/.pi/agent/extensions/learn
cd ~/.pi/agent/extensions/learn
node --experimental-strip-types --test tests/quiz.test.mjs
```

Tests use the installed SDK and disposable files, with no model/API calls. Real
render checks exercise direct main-agent SVG/Mermaid tools, source validation,
publishing/cleanup, and the generated roadmap. The setup image's existing render-
enabled build gate remains. Run `/learn-doctor` after a fresh restart to inspect
runtime prerequisites; syncing source alone does not install local dependencies.
