import { readFileSync } from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	isShellTool,
	normalizeConfig,
	parseJsonc,
	permissionCompletions,
	permissionsUsage,
	resolveDeterministic,
	stripSurroundingQuotes,
	type PermissionsConfig,
} from "./lib.ts";

import { isPermissionChildCall, isPermissionQuery, PERMISSIONS_CHECK_EVENT, PERMISSIONS_CHILD_CALL_EVENT } from "../shared/contracts.ts";

type LoadedPolicy = { config: PermissionsConfig; status: "loaded" | "missing" | "invalid" };

/** One deterministic gate. Historical modes and removed bypass keys have no effect. */
export default function permissions(pi: ExtensionAPI): void {
	let policy: LoadedPolicy | undefined;
	const configPath = () => process.env.PI_PERMISSIONS_CONFIG_PATH ?? join(getAgentDir(), "permissions.jsonc");
	function notify(ctx: ExtensionContext, text: string, level: "info" | "warning" | "error" = "info"): void {
		if (ctx.hasUI) ctx.ui.notify(text, level);
	}
	function load(ctx: ExtensionContext): LoadedPolicy {
		try {
			policy = { config: normalizeConfig(parseJsonc(readFileSync(configPath(), "utf8"))), status: "loaded" };
		} catch (error) {
			const status = (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "invalid";
			policy = { config: normalizeConfig(null), status };
			notify(ctx, `permissions: config ${status}; using built-in deterministic rules`, "warning");
		}
		return policy;
	}
	function evaluate(toolName: string, input: Record<string, unknown>, current: PermissionsConfig) {
		const candidate = input.path ?? input.file_path ?? input.target;
		return resolveDeterministic({
			toolName,
			policy: current,
			...(isShellTool(toolName) && typeof input.command === "string" ? { command: input.command } : {}),
			...(typeof candidate === "string" && candidate.trim() ? { targetPath: candidate } : {}),
		});
	}

	const childCalls = new AsyncLocalStorage<boolean>();
	let unsubscribeQuery: (() => void) | undefined;
	let unsubscribeChild: (() => void) | undefined;
	pi.on("session_start", (_event, ctx) => {
		load(ctx);
		const sessionId = ctx.sessionManager.getSessionId();
		unsubscribeQuery?.(); unsubscribeChild?.();
		unsubscribeQuery = pi.events.on(PERMISSIONS_CHECK_EVENT, (payload: unknown) => {
			if (!isPermissionQuery(payload) || payload.sessionId !== sessionId || !policy) return;
			payload.respond(evaluate(payload.toolName, payload.input, policy.config));
		});
		unsubscribeChild = pi.events.on(PERMISSIONS_CHILD_CALL_EVENT, (payload: unknown) => {
			if (!isPermissionChildCall(payload) || payload.sessionId !== sessionId || !policy) return;
			payload.respond(childCalls.run(true, () => Promise.resolve().then(payload.execute)));
		});
	});
	pi.on("session_shutdown", () => { unsubscribeQuery?.(); unsubscribeChild?.(); unsubscribeQuery = undefined; unsubscribeChild = undefined; policy = undefined; });
	pi.on("tool_call", async (event, ctx) => {
		const decision = evaluate(event.toolName, event.input as Record<string, unknown>, (policy ?? load(ctx)).config);
		if (decision.kind === "allow") return;
		if (decision.kind === "block") return { block: true, reason: decision.reason };
		if (childCalls.getStore()) return { block: true, reason: `${decision.reason} Child actions cannot open approval UI; hand the action back to main.` };
		if (!ctx.hasUI) return { block: true, reason: `${decision.reason} No interactive UI is available to approve it.` };
		try {
			if (await ctx.ui.confirm("permissions", decision.reason)) return;
		} catch {
			// Cancelled/failed dialogs never approve a call.
		}
		return { block: true, reason: `Rejected by the user: ${decision.reason}` };
	});

	pi.registerCommand("permissions", {
		description: "Inspect, reload, or dry-run the deterministic permission policy",
		getArgumentCompletions: permissionCompletions,
		handler: async (args, ctx) => {
			const [command = "status", ...rest] = args.trim().split(/\s+/).filter(Boolean);
			if (command === "reload") {
				const current = load(ctx);
				notify(ctx, `permissions: reloaded; config=${current.status}`);
				return;
			}
			const current = policy ?? load(ctx);
			if (command === "status") {
				notify(ctx, `permissions: active · deterministic rules · config=${current.status}\n${configPath()}`);
				return;
			}
			if (command === "check" && rest.length >= 2) {
				const [toolName, ...valueParts] = rest;
				const value = stripSurroundingQuotes(valueParts.join(" "));
				const decision = evaluate(toolName, isShellTool(toolName) ? { command: value } : { path: value }, current.config);
				notify(ctx, `permissions: ${toolName} -> ${decision.kind}${decision.kind === "allow" ? "" : ` — ${decision.reason}`}`);
				return;
			}
			notify(ctx, permissionsUsage(), "warning");
		},
	});
}
