import assert from "node:assert/strict";
import test from "node:test";
import { isTimingEntryData, isAskUserBlockedEventPayload } from "../contracts.ts";

test("timing data validates measurements and reads old entries without using legacy mode fields", () => {
	const data = { schemaVersion: 1, durationMs: 30, outcome: "completed", model: "test", thinkingLevel: "high" };
	assert.equal(isTimingEntryData(data), true);
	assert.equal(isTimingEntryData({ ...data, mode: "plan" }), true);
	for (const durationMs of [-1, NaN, Infinity, "30"]) assert.equal(isTimingEntryData({ ...data, durationMs }), false);
	for (const bad of [null, {}, { ...data, schemaVersion: 2 }, { ...data, outcome: "unknown" }, { ...data, model: "" }]) assert.equal(isTimingEntryData(bad), false);
});
test("questionnaire state accepts only the documented active boolean", () => {
	assert.equal(isAskUserBlockedEventPayload({ active: true }), true);
	assert.equal(isAskUserBlockedEventPayload({ active: false }), true);
	for (const data of [null, {}, { active: "true" }, { active: 1 }]) assert.equal(isAskUserBlockedEventPayload(data), false);
});
