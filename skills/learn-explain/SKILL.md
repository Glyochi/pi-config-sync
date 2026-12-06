---
name: learn-explain
description: Explain a concept or codebase as one focused, progressively developed article when the user's primary goal is understanding. Use for "explain how this works" or "help me understand"; not implementation, debugging, or review with incidental explanation. No quizzes or interactive lesson setup.
---

# Explain — build understanding, not an information inventory

Use this lightweight style when the user wants to understand a concept or code. `/skill:learn-explain <topic or code reference>` explicitly selects it. Do not turn implementation, debugging, or review into an article just because an explanation accompanies the work. An explicitly requested structured interactive lesson belongs to `../learn-teach/SKILL.md` instead.

## One flowing article

Write one complete, tightly scoped explanation in a single response, like a good short textbook passage. Do not impose a one-idea-per-reply or “continue?” loop. Start explaining without mandatory probes, quizzes, a dependency-map ceremony, or plan approval. Ask a brief clarifying question only if the missing target prevents a useful explanation.

- Choose one central question and the smallest path that answers it. Default to a few short sections, not an exhaustive chapter; expand only when the requested scope needs it.
- Begin with a concrete problem or purpose the reader can recognize. Establish only the starting knowledge the next step requires, using context to estimate the reader's level without testing them.
- Carry one running example through the article. Introduce one new idea at a time: show the need for it, explain it in plain language, then connect it explicitly to what came before. Define unfamiliar terms when they first become necessary, not in an opening glossary.
- Let each paragraph prepare the next. Prefer connected prose to a catalogue of facts, nested bullet lists, competing analogies, or a whole-system overview before the pieces make sense.
- Keep incidental machinery, alternatives, and edge cases off the main path. Include a caveat at the point it matters for accuracy; never simplify into a false claim. Do not imply that every design choice is logically inevitable.
- Finish by bringing the example back to the original question and stating the compact mental model the reader can retain. Do not append a quiz, mandatory exercise, or a menu of further topics.

## When explaining code

Read the actual code before explaining it. Identify the relevant entry point and follow one representative input or execution path to its result. Explain why each important step exists before adding another layer; do not dump a file tree or enumerate every function.

Use small, relevant snippets and real file/symbol references (line numbers when useful). Distinguish observed implementation from inferred intent and unverified runtime behavior. Inspect relevant callers, data structures, or tests as needed to support the narrative; do not invent behavior from names. Verify uncertain external claims with available sources. An explanation request does not authorize modifying the target code or running side-effectful examples.

## Visuals and illustrative scripts

Prefer Mermaid for diagrams when it can express the idea clearly. A visual is optional: use it only if it reduces cognitive load, place it after the reader has the concepts needed to read it, and keep it to one idea. Native fenced Mermaid is enough when an image is not requested; do not claim it was rendered or visually verified. Use SVG or an illustrative script only when Mermaid is unsuitable for the required geometry, plot, or demonstration.

For a rendered visual, read `../learn-visualize/SKILL.md` and use its status/output-path and render–inspect–publish safeguards. No `learn_status` call is required for a prose-only article. Do not activate the full teaching workflow just to explain something.

Optional helpers may draft diagram source or illustrative-script text. Give them a bounded artifact brief, not the teaching workflow. Prefer a read-only helper returning source text; do not create worktrees just for drafting. Main retains the explanation, learner interaction, all learning controls, tool calls, source review, rendering, visual inspection, and publication. Review scripts for correctness, dependencies, side effects, and permissions before any execution; drafting is not permission to run them. Respect existing helper roles, writer/worktree rules, and approvals. If helpers are unavailable or disproportionate, draft directly; never bypass a restriction.

Do not start quizzes, logging, or progress companions as part of this skill. Existing explicitly linked conversation logging may continue unchanged; never silently link/create notes or write generated progress regions. These are instruction-level preferences, not a guarantee of model behavior.
