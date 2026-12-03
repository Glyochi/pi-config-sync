# permissions

One always-active deterministic tool-call policy. The pure matcher engine is in `lib.ts`; `index.ts` loads the policy, handles one-shot approvals, and registers `/permissions status`, `/permissions reload`, and `/permissions check`.

Policy: [`../../permissions.jsonc`](../../permissions.jsonc). Semantics and limitations: [`../../PI-PERMISSIONS.md`](../../PI-PERMISSIONS.md).

There are no modes, model calls, runtime bypasses, audit writes, repetition counters, approval-forwarding watchers, prompt sanitizers, or status/state-event producers. Historical mode entries and obsolete settings do not affect decisions.

The local retained-helper extension uses two guarded, session-scoped in-process
contracts from `../shared/contracts.ts`: `permissions:check.v1` returns a current
policy decision; `permissions:child-call.v1` runs a supported bridge within this
owner's AsyncLocalStorage scope, where an `ask` blocks instead of opening root UI.
The owner keeps the scope locally because extension module caches can be isolated.
Handlers retain a plain session ID, not an old extension context, and unsubscribe
on shutdown. This adds no second policy engine or approval-forwarding service.
Missing/mismatched queries fail closed in the helper adapter. Normal main-agent
approval behavior and all deterministic matchers are unchanged.

Tests (from this directory):

```sh
node --experimental-strip-types --test tests/*.test.ts tests/*.test.mjs
node --experimental-strip-types --test tests/lib.test.ts
```

The JSON fixture captures 182 decisions from the previous deterministic Build policy with both switches off. Runtime tests use the real installed Pi resource loader, simulated UI, disposable files, and no models/APIs. The original credential matcher tests are retained; the obsolete classifier/mode tests are preserved under `retired/`.
