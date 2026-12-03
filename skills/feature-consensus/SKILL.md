---
name: feature-consensus
description: Coordinate adaptive, independent multi-agent planning and review for nontrivial software features. Use before planning or implementing features with new behavior, architectural or cross-file impact, or material operational, security, or cost risk.
---

# Feature planning and consensus review

The main agent is the coordinator. It selects the panel, launches the planner and
reviewers, keeps the issue record, relays findings, and decides whether there is
consensus. Do not ask the planner to spawn or coordinate reviewers. This is an
instruction-driven workflow, not an automatic scheduler or a promise that agents
can never disagree.

## Scale the panel to the task

- A trivial local fix normally needs no panel unless the user asks for one.
- A small behavior change normally needs one independent requirements reviewer.
- A nontrivial feature should have a requirements/acceptance reviewer plus
  reviewers for material risks, such as simplicity/maintainability/testability,
  operating cost, security, reliability, or performance.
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
- Main is the only broker: it receives the reviewer report and sends the planner
  a concise, actionable report. Do not pass transcripts or claim access to hidden
  reasoning; use the reviewer's explicit findings only.
- Label each artifact with a version or other unambiguous identifier. Every
  report must identify the artifact version it assessed.

Fresh helpers do not inherit the main conversation. Include the relevant
requirements and artifact in every launch; do not assume a helper remembers a
previous round. Reviewers are read-only. Keep using the helper system's existing
permissions, writer/worktree, concurrency, and recovery rules.

## Review cycle

1. **Clarify and scope.** Extract the goal, explicit requirements, acceptance
   criteria, constraints, and important unknowns. Ask the user when an unresolved
   choice materially changes the design. Preserve explicit scope and approval
   requests.
2. **Plan.** Have a planner produce a small, versioned proposal: approach, files
   or components affected, test strategy, assumptions, and important tradeoffs.
   Do not implement a plan-only request. For a normal implementation request,
   continue after the required review gate rather than inventing an extra approval
   requirement.
3. **Independent review.** Main sends the same current artifact and requirements
   to each applicable reviewer in a separate Fresh launch, with that reviewer's
   criterion and relevant objective facts. Run independent reviews concurrently
   when capacity permits; batch excess reviewers rather than exceeding helper
   limits.
4. **Record findings.** Main consolidates duplicates without hiding dissent and
   keeps a concise issue ledger. Give findings stable IDs and statuses such as
   `open`, `addressed-awaiting-review`, `verified-closed`,
   `nonblocking-deferred`, or `user-decision`. Do not turn stylistic preferences
   into blockers unless tied to a requirement or material risk.
5. **Planner response.** Send the planner the issue reports and current artifact,
   not reviewer sessions. For each finding, the planner should state whether it
   addressed it, disputes it with evidence, or proposes a documented tradeoff,
   and provide the new artifact version when changed.
6. **Iterate.** Send changed artifacts to reviewers whose criteria may be
   affected. Main keeps the issue ledger across Fresh reviews. Do not repeatedly
   send an unchanged artifact for the same review without new evidence; if planner
   and reviewer remain in conflict, main evaluates the evidence or asks the user
   to decide.
7. **Final sweep.** Once the ledger appears clear, have every applicable reviewer
   independently check the same final artifact version. If any reviewer finds a
   blocker, return that finding to the planner through main and review the next
   version.

## Required reviewer report

Ask reviewers for a concise report in this shape:

- `criterion` and `artifact_version`
- `verdict`: `PASS` or `CHANGES_REQUESTED`
- For each finding: stable ID, severity (`blocking`, `major`, or `minor`),
  evidence or affected requirement, impact, and a concrete condition for
  resolution
- Assumptions or missing evidence that materially limit the review
- Optional nonblocking recommendations, clearly separated from blockers

A reviewer should assess its assigned criterion, not speculate about another
reviewer's verdict. A `PASS` means no blocking finding for that criterion on that
version; it does not imply that every optional recommendation was adopted.

## Consensus and escalation

Report consensus only when all of these hold for the same final artifact:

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

For implementation, apply the normal repository safety rules. If a helper writer
is used, its worktree must meet the existing helper contract; otherwise main may
implement when authorized and when no helper owns the writer slot. Main remains
responsible for integration and final verification.
