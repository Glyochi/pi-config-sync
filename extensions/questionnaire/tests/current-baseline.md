# Frozen current-first baseline — fixtures v1

Source target: unmodified `extensions/rpiv-ask-user-question/` plus
`extensions/learn/quiz.ts` / `quiz-ui.ts` in the current dirty config checkout.

- `parity.test.mjs`: **15/15 passed**. Two initial harness corrections were made
  only after observing current behavior: notes are opened before entering custom
  input mode, and the removed collapse listener is not called as a post-exit
  assertion. No current source was changed.
- `math-acceptance.test.mjs`: raw question/context/label/value/explanation and
  grading assertions execute before display assertions. The three cases reach
  the intended display assertions and fail only because current surfaces contain
  raw inline LaTeX (single quiz, multi quiz, RPC preference prompt).
- Existing learning suite: **40 passed, 3 renderer tests skipped**.
- Existing rpiv math/config suite: **10 passed**.

The candidate must pass all 15 unchanged parity fixtures and all three math
acceptance cases without changing these fixtures to match candidate behavior.
The intentional delta is display-only inline Unicode projection. Raw results,
values, event payloads, custom drafts, and log-bound content remain unchanged.
