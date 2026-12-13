# Implementation v1 validation

## Current-first and candidate parity

- Froze `tests/behavior-inventory.md` and `tests/current-baseline.md` before candidate implementation.
- Unmodified current target: **15/15** unchanged-behavior parity fixtures passed.
- Current math cases reached only the intended inline-display failures after raw-data assertions.
- Candidate outside extension discovery: same **15/15** parity fixtures passed unchanged; **3/3** math-acceptance fixtures passed.
- Candidate complete suite: **37/37** passed before the atomic registration switch.

## Final package and integration

- Atomic switch moved the candidate to `extensions/questionnaire/`; previous sources are preserved outside discovery under `retired/extensions/`.
- Final package suite plus standalone architecture check passed.
- Learning suite: **32 passed, 3 renderer tests skipped**, including raw-LaTeX log preservation.
- Fresh/reload surface tests passed and counted exactly one `ask_user_question` and one `learn_quiz`.
- Full `tests/check.sh`: **486 passed, 0 failed, 3 skipped** (489 total).

The full repository command initially hit a 300-second harness timeout while tests were still passing; rerunning with a longer outer timeout completed with the summary above. The test runner's own reported duration was approximately 3.8 seconds.

## Implementation v2 review repairs

- Extracted quiz interaction from the public adapter into `engine/policies/quiz/policy.ts`, with shared note/focus/feedback/cache mechanics and direct policy tests.
- Added internal deterministic RNG injection and a fixed-sequence current/final display/index/grading trace.
- Expanded editor, collapse, scrolling, uncertainty, global-note, host, config, and JSON-string answer coverage.
- Added shell disposal and preference-session guards against late external-editor completion.
- Moved preference checked/confirmed state to opaque option IDs while retaining raw public answers.
- Targeted old/new oracle: **34/34 passed against both retired current and final targets**, including identical preserved key/render/result traces.
- Public metadata fixture also matches exactly: schemas, descriptions, guidance, exposure, execution mode, and annotations.
- Final full repository gate for IMPLEMENTATION v2.1: **499 passed, 0 failed, 3 skipped** (502 total).

## Git-sync compatibility

The sync denylist treats `state/` as machine-local state. Renamed the source directories
to `workflow/` in both the active package and retired originals, updated all references,
and preserved file contents and behavior. No sensitive `state/` paths remain and the
index was not modified. The full gate still reports **499 passed, 0 failed, 3 skipped**.

## Remaining deployment check

A full Pi restart is required to unload the old in-process registrations and load only
`extensions/questionnaire/`. Real-terminal smoke verification belongs after that restart:
one preference dialog, one single-select math quiz, and one multi-select math quiz.
No manual terminal smoke result is claimed in this document.
