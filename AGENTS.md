# Persistent user instructions

## Feature planning and review

For feature requests that introduce behavior, span multiple files, change
architecture, or carry material operational, security, or cost risk, read and
follow the `feature-consensus` skill before planning or implementation. The main
agent owns the review cycle and directly coordinates the planner and reviewers;
do not delegate reviewer selection or orchestration to the planner.

Scale review to the task: a trivial local fix needs no panel unless requested; a
small behavior change normally gets one fresh requirements review; a nontrivial
feature gets a criterion-specific panel and iterative review. Main may add
reviewers as risks emerge. Continue until the final artifact has no unresolved
blocking findings and the planner and applicable reviewers have no unresolved
objections. If a disagreement stalls or requires a product tradeoff, ask the user
rather than claiming consensus. Respect any explicit request to skip, limit, or
stop review.
