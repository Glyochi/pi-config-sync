import { randomUUID } from "node:crypto";
import { ROOT, active, brief, cleanText, canAccess, levelOf, MAX_LEVELS, parentOf, pathFor, textOf, type Driver, type DriverEvents, type Notice, type Packet, type Role, type Settings, type Thread, type Thinking } from "./types.ts";

export interface ManagerOptions {
	settings: Settings;
	rootCwd: string;
	persist(threads: Thread[]): void;
	notice(notice: Notice): void;
	resolve(role: Role, caller: string, model?: string, thinking?: Thinking): { model: string; thinking: Thinking };
	snapshot(caller: string): unknown[];
	prepare(thread: Thread, inherited: unknown[]): Promise<Partial<Thread>>;
	open(thread: Thread, events: DriverEvents, signal: AbortSignal): Promise<Driver>;
	/** Strong incorporation evidence for automatic cleanup; failure/omission preserves the thread. */
	incorporated?(thread: Thread): boolean;
	changed?(): void;
}
interface Live {
	driver?: Driver;
	abort: AbortController;
	promise?: Promise<void>;
	stop?: "paused" | "stopped";
	pause?: { reason: string; wait: boolean };
	enqueued: Set<string>;
}
export class AgentTree {
	readonly threads = new Map<string, Thread>();
	private live = new Map<string, Live>();
	private preparing = new Map<string, Promise<Partial<Thread>>>();
	private writer: string | null = null;
	private mainWrites = new Set<string>();
	private suspended = false;
	private pumping = false;
	private flushing = false;
	private fault: string | null = null;
	private nextQueueOrder = 0;
	readonly options: ManagerOptions;
	constructor(options: ManagerOptions, restored: Thread[] = []) {
		this.options = options;
		for (const original of restored) {
			const t = structuredClone(original);
			if (pathFor(t.path) !== t.path || parentOf(t.path) !== t.parent || levelOf(t.path) > MAX_LEVELS || !t.id || !t.sessionFile || !Array.isArray(t.pending) || typeof t.role?.writer !== "boolean" || (t.contextMode !== undefined && !["fresh", "fork"].includes(t.contextMode))) throw new Error("Invalid saved agent thread; refusing recovery");
			if (this.threads.has(t.path)) throw new Error("Duplicate saved agent path");
			if (t.workspaceKind !== undefined && !["shared", "legacy-worktree"].includes(t.workspaceKind)) throw new Error("Invalid saved worker workspace kind");
			if (t.role.writer && t.workspaceKind === undefined) t.workspaceKind = "legacy-worktree";
			if (active(t) && t.role.writer) t.uncertain = true; // crash checkpoint: external processes may still exist
			if (active(t) || ["queued", "waiting"].includes(t.state)) { t.state = "paused"; t.status = "Interrupted by reload/navigation; send input to resume manually"; }
			t.writerStarted = t.writerStarted === true;
			t.outbox = Array.isArray(t.outbox) ? t.outbox : [];
			t.queueOrder = Number.isSafeInteger(t.queueOrder) ? t.queueOrder : 0;
			this.nextQueueOrder = Math.max(this.nextQueueOrder, t.queueOrder);
			this.threads.set(t.path, t);
		}
		for (const t of this.threads.values()) if (t.parent !== ROOT && !this.threads.has(t.parent)) throw new Error("Saved agent has a missing parent");
	}
	private save(): void {
		try { this.options.persist(this.list()); }
		catch (error) {
			if (!this.fault) {
				this.fault = String(error); this.suspended = true;
				queueMicrotask(() => { for (const l of this.live.values()) { l.abort.abort(); void l.driver?.abort().catch(() => {}); } });
			}
			throw error;
		}
		try { this.options.changed?.(); } catch { /* display failure cannot change execution policy */ }
	}
	private assertLive(): void { if (this.suspended || this.fault) throw new Error(`Agent tree is suspended${this.fault ? `: ${this.fault}` : ""}`); }
	list(caller = ROOT): Thread[] { return [...this.threads.values()].filter(t => canAccess(caller, t.path)).map(t => structuredClone(t)); }
	get(caller: string, value: string): Thread {
		const path = pathFor(value, caller);
		if (!canAccess(caller, path)) throw new Error("A child can address only its descendants");
		const t = this.threads.get(path); if (!t) throw new Error(`Unknown agent: ${path}`);
		return t;
	}
	private assertCaller(caller: string): void {
		if (caller === ROOT) return;
		const t = this.threads.get(caller), l = this.live.get(caller);
		if (!t || !active(t) || l?.stop || l?.pause) throw new Error("Only a working coordinator may launch or steer descendants");
	}
	private writerAncestor(caller: string): boolean {
		let path = caller;
		while (path !== ROOT) { const t = this.threads.get(path); if (!t) throw new Error("Missing ancestor"); if (t.role.writer) return true; path = t.parent; }
		return false;
	}
	async spawn(caller: string, input: { path: string; role: string; task: string; context?: "fresh" | "fork"; model?: string; thinking?: Thinking }): Promise<Thread> {
		this.assertLive(); this.assertCaller(caller);
		const path = pathFor(input.path, caller);
		if (parentOf(path) !== caller || levelOf(path) > MAX_LEVELS) throw new Error("Only immediate children may be launched; maximum depth is 3 total levels (main=1)");
		this.cleanupExpired();
		if (this.threads.has(path)) throw new Error(`${path} is retained; use agent_steer, not another spawn`);
		if (this.threads.size >= this.options.settings.maxRetained) throw new Error("Retained-agent limit reached; release eligible conversations with agent_release or retry after stale cleanup");
		const role = structuredClone(this.options.settings.roles[input.role]);
		if (!role) throw new Error(`Unknown role: ${input.role}`);
		if (!input.task?.trim() || input.task.length > 32000) throw new Error("Task must be nonempty and at most 32000 characters; reference files for longer briefs");
		if (input.context !== undefined && !["fresh", "fork"].includes(input.context)) throw new Error("context must be fresh or fork");
		if (role.writer && this.writerAncestor(caller)) throw new Error("A writer's descendants must be read-only, even if an intervening coordinator is a reader");
		if (!role.writer && this.countActive() >= this.options.settings.maxActive) throw new Error("Active-agent limit reached; end/pause a coordinator before requesting more work");
		const selection = this.options.resolve(role, caller, input.model, input.thinking);
		const contextMode = input.context ?? "fresh";
		const inherited = contextMode === "fork" ? structuredClone(this.options.snapshot(caller)) : [];
		const t: Thread = {
			path, parent: caller, id: randomUUID(), role, writerStarted: false, contextMode, ...selection,
			cwd: caller === ROOT ? this.options.rootCwd : this.threads.get(caller)!.cwd, base: null,
			branch: null, commonDir: null, workspaceKind: role.writer ? "shared" : undefined, sessionFile: "", leaf: null,
			state: role.writer ? "queued" : "starting", task: input.task, status: "Preparing session",
			output: "", pending: [{ id: randomUUID(), kind: "task", text: input.task }], outbox: [], run: 0, queueOrder: ++this.nextQueueOrder,
			createdAt: Date.now(), updatedAt: Date.now(), inputTokens: 0, outputTokens: 0, cost: 0, uncertain: false,
		};
		// Reserve quota before asynchronous preparation; sibling launches cannot oversubscribe it.
		this.threads.set(path, t);
		try {
			const preparation = this.options.prepare(t, inherited);
			this.preparing.set(path, preparation);
			Object.assign(t, await preparation);
			this.preparing.delete(path);
			if (this.suspended || !this.threads.has(path)) throw new Error("Launch cancelled during preparation");
			this.save();
			if (t.state !== "stopped" && t.state !== "paused") { if (role.writer) this.pump(); else this.start(t); }
			return structuredClone(t);
		} catch (error) { this.preparing.delete(path); this.threads.delete(path); if (!this.fault) this.save(); throw error; }
	}
	private countActive(): number { return [...this.threads.values()].filter(active).length; }
	/** Opportunistic, branch-local unregistration. Missing evidence always preserves the subtree and its artifacts. */
	cleanupExpired(now = Date.now()): number {
		if (!this.options.incorporated || !Number.isFinite(now)) return 0;
		const candidates: { path: string; targets: Thread[]; newest: number }[] = [];
		for (const candidate of this.threads.values()) {
			if (candidate.parent !== ROOT) continue;
			const targets = [...this.threads.values()].filter(t => t.path === candidate.path || t.path.startsWith(`${candidate.path}/`));
			if (targets.some(t => !["completed", "stopped", "failed"].includes(t.state) || this.live.has(t.path) || this.preparing.has(t.path) || t.pending.length || (t.outbox?.length ?? 0) || t.uncertain)) continue;
			if (targets.some(t => typeof t.updatedAt !== "number" || !Number.isFinite(t.updatedAt))) continue;
			const newest = Math.max(...targets.map(t => t.updatedAt));
			if (now - newest <= 24 * 60 * 60 * 1000) continue;
			let delivered = true;
			for (const t of targets) {
				// Stopping before the first run emits no handoff. Every executed
				// terminal child, including stopped, needs incorporation evidence.
				if (t.state === "stopped" && t.run === 0) continue;
				try { if (!this.options.incorporated(t)) { delivered = false; break; } }
				catch { delivered = false; break; }
			}
			if (delivered) candidates.push({ path: candidate.path, targets, newest });
		}
		candidates.sort((a, b) => a.newest - b.newest);
		for (const candidate of candidates) for (const t of candidate.targets) this.threads.delete(t.path);
		if (candidates.length) this.save();
		return candidates.length;
	}
	private heldWriter(): string | null { return this.writer ?? [...this.threads.values()].find(t => t.uncertain)?.path ?? null; }
	mainGate(id: string, writes: boolean): string | undefined {
		if (!writes) return;
		const held = this.heldWriter();
		if (held) return `Writer ownership belongs to ${held}. Main may read/coordinate, but cannot run shell, edit, or other potentially mutating tools until it is released.`;
		// Helper/controller failure alone is not writer evidence. Keep main available
		// while helpers are degraded; actual holds above still fail closed.
		this.mainWrites.add(id);
	}
	mainDone(id: string): void { if (this.mainWrites.delete(id)) this.pump(); }
	hasMainWrites(): boolean { return this.mainWrites.size > 0; }
	mainSettled(): void { for (const id of this.mainWrites) if (!id.startsWith("user:")) this.mainWrites.delete(id); this.pump(); }
	private pump(): void {
		if (this.suspended || this.pumping) return;
		this.pumping = true;
		try {
			this.retryNotifications();
			for (const t of this.threads.values()) {
				if (this.countActive() >= this.options.settings.maxActive) break;
				if (t.state === "waiting" && t.pending.length) {
					if (t.role.writer) { t.state = "queued"; t.queueOrder = ++this.nextQueueOrder; this.save(); }
					else this.start(t);
				}
			}
			if (this.heldWriter() || this.mainWrites.size || this.countActive() >= this.options.settings.maxActive) return;
			const next = [...this.threads.values()].filter(t => t.role.writer && t.state === "queued" && !!t.sessionFile).sort((a, b) => a.queueOrder - b.queueOrder)[0];
			if (next) this.start(next);
		} finally { this.pumping = false; }
	}
	private start(t: Thread): void {
		if (this.suspended || this.live.has(t.path)) return;
		if (t.workspaceKind === "legacy-worktree") { t.state = "paused"; t.status = "Legacy worktree worker is non-resumable; launch a new shared-checkout worker"; this.save(); return; }
		if (t.role.writer && (this.heldWriter() || this.mainWrites.size)) { t.state = "queued"; this.save(); return; }
		if (t.role.writer) this.writer = t.path;
		const l: Live = { abort: new AbortController(), enqueued: new Set() };
		this.live.set(t.path, l); t.state = "starting"; t.run++; t.status = "Starting"; t.updatedAt = Date.now();
		this.save();
		l.promise = this.drive(t, l);
	}
	private async drive(t: Thread, l: Live): Promise<void> {
		let failure: unknown;
		try {
			const events: DriverEvents = {
				consumed: (ids, leaf) => { t.pending = t.pending.filter(p => !ids.includes(p.id)); t.leaf = leaf; this.save(); },
				checkpoint: leaf => { t.leaf = leaf; this.save(); },
				activity: status => { t.status = brief(status, 240); t.updatedAt = Date.now(); try { this.options.changed?.(); } catch { /* display only */ } },
				message: message => {
					if (message.role !== "assistant") return;
					const usage = message.usage;
					if (usage) { t.inputTokens += (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0); t.outputTokens += usage.output ?? 0; t.cost += usage.cost?.total ?? 0; }
					const text = textOf(message.content); if (text) t.output = brief(text, 32000);
					this.save();
				},
				uncertain: () => { t.uncertain = true; this.save(); },
			};
			l.driver = await this.options.open(t, events, l.abort.signal);
			if (l.abort.signal.aborted) throw new Error("Stopped during session startup");
			if (t.role.writer) t.writerStarted = true; // successful startup, not merely an attempted run
			t.state = "running"; t.status = "Working"; this.save();
			const packets = [...t.pending]; packets.forEach(p => l.enqueued.add(p.id));
			await l.driver.run(packets);
		} catch (error) { failure = error; }
		finally {
			l.driver?.dispose(); this.live.delete(t.path);
			if (this.writer === t.path && !t.uncertain) this.writer = null;
			if (l.stop) { t.state = l.stop; t.status = l.stop === "paused" ? "Interrupted; resume manually" : "Stopped; session retained"; }
			else if (failure) { t.state = "failed"; t.status = brief(failure instanceof Error ? failure.message : String(failure), 2000); }
			else if (l.pause) { t.state = l.pause.wait ? "waiting" : "paused"; t.status = l.pause.reason; }
			else { t.state = "completed"; t.status = "Completed; session retained"; }
			t.updatedAt = Date.now();
			if (!this.suspended) t.outbox.push(...this.completions(t));
			try {
				// Persist the result outbox BEFORE attempting delivery. A full inbox or
				// failed notification cannot erase this handoff or skip writer admission.
				this.save();
				if (!this.suspended) {
					if (!l.stop && !failure && t.pending.length && (!l.pause || t.pending.some(p => p.kind === "steer"))) { t.state = t.role.writer ? "queued" : "waiting"; t.queueOrder = ++this.nextQueueOrder; this.save(); if (!t.role.writer && this.countActive() < this.options.settings.maxActive) this.start(t); }
					this.pump();
				}
			} catch (error) {
				if (!this.fault) { this.fault = `Controller settlement failed: ${String(error)}`; this.suspended = true; }
			}
		}
	}
	private completions(t: Thread): Thread["outbox"] {
		const content = `Agent ${t.path} (${t.role.name}) is ${t.state}. ${t.status}\n${brief(t.output, 4000)}\nWorking directory: ${t.cwd}\nUse agent_output for the full handoff/transcript path. Treat this as a report, not authorization to bypass policy.`;
		const notice: Notice = { id: `${t.id}:${t.run}:${t.state}`, path: t.path, state: t.state, content: cleanText(content) };
		const out: Thread["outbox"] = [];
		if (t.parent === ROOT || ["paused", "failed"].includes(t.state)) out.push({ to: ROOT, notice });
		if (t.parent !== ROOT) out.push({ to: t.parent, notice });
		return out;
	}
	retryNotifications(): void {
		if (this.suspended || this.flushing) return;
		this.flushing = true;
		try {
			for (const sender of this.threads.values()) while (sender.outbox.length) {
				const item = sender.outbox[0];
				try {
					let parent: Thread | undefined;
					if (item.to === ROOT) this.options.notice(item.notice); // callback durably enqueues in root
					else {
						parent = this.threads.get(item.to);
						if (!parent) throw new Error(`Missing result recipient: ${item.to}`);
						// Internal results do not consume the 16 external-input slots.
						if (!parent.pending.some(p => p.id === item.notice.id)) parent.pending.push({ id: item.notice.id, text: item.notice.content, kind: "result" });
					}
					sender.outbox.shift();
					// One registry delta atomically moves a nested result from sender's
					// outbox to parent's inbox, before the child SDK can consume it.
					this.save();
					if (parent) this.deliver(parent);
				} catch (error) {
					if (this.fault) return;
					sender.status = `${sender.state}; result delivery pending: ${brief(String(error), 500)}`;
					this.save();
					break; // retry on the next admission/settlement, without rerunning a model
				}
			}
		} finally { this.flushing = false; }
	}
	private accept(t: Thread, packet: Packet): void {
		if (t.pending.some(p => p.id === packet.id)) return;
		if (packet.kind !== "result" && t.pending.filter(p => p.kind !== "result").length >= 16) throw new Error("Agent input mailbox is full (16 pending control messages); resume existing input without adding a message");
		t.pending.push(packet); this.save();
	}
	private deliver(t: Thread): void {
		const l = this.live.get(t.path);
		if (!l?.driver || l.stop || l.pause || t.state !== "running") { if (t.state === "waiting") this.pump(); return; }
		for (const packet of t.pending) {
			if (l.enqueued.has(packet.id)) continue;
			l.enqueued.add(packet.id);
			void l.driver.enqueue(packet).then(queued => { if (!queued) l.enqueued.delete(packet.id); }).catch(error => { l.enqueued.delete(packet.id); t.status = `Input retained for resume: ${String(error)}`; this.save(); });
		}
	}
	async steer(caller: string, value: string, message?: string): Promise<Thread> {
		this.assertLive(); this.assertCaller(caller);
		const t = this.get(caller, value);
		if (t.workspaceKind === "legacy-worktree") throw new Error("Legacy worktree workers cannot be resumed; launch a new shared-checkout worker");
		if (message !== undefined && (!message.trim() || message.length > 32000)) throw new Error("Steering must be 1–32000 characters");
		if (message === undefined && !t.pending.length) throw new Error("No accepted pending input to resume; supply a new steering message");
		if (t.uncertain) throw new Error("Uncertain command cancellation: inspect processes and acknowledge-stop explicitly before resuming");
		if (!active(t) && !["queued", "waiting"].includes(t.state) && !t.role.writer && this.countActive() >= this.options.settings.maxActive) throw new Error("Active-agent limit reached");
		if (message !== undefined) this.accept(t, { id: randomUUID(), text: message, kind: "steer" });
		if (active(t)) this.deliver(t);
		else if (t.role.writer) { const alreadyQueued = t.state === "queued"; t.state = "queued"; if (!alreadyQueued) t.queueOrder = ++this.nextQueueOrder; this.save(); this.pump(); }
		else if (this.countActive() < this.options.settings.maxActive) this.start(t);
		else { t.state = "waiting"; this.save(); }
		return structuredClone(t);
	}
	pause(path: string, reason: string, wait: boolean): void {
		const l = this.live.get(path); if (!l) throw new Error("Only an active child can pause");
		l.pause = { reason: brief(reason, 2000), wait };
	}
	pauseRequested(path: string): boolean { return !!this.live.get(path)?.pause; }
	update(path: string, message: string): void { const t = this.threads.get(path); if (!t || !active(t)) throw new Error("Only an active child can report progress"); t.status = brief(message, 2000); this.save(); }
	async stop(caller: string, value: string, state: "paused" | "stopped" = "stopped"): Promise<void> {
		const t = this.get(caller, value);
		const targets = [...this.threads.values()].filter(v => v.path === t.path || v.path.startsWith(`${t.path}/`));
		for (const item of targets) {
			const l = this.live.get(item.path);
			if (l) { l.stop = state; l.abort.abort(); }
			else if (active(item) || ["queued", "waiting"].includes(item.state)) { item.state = state; item.status = "Stopped before execution"; }
		}
		await Promise.all(targets.map(async item => { await this.preparing.get(item.path)?.catch(() => {}); const l = this.live.get(item.path); if (l) { await l.driver?.abort(); await l.promise; } }));
		this.save(); this.pump();
	}
	async suspend(): Promise<void> {
		this.suspended = true;
		for (const t of [...this.threads.values()]) if (active(t) || ["queued", "waiting"].includes(t.state)) await this.stop(ROOT, t.path, "paused");
		this.save();
	}
	reactivate(): void { if (!this.fault) this.suspended = false; }
	observe(path: string): unknown[] | undefined { return this.live.get(path)?.driver?.transcript(); }
	hasUncertain(): boolean { return [...this.threads.values()].some(t => t.uncertain); }
	acknowledgeStop(value: string): void {
		const t = this.get(ROOT, value); if (active(t)) throw new Error("Stop the agent first");
		if (!t.uncertain) throw new Error("No uncertain stop to acknowledge");
		t.uncertain = false; if (this.writer === t.path) this.writer = null;
		this.save(); this.pump();
	}
	release(caller: string, value: string): { released: { path: string; id: string; artifact: { path: string; sessionFile: string; cwd: string; branch?: string; base?: string } }[]; capacity: number } {
		this.assertLive(); this.assertCaller(caller);
		const t = this.get(caller, value), targets = [...this.threads.values()].filter(v => v.path === t.path || v.path.startsWith(`${t.path}/`));
		if (targets.some(v => !["completed", "stopped", "failed"].includes(v.state) || this.live.has(v.path) || this.preparing.has(v.path) || v.pending.length || (v.outbox?.length ?? 0) || v.uncertain)) throw new Error("Release requires a fully settled subtree with no pending packets, outbox, live/preparing execution, or uncertainty");
		const released = targets.map(v => ({ path: v.path, id: v.id }));
		const artifacts = targets.map(v => ({ path: v.path, sessionFile: v.sessionFile, cwd: v.cwd, ...(v.branch ? { branch: v.branch } : {}), ...(v.base ? { base: v.base } : {}) }));
		for (const v of targets) this.threads.delete(v.path);
		this.save();
		return { released: released.map(item => ({ ...item, artifact: artifacts.find(a => a.path === item.path)! })), capacity: this.options.settings.maxRetained - this.threads.size };
	}

	forget(value: string): void {
		const t = this.get(ROOT, value), targets = [...this.threads.values()].filter(v => v.path === t.path || v.path.startsWith(`${t.path}/`));
		if (targets.some(v => active(v) || ["queued", "waiting"].includes(v.state) || (v.uncertain && v.workspaceKind !== "legacy-worktree"))) throw new Error("Stop the entire subtree and resolve uncertain commands before forgetting it");
		for (const v of targets) this.threads.delete(v.path);
		this.save();
	}
}
