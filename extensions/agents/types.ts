export type State = "queued" | "starting" | "running" | "waiting" | "paused" | "completed" | "stopped" | "failed";
export type Thinking = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export interface Role {
	name: string;
	description: string;
	prompt: string;
	writer: boolean;
	tools: string[];
	model?: string;
	thinking?: Thinking;
}
export interface Packet { id: string; text: string; kind: "task" | "steer" | "result"; }
export interface Thread {
	path: string;
	parent: string;
	id: string;
	role: Role;
	writerStarted: boolean;
	/** New writers share main's cwd. Older worktree records are quarantined. */
	workspaceKind?: "shared" | "legacy-worktree";
	/** Missing only on retained records created before context mode was persisted. */
	contextMode?: "fresh" | "fork";
	model: string;
	thinking: Thinking;
	cwd: string;
	base: string | null;
	branch: string | null;
	commonDir: string | null;
	sessionFile: string;
	leaf: string | null;
	state: State;
	task: string;
	status: string;
	output: string;
	pending: Packet[];
	outbox: { to: string; notice: Notice }[];
	run: number;
	queueOrder: number;
	createdAt: number;
	updatedAt: number;
	inputTokens: number;
	outputTokens: number;
	cost: number;
	uncertain: boolean;
}
export interface Notice { id: string; path: string; state: State; content: string; }
export interface Driver {
	run(packets: Packet[]): Promise<void>;
	enqueue(packet: Packet): Promise<boolean>;
	abort(): Promise<void>;
	dispose(): void;
	snapshot(): unknown[];
	transcript(): unknown[];
}
export interface DriverEvents {
	consumed(ids: string[], leaf: string | null): void;
	checkpoint(leaf: string | null): void;
	activity(text: string): void;
	message(message: any): void;
	uncertain(): void;
}
export interface Settings { maxActive: number; maxRetained: number; roles: Record<string, Role>; }
export const ROOT = "/root";
export const MAX_LEVELS = 3;
export const REGISTRY = "agents:registry.v1";
export const DELTA = "agents:delta.v1";
export const INPUT = "agents:input.v1";
export const NOTICE = "agents:notice.v1";
export const RESULT = "agents:result.v1";
export const active = (t: Thread) => t.state === "starting" || t.state === "running";
export const textOf = (value: any): string => typeof value === "string" ? value : Array.isArray(value) ? value.filter(v => v?.type === "text").map(v => v.text).join("\n") : "";
export function pathFor(value: string, caller = ROOT): string {
	const result = value.startsWith("/") ? value : `${caller}/${value}`;
	if (!/^\/root(?:\/[a-z0-9][a-z0-9-]{0,63})*$/.test(result)) throw new Error("Use /root/task-name paths with lowercase kebab-case components.");
	return result;
}
export const levelOf = (path: string) => path.split("/").length - 1;
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
export function canAccess(caller: string, path: string): boolean { return caller === ROOT || path.startsWith(`${caller}/`); }
/** Preserve raw native transcripts, but strip terminal controls from displayed reports. */
export function cleanText(value: string): string {
	return value.replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\p{Bidi_Control}/gu, "");
}
export const brief = (value: string, max = 4000) => value.length <= max ? value : `${value.slice(0, max)}\n[truncated; use agent_output or /agents tree]`;
