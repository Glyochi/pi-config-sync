import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
let sdkPath;
try { sdkPath = require.resolve("@earendil-works/pi-coding-agent"); }
catch { sdkPath = join(dirname(realpathSync(execFileSync("which", ["pi"], { encoding: "utf8" }).trim())), "index.js"); }
export const hostRequire = createRequire(sdkPath);
export const sdk = await import(pathToFileURL(sdkPath).href);
export const tuiModule = await import(pathToFileURL(hostRequire.resolve("@earendil-works/pi-tui")).href);
sdk.initTheme("dark", false);
const { createJiti } = hostRequire("jiti");
const jiti = createJiti(import.meta.url, { moduleCache: true, alias: {
	"@earendil-works/pi-coding-agent": sdkPath,
	"@earendil-works/pi-tui": hostRequire.resolve("@earendil-works/pi-tui"),
	typebox: hostRequire.resolve("typebox"),
} });
export const root = fileURLToPath(new URL("..", import.meta.url));
export const agentRoot = process.env.PI_CODING_AGENT_DIR ?? resolve(root, "../..");
export const target = process.env.QUESTIONNAIRE_TARGET ?? "final";
export const temporary = () => mkdtempSync(join(tmpdir(), "pi-questionnaire-test-"));
export const theme = { fg: (_color, value) => value, bg: (_color, value) => value, bold: (value) => value };
export const down = "\x1b[B";

export function targetPath(relative) {
	if (target === "current") {
		const retired = relative
			.replace(/^extensions\/questionnaire\//, "retired/extensions/rpiv-ask-user-question/")
			.replace(/^extensions\/rpiv-ask-user-question\//, "retired/extensions/rpiv-ask-user-question/");
		return join(agentRoot, retired);
	}
	return join(root, relative.replace(/^extensions\/(?:rpiv-ask-user-question|questionnaire)\//, ""));
}

export async function importTarget(relative) {
	return jiti.import(targetPath(relative));
}

export async function loadTarget() {
	const cwd = temporary();
	const events = sdk.createEventBus();
	const additionalExtensionPaths = target === "current"
		? [join(agentRoot, "retired/extensions/rpiv-ask-user-question/index.ts"), join(agentRoot, "retired/extensions/learn-quiz/quiz.ts")]
		: [join(root, "index.ts")];
	const loader = new sdk.DefaultResourceLoader({
		eventBus: events, cwd, agentDir: join(cwd, "agent"),
		settingsManager: sdk.SettingsManager.inMemory({ packages: [] }),
		noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
		additionalExtensionPaths,
	});
	await loader.reload();
	const loaded = loader.getExtensions();
	assert.deepEqual(loaded.errors, []);
	const tools = new Map();
	for (const extension of loaded.extensions) {
		for (const [name, tool] of extension.tools) tools.set(name, tool.definition);
		loaded.runtime.appendEntry = (customType, data) => branch.push({ type: "custom", customType, data, id: `custom-${branch.length}` });
	}
	const branch = [];
	const notices = [];
	const ctx = {
		cwd, hasUI: true, mode: "tui", isIdle: () => true, isProjectTrusted: () => true,
		sessionManager: { getBranch: () => branch, getSessionId: () => "questionnaire-test" },
		ui: { notify: (...args) => notices.push(args), setStatus() {}, onTerminalInput: () => () => {} },
	};
	return {
		ctx, branch, notices, events, loaded, tools,
		tool: (name) => {
			const tool = tools.get(name);
			assert.ok(tool, `missing tool ${name}`);
			return tool;
		},
		close: async () => {
			for (const extension of loaded.extensions) {
				for (const handler of extension.handlers.get("session_shutdown") ?? []) await handler({ type: "session_shutdown" }, ctx);
			}
			rmSync(cwd, { recursive: true, force: true });
		},
	};
}

export function keybindings() {
	return { matches(data, name) {
		if (data === "\r") return ["tui.select.confirm", "tui.input.submit"].includes(name);
		if (data === "\x1b") return name === "tui.select.cancel";
		if (data === "\x1b[A") return name === "tui.select.up";
		if (data === "\x1b[B") return name === "tui.select.down";
		if (data === "\x07") return name === "app.editor.external";
		if (data === "\x15") return name === "tui.editor.deleteToLineStart";
		return false;
	} };
}

export function terminal() {
	return { terminal: { columns: 100, rows: 30 }, requestRender() {} };
}
