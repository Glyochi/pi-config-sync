import { createHash, randomUUID } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { hostname } from "node:os";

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
/** Move the observed owner aside atomically. A missing owner makes other
 * acquirers fail closed; a changed owner is restored with a non-overwriting hard link. */
function reclaimStaleLease(dir: string, observed: string, beforeReclaim?: () => void): void {
	const ownerPath = join(dir, "owner.json"), quarantine = `${dir}.reclaim-${randomUUID()}`;
	beforeReclaim?.();
	renameSync(ownerPath, quarantine);
	const restore = () => {
		try { linkSync(quarantine, ownerPath); } catch { /* a live owner or released directory wins */ }
		rmSync(quarantine, { force: true });
	};
	try {
		if (readFileSync(quarantine, "utf8") !== observed) throw new Error("Agent lease changed during stale recovery; retry without takeover");
		rmSync(dir, { recursive: true });
	} catch (error) { restore(); throw error; }
	rmSync(quarantine);
}
/** A local, fail-closed helper-manager lease, not a cross-machine lock or live-takeover protocol. */
export function acquireLease(agentDir: string, key: string, hooks?: { beforeReclaim?: () => void }): () => void {
	const dir = leaseDir(agentDir, key);
	mkdirSync(dirname(dir), { recursive: true });
	try { mkdirSync(dir, { mode: 0o700 }); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		let owner: any, observed: string;
		try { observed = readFileSync(join(dir, "owner.json"), "utf8"); owner = JSON.parse(observed); } catch { throw new Error(`Uncertain agent lease; inspect explicitly: ${dir}`); }
		if (owner.host !== hostname() || !Number.isInteger(owner.pid) || owner.pid <= 0) throw new Error(`Foreign/invalid agent lease; inspect: ${dir}`);
		try { process.kill(owner.pid, 0); } catch (e) {
			if ((e as NodeJS.ErrnoException).code === "ESRCH") {
				reclaimStaleLease(dir, observed, hooks?.beforeReclaim); return acquireLease(agentDir, key);
			}
		}
		throw new Error(`Agent manager is already owned by process ${owner.pid}; no live takeover`);
	}
	const token = randomUUID();
	try { writeFileSync(join(dir, "owner.json"), JSON.stringify({ pid: process.pid, host: hostname(), token }), { mode: 0o600, flag: "wx" }); }
	catch (error) { rmSync(dir, { recursive: true, force: true }); throw error; }
	return () => {
		try { if (JSON.parse(readFileSync(join(dir, "owner.json"), "utf8")).token === token) rmSync(dir, { recursive: true }); } catch { /* uncertain ownership is kept */ }
	};
}
