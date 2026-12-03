# Pi permissions

One always-active deterministic policy, configured in `permissions.jsonc`. The retained matchers and bash rules preserve the former Build behavior with Jev and YOLO off. No classifier, task modes, runtime bypass, repeated-call counter, audit writer, or delegated approval forwarding remains.

## Decision order

1. Shell commands referencing a configured credential pattern are blocked. Matching is case-insensitive substring matching over the complete command; an exemption wins, as before.
2. Recognized shell modifications of configured catastrophic paths are blocked. Command-position, wrapper, redirection, and path matching are unchanged.
3. Path-bearing tools matching a credential pattern ask or block according to `fileTools.credential`.
4. Shell rules are whole-string globs, last-match-wins. The retained rules ask for pushes, publishing, cloud/remote actions, uploads, sudo, and pipe-to-shell calls.
5. Otherwise allow. No extra approval is added simply because a call repeats.

Approvals are one-shot. Rejecting, cancelling, or failing the dialog blocks the call. Without an interactive approval UI, an ask fails closed. No model or network classification call is made.

## Retained helper calls

The local `extensions/agents/` extension queries this same policy owner through
session-scoped `permissions:check.v1`; it does not copy the policy engine. Reloads
apply to subsequent helper queries. Missing/mismatched ownership fails closed.

Helpers cannot open approval dialogs. An `ask` is blocked and handed back to main,
which may perform the needed action through its ordinary one-shot approval gate.
The supported web bridge uses the owner's asynchronous `permissions:child-call.v1`
scope so nested root tool calls also fail closed instead of opening UI on a child's
behalf. Ordinary main approvals are unchanged. There is no approval forwarding,
model approval, remembered grant, or child bypass.

Only tested helper built-ins and explicitly supported web adapters use this path;
it is not a promise that arbitrary tools, extensions, or raw SDK calls are covered.
The helper's single-writer coordination is separate from this policy and does not
make shell execution a sandbox. See `extensions/agents/README.md`.

## Commands

- `/permissions status`: policy/config status, without persistent UI chrome.
- `/permissions reload`: read the file again.
- `/permissions check <tool> <command-or-path>`: dry-run the same engine. Example: `/permissions check bash "git push origin main"`.

There is no on/off, mode, threshold, classifier, or YOLO command. Old configuration keys and historical mode entries cannot switch the policy off or reactivate modes.

## Limits

This is a convenience gate, not a shell parser, filesystem sandbox, or secret-content scanner. The intentionally preserved broad credential patterns can overmatch, and their exemptions can undermine a match elsewhere in a command. Constructed/obfuscated paths, opaque scripts, custom tools, aliases, and unknown external-effect command forms may not be recognized. Critical-path matching applies to shell commands; it does not provide an equivalent general boundary for every file/custom/MCP tool. User-entered shell commands and extension internals are not constrained by the model tool hook.

Removing the classifier does not create new protection: commands previously allowed with Jev off remain allowed, including opaque or out-of-workspace actions not caught by the deterministic rules. Use OS/container isolation and scoped credentials for real boundaries.

Existing audit logs remain local and excluded from sync; no new permission-decision log is written. Runtime auth, sessions, snapshots, and other state are not removed.

## Verification

Run `bash tests/check.sh` from this config checkout. The policy suite includes 182 captured before-policy decisions, the original literal-path matcher cases, and actual SDK-loaded hook/command checks. No model/API calls or remote Git operations are needed.

Legacy source and tests are under `retired/`; they are not part of active discovery or the active test runner.
