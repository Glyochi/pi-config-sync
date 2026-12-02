import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
	DEFAULT_CONFIG, normalizeConfig, parseJsonc, resolveDeterministic,
	matchesGlob, permissionCompletions, stripSurroundingQuotes,
} from "../lib.ts";

const configured = normalizeConfig(parseJsonc(readFileSync(new URL("../../../permissions.jsonc", import.meta.url), "utf8")));
const cases = JSON.parse(readFileSync(new URL("./deterministic-cases.json", import.meta.url), "utf8"));
test("all 182 former deterministic Build decisions remain unchanged", () => {
	assert.equal(cases.length, 182);
	for (const { expected, ...input } of cases) {
		assert.equal(resolveDeterministic({ ...input, policy: configured }).kind, expected, JSON.stringify(input));
	}
});
test("JSONC parsing preserves quoted comment syntax and accepts trailing commas", () => {
	assert.deepEqual(parseJsonc('\uFEFF{/* note */"url":"https://example.com//x", "items":[1,],// next\n}'), { url: "https://example.com//x", items: [1] });
	assert.throws(() => parseJsonc("{broken"));
});
test("old mode, bypass, model, repetition, and audit keys cannot weaken the policy", () => {
	const policy = normalizeConfig({ enabled: false, yolo: true, jev: { enabled: true }, modes: { plan: { mutations: "allow" } }, doomLoop: { state: "allow" }, audit: { enabled: true } });
	assert.deepEqual(Object.keys(policy).sort(), ["bash", "catastrophe", "fileTools", "hardBlock"]);
	assert.equal(resolveDeterministic({ toolName: "bash", command: "rm -rf /usr", policy }).kind, "block");
	assert.equal(resolveDeterministic({ toolName: "bash", command: "git push origin main", policy }).kind, "ask");
});
test("malformed policy fields fall back to the same protective defaults", () => {
	const policy = normalizeConfig({ hardBlock: { patterns: false }, fileTools: { credential: "invalid" }, bash: { "*": "invalid" }, catastrophe: { paths: 4 } });
	assert.deepEqual(policy, DEFAULT_CONFIG);
});
test("field overrides and last-match-wins glob semantics are preserved", () => {
	assert.ok(matchesGlob("git push*", "git push origin main"));
	assert.ok(matchesGlob("sudo *", "sudo"));
	const policy = normalizeConfig({ bash: { "*": "allow", "npm *": "deny", "npm test": "allow" }, fileTools: { credential: "deny" } });
	assert.equal(resolveDeterministic({ toolName: "bash", command: "npm test", policy }).kind, "allow");
	assert.equal(resolveDeterministic({ toolName: "bash", command: "npm install", policy }).kind, "block");
	assert.equal(resolveDeterministic({ toolName: "read", targetPath: ".env", policy }).kind, "block");
});
test("only status, reload, and check are offered; quoted checks preserve the command", () => {
	assert.deepEqual(permissionCompletions("").map((item) => item.value), ["status", "reload", "check"]);
	assert.deepEqual(permissionCompletions("yolo"), []);
	assert.equal(stripSurroundingQuotes('"git push origin main"'), "git push origin main");
});
