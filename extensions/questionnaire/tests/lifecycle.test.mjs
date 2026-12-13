import assert from "node:assert/strict";
import test from "node:test";
import { importTarget, keybindings, target, theme } from "./helpers.mjs";

test("SMT-LIFE: closing the shell invalidates a pending external-editor completion", async (t) => {
	if (target === "current") return t.skip("disposal is an intentional lifecycle fix in the consolidated shell");
	const { runQuestionnaireSession } = await importTarget("extensions/questionnaire/engine/session-shell.ts");
	const { QuestionnaireSession } = await importTarget("extensions/questionnaire/workflow/questionnaire-session.ts");
	let resolveEditor;
	const edited = new Promise((resolve) => { resolveEditor = resolve; });
	let session;
	let outcome;
	let renderRequests = 0;
	const tui = { terminal: { columns: 100, rows: 30 }, requestRender() { renderRequests++; } };
	const params = { questions: [{ header: "Choice", question: "Choose?", options: [{ label: "Alpha", description: "A" }, { label: "Beta", description: "B" }] }] };
	const itemsByTab = [[{ kind: "option", label: "Alpha" }, { kind: "option", label: "Beta" }, { kind: "other", label: "Type something." }]];
	const ctx = { mode: "tui", ui: {
		onTerminalInput: () => () => {},
		custom: async (factory, options) => {
			const component = factory(tui, theme, keybindings(), (result) => { outcome = result; });
			options.onHandle?.({ isHidden: () => false, isFocused: () => true, setHidden() {} });
			component.handleInput("\x1b[B");
			component.handleInput("\x1b[B");
			component.handleInput("draft");
			component.handleInput("\x07");
			return "host-closed";
		},
	} };
	const result = await runQuestionnaireSession({
		ctx,
		collapseKey: "ctrl+]",
		overlayOptions: { anchor: "bottom-center", width: "100%", maxHeight: "100%" },
		factory: ({ done }) => {
			session = new QuestionnaireSession({ tui, theme, params, itemsByTab, done, keybindings: keybindings(), editInput: () => edited, collapseKey: "ctrl+]", canReopenWhileHidden: true });
			return session;
		},
		onCollapse: (policy, handle) => handle.setHidden(!handle.isHidden()),
	});
	assert.equal(result, "host-closed");
	const afterClose = renderRequests;
	resolveEditor("late replacement");
	await new Promise((resolve) => setImmediate(resolve));
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(renderRequests, afterClose, "late editor completion requested a render after disposal");
	session.component.handleInput("\r");
	assert.equal(outcome, undefined, "late editor completion committed a result after disposal");
});
