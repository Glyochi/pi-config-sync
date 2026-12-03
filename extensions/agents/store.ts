import { DELTA, REGISTRY, type Thread } from "./types.ts";

/** Pi session metadata, not a second database. Deltas contain only changed fields. */
export class RegistryWriter {
	private previous = new Map<string, string>();
	private initialized = false;
	private rootId: string;
	private append: (type: string, data: unknown) => void;
	constructor(rootId: string, append: (type: string, data: unknown) => void) { this.rootId = rootId; this.append = append; }
	write(threads: Thread[]): void {
		const next = new Map(threads.map(t => [t.path, JSON.stringify(t)]));
		if (!this.initialized || [...this.previous.keys()].some(key => !next.has(key))) {
			this.append(REGISTRY, { version: 1, rootId: this.rootId, threads });
		} else {
			const changes: any[] = [];
			for (const t of threads) {
				if (this.previous.get(t.path) === next.get(t.path)) continue;
				const old = JSON.parse(this.previous.get(t.path) ?? "{}");
				const patch = Object.fromEntries(Object.entries(t).filter(([key, v]) => JSON.stringify(old[key]) !== JSON.stringify(v)));
				changes.push({ path: t.path, patch });
			}
			if (!changes.length) return;
			this.append(DELTA, { version: 1, rootId: this.rootId, changes });
		}
		this.initialized = true;
		this.previous = next;
	}
}
export function restoreRegistry(branch: any[], rootId: string): Thread[] {
	let records = new Map<string, Thread>();
	for (const entry of branch) {
		if (entry.type !== "custom" || ![REGISTRY, DELTA].includes(entry.customType)) continue;
		const data = entry.data;
		// Forked roots inherit history but never another root's execution registry.
		if (data?.rootId !== rootId) continue;
		if (data.version !== 1) throw new Error("Unsupported agents registry version");
		if (entry.customType === REGISTRY) {
			if (!Array.isArray(data.threads)) throw new Error("Invalid agents registry snapshot");
			records = new Map(data.threads.map((t: Thread) => [t.path, structuredClone(t)]));
		} else {
			if (!Array.isArray(data.changes)) throw new Error("Invalid agents registry delta");
			for (const { path, patch } of data.changes) records.set(path, { ...records.get(path), ...structuredClone(patch) } as Thread);
		}
	}
	return [...records.values()];
}

/** Strip parent system/loadout state, thinking, controls and orphaned tool pairs. */
export function inheritMessages(messages: any[]): any[] {
	const results = new Set(messages.filter(m => m.role === "toolResult" && !m.toolName?.startsWith("agent_")).map(m => m.toolCallId));
	const calls = new Set<string>();
	const out: any[] = [];
	for (const original of messages) {
		const m = structuredClone(original);
		if (m.role === "system" || (m.role === "custom" && /^(agents:|pi-subagent|learn)/.test(m.customType ?? ""))) continue;
		if (m.role === "assistant") {
			m.content = m.content.filter((c: any) => c.type === "text" || (c.type === "toolCall" && !c.name.startsWith("agent_") && results.has(c.id)));
			for (const c of m.content) { delete c.thoughtSignature; delete c.textSignature; if (c.type === "toolCall") calls.add(c.id); }
			if (!m.content.length) continue;
		}
		if (m.role === "toolResult" && !calls.has(m.toolCallId)) continue;
		if (["compactionSummary", "branchSummary", "bashExecution", "custom"].includes(m.role)) {
			if (m.excludeFromContext) continue;
			out.push({ role: "user", content: `[Inherited ${m.role}]\n${typeof m.content === "string" ? m.content : m.summary ?? m.output ?? JSON.stringify(m.content)}`, timestamp: m.timestamp ?? Date.now() });
		} else if (["user", "assistant", "toolResult"].includes(m.role)) out.push(m);
	}
	return out;
}
