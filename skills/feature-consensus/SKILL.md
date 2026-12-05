---
name: feature-consensus
description: Coordinate adaptive, independent multi-agent planning and review for nontrivial software features. Use before planning or implementing features with new behavior, architectural or cross-file impact, or material operational, security, or cost risk.
---

# Feature planning and consensus review

The main agent is the coordinator, not the default implementer. It directly
selects and coordinates a separate planner, worker, and fresh independent
reviewers; keeps the issue ledger; brokers concise findings; and decides whether
there is consensus. Delegate authorized implementation and substantive review
fixes to the configured `worker` role by default, using its model/thinking
defaults unless the user requests an override. Do not ask the planner or worker
to select or coordinate reviewers. This is instruction-driven guidance, not an
automatic scheduler, guaranteed model compliance, automatic routing, or a promise
of lower latency/cost or no disagreement.

## Scale the panel to the task

- A trivial local fix normally needs no panel unless the user asks for one.
- A small behavior change normally needs one independent requirements reviewer
  focused on whether the behavior addresses the stated need.
- A nontrivial feature should have a requirements/acceptance reviewer plus
  reviewers for material risks, such as simplicity/maintainability/testability,
  operating cost, security, reliability, or performance. The requirements
  reviewer checks the intended user outcome, not just internal consistency.
- A simplicity/maintainability review should focus on material complexity,
  coupling, duplication, or testability risks—not preferred style.
- Give each reviewer one clear criterion and boundary. Combine closely related
  criteria when that is more useful than duplicating reviews. Add reviewers when
  new risks appear; do not spawn a panel just to maximize its size.
- State cost or service-operation assumptions explicitly. If a missing budget,
  workload, platform, or requirement changes the recommendation, ask the user or
  label the assumption instead of presenting it as fact.

## Context boundaries

- Keep one planner conversation for the work when practical. It receives the
  requirements and its own prior plans, but never a reviewer conversation or
  private reviewer reasoning.
- Main launches each reviewer directly in **Fresh** context. A reviewer receives
  only the requirements, the current artifact, its criterion/rubric, and objective
  project facts needed for that criterion. Do not include planner conversation,
  planner defense, other reviewers' reports, or prior-round discussion. The
  artifact is a plan during planning and a code diff plus relevant tests during
  implementation review.
- Main is the only broker: it receives reviewer reports and sends the planner
  findings only when they require planning/design/requirements/tradeoff decisions
  or present a dispute/unresolved objection. Unambiguous in-plan code/test repairs
  go directly to the existing worker. Do not pass transcripts or claim access to
  hidden reasoning; use the reviewer's explicit findings only.
- Label each artifact with a version or other unambiguous identifier. Every
  report must identify the artifact version it assessed.

Fresh helpers do not inherit the main conversation. Include the relevant
requirements and artifact in every launch; do not assume a helper remembers a
previous round. Reviewers are read-only. Keep using the helper system's existing
permissions, writer/worktree, concurrency, and recovery rules.

## Review cycle

1. **Clarify and scope.** Identify the user problem and intended outcome, then
   capture acceptance criteria that can be observed in practice, plus constraints
   and material uncertainties. Use this outcome as the single reference for the
   plan and reviews. Ask only when an unresolved choice could materially change
   the solution; otherwise document the assumption. Preserve explicit scope and
   approval requests. For implementation requests, check worker availability and
   the main-repository/worktree prerequisites early; surface blocked delegation
   before detailed implementation work.
2. **Plan.** Have a planner produce a small, versioned proposal explaining how
   the approach and tests support the outcome in step 1, with the smallest
   coherent scope, affected components, test strategy, assumptions, and important
   tradeoffs. Compare simpler alternatives only for material or non-obvious
   design choices. Do not implement a plan-only request. For a normal
   implementation request, continue after the required review gate rather than
   inventing an extra approval requirement.
3. **Independent review.** Main sends the same current artifact and requirements
   to each applicable reviewer in a separate Fresh launch, with that reviewer's
   criterion and relevant objective facts. The requirements reviewer checks
   whether the plan addresses the outcome in step 1, not merely whether it is
   internally consistent. Run independent reviews concurrently when capacity
   permits; batch excess reviewers rather than exceeding helper limits.
4. **Record findings.** Main consolidates duplicates without hiding dissent and
   keeps a concise issue ledger. Give findings stable IDs and statuses such as
   `open`, `addressed-awaiting-review`, `verified-closed`,
   `nonblocking-deferred`, or `user-decision`. Do not turn stylistic preferences
   into blockers unless tied to a requirement or material risk.
5. **Broker decisions and repairs.** Send the planner concise findings and the
   current artifact only for planning/design/requirements/tradeoff decisions or
   disputes/unresolved objections, not reviewer sessions. For each item routed to
   it, the planner should state whether it addressed the finding, disputes it with
   evidence, or proposes a documented tradeoff, and provide a new artifact version
   when changed. Send unambiguous code/test repairs within the approved plan
   directly to the **existing** worker, without a planner turn. Do not seek an
   empty planner acknowledgement after a clean review with no change or decision
   needed.
6. **Iterate.** Send changed artifacts to reviewers whose criteria may be
   affected. Main keeps the issue ledger across Fresh reviews. Do not repeatedly
   send an unchanged artifact for the same review without new evidence; if planner
   and reviewer remain in conflict, main evaluates the evidence or asks the user
   to decide. Resolve every blocker before reporting consensus.
7. **Implement and hand off.** For an authorized implementation request, after
   the plan review gate, main launches the configured worker in an explicitly
   prepared worktree under the prerequisites below. Give it a self-contained brief
   with the approved plan version, requirements, acceptance criteria, scope,
   relevant files, and validation expectations. The worker implements and tests,
   then returns a versioned diff, changed files, actual check results, and remaining
   risks. Main inspects and integrates the handoff through normal tools when no
   helper owns the writer slot, then verifies the combined result. Do not duplicate
   implementation in main or rewrite substantive fixes during integration; send
   those back to the worker. Plan-only requests skip implementation.
8. **Final sweep.** For plan-only work, have every applicable reviewer check the
   final plan. For an implementation request, run relevant checks and have
   applicable reviewers assess the final code diff plus test results or other
   evidence against the outcome and acceptance criteria in step 1; a plan PASS
   never passes the implementation. The requirements reviewer must assess
   whether delivered behavior meets the intended outcome—a passing test suite is
   not enough if it does not exercise those criteria. An earlier criterion PASS
   can satisfy this sweep only when the artifact, requirements, criterion/rubric,
   and material evidence are unchanged and there is no unresolved blocker. All
   reviewers relied on for consensus must cover the same final artifact version.
   If the outcome is not directly testable, state the available evidence and
   remaining uncertainty; material gaps can be findings. If any reviewer finds a
   blocker, record it, route a plan-level dispute/change to the planner or an
   unambiguous in-plan code/test repair to the existing worker, and review the
   next version.

## Required reviewer report

Ask reviewers for a concise report in this shape:

- `criterion` and `artifact_version`
- `verdict`: `PASS` or `CHANGES_REQUESTED`
- For each finding: stable ID, severity (`blocking`, `major`, or `minor`),
  evidence or affected requirement, impact, and a concrete condition for
  resolution
- Evidence reviewed and any material gaps, including what tests establish about
  the intended outcome
- Optional nonblocking recommendations, clearly separated from blockers

A reviewer should assess its assigned criterion, not speculate about another
reviewer's verdict. A `PASS` means no blocking finding for that criterion on that
version; it does not imply that every optional recommendation was adopted.

## Consensus and escalation

A plan-only review gives consensus on the plan, not on a later implementation.
For implementation, the final artifact is the code diff plus relevant validation
results or other evidence. A prior PASS carries forward only under the unchanged
artifact/requirements/criterion/evidence conditions in the final sweep. Report
consensus only when all of these hold for that same final artifact:

1. Every applicable reviewer has returned `PASS` with no unresolved blocking
   finding.
2. The issue ledger has no open or unverified blocker; any deferred item is
   explicitly nonblocking and documented.
3. The planner has no unresolved objection to the resulting plan or implementation,
   or main/user has explicitly resolved the disagreement.

A reviewer cannot evaluate the planner's private argument if it was not given that
argument. Main must assess a planner rebuttal against the requirements and
evidence. If that does not resolve a blocking disagreement, ask the user; do not
manufacture consensus, vote by reviewer count, or loop indefinitely without
progress. Summarize the final artifact version, reviewers/criteria, resolved
blockers, accepted nonblocking tradeoffs, and any user decision needed.

## Writer prerequisites and explicit exceptions

Apply the normal repository safety rules and existing helper contract, including
one writer across main and helpers. A new worker launch requires a separate,
registered worktree in the main session's repository on a local branch, with clean
main and worker checkouts whose HEADs match the explicit full base commit SHA.
A worktree in another repository does not qualify. Retained-worker continuation
uses the existing resume rules; do not discard its edits to recreate a clean base.

If the worker or its prerequisites are unavailable, report the blocker and ask
for prepared resources, deliberate task-authorized preparation, or an explicit
main-agent implementation exception. Never silently fall back to main. Do not
automatically commit, stash, or create a worktree merely to make a launch pass.
Deliberate preparation is a separate action through normal tools and policy;
permission for one task is not standing permission for future setup.

Main may implement only when the user explicitly authorizes an exception for that
task and no helper owns the writer slot. Main remains responsible for integration
and final verification; substantive changes otherwise stay with the worker.

### Retained conversations and workspace lifecycle

- Record findings and artifact versions before releasing superseded terminal
  reviewers. Retain planner and worker through iterations and final review; once
  handoffs are preserved, explicitly release eligible conversations.
- Reuse one explicitly authorized/prepared worktree with its retained worker for
  the implementation task. Readers do not need additional worktrees.
- At task end, after integration, tests, and preservation of needed changes and
  handoffs, main owns cleanup. First ensure no retained worker or inherited-
  workspace reader depends on a worktree; resolve uncertainty; inspect dirty,
  untracked, and ignored files. Then perform authorized ordinary, non-forced
  `git worktree remove` cleanup. If not authorized, obtain authorization; if
  unsafe or blocked, report the concrete path and blocker. Never force removal.
- Branch deletion is separate. No implicit allocator, worktree deletion, or
  single-writer redesign is authorized here.

This skill does not authorize model/settings changes or automatic integration or
cleanup.
