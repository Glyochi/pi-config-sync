import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { hostname } from "node:os";
const exec = promisify(execFile);
async function git(cwd: string, ...args: string[]): Promise<string> {
	const { stdout } = await exec("git", ["-c", "core.fsmonitor=false", "--no-optional-locks", ...args], { cwd, encoding: "utf8", maxBuffer: 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" } });
	return stdout.trim();
}
export interface Workspace { cwd: string; base: string; branch: string; commonDir: string; }
export async function validateWorkspace(mainCwd: string, target: string, base: string, resume = false): Promise<Workspace> {
	if (!isAbsolute(target) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base)) throw new Error("A writer needs an absolute prepared worktree path and explicit full base commit SHA");
	const cwd = realpathSync(target), main = realpathSync(await git(mainCwd, "rev-parse", "--show-toplevel"));
	const top = realpathSync(await git(cwd, "rev-parse", "--show-toplevel"));
	if (cwd !== top || cwd === main) throw new Error("Writer cwd must be a separate worktree root, not main or a subdirectory");
	const commonDir = realpathSync(await git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"));
	if (commonDir !== realpathSync(await git(main, "rev-parse", "--path-format=absolute", "--git-common-dir"))) throw new Error("Writer worktree must belong to the main repository");
	const listing = await git(main, "worktree", "list", "--porcelain", "-z");
	if (!listing.split("\0").includes(`worktree ${cwd}`)) throw new Error("Unregistered writer worktree");
	const branch = await git(cwd, "symbolic-ref", "--quiet", "HEAD");
	if (!branch.startsWith("refs/heads/")) throw new Error("Writer needs an explicitly prepared local branch");
	if (!resume) {
		if (await git(main, "status", "--porcelain", "--untracked-files=normal")) throw new Error("Main checkout is dirty: prepare an explicit clean checkpoint; no automatic stash or snapshot is performed");
		if (await git(cwd, "status", "--porcelain", "--untracked-files=all")) throw new Error("Prepared writer worktree must start clean");
		if ((await git(main, "rev-parse", "HEAD")) !== base || (await git(cwd, "rev-parse", "HEAD")) !== base) throw new Error("Prepared worktree and main HEAD must match the explicit base SHA; no silent stale-base launch");
	} else {
		await git(cwd, "merge-base", "--is-ancestor", base, "HEAD");
	}
	return { cwd, base, branch, commonDir };
}
export function within(root: string, path: string): boolean {
	const rel = relative(root, path);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
/** Resolve existing ancestors so write/edit cannot escape via a symlinked directory. Bash is not a sandbox. */
export function safeWritePath(cwd: string, target: string): boolean {
	let candidate = resolve(cwd, target), suffix: string[] = [];
	while (true) {
		try { return within(realpathSync(cwd), resolve(realpathSync(candidate), ...suffix)); }
		catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
			const parent = dirname(candidate); if (parent === candidate) return false;
			suffix.unshift(relative(parent, candidate)); candidate = parent;
		}
	}
}
const leaseDir = (agentDir: string, key: string) => join(agentDir, "state", "agents", "leases", createHash("sha256").update(key).digest("hex"));
/** Only called after an explicit user acknowledgment, never by a model tool. */
export function clearAcknowledgedLease(agentDir: string, key: string): void {
	const dir = leaseDir(agentDir, key);
	let owner: any;
	try { owner = JSON.parse(readFileSync(join(dir, "owner.json"), "utf8")); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
	if (owner.host !== hostname()) throw new Error("Cannot acknowledge a foreign-host lease");
	if (owner.pid !== process.pid) {
		try { process.kill(owner.pid, 0); throw new Error("Another live process owns this worktree"); }
		catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
	}
	rmSync(dir, { recursive: true });
}
/** A local, fail-closed ownership guard, not a worker service or stale-owner takeover protocol. */
export function acquireLease(agentDir: string, key: string): () => void {
	const dir = leaseDir(agentDir, key);
	mkdirSync(dirname(dir), { recursive: true });
	try { mkdirSync(dir, { mode: 0o700 }); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		let owner: any;
		try { owner = JSON.parse(readFileSync(join(dir, "owner.json"), "utf8")); } catch { throw new Error(`Uncertain agent lease; inspect explicitly: ${dir}`); }
		if (owner.host !== hostname() || !Number.isInteger(owner.pid) || owner.pid <= 0) throw new Error(`Foreign/invalid agent lease; inspect: ${dir}`);
		try { process.kill(owner.pid, 0); } catch (e) {
			if ((e as NodeJS.ErrnoException).code === "ESRCH") {
				if (key.startsWith("worktree:")) throw new Error(`Interrupted writer lease: inspect external processes and explicitly acknowledge-stop before reuse: ${dir}`);
				rmSync(dir, { recursive: true }); return acquireLease(agentDir, key);
			}
		}
		throw new Error(`Agent tree/worktree is already owned by process ${owner.pid}; no live takeover`);
	}
	const token = randomUUID();
	try { writeFileSync(join(dir, "owner.json"), JSON.stringify({ pid: process.pid, host: hostname(), token }), { mode: 0o600, flag: "wx" }); }
	catch (error) { rmSync(dir, { recursive: true, force: true }); throw error; }
	return () => {
		try { if (JSON.parse(readFileSync(join(dir, "owner.json"), "utf8")).token === token) rmSync(dir, { recursive: true }); } catch { /* uncertain ownership is kept */ }
	};
}
