# Pi question tools

The standalone `extensions/questionnaire/` package owns both public question tools:
`ask_user_question` for preferences/decisions and `learn_quiz` for explicitly requested,
graded lessons. One shared session/lifecycle shell handles overlay construction,
collapse input, optional abort, and listener cleanup. Preference tabs/review/custom
answers and quiz grading/feedback retain separate workflow policies and public result
contracts. Do not install another preference questionnaire or quiz adapter alongside it.

`ask_user_question` derives from `@juicesharp/rpiv-ask-user-question@2.12.0` and retains
its options, custom answers, notes, previews, Ctrl+G external editor, RPC fallback,
configuration path, locale namespace, and `rpiv:*` event channels. `learn_quiz` retains
value-based grading, shuffling, exact-set multi-select, explicit uncertainty, answer
secrecy, notes, feedback, scrolling, and TUI-only behavior. Native sequential execution
serializes mixed question/quiz batches without a private UI mutex.

Both adapters render supported inline `$...$` and `\(...\)` math as terminal-friendly
Unicode at display leaves. The projection never changes raw questions, labels, option
values, drafts, notes, explanations, events, results, grading keys, or learning logs.
Currency/code/malformed/tall expressions keep their existing behavior. Display math
`$$...$$` and `\[...\]` remains literal outside applicable Markdown previews.

The personal `chatbox-status` extension consumes Escape only while the preference
questionnaire reports itself active through `rpiv:ask-user:blocked`. Ctrl+C still
cancels; quizzes do not emit that event. Outside dialogs, agent interruption remains
Alt+X or `/abort`.

Former plan-build and interview-extension question tools are retired; `grill-me` is a
skill using the shared questionnaire. There are no task modes or legacy `questionTool`
settings to maintain. Restart Pi after the ownership overhaul to unload removed
extensions; retain the current socket-based Neovim delivery so questions open in the
same TUI. Use `/reload` for later source-only edits.

The explicit whole-session learning logger recognizes both preference question envelopes
and graded quiz results. User prose/answers can enter a linked note with raw LaTeX intact;
review before sharing and unlink when mirroring should stop.

Previous active sources are preserved under `retired/extensions/` for provenance and
comparison, but have no auto-loadable role in the current extension surface.
