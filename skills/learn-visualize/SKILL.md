---
name: learn-visualize
description: "Create a Mermaid-first illustration for requested learning or a standalone visual, optionally using helper source drafts; main renders, visually verifies, and publishes the PNG."
disable-model-invocation: true
---

# Visualize

Create one useful picture with the managed visual tools. A visual earns its place when it shows structure, relationships, shape, direction, or geometry better than prose. Do not create decorative diagrams that merely repeat a sentence.

Optional helpers may draft diagram source or illustrative-script text from a bounded artifact brief. Prefer read-only helpers returning source text; do not create worktrees just for drafting. This does not delegate teaching, learner interaction, learning controls, or tool use. Main reviews source correctness and any script's dependencies, side effects, and execution permissions before running it; drafting is not execution authorization. Main owns managed tool calls, rendering, visual inspection, and publication. Respect existing roles, writer/worktree rules, and approvals. Draft directly if helpers are unavailable or disproportionate; never bypass restrictions.

## Choose the representation

Prefer **Mermaid** whenever it expresses the idea clearly: dependency graphs, flowcharts, sequence/state/ER/class diagrams, trees, mindmaps, and timelines. Use **SVG** only when precise spatial/geometric placement, number lines, vectors, plots, or physical arrangements make Mermaid unsuitable. Illustrative scripts are optional for demonstrations that need computation; review them before execution, and never treat script output as a substitute for inspecting a published visual.

A native fenced Mermaid diagram may be used without PNG publication when that is sufficient for the explanation. Clearly distinguish source-only output from a rendered, visually inspected image; never claim verification without inspection.

Call `learn_status` first. Use its absolute `outputDirectory` for publication: `<linked-note-directory>/viz`, or `<cwd>/viz` without a linked note. Only assume Obsidian can see an output when it is inside the mounted vault. Do not create or link notes silently.

## One idea, fewest elements

Distill the concept before drawing. Remove anything that does not carry the idea. Aim for roughly 5–7 elements or fewer, short labels, and generous spacing. Preserve the requested meaning rather than filling space with invented detail. For a lesson dependency graph, distinguish foundations from derived ideas and check arrow directions.

## Direct render-and-inspect loop

1. Write source with `learn_write_mermaid({ source })` or `learn_write_svg({ source })`. SVG must be self-contained: no scripts, external resources, entities, or foreignObject. Choose its coordinates deliberately.
2. Render a temporary preview with `learn_render_mermaid({})` or `learn_render_svg({})`.
3. **Look at the returned PNG.** Rendering success proves syntax, not meaning or readability. Check every arrow/dependency, label, coordinate, angle, proportion, overlap, and clipped edge against the requested concept.
4. Correct with `learn_edit_mermaid({ old_text, new_text })` or `learn_edit_svg({ old_text, new_text })` and re-render until correct and legible. `old_text` must match exactly once. Simplify rather than cramming.
5. Publish only after inspection, using the matching render tool with `{ save_as: "short-topic-slug", output_dir: "<absolute outputDirectory>" }`. Inspect the published PNG too; if the inline display is unclear, use `read` on the returned path. Never claim an uninspected image was verified.
6. Use the unique returned filename/path. If the tools or dependencies are unavailable, report the limitation; do not fabricate a rendered result. An unsuitable visual may be omitted instead of published.

Each kind has its own session-scoped temporary source. Previews are cleaned on session shutdown; published PNGs remain. The tools preserve source/output safeguards, cancellation, and renderer deadlines. Native session changes do not authorize edits to notes or generated regions outside the requested scope.

## Embed

For a linked Obsidian lesson, put the exact published filename in the reply:

```markdown
![[viz-<topic>-<unique-id>.png|500]]
```

The explicit conversation logger mirrors this text; Obsidian resolves the filename inside the vault. For an unlinked standalone visual, report the published path. Introduce the idea briefly and let the picture carry it.

Mermaid uses the locked CLI plus system Chromium. SVG uses `rsvg-convert`. These renderer processes are not delegated LLM agents. Visual verification is your responsibility, not a promise of infallibility from the renderer.
