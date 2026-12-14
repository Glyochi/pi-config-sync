# Pi questionnaire toolkit

A private, self-contained Pi extension exposing two public tools from one package:

- **`ask_user_question`** collects ungraded preferences, decisions, and custom answers.
- **`learn_quiz`** asks graded questions during explicitly requested lessons or quizzes.

The package owns both adapters, their workflow policies, UI, inline-math formatting,
configuration, localization, RPC fallback, documentation, and tests. It has no
cross-extension source or test-helper imports. Do not install another questionnaire
or quiz extension alongside it: duplicate public tool registrations are not supported.

## Shared architecture

`engine/session-shell.ts` is the shared composition/lifecycle engine. It owns overlay
construction, raw collapse input, optional abort handling, and listener cleanup.
Preference and quiz policies keep separate semantic state and key routing:

- `workflow/` and `view/` retain the rpiv multi-question tab/review/custom-answer workflow.
- `engine/policies/quiz/policy.ts` owns graded single/multi-select interaction,
  uncertainty, notes, feedback, answer secrecy, and deterministic shuffle ordering;
  `engine/quiz-ui.ts` retains bounded scrolling. The public adapter owns only schemas,
  normalization, grading-key resolution, results, metadata, and transcript renderers.

Preference rows receive opaque option IDs used for checked/confirmed state; public
answers still contain raw labels/previews. The shell disposes policies on close, and the
preference session ignores late external-editor completions after disposal.

`ask-user-question.ts` and `learn-quiz.ts` preserve their existing public schemas,
prompt guidance, result envelopes/details, and renderer contracts. `learn_quiz` remains
TUI-only and sequential; `ask_user_question` retains its RPC/native-dialog fallback.

## Inline math without changing stored data

Supported inline `$...$` and `\(...\)` expressions render as terminal-friendly Unicode
in question text, options, descriptions, answer-review summaries, quiz feedback and
explanations, post-answer result renderers, and applicable native-dialog prompts.
Rendering is a **display projection only**. Raw LaTeX questions, labels, option values,
drafts, notes, explanations, events, results, and Obsidian logs are not rewritten, and
grading always uses raw values.

The conservative scanner leaves conventional currency forms and ranges (for example,
`$20`, `$5.00`, and `$5-$10`), code spans/fences, escaped delimiters, malformed or tall
expressions, and unsupported syntax literal. A fully paired standalone integer or
decimal such as `$20$` or `$12.5$` is treated as math. A transpose superscript written
as `^T`, `^{\mathsf T}`, or `^\top` inside math delimiters displays as `ᵀ`; math text
must be delimited with `$...$` or `\(...\)` to be projected. If a paired-dollar amount
is meant literally, escape the delimiters or place it in code. Outside applicable
Markdown previews, display-math `$$...$$` and `\[...\]` also remains literal. Adding
display-math rendering to plain question surfaces is outside this package's current scope.

## Preference questionnaire

`ask_user_question` accepts one to four questions with two to four options each. It
retains authored order, single/multi-select, tab and review navigation, rich Markdown
previews, per-question/global notes, partial submission, and custom answers.

- **↑/↓** navigate options; **Enter** confirms.
- **Tab** switches questions in multi-question mode.
- **Type something.** opens the custom-answer editor; **Shift+Enter** inserts a newline.
- **Ctrl+G** opens Pi's configured external editor for the current custom draft.
- **Ctrl+U** clears the current custom draft.
- **n** opens notes for the current question or the global note on the Submit tab.
- **Ctrl+]** collapses/reopens the terminal dialog; `Esc` cancels.

External editing locks other input while open, preserves the draft on failure, removes
exactly one trailing newline from edited content, restores the TUI in `finally`, and
cleans temporary files with the existing best-effort behavior.

RPC/ACP hosts use native `select`/`input` dialogs. Their documented limitations remain:
previews fold into prompt text, multi-select uses comma-separated numbers, notes are
terminal-only, and dismissing a dialog cancels the questionnaire.

## Graded quiz

`learn_quiz` asks exactly one question with two to eight options. It retains stable
value-based grading after optional shuffling, exact-set multi-select, an automatic
non-shuffled **I don't know** row, optional notes, immediate correct-answer feedback,
and the required explanation. Correct answers and explanations stay hidden before
submission, on cancellation, and in pending updates.

## Compatibility identifiers

The package rename does not change existing integration identifiers:

- Configuration remains in `~/.config/rpiv-ask-user-question/config.json`.
- The i18n namespace remains `@juicesharp/rpiv-ask-user-question`.
- Events remain `rpiv:ask-user:prompt` and `rpiv:ask-user:blocked` with their existing
  payloads and cleanup behavior.
- The package exports `./events`; tool names and learning-log result shapes are stable.

See `docs/` for the preference schema, keyboard, host, configuration, and localization
contracts. Those documents retain upstream rpiv names where they describe provenance
or compatibility identifiers.

## Development and validation

```sh
npm test --prefix ~/.pi/agent/extensions/questionnaire
bash ~/.pi/agent/tests/check.sh
```

The test suite includes a current-first behavior inventory, independent old/new parity
fixtures, raw-data assertions, single/multi quiz math acceptance, external-editor
lifecycle cases, narrow-terminal rendering, and fresh/reload registration checks.
After switching package ownership, fully restart Pi so old extension registrations are
unloaded; use `/reload` for later source-only edits.

## Provenance and licensing

The preference questionnaire derives from
[`@juicesharp/rpiv-ask-user-question@2.12.0`](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-ask-user-question),
whose MIT notice is retained in `LICENSE`. The quiz derives from
[`amosblomqvist/learn`](https://github.com/amosblomqvist/learn), reviewed upstream at
`7cfd8942f82ab9476e63572387e1fe9bcea5082c`; upstream did not include a license at that
revision. See `NOTICE.md`. This combined private package is not claimed to be wholesale
MIT and is not prepared for redistribution.
