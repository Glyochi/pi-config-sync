import assert from "node:assert/strict";
import test from "node:test";
import { branchBlocks } from "../log-format.ts";

test("questionnaire log projections preserve raw LaTeX from both public adapters", () => {
	const quiz = { status: "answered", question: String.raw`Point $A$ uses \(x^2\)?`, options: [{ index: 1, label: String.raw`\(20\) pixels` }, { index: 2, label: "Plain" }], answers: [{ index: 1, label: String.raw`\(20\) pixels`, value: String.raw`$d$` }], correctIndices: [1], correct: true, explanation: String.raw`Because $260-240=20$.` };
	const entries = [
		{ type: "message", message: { role: "toolResult", toolName: "learn_quiz", toolCallId: "math-quiz", details: quiz } },
		{ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "math-ask", name: "ask_user_question", arguments: { questions: [{ header: "Math", question: String.raw`Pick $A$?`, options: [{ label: String.raw`\(20\) pixels`, description: String.raw`Use $x^2$` }, { label: "Plain", description: "Plain" }] }] } }] } },
		{ type: "message", message: { role: "toolResult", toolName: "ask_user_question", toolCallId: "math-ask", details: { cancelled: false, answers: [{ question: String.raw`Pick $A$?`, kind: "option", answer: String.raw`\(20\) pixels` }] } } },
	];
	const log = branchBlocks(entries).map((block) => block.text).join("\n");
	for (const raw of [String.raw`$A$`, String.raw`\(x^2\)`, String.raw`\(20\) pixels`, String.raw`$260-240=20$`, String.raw`Use $x^2$`]) {
		assert.ok(log.includes(raw), `missing raw log source: ${raw}`);
	}
	assert.ok(!log.includes("Point A uses"), "display projection leaked into the log");
	assert.ok(!log.includes("Because 260-240 = 20"), "display projection leaked into the log");
});
