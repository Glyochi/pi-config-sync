/** Deterministic permission policy. No models, modes, bypasses, logging, or session state. */
export type RuleState = "allow" | "ask" | "deny";
export interface PermissionsConfig {
    hardBlock: { patterns: string[]; exemptions: string[] };
    fileTools: { credential: RuleState };
    catastrophe: { paths: string[]; commands: string[]; forms: string[] };
    bash: Record<string, RuleState>;
}
/** Paths whose contents must never reach a command, regardless of the model's opinion. */
export const DEFAULT_HARD_BLOCK_PATTERNS: string[] = [
	"auth.json",
	".pi/agent/auth",
	".git-credentials",
	".netrc",
	".npmrc",
	// Directory patterns carry no trailing slash so `find ~/.ssh -name ...` matches.
	".ssh",
	".aws",
	".config/gh",
	".docker/config.json",
	".env",
	"token",
	"secret",
	"credential",
];

export const DEFAULT_HARD_BLOCK_EXEMPTIONS: string[] = [".env.example", ".env.sample", ".env.template"];

/**
 * Directories whose modification is treated as unrecoverable. `catastrophe.paths`
 * and `catastrophe.commands` are listed separately and combined at match time, so
 * adding one entry covers it against every entry of the other list.
 */
export const DEFAULT_CATASTROPHE_PATHS: string[] = [
	"/",
	"/usr",
	"/bin",
	"/sbin",
	"/lib",
	"/lib64",
	"/etc",
	"/var",
	"/boot",
	"/opt",
	"/root",
	"/sys",
	"/proc",
	"/dev",
	"~",
	"$HOME",
];

/** Command words that modify whatever path they are handed. */
export const DEFAULT_CATASTROPHE_COMMANDS: string[] = [
	"rm",
	"rmdir",
	"unlink",
	"shred",
	"truncate",
	"mv",
	"cp",
	"chmod",
	"chown",
	"chgrp",
	"chattr",
	"ln",
	"install",
	"tee",
	"dd",
	"mkfs",
	"wipefs",
	"mount",
	"umount",
	"blkdiscard",
];

/**
 * Multi-token forms that are destructive wherever they appear, so the command
 * word alone is not enough to see them.
 */
export const DEFAULT_CATASTROPHE_FORMS: string[] = ["sed -i", "-delete", "-exec", "--delete", "of="];

export const DEFAULT_BASH_RULES: Record<string, RuleState> = {
	"*": "allow",

	"git push*": "ask",
	"* git push*": "ask",
	"gh *": "ask",
	"* gh *": "ask",
	"aws *": "ask",
	"* aws *": "ask",
	"gcloud *": "ask",
	"* gcloud *": "ask",
	"az *": "ask",
	"* az *": "ask",
	"kubectl *": "ask",
	"* kubectl *": "ask",
	"terraform *": "ask",
	"* terraform *": "ask",
	"docker push*": "ask",
	"* docker push*": "ask",
	"npm publish*": "ask",
	"* npm publish*": "ask",
	"ssh *": "ask",
	"* ssh *": "ask",
	"scp *": "ask",
	"* scp *": "ask",
	"rsync *": "ask",
	"* rsync *": "ask",
	"*curl*-d *": "ask",
	"*curl*--data*": "ask",
	"*curl*-T *": "ask",
	"*curl*--upload-file*": "ask",
	"*wget*--post-data*": "ask",
	"*wget*--post-file*": "ask",
	"sudo *": "ask",
	"* sudo *": "ask",
	// Piping a remote script into a shell requires explicit approval.
	"*| sh*": "ask",
	"*|sh*": "ask",
	"*| bash*": "ask",
	"*|bash*": "ask",
};


export const DEFAULT_CONFIG: PermissionsConfig = {
    hardBlock: { patterns: DEFAULT_HARD_BLOCK_PATTERNS, exemptions: DEFAULT_HARD_BLOCK_EXEMPTIONS },
    fileTools: { credential: "ask" },
    catastrophe: { paths: DEFAULT_CATASTROPHE_PATHS, commands: DEFAULT_CATASTROPHE_COMMANDS, forms: DEFAULT_CATASTROPHE_FORMS },
    bash: DEFAULT_BASH_RULES,
};
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asStringArray(value: unknown, fallback: string[]): string[] {
    return Array.isArray(value) && value.every((item) => typeof item === "string") ? [...value] : [...fallback];
}
function asRuleState(value: unknown, fallback: RuleState): RuleState {
    return value === "allow" || value === "ask" || value === "deny" ? value : fallback;
}
function asRuleMap(value: unknown, fallback: Record<string, RuleState>): Record<string, RuleState> {
    if (!isRecord(value)) return { ...fallback };
    const rules: Record<string, RuleState> = {};
    for (const [glob, state] of Object.entries(value)) {
        if (state === "allow" || state === "ask" || state === "deny") rules[glob] = state;
    }
    return Object.keys(rules).length ? rules : { ...fallback };
}
export function normalizeConfig(raw: unknown): PermissionsConfig {
    const value = isRecord(raw) ? raw : {};
    const hardBlock = isRecord(value.hardBlock) ? value.hardBlock : {};
    const fileTools = isRecord(value.fileTools) ? value.fileTools : {};
    const catastrophe = isRecord(value.catastrophe) ? value.catastrophe : {};
    return {
        hardBlock: {
            patterns: asStringArray(hardBlock.patterns, DEFAULT_HARD_BLOCK_PATTERNS),
            exemptions: asStringArray(hardBlock.exemptions, DEFAULT_HARD_BLOCK_EXEMPTIONS),
        },
        fileTools: { credential: asRuleState(fileTools.credential, "ask") },
        catastrophe: {
            paths: asStringArray(catastrophe.paths, DEFAULT_CATASTROPHE_PATHS),
            commands: asStringArray(catastrophe.commands, DEFAULT_CATASTROPHE_COMMANDS),
            forms: asStringArray(catastrophe.forms, DEFAULT_CATASTROPHE_FORMS),
        },
        bash: asRuleMap(value.bash, DEFAULT_BASH_RULES),
    };
}
/**
 * Remove `//` and block comments without touching comment-looking text inside strings.
 */
export function stripJsonComments(input: string): string {
	let out = "";
	let inString = false;
	let index = 0;
	while (index < input.length) {
		const char = input[index];
		if (inString) {
			if (char === "\\") {
				out += char + (input[index + 1] ?? "");
				index += 2;
				continue;
			}
			out += char;
			if (char === '"') inString = false;
			index += 1;
			continue;
		}
		if (char === '"') {
			inString = true;
			out += char;
			index += 1;
			continue;
		}
		if (char === "/" && input[index + 1] === "/") {
			while (index < input.length && input[index] !== "\n") index += 1;
			continue;
		}
		if (char === "/" && input[index + 1] === "*") {
			index += 2;
			while (index < input.length && !(input[index] === "*" && input[index + 1] === "/")) index += 1;
			index += 2;
			continue;
		}
		out += char;
		index += 1;
	}
	return out;
}

/**
 * Remove commas that only precede a closing brace or bracket, outside of strings.
 */
export function stripTrailingCommas(input: string): string {
	let out = "";
	let inString = false;
	for (let index = 0; index < input.length; index += 1) {
		const char = input[index];
		if (inString) {
			if (char === "\\") {
				out += char + (input[index + 1] ?? "");
				index += 1;
				continue;
			}
			out += char;
			if (char === '"') inString = false;
			continue;
		}
		if (char === '"') {
			inString = true;
			out += char;
			continue;
		}
		if (char === ",") {
			let lookahead = index + 1;
			while (lookahead < input.length && /\s/.test(input[lookahead] as string)) lookahead += 1;
			const next = input[lookahead];
			if (next === "}" || next === "]") continue;
		}
		out += char;
	}
	return out;
}

/** Parse a JSONC document. Throws on malformed JSON. */
export function parseJsonc(input: string): unknown {
	const withoutBom = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
	return JSON.parse(stripTrailingCommas(stripJsonComments(withoutBom)));
}

/** Cap text to `max` characters, marking the truncation. */
export function capText(text: string, max: number): string {
	if (typeof text !== "string") return "";
	if (max <= 0) return "";
	if (text.length <= max) return text;
	const marker = "…[truncated]";
	if (max <= marker.length) return text.slice(0, max);
	return text.slice(0, max - marker.length) + marker;
}

/**
 * Return the hard-block pattern the command matched, or null.
 * Matching is case-insensitive substring matching over the whole command string,
 * so a pattern inside a chain or an argument still matches. An exemption wins.
 */
export function matchHardBlock(command: string, patterns: string[], exemptions: string[]): string | null {
	const haystack = command.toLowerCase();
	for (const exemption of exemptions) {
		if (exemption && haystack.includes(exemption.toLowerCase())) return null;
	}
	for (const pattern of patterns) {
		if (pattern && haystack.includes(pattern.toLowerCase())) return pattern;
	}
	return null;
}

/** Reason text returned to the model when the deterministic gate blocks a command. */
export function hardBlockReason(pattern: string): string {
	return (
		`Blocked by the permissions credential gate: this references "${pattern}". ` +
		"Credential and secret paths are blocked deterministically and cannot be approved. " +
		"If a non-secret file is needed, use a path that does not match the gate."
	);
}

export interface CatastropheMatch {
	command: string;
	path: string;
}

const SEGMENT_SEPARATOR = /;|&&|\|\||\||&|\n/;

/** Wrappers that run another command, so the real command word comes later. */
const COMMAND_WRAPPERS = new Set([
	"sudo",
	"env",
	"nohup",
	"nice",
	"ionice",
	"time",
	"timeout",
	"xargs",
	"command",
	"exec",
	"setsid",
	"stdbuf",
]);

/** Redirection sinks that are not destructive targets. */
const SAFE_REDIRECT_TARGETS = new Set(["/dev/null", "/dev/stdout", "/dev/stderr"]);

function bareName(token: string): string {
	return token.split("/").pop() ?? token;
}

function looksLikeAssignment(token: string): boolean {
	return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
}

function looksLikeFlagOrAssignment(token: string): boolean {
	// A duration argument (`timeout 5 chmod …`) is skipped too: a command word is
	// never a bare number.
	return token.startsWith("-") || looksLikeAssignment(token) || /^\d+[smhd]?$/.test(token);
}

/**
 * The command word of one segment, skipping leading wrappers and their own flags.
 * A wrapper given a value-taking flag (`sudo -u root chmod …`) hides the real
 * command; that is a documented limitation.
 */
export function commandWordOf(segment: string): string | undefined {
	const tokens = segment.trim().split(/\s+/).filter((token) => token !== "");
	let index = 0;
	while (index < tokens.length) {
		const token = tokens[index] as string;
		// A leading `VAR=value` is an assignment prefix, not the command: shell semantics
		// put the real command word after it.
		if (COMMAND_WRAPPERS.has(bareName(token)) || looksLikeAssignment(token)) {
			index += 1;
			while (index < tokens.length && looksLikeFlagOrAssignment(tokens[index] as string)) index += 1;
			continue;
		}
		return bareName(token);
	}
	return undefined;
}

function cleanToken(token: string): string {
	return token
		.replace(/^[A-Za-z_][A-Za-z0-9_]*=/, "")
		.replace(/^["']+/, "")
		.replace(/["']+$/, "")
		.replace(/[;,)]+$/, "");
}

function pathTokenMatches(token: string, path: string): boolean {
	const normalized = path.replace(/\/+$/, "");
	if (normalized === "") return token === "/";
	return token === normalized || token.startsWith(`${normalized}/`);
}

/** The first catastrophic path a piece of text references as a path token. */
function referencedPath(text: string, paths: string[]): string | undefined {
	for (const raw of text.split(/\s+/)) {
		const token = cleanToken(raw);
		if (token === "") continue;
		for (const path of paths) {
			if (pathTokenMatches(token, path)) return path;
		}
	}
	return undefined;
}

function redirectionTargets(command: string): string[] {
	const targets: string[] = [];
	const pattern = /(?:>>?|&>)\s*([^\s;|&]+)/g;
	let match = pattern.exec(command);
	while (match !== null) {
		const target = match[1];
		if (target !== undefined) targets.push(cleanToken(target));
		match = pattern.exec(command);
	}
	return targets;
}

/**
 * Whether a command modifies a catastrophic directory.
 *
 * `paths` and `commands` are listed separately and combined here, so one new
 * entry covers every combination with the other list. The command word is matched
 * at command position rather than anywhere in the string, so prose like
 * `git commit -m "fix rm handling in /etc"` is not blocked, and redirection targets
 * are parsed rather than substring-matched, so `cat /etc/hosts > /tmp/x` stays
 * allowed while `echo x > /etc/hosts` does not.
 */
export function matchCatastrophe(
	command: string,
	catastrophe: { paths: string[]; commands: string[]; forms: string[] },
): CatastropheMatch | undefined {
	if (typeof command !== "string" || command.trim() === "") return undefined;
	const { paths, commands, forms } = catastrophe;

	for (const target of redirectionTargets(command)) {
		if (SAFE_REDIRECT_TARGETS.has(target)) continue;
		const path = referencedPath(target, paths);
		if (path !== undefined) return { command: ">", path };
	}

	for (const segment of command.split(SEGMENT_SEPARATOR)) {
		const trimmed = segment.trim();
		if (trimmed === "") continue;
		const path = referencedPath(trimmed, paths);
		if (path === undefined) continue;
		const word = commandWordOf(trimmed);
		if (word !== undefined) {
			const hit = commands.find((entry) => entry !== "" && (word === entry || word.startsWith(`${entry}.`)));
			if (hit !== undefined) return { command: word, path };
		}
		const form = forms.find((entry) => entry !== "" && trimmed.includes(entry));
		if (form !== undefined) return { command: form, path };
	}
	return undefined;
}

/** Reason text returned to the model when the catastrophe gate blocks a command. */
export function catastropheReason(match: CatastropheMatch): string {
	return (
		`Blocked by the permissions catastrophe gate: '${match.command}' targets '${match.path}'. ` +
		"Modifying that directory is never approved, even deliberately. " +
		"Use a non-critical target or revise the policy explicitly in permissions.jsonc."
	);
}

/**
 * Strip one pair of surrounding quotes from a `/permissions check` argument.
 *
 * A command with spaces has to be quoted on the command line, and pi passes the
 * argument text through unchanged, so `check bash "rm -rf /srv/data"` would otherwise
 * reach the engine with a command word of `"rm` and be misread as harmless.
 */
export function stripSurroundingQuotes(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length >= 2) {
		const first = trimmed[0];
		const last = trimmed[trimmed.length - 1];
		if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
			return trimmed.slice(1, -1).trim();
		}
	}
	return trimmed;
}

/** Whole-string glob: `*` becomes `.*`, `?` becomes `.`, a trailing ` *` optional. */
export function matchesGlob(glob: string, value: string): boolean {
	let escaped = glob
		.replaceAll("\\", "/")
		.replace(/[.+^${}()|[\]\\]/g, "\\$&")
		.replace(/\*/g, ".*")
		.replace(/\?/g, ".");
	if (escaped.endsWith(" .*")) escaped = `${escaped.slice(0, -3)}( .*)?`;
	return new RegExp(`^${escaped}$`).test(value);
}

/** Last-match-wins over an ordered rule map. */
export function ruleVerdict(rules: Record<string, RuleState>, value: string): RuleState {
	let verdict: RuleState = "allow";
	for (const [glob, state] of Object.entries(rules)) {
		if (matchesGlob(glob, value)) verdict = state;
	}
	return verdict;
}


export type Decision = { kind: "allow" } | { kind: "block" | "ask"; reason: string };
export interface DeterministicInput {
    toolName: string;
    policy: PermissionsConfig;
    command?: string;
    targetPath?: string;
}
export function isShellTool(name: string): boolean { return name === "bash" || name === "powershell"; }
/** Preserve the former Build policy with the classifier and bypasses disabled. */
export function resolveDeterministic(input: DeterministicInput): Decision {
    const { policy } = input;
    if (input.command !== undefined) {
        const pattern = matchHardBlock(input.command, policy.hardBlock.patterns, policy.hardBlock.exemptions);
        if (pattern !== null) return { kind: "block", reason: hardBlockReason(pattern) };
        const match = matchCatastrophe(input.command, policy.catastrophe);
        if (match) return { kind: "block", reason: catastropheReason(match) };
    }
    if (input.targetPath !== undefined) {
        const pattern = matchHardBlock(input.targetPath, policy.hardBlock.patterns, policy.hardBlock.exemptions);
        if (pattern !== null && policy.fileTools.credential !== "allow") {
            const reason = `permissions: '${pattern}' is a credential path, and reading or writing it needs approval.`;
            return { kind: policy.fileTools.credential === "deny" ? "block" : "ask", reason };
        }
    }
    if (input.command !== undefined && isShellTool(input.toolName)) {
        const verdict = ruleVerdict(policy.bash, input.command);
        if (verdict === "deny") return { kind: "block", reason: `permissions: blocked by a bash rule. Rejecting: ${capText(input.command, 200)}` };
        if (verdict === "ask") return { kind: "ask", reason: `permissions: a bash rule requires approval for: ${capText(input.command, 200)}` };
    }
    return { kind: "allow" };
}
export const PERMISSION_COMMANDS = ["status", "reload", "check"] as const;
export function permissionCompletions(prefix: string) {
    return PERMISSION_COMMANDS.filter((name) => name.startsWith(prefix.trim())).map((name) => ({ value: name, label: name }));
}
export function permissionsUsage(): string { return "Usage: /permissions [status|reload|check <tool> <command-or-path>]"; }
