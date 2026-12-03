# Personal Pi extension interaction conventions

This is guidance for extensions in `~/.pi/agent/extensions/`, not a required framework. Follow the parts that fit an extension’s role; document deliberate exceptions. Pi extensions remain independently loadable unless a shared contract is explicitly part of their integration.

## Choose the right communication boundary

- Use Pi’s built-in `pi.on()` lifecycle events for facts Pi already owns (session, agent, message, tool, and UI-prompt lifecycle).
- Use `pi.events` for live communication between extensions. Do not parse transcript prose, status-bar strings, notifications, or private files to discover another extension’s state.
- The extension that owns a value is its source of truth. Consumers observe it; they should not change or re-create its policy.
- Keep display extensions policy-read-only: subscribe to data and maintain derived presentation state; do not register tools or change producer-owned policy. A deliberately persistent display annotation may append a custom session entry, but document it and keep it out of model context.

## Context lifetimes and session replacement

- Treat `ExtensionContext` and `ExtensionCommandContext` as session-scoped capabilities, not durable state. Calls such as `ctx.newSession()`, `ctx.fork()`, `ctx.switchSession()`, and reload can invalidate the old context (and captured extension API); stop using them after replacement begins.
- Do not retain a context in a long-lived `pi.events` listener. Capture only plain values such as `sessionId` and `cwd`; event listeners should scope by those values and defer session-bound reads/UI work to a lifecycle hook with its fresh `ctx`.
- If a session-scoped UI worker must call `ctx.ui` (for example, an active-session prompt watcher), limit the context reference to that cancellable resource. Stop it and invalidate its active token on shutdown, and check that token after each `await` before using the context again; never reuse it after session replacement.
- Do not assume extension hook order across extensions. A `session_start` handler may publish an event before another extension's `session_start` handler has run. Queue or ignore by session ID and reconcile from durable state using the fresh context; never inspect a cached context to determine which session an event belongs to.
- Use the fresh `ctx` passed to each lifecycle/command/tool hook. Components that need an active UI context must be invalidated on `session_shutdown` and refreshed on `session_start`/restoration; keep them out of global event handlers.
- Stop timers, watchers, and event subscriptions idempotently on `session_shutdown`, including work that may still be awaiting an async operation.

## Public event contracts

- Treat every `pi.events` payload as `unknown` at the boundary. TypeScript types help producers and consumers agree, but do not validate runtime data; use a type guard before consuming it.
- Define cross-extension channel names and payload types in `shared/contracts.ts`. Keep that module free of Pi runtime imports so pure contract tests can run without starting Pi.
- Name state channels with a domain and explicit schema version, such as `modes:state.v1` or `permissions:state.v1`. The event name and `schemaVersion` must agree.
- Publish a complete `snapshot` at session startup/restoration and after a consumer could have missed prior changes. Publish `changed` snapshots after meaningful state transitions. Pi’s event bus does not replay old events.
- Include enough provenance to reject stale or foreign-session data (at least `sessionId`; include `cwd` when project scope matters) and an update timestamp when “latest wins” is useful.
- Keep payloads JSON-safe, bounded, and purpose-specific. Publish summaries or references, not full transcripts, credentials, or large private state.
- Add optional fields compatibly when possible. If a change alters the meaning or required shape of existing data, publish a new channel/schema version and support the old version for any consumers that still need it.
- Keep event handlers fast and non-blocking. A consumer or renderer failure must not interrupt the extension that owns the decision.

## Consumer behavior

- Subscribe during extension initialization, before session events begin. Expect to receive the startup snapshot after subscribing.
- Validate the schema version and required fields, scope updates to the active session/project, and ignore unknown or malformed payloads.
- Do not guess defaults for missing sources. Show an explicit unavailable/unknown state or omit the dependent row; do not represent missing data as `false` or “off.”
- Keep UI formatting in the consumer. Producers publish semantic values, not ANSI strings or layout-specific text.
- Guard terminal-only rendering with `ctx.mode === "tui"`; keep event/data behavior safe in RPC, JSON, and print modes.
- Unsubscribe listeners and remove session-scoped UI ownership in `session_shutdown`; cleanup should be safe to call more than once.

## Current shared contracts

The active definitions and guards in [`shared/contracts.ts`](./shared/contracts.ts) are intentionally small:

- `rpiv:ask-user:blocked` — the existing questionnaire's active boolean. The status extension consumes Escape only while this prompt is active, and removes its input listener on shutdown.
- `chatbox-status-timing` — a versioned custom timing entry with duration, outcome, and optional final-generation model/thinking level. It is outside model context. Historical extra fields are tolerated, but no new mode field is produced or rendered.
- `permissions:check.v1` — a guarded synchronous query to the active session's policy owner. The retained-helper adapter blocks when no matching response exists. No policy snapshot or credentials are exported.
- `permissions:child-call.v1` — a guarded session-scoped request for the policy owner to execute a supported bridge callback within its own deny-child-approval scope. Nested root calls retain normal hooks but cannot open approval UI for a child. Ordinary main approvals remain unchanged.

The two permission queries deliberately use in-process callbacks (and a Promise
reply for execution) rather than JSON-safe broadcast state. They are a documented
same-process integration exception, not a serializable RPC/authentication protocol.
The policy owner validates schema/session identity, retains no session context in
its listeners, and unsubscribes on shutdown. The root tool-context bridge is a
cancellable session resource owned by `agents/`, invalidated on replacement.
Independently loaded extensions must not assume imported module singletons share
an AsyncLocalStorage instance; the policy owner establishes the actual scope.

There are no active mode, permission-state, or composer-state broadcasts. Do not
add a custom editor or resurrect legacy state consumers for timing. Permissions
remains the deterministic policy owner; learning directly owns its tools and
stays in main. Legacy source/contracts remain under `retired/`, outside discovery.
