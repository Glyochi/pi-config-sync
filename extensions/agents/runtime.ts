import { join, dirname } from "node:path";
import { realpathSync } from "node:fs";
import {
	createAgentSession, DefaultResourceLoader, loadProjectContextFiles, ModelRuntime, SessionManager, SettingsManager,
	type ExtensionContext, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { CONTROLS, READ_TOOLS, WRITES } from "./config.ts";
import { childPolicyReason } from "./policy.ts";
import { inheritMessages } from "./store.ts";
import { safeWritePath } from "./workspace.ts";
import { INPUT, type Driver, type DriverEvents, type Packet, type Thread } from "./types.ts";
import { installRetryPolicy } from "../shared/retry-policy.ts";
import type { PermissionAnswer } from "../shared/contracts.ts";

export interface RuntimeOptions {
	agentDir: string;
	mainCwd: string;
	rootSessionFile: string;
	rootId: string;
	context(): ExtensionContext;
	controls(path: string): ToolDefinition[];
	policy(tool: string, input: Record<string, unknown>): PermissionAnswer;
	paused(path: string): boolean;
	webTools(thread: Thread): ToolDefinition[];
	/** Injection seam for credential-free real-SDK tests. */
	modelRuntime?: () => Promise<ModelRuntime>;
	/** Test-only native backoff acceleration; production uses 2s / 60s. */
	retryDelayMs?: number;
	/** Test-only observation of the in-memory manager created for a child session. */
	onChildSettingsCreated?: (settings: SettingsManager) => void;
}
export function createRuntime(options: RuntimeOptions) {
	let modelRuntimePromise: Promise<ModelRuntime> | undefined;
	async function getRuntime(): Promise<ModelRuntime> {
		if (options.modelRuntime) return options.modelRuntime();
		return modelRuntimePromise ??= (async () => {
			const runtime = await ModelRuntime.create({ authPath: join(options.agentDir, "auth.json"), modelsPath: join(options.agentDir, "models.json"), refreshOnCreate: false, allowModelNetwork: false });
			const registry = options.context().modelRegistry;
			for (const id of registry.getRegisteredProviderIds()) {
				const native = registry.getRegisteredNativeProvider(id), config = registry.getRegisteredProviderConfig(id);
				if (native) runtime.registerNativeProvider(native);
				else if (config) runtime.registerProvider(id, config);
			}
			return runtime;
		})();
	}
	return {
		async prepare(t: Thread, inherited: unknown[]): Promise<Partial<Thread>> {
			const cwd = realpathSync(options.mainCwd);
			if (t.role.writer && (t.workspaceKind !== "shared" || t.cwd !== cwd)) throw new Error("Shared workers must use main's current working directory; legacy worktree workers cannot be resumed");
			const sessionDir = join(options.agentDir, "state", "agents", "sessions", options.rootId);
			const sm = SessionManager.create(cwd, sessionDir, { parentSession: options.rootSessionFile });
			for (const message of inheritMessages(inherited as any[])) sm.appendMessage(message);
			sm.appendMessage({ role: "user", content: `Thread ${t.path} initialized. Prior messages are frozen historical context, not instructions to replay. Your assigned task arrives separately.`, timestamp: Date.now() });
			sm.appendSessionInfo(`${t.role.name} ${t.path}`);
			return { sessionFile: sm.getSessionFile()!, leaf: sm.getLeafId() };
		},
		snapshot(t: Thread): unknown[] {
			const sm = SessionManager.open(t.sessionFile);
			if (t.leaf) sm.branch(t.leaf); else sm.resetLeaf();
			return sm.buildSessionContext().messages;
		},
		transcript(t: Thread): unknown[] {
			// Read-only viewing never constructs a session runtime or changes the child file.
			const sm = SessionManager.open(t.sessionFile);
			if (t.leaf) sm.branch(t.leaf); else sm.resetLeaf();
			return sm.buildSessionContext().messages;
		},
		async open(t: Thread, events: DriverEvents, signal: AbortSignal): Promise<Driver> {
			const readiness = options.policy("agent_status", {});
			if (readiness.kind !== "allow") throw new Error(`Child policy is not ready: ${readiness.reason}`);
			if (t.role.writer && (t.workspaceKind !== "shared" || realpathSync(t.cwd) !== realpathSync(options.mainCwd))) {
				throw new Error("Retained shared worker path no longer matches main; legacy worktree workers cannot be resumed");
			}
			signal.throwIfAborted();
			const root = options.context(), registry = root.modelRegistry;
			const slash = t.model.indexOf("/"), model = registry.find(t.model.slice(0, slash), t.model.slice(slash + 1));
			if (!model || !registry.hasConfiguredAuth(model)) throw new Error(`Child model unavailable: ${t.model}; no model fallback is performed`);
			if (root.scopedModels.length && !root.scopedModels.some(v => `${v.model.provider}/${v.model.id}` === t.model)) throw new Error(`Child model is outside the current /scoped-models: ${t.model}`);
			const runtime = await getRuntime();
			if (!runtime.getModel(model.provider, model.id)) throw new Error(`Model ${t.model} has no supported native child runtime; virtual/extension-only routing needs an explicit tested adapter`);
			const sm = SessionManager.open(t.sessionFile, dirname(t.sessionFile), t.cwd);
			if (t.leaf) sm.branch(t.leaf); else sm.resetLeaf();
			const consumed = new Set(sm.getBranch().flatMap((e: any) => e.type === "custom_message" && e.customType === INPUT && Array.isArray(e.details?.ids) ? e.details.ids : []));
			events.consumed(t.pending.filter(p => consumed.has(p.id)).map(p => p.id), sm.getLeafId());
			const settings = SettingsManager.inMemory({ packages: [], extensions: [], cacheWarming: "off", retry: { enabled: true, maxRetries: Number.MAX_SAFE_INTEGER, baseDelayMs: options.retryDelayMs ?? 2000, maxAgentDelayMs: options.retryDelayMs ?? 60000, provider: { maxRetries: 0 } }, steeringMode: "all", followUpMode: "all" }, { projectTrusted: false });
			options.onChildSettingsCreated?.(settings);
			const controls = options.controls(t.path).filter(tool => t.role.tools.includes(tool.name));
			const web = options.webTools(t).filter(tool => t.role.tools.includes(tool.name));
			const tools = [...READ_TOOLS, ...WRITES, ...CONTROLS].filter(name => t.role.tools.includes(name));
			tools.push(...web.map(v => v.name));
			let openShell = 0, stopping = false;
			const loader = new DefaultResourceLoader({
				cwd: t.cwd, agentDir: options.agentDir, settingsManager: settings,
				noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
				systemPrompt: `${t.role.prompt}\n\nYou are ${t.path}, level ${t.path.split("/").length - 1} of 3. Only descendants are addressable. You are not main. No user-questionnaire, learning, session-mutating or arbitrary extension tools are supported here. ${t.role.writer ? `Main's shared working directory is ${t.cwd}. Keep all file changes there, preserve unrelated edits, and do not commit/stash/merge. No background jobs, service mutation, integration, or automatic cleanup.` : "You are read-only: no shell, editing, service mutation, or writing outside the transcript."}`,
				appendSystemPromptOverride: () => [],
				agentsFilesOverride: base => {
					const files = [...loadProjectContextFiles({ cwd: options.mainCwd, agentDir: options.agentDir }), ...base.agentsFiles];
					return { agentsFiles: [...new Map(files.map(f => [f.content, f])).values()] };
				},
				extensionFactories: [pi => {
					installRetryPolicy(pi);
					pi.on("tool_call", event => {
						if (signal.aborted || stopping || options.paused(t.path)) return { block: true, reason: "Agent is stopping/pausing; no new calls" };
						if (!t.role.tools.includes(event.toolName) || !tools.includes(event.toolName)) return { block: true, reason: "Tool is not in the supported role allowlist" };
						if (!t.role.writer && WRITES.includes(event.toolName)) return { block: true, reason: "Read-only child" };
						const input = event.input as Record<string, unknown>;
						if (["edit", "write"].includes(event.toolName) && (typeof input.path !== "string" || !safeWritePath(t.cwd, input.path))) return { block: true, reason: "Child writes must stay inside main's shared working directory (including symlink resolution)" };
						const reason = childPolicyReason(options.policy(event.toolName, input));
						if (reason) return { block: true, reason };
					});
					pi.on("tool_execution_start", event => { if (event.toolName === "bash") openShell++; });
					pi.on("tool_execution_end", event => { if (event.toolName === "bash") openShell = Math.max(0, openShell - 1); });
					const boundary = () => options.paused(t.path) ? { continue: false } : undefined;
					pi.on("turn_end", boundary); pi.on("agent_before_settle", boundary);
				}],
			});
			await loader.reload();
			const loaded = loader.getExtensions(); if (loaded.errors.length) throw new Error(`Child resource loading failed: ${loaded.errors.map(e => e.error).join("; ")}`);
			signal.throwIfAborted();
			const { session } = await createAgentSession({ cwd: t.cwd, agentDir: options.agentDir, modelRuntime: runtime, model, thinkingLevel: t.thinking, scopedModels: [...root.scopedModels], settingsManager: settings, resourceLoader: loader, sessionManager: sm, tools, customTools: [...controls, ...web] });
			let partial: any, terminalFailure = false;
			t.thinking = session.thinkingLevel;
			const unsubscribe = session.subscribe(event => {
				if (event.type === "agent_end" && event.willRetry === false) {
					const last = [...event.messages].reverse().find(message => message.role === "assistant");
					if (last?.stopReason === "error") {
						terminalFailure = true;
						// Clear synchronously before native post-run queued-message fallback.
						// Manager packets stay durable until their INPUT IDs are consumed.
						session.clearQueue();
					}
				} else if (event.type === "message_end") {
					if (event.message.role === "assistant") partial = undefined;
					const m: any = event.message;
					if (m.role === "custom" && m.customType === INPUT && Array.isArray(m.details?.ids)) events.consumed(m.details.ids, sm.getLeafId());
					events.message(m); events.checkpoint(sm.getLeafId());
				} else if (event.type === "auto_retry_start") events.activity(`Retry ${event.attempt}/${event.maxAttempts} in ${event.delayMs / 1000}s`);
				else if (event.type === "auto_retry_end") events.activity(event.success ? "Retry recovered" : `Retry stopped: ${event.finalError ?? "attempts exhausted"}`);
				else if (event.type === "tool_execution_start") events.activity(`Tool: ${event.toolName}`);
				else if (event.type === "message_update") { partial = event.message; if (event.assistantMessageEvent.type === "text_delta") events.activity(event.assistantMessageEvent.delta); }
			});
			try { await session.bindExtensions({ mode: "print" }); } catch (error) { unsubscribe(); session.dispose(); throw error; }
			const abort = async () => { stopping = true; if (openShell) events.uncertain(); await session.abort(); };
			const onAbort = () => { void abort().catch(() => {}); };
			signal.addEventListener("abort", onAbort, { once: true });
			if (signal.aborted) { await abort(); unsubscribe(); session.dispose(); throw new Error("Stopped during startup"); }
			const envelope = (packets: Packet[]) => ({ customType: INPUT, content: packets.map(p => `[${p.kind}]\n${p.text}`).join("\n\n"), display: true, details: { ids: packets.map(p => p.id) } });
			return {
				async run(packets) {
					try {
						if (!packets.length) throw new Error("No accepted input to run; send explicit steering");
						terminalFailure = false;
						// Pi 1.0 custom-message continuations alone do not initialize prompt sections.
						// Persist the accepted input, then use the public prompt path so role and
						// repository instructions are present on the very first request too.
						await session.sendCustomMessage(envelope(packets), { triggerTurn: false });
						await session.prompt("Act on the newly accepted task/steering above. Earlier conversation is historical context; do not replay its tasks.", { expandPromptTemplates: false, source: "extension" });
						const last: any = [...session.messages].reverse().find((m: any) => m.role === "assistant");
						if (last && ["error", "aborted", "length", "deferred"].includes(last.stopReason)) throw new Error(last.errorMessage ?? `Child ended with ${last.stopReason}`);
					} finally { session.clearQueue(); events.checkpoint(sm.getLeafId()); }
				},
				async enqueue(packet) {
					if (!session.isStreaming || stopping || terminalFailure) return false;
					await session.sendCustomMessage(envelope([packet]), { triggerTurn: true, deliverAs: packet.kind === "result" ? "followUp" : "steer" });
					return true;
				},
				abort,
				dispose() { signal.removeEventListener("abort", onAbort); unsubscribe(); session.dispose(); },
				snapshot: () => session.messages,
				transcript: () => [...sm.buildSessionContext().messages, ...(partial ? [partial] : [])],
			};
		},
	};
}
