# permissions

One always-active deterministic tool-call policy. The pure matcher engine is in `lib.ts`; `index.ts` loads the policy, handles one-shot approvals, and registers `/permissions status`, `/permissions reload`, and `/permissions check`.

Policy: [`../../permissions.jsonc`](../../permissions.jsonc). Semantics and limitations: [`../../PI-PERMISSIONS.md`](../../PI-PERMISSIONS.md).

There are no modes, model calls, runtime bypasses, audit writes, repetition counters, forwarding watchers, prompt sanitizers, or status/event producers. Historical mode entries and obsolete settings do not affect decisions.

Tests (from this directory):

```sh
node --experimental-strip-types --test tests/*.test.ts tests/*.test.mjs
node --experimental-strip-types --test tests/lib.test.ts
```

The JSON fixture captures 182 decisions from the previous deterministic Build policy with both switches off. Runtime tests use the real installed Pi resource loader, simulated UI, disposable files, and no models/APIs. The original credential matcher tests are retained; the obsolete classifier/mode tests are preserved under `retired/`.
