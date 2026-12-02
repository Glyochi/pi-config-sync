# chatbox-status

Two retained behaviors only:

- Append a durable `Model time: … · outcome · model · thinking` entry after a run settles. It sums assistant-generation intervals, excluding tool execution and blocking user waits. Entries are outside model context; old timing entries still render, but their legacy mode label is ignored.
- While the existing preference questionnaire emits `rpiv:ask-user:blocked` with `active: true`, consume Escape to prevent accidental cancellation. Ctrl+C and the collapse shortcut pass through. Quiz and other dialog behavior is unchanged. The listener is session-scoped and removed on shutdown.

No commands/tools, editor replacement, border/footer widgets, plan summaries, permission indicators, mode state, or composer events remain. `state.ts` owns pure timing calculations; `question-input.ts` owns the narrow Escape predicate. Shared validation/constants are in `../shared/contracts.ts`.

From this directory:

```sh
node --experimental-strip-types --test tests/*.test.ts tests/*.test.mjs ../shared/tests/*.test.ts
```

Runtime tests load the extension through the actual SDK and check input-listener cleanup, historical mode independence, timing metadata, and absence of custom chrome. No model/API calls.
