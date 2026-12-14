# Questionnaire behavior inventory — fixtures v1

This inventory is authored against the unmodified `ask_user_question` and
`learn_quiz` implementations. The same fixtures run against current, candidate,
and final targets. Only `MATH-*` intentionally changes behavior: supported inline math
in both tools' user-visible display surfaces becomes Unicode while stored/results data
remains raw.

## Public contracts

- **CONTRACT-01:** both public tool names coexist with distinct schemas, metadata,
  exposure, annotations, and sequential quiz execution.
- **CONTRACT-02:** preference validation rejects empty, oversized, duplicate, and
  reserved-label inputs with the current error details and no UI launch.
- **CONTRACT-03:** quiz validation rejects missing/duplicate answer values,
  invalid correct answers, empty explanations, and non-TUI hosts without leaking
  correct answers or opening UI.
- **CONTRACT-04:** result envelopes retain raw labels, values, notes, previews,
  pending display order, correct indices, cancellation, and unavailable states.

## Preference interactions

- **ASK-01:** one question, authored option order, wrapping navigation, and Enter
  return the selected raw option label and optional raw preview.
- **ASK-02:** two questions advance through question tabs and the review/submit
  tab; partial submission remains permitted.
- **ASK-03:** single-question multi-select toggles by Space/Enter, deduplicates in
  authored order, and requires the Next row to commit.
- **ASK-04:** the appended custom row accepts multiline raw text and returns a
  `kind: "custom"` answer; ordinary text input and clearing retain current behavior.
- **ASK-05:** `n` opens per-question notes and Submit-tab global notes; non-empty
  raw notes are attached to results and omitted when empty.
- **ASK-06:** Markdown previews affect layout and are echoed raw only for the
  selected single-select option; narrow rendering respects visible width.
- **ASK-07:** configured collapse toggles only while focused/hidden, consumes
  release/repeat events, and removes its raw listener exactly once on exit.
- **ASK-08:** RPC single-select, custom, multi-select numeric/deduplicated/empty /
  custom fallback, dismissal, preview folding, and raw result envelopes retain
  current behavior. TUI-only quiz remains unavailable on RPC.
- **ASK-09:** prompt/blocked event payloads, ordering, and blocked cleanup remain
  stable across completion and validation/host failure paths.
- **ASK-10:** XDG/legacy config lookup, guidance overrides, collapse grammar/off,
  locale namespace/keys, and English fallback remain stable.

## External editor

- **EDIT-01:** Ctrl+G on a custom draft opens one asynchronous editor operation;
  successful completion replaces raw state through `input_replace`.
- **EDIT-02:** while pending, text, navigation, Enter, another Ctrl+G, and external
  collapse are locked; success and failure both restore input handling.
- **EDIT-03:** launch/editor failure emits the current error notification, retains
  the original draft, and does not fabricate a result.
- **EDIT-04:** the rehomed helper stops TUI before launch and always restores TUI
  plus forced render afterward, on success and failure.
- **EDIT-05:** exactly one trailing LF or CRLF is removed; no-newline and multiple-
  newline content otherwise remain unchanged.
- **EDIT-06:** initial temp content equals the current raw draft and best-effort
  temp-directory cleanup occurs after success and failure.

## Quiz interactions

- **QUIZ-01:** single-select grades by stable option value after shuffling, not
  author/display position or rendered label.
- **QUIZ-02:** multi-select uses exact-set matching; wrong and partial selections
  are incorrect, and “I don't know” is exclusive and distinct from a wrong guess.
- **QUIZ-03:** automatic uncertainty is not shuffled; notes survive either answer
  path and are omitted when empty.
- **QUIZ-04:** initial UI, pending updates, tool-call rendering, cancellation, and
  non-TUI results never expose correct answers or explanations.
- **QUIZ-05:** feedback reveals correct markers and explanation; Enter/Esc then
  completes with raw answers/labels/values and display indices.
- **QUIZ-06:** clamped navigation, PgUp/PgDn, fixed Ctrl+] collapse, abort, overlay
  finalization, and listener cleanup remain stable.

## Display and raw-data invariant

- **RENDER-01:** fixed themes and terminal dimensions produce width-bounded output
  before and after significant keys, including resize and feedback.
- **MATH-01:** preference questions, option selections, answer reviews/results, and
  applicable native-dialog prompts display supported inline math while answers remain raw.
- **MATH-02:** quiz question/details/options/descriptions/feedback/explanations and
  result renderers display supported inline math for single- and multi-select.
- **MATH-03:** fully paired standalone integer/decimal tokens such as `$20$` render as
  math; unmatched currency and ranges (for example, `$20`, `$5.00`, `$5-$10`, `$5–$10`,
  and `$5 to $10`), code spans/fences, escaped delimiters, malformed/tall math, and
  display `$$...$$` / `\[...\]` remain literal outside Markdown previews. Display-math
  rendering on plain surfaces is out of scope.
- **MATH-04:** raw LaTeX in questions, labels, descriptions, values, custom drafts,
  notes, explanations, events, pending updates, results, and learning logs is never
  replaced by its display projection. A raw-LaTeX option value still grades exactly.
- **MATH-05:** within explicit inline delimiters, transpose superscripts `^T`,
  `^{\mathsf T}`, and `^\top` display as `ᵀ`; un-delimited text remains untouched.
