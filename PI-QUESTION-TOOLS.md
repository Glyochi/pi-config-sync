# Pi question tools

`ask_user_question` from `@juicesharp/rpiv-ask-user-question` is the sole preference/
decision questionnaire. It supports options, custom answers, notes, previews, and
Ctrl+] collapse so the transcript can be inspected behind the dialog. Its optional
configuration remains outside the synced agent directory.

`learn_quiz` is deliberately different: it grades known-answer questions only in
explicit lessons. Cancellation never reveals the answer. It retains its own notes,
scrolling, and collapse/dismissal behavior. Native sequential execution serializes
mixed question/quiz batches without a private UI mutex.

The personal `chatbox-status` extension consumes Escape only while the preference
questionnaire reports itself active. Ctrl+C still cancels; other dialogs and quizzes
are not affected. Outside dialogs, agent interruption remains Alt+X or `/abort`.

Do not install another preference questionnaire alongside rpiv. Former plan-build
and interview-extension question tools are retired; `grill-me` is now just a skill
using the shared questionnaire. There are no task modes or legacy `questionTool`
settings to maintain. Restart Pi after the overhaul to unload removed extensions;
retain the current socket-based Neovim delivery so questions open in the same TUI.

The explicit whole-session learning logger recognizes both rpiv question envelopes
and graded quiz results. User prose/answers can enter a linked note; review before
sharing and unlink when mirroring should stop.
