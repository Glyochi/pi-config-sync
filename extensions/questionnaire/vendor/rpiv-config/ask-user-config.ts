// Minimal local adapter for the two @juicesharp/rpiv-config@2.12.0 exports
// used by this fork. The upstream package is MIT-licensed (see LICENSE).
// Keeping this dependency-free lets the config-local extension load without a
// separate node_modules tree while preserving its XDG/legacy config semantics.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export interface GuidanceFields {
	promptSnippet?: string;
	promptGuidelines?: string[];
	description?: string;
}

function expandTilde(value: string): string {
	if (value === "~") return homedir();
	if (value.startsWith("~/")) return join(homedir(), value.slice(2));
	return value;
}

function resolveConfigDir(): string {
	const xdg = process.env.XDG_CONFIG_HOME?.trim();
	if (!xdg) return join(homedir(), ".config");
	const expanded = expandTilde(xdg);
	return isAbsolute(expanded) ? expanded : join(homedir(), ".config");
}

function loadJsonConfig<T>(path: string): T {
	if (!existsSync(path)) return {} as T;
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
		if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {} as T;
		return parsed as T;
	} catch (error) {
		console.warn(`rpiv-config: invalid JSON at ${path}, using default ({}) — ${(error as Error).message}`);
		return {} as T;
	}
}

/** Match rpiv-config's XDG-first, legacy-fallback reader for this package. */
export function loadJsonConfigWithLegacyFallback<T>(name: string, file = "config.json"): T {
	const xdgPath = join(resolveConfigDir(), name, file);
	if (existsSync(xdgPath)) return loadJsonConfig<T>(xdgPath);
	return loadJsonConfig<T>(join(homedir(), ".config", name, file));
}

/** Retain only valid, non-empty guidance fields, matching rpiv-config. */
export function validateGuidanceFields(fields: unknown): GuidanceFields {
	if (!fields || typeof fields !== "object") return {};
	const value = fields as Record<string, unknown>;
	const result: GuidanceFields = {};
	if (typeof value.promptSnippet === "string" && value.promptSnippet.length > 0) {
		result.promptSnippet = value.promptSnippet;
	}
	if (
		Array.isArray(value.promptGuidelines) &&
		value.promptGuidelines.length > 0 &&
		value.promptGuidelines.every((item) => typeof item === "string" && item.length > 0)
	) {
		result.promptGuidelines = value.promptGuidelines;
	}
	if (typeof value.description === "string" && value.description.length > 0) {
		result.description = value.description;
	}
	return result;
}
