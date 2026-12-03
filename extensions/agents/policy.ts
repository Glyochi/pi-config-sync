import { readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { PERMISSIONS_CHECK_EVENT, type PermissionAnswer } from "../shared/contracts.ts";
import { READ_TOOLS, WEB_TOOLS, CONTROLS } from "./config.ts";

/** Query the policy producer; never re-create or override its decisions. */
export function policyCheck(events: { emit: (name: string, payload: unknown) => void }, sessionId: string, toolName: string, input: Record<string, unknown>): PermissionAnswer {
	let answer: PermissionAnswer | undefined;
	events.emit(PERMISSIONS_CHECK_EVENT, { schemaVersion: 1, sessionId, toolName, input, respond(value: unknown) {
		const v = value as PermissionAnswer;
		if (v?.kind === "allow" || ((v?.kind === "ask" || v?.kind === "block") && typeof v.reason === "string")) answer = v;
	} });
	return answer ?? { kind: "block", reason: "The existing permissions extension is unavailable for this session; child calls fail closed." };
}
export function childPolicyReason(answer: PermissionAnswer): string | undefined {
	if (answer.kind === "allow") return;
	return answer.kind === "ask"
		? `Approval required; this child cannot ask or approve. Pause/report the blocker so main can perform the action through its normal gate. ${answer.reason}`
		: answer.reason;
}
/** Exact adapter provenance, not arbitrary tools/extensions that happen to use a familiar name. */
export function supportedWebSource(info: { sourceInfo?: { path?: string } } | undefined): boolean {
	const path = info?.sourceInfo?.path;
	if (!path || !isAbsolute(path)) return false;
	let dir: string;
	try { dir = dirname(realpathSync(path)); } catch { return false; }
	while (true) {
		try { const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")); return pkg.name === "pi-web-access" && pkg.version === "0.35.0"; }
		catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false; }
		const parent = dirname(dir); if (parent === dir) return false; dir = parent;
	}
}
/** Child adapters are data-only; interactive/browser-auth/local-file routes stay in main. */
export function webArguments(tool: string, input: Record<string, unknown>): Record<string, unknown> {
	if (tool === "web_search") {
		if (input.workflow !== undefined && input.workflow !== "none") throw new Error("Child search supports workflow:none only; summaries/curator workflows stay in main.");
		return { ...input, workflow: "none" };
	}
	if (tool === "fetch_content") {
		if (input.auth !== undefined && input.auth !== false) throw new Error("Browser-auth retrieval stays in main; no child auth profile or UI forwarding.");
		const urls = [...(input.url === undefined ? [] : [input.url]), ...(Array.isArray(input.urls) ? input.urls : [])];
		for (const value of urls) {
			let url: URL;
			try { if (typeof value !== "string") throw new Error(); url = new URL(value); } catch { throw new Error("Child fetch requires HTTP(S) URLs; local files/media stay in main."); }
			if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Child fetch requires non-credentialed HTTP(S) URLs; local/authenticated retrieval stays in main.");
		}
	}
	return input;
}
/** No shell classification: shell and unknown external effects reserve main's writer slot conservatively. */
export function mainMayWrite(tool: string): boolean {
	return ![...READ_TOOLS, ...WEB_TOOLS, ...CONTROLS, "web_enable", "ask_user_question", "learn_quiz", "learn_status"].includes(tool);
}
