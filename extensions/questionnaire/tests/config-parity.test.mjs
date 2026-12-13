import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { importTarget, temporary } from "./helpers.mjs";

test("ASK-10: XDG, legacy fallback, malformed config, guidance, and collapse grammar remain stable", async (t) => {
	const { loadConfig, resolveCollapseKey, validateGuidanceFields, DEFAULT_COLLAPSE_KEY } = await importTarget("extensions/questionnaire/config.ts");
	const home = temporary(); t.after(() => rmSync(home, { recursive: true, force: true }));
	const previous = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
	t.after(() => { for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value; });
	process.env.HOME = home;
	const xdg = join(home, "xdg");
	process.env.XDG_CONFIG_HOME = xdg;
	const xdgPackage = join(xdg, "rpiv-ask-user-question");
	mkdirSync(xdgPackage, { recursive: true });
	const configFile = join(xdgPackage, "config.json");
	writeFileSync(configFile, JSON.stringify({ collapseKey: "alt+o", guidance: { promptSnippet: "snippet", promptGuidelines: ["ok", 7], description: 9 } }));
	assert.equal(loadConfig().collapseKey, "alt+o");
	assert.deepEqual(validateGuidanceFields(loadConfig().guidance), { promptSnippet: "snippet" });
	assert.equal(resolveCollapseKey({ collapseKey: "alt+o" }), "alt+o");
	assert.equal(resolveCollapseKey({ collapseKey: "ctrl+ctrl+]" }), DEFAULT_COLLAPSE_KEY);

	writeFileSync(configFile, "{not-json");
	assert.deepEqual(loadConfig(), {});
	assert.equal(resolveCollapseKey(loadConfig()), DEFAULT_COLLAPSE_KEY);

	unlinkSync(configFile);
	process.env.XDG_CONFIG_HOME = join(home, "missing-xdg");
	const legacyPackage = join(home, ".config", "rpiv-ask-user-question");
	mkdirSync(legacyPackage, { recursive: true });
	writeFileSync(join(legacyPackage, "config.json"), JSON.stringify({ collapseKey: "off" }));
	assert.equal(loadConfig().collapseKey, "off");
	assert.equal(resolveCollapseKey(loadConfig()), "off");
});
