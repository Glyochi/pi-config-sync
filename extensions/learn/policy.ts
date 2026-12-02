import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
/** Resolve existing ancestors too, so a missing output directory cannot hide a symlink escape. */
export function canonicalPath(input: string): string {
	const target = resolve(input);
	if (existsSync(target)) return realpathSync(target);
	const parent = dirname(target);
	return parent === target ? target : join(canonicalPath(parent), basename(target));
}

export function artifactPath(input: string, cwd: string, agentDir: string): string {
	const target = canonicalPath(resolve(cwd, input));
	const config = canonicalPath(agentDir);
	const inside = relative(config, target);
	if (inside === "" || (!isAbsolute(inside) && inside !== ".." && !inside.startsWith(`..${sep}`))) {
		throw new Error("Keep lesson notes and generated images outside the synced Pi config directory.");
	}
	if (target.split(sep).some((part, i, parts) => part === "plans" && parts[i - 1] === ".pi")) {
		throw new Error("Learning tools cannot write extension-owned .pi/plans files.");
	}
	return target;
}
