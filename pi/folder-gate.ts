/** folder-gate: restricted folders, provider session locks, and confirmed commands. */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export type FolderGateConfig = {
	allowedProviders: string[];
	restrictedPaths: string[];
	confirmCommands: string[];
	/** Regex rules for commands whose flags vary, e.g. recursive rm. */
	confirmPatterns: { label: string; regex: string }[];
	blockWindowsInterop: boolean;
};

const HOME = homedir();
const BWRAP = ["/usr/bin/bwrap", "/bin/bwrap"].find((p) => existsSync(p));
const WSL_INTEROP = "/run/WSL";
const PATH_TOOLS = new Set(["read", "write", "edit", "ls", "grep", "find"]);
const RECURSIVE_TOOLS = new Set(["grep", "find"]);

const expand = (p: string) => resolve(p.replace(/^~(?=\/|$)/, HOME));
export const canonical = (p: string) => {
	// Resolve symlinks of the longest existing prefix, so a link into a restricted folder is caught.
	let head = p;
	const tail: string[] = [];
	while (!existsSync(head) && dirname(head) !== head) {
		tail.unshift(head.slice(dirname(head).length + 1));
		head = dirname(head);
	}
	try { return join(realpathSync(head), ...tail); } catch { return p; }
};
const inside = (path: string, root: string) => path === root || path.startsWith(root + sep);
const quote = (s: string) => `'${s.replace(/'/g, `'"'"'`)}'`;

export function resolveFolderGateConfigPath(): string | undefined {
	if (process.env.FOLDER_GATE_CONFIG) return process.env.FOLDER_GATE_CONFIG;
	const agentDir = process.env.PI_CODING_AGENT_DIR || join(HOME, ".pi", "agent");
	const privateDir = process.env.AGENT_CONFIG_PRIVATE || join(HOME, ".config", "agent-config");
	const candidates = [
		join(agentDir, "folder-gate.json"),
		join(privateDir, "folder-gate.json"),
		join(dirname(fileURLToPath(import.meta.url)), "folder-gate.json"),
	];
	return candidates.find((p) => existsSync(p));
}

export function loadConfig(): { file?: string; config: FolderGateConfig } {
	const file = resolveFolderGateConfigPath();
	if (!file || !existsSync(file)) {
		return {
			config: {
				allowedProviders: [],
				restrictedPaths: [],
				confirmCommands: [],
				confirmPatterns: [],
				blockWindowsInterop: false,
			},
		};
	}
	const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<FolderGateConfig>;
	return {
		file,
		config: {
			allowedProviders: raw.allowedProviders ?? [],
			restrictedPaths: raw.restrictedPaths ?? [],
			confirmCommands: raw.confirmCommands ?? [],
			confirmPatterns: raw.confirmPatterns ?? [],
			blockWindowsInterop: raw.blockWindowsInterop ?? false,
		},
	};
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function confirmPattern(entry: string): RegExp {
	const [program, ...sub] = entry.trim().split(/\s+/);
	// Global options between program and subcommand, e.g. git -C dir -c k=v --no-pager commit
	const globals = String.raw`(?:\s+(?:-[A-Za-z]\s+\S+|--?[\w-]+(?:=\S+)?))*`;
	const tail = sub.length ? `${globals}\\s+${sub.map(escapeRegex).join("\\s+")}\\b` : "\\b";
	return new RegExp(String.raw`(?:^|[\s;&|(\x60$]|\b)${escapeRegex(program)}${tail}`);
}

export default function (pi: ExtensionAPI) {
	const { file: configFile, config } = loadConfig();
	const allowed = new Set(config.allowedProviders.map((p) => p.toLowerCase()));
	const confirm = [
		...config.confirmCommands.map((c) => ({ label: c, pattern: confirmPattern(c) })),
		...config.confirmPatterns.map((p) => ({ label: p.label, pattern: new RegExp(p.regex) })),
	];
	let restricted: string[] = [];
	let aliases = new Map<string, string>();
	const refresh = () => {
		aliases = new Map(config.restrictedPaths.map(expand).map((path) => [path, canonical(path)]));
		restricted = [...new Set(aliases.values())];
	};
	refresh();

	const granted = (ctx: ExtensionContext) => allowed.has((ctx.model?.provider ?? "").toLowerCase());
	const hit = (path: string) => restricted.find((root) => inside(path, root));
	const above = (path: string) => restricted.find((root) => inside(root, path) && root !== path);
	const toolPath = (input: Record<string, unknown>, cwd: string) => {
		const raw = typeof input.path === "string" ? input.path : typeof input.file_path === "string" ? input.file_path : ".";
		return canonical(isAbsolute(raw) || raw.startsWith("~") ? expand(raw) : resolve(cwd, raw.replace(/^@/, "")));
	};
	const pathForms = (root: string, cwd: string) => [
		root,
		...[...aliases].filter(([, path]) => path === root).map(([alias]) => alias),
		...(inside(root, HOME) ? ["~" + root.slice(HOME.length), "$HOME" + root.slice(HOME.length)] : []),
		...(inside(root, cwd) && root !== cwd ? [root.slice(cwd.length + 1), "./" + root.slice(cwd.length + 1)] : []),
	];
	/** A shell command names a restricted folder by path (absolute, ~, $HOME or relative to cwd), not by a bare word. */
	const bashReaches = (command: string, cwd: string) => {
		const here = canonical(cwd);
		return hit(here) ?? restricted.find((root) =>
			pathForms(root, here).some((form) =>
				new RegExp(String.raw`(?<![\w/.$~-])${escapeRegex(form)}(?=/|$|[^\w./-]|\.(?:\s|$))`).test(command)));
	};

	// ---- session lock -------------------------------------------------------------------------
	const LOCK = "folder-gate-lock";
	/** Why a session is locked: the folder and what touched it, so a lock can always be explained. */
	type Lock = { root: string; reason: string };
	let lockedBy: Lock | undefined;
	const short = (text: string) => (text.length > 120 ? `${text.slice(0, 117)}...` : text);
	const lock = (root: string, reason: string, ctx: ExtensionContext) => {
		if (lockedBy) return;
		lockedBy = { root, reason: short(reason.replaceAll(HOME, "~")) };
		pi.appendEntry(LOCK, lockedBy);
		ctx.ui?.setStatus?.("folder-gate-lock", `locked to ${config.allowedProviders.join("/")}`);
	};
	const locked = (ctx: ExtensionContext) => Boolean(lockedBy) && !granted(ctx);
	const lockMessage = (provider?: string) =>
		`This session contains content from ${lockedBy?.root.replace(HOME, "~")} (${lockedBy?.reason}), so it may only use ${config.allowedProviders.join(" or ")}` +
		`${provider ? `, not ${provider}` : ""}. Switch back with /model, or start a new session with /new.`;

	const status = (ctx: ExtensionContext) => {
		const here = hit(canonical(ctx.cwd));
		if (!here) return ctx.ui?.setStatus?.("folder-gate", undefined);
		ctx.ui?.setStatus?.("folder-gate", granted(ctx) ? "restricted folder: provider allowed" : "restricted folder: provider NOT allowed");
		if (!granted(ctx)) {
			ctx.ui?.notify?.(`${ctx.cwd} is restricted. Tools are blocked for ${ctx.model?.provider ?? "this provider"}. Switch to: ${config.allowedProviders.join(", ")}.`, "warning");
		}
	};
	pi.on("session_start", async (_e, ctx) => {
		refresh();
		lockedBy = undefined;
		ctx.ui?.setStatus?.("folder-gate-lock", undefined);
		for (const entry of ctx.sessionManager?.getEntries?.() ?? []) {
			const e = entry as { type?: string; customType?: string; data?: Partial<Lock> };
			if (e.type === "custom" && e.customType === LOCK && e.data?.root && restricted.includes(canonical(e.data.root))) {
				lockedBy = { root: canonical(e.data.root), reason: e.data.reason ?? "reason not recorded (older lock)" };
				break;
			}
		}
		if (lockedBy) ctx.ui?.setStatus?.("folder-gate-lock", `locked to ${config.allowedProviders.join("/")}`);
		const here = hit(canonical(ctx.cwd));
		if (here) lock(here, "Pi started inside it", ctx);
		status(ctx);
	});
	pi.on("model_select", async (event, ctx) => {
		status(ctx);
		if (!locked(ctx)) return;
		const previous = (event as { previousModel?: { provider?: string } }).previousModel;
		ctx.ui?.notify?.(lockMessage(ctx.model?.provider), "warning");
		if (previous && allowed.has((previous.provider ?? "").toLowerCase())) await pi.setModel(previous as never);
	});
	pi.on("input", async (_event, ctx) => {
		if (!locked(ctx)) return { action: "continue" as const };
		ctx.ui?.notify?.(lockMessage(ctx.model?.provider), "error");
		return { action: "handled" as const };
	});
	pi.on("user_bash", async (event, ctx) => {
		const e = event as { command: string; cwd?: string; excludeFromContext?: boolean };
		if (e.excludeFromContext) return undefined;
		const root = bashReaches(e.command, e.cwd ?? ctx.cwd);
		if (root) lock(root, `your ! command: ${e.command}`, ctx);
		return undefined;
	});
	// Last line of defense: whatever path a request takes, a locked session never reaches another provider.
	pi.on("context", async (_event, ctx) => {
		if (!locked(ctx)) return undefined;
		return { messages: [{ role: "user", content: `[folder-gate] ${lockMessage(ctx.model?.provider)} Reply only with that sentence.`, timestamp: Date.now() }] } as never;
	});
	pi.on("session_before_compact", async (_e, ctx) => (locked(ctx) ? { cancel: true } : undefined));
	pi.on("session_before_tree", async (_e, ctx) => (locked(ctx) ? { cancel: true } : undefined));
	pi.on("cache_warming_decision", async (_e, ctx) => (locked(ctx) ? { action: "stop" as const } : undefined));

	pi.on("tool_call", async (event, ctx) => {
		const input = (event.input ?? {}) as Record<string, unknown>;
		const ok = granted(ctx);

		// A child can return restricted text from outside its starting directory.
		if (event.toolName === "subagent" && ok && restricted.length) {
			lock(restricted[0], "delegated a review with access to restricted folders", ctx);
		}

		if (PATH_TOOLS.has(event.toolName)) {
			const path = toolPath(input, ctx.cwd);
			const root = hit(path) ?? (RECURSIVE_TOOLS.has(event.toolName) ? above(path) : undefined);
			if (root && !ok) return { block: true, reason: `folder-gate: ${root} is restricted to ${config.allowedProviders.join(", ")}. Ask the user to switch provider.` };
			if (root) lock(root, `${event.toolName} ${path}`, ctx);
		}

		if (event.toolName !== "bash" || typeof input.command !== "string") return undefined;
		const command = input.command;
		if (ok) {
			const root = bashReaches(command, ctx.cwd);
			if (root) lock(root, `bash: ${command}`, ctx);
		}

		for (const rule of confirm) {
			if (!rule.pattern.test(command)) continue;
			if (!ctx.hasUI) return { block: true, reason: `folder-gate: "${rule.label}" needs user confirmation, and there is no UI.` };
			const yes = await ctx.ui.confirm(`Allow ${rule.label}?`, command);
			if (!yes) return { block: true, reason: `folder-gate: the user declined "${rule.label}".` };
		}

		const masks = ok ? [] : restricted;
		if (masks.length && hit(canonical(ctx.cwd))) {
			return { block: true, reason: `folder-gate: the working folder is restricted to ${config.allowedProviders.join(", ")}.` };
		}
		if (masks.some((root) => !existsSync(root) || !statSync(root).isDirectory())) {
			return { block: true, reason: "folder-gate: cannot mask a missing or non-directory restriction." };
		}
		const interop = config.blockWindowsInterop && existsSync(WSL_INTEROP);
		if (!BWRAP || (!masks.length && !interop)) {
			if (masks.length && !BWRAP) return { block: true, reason: "folder-gate: bwrap is not installed, so restricted folders cannot be masked for bash." };
			return undefined;
		}
		input.command = [
			`${BWRAP} --die-with-parent --bind / / --dev-bind /dev /dev --proc /proc`,
			...masks.map((m) => `--tmpfs ${quote(m)}`),
			...(interop ? [`--tmpfs ${WSL_INTEROP} --unsetenv WSL_INTEROP`] : []),
			`--chdir ${quote(ctx.cwd)} -- /bin/bash --noprofile --norc -c ${quote(command)}`,
		].join(" ");
		return undefined;
	});

	pi.registerCommand("folder-gate", {
		description: "Show restricted folders and whether the current provider may use them",
		handler: async (_args, ctx) => {
			refresh();
			ctx.ui.notify([
				`Config: ${configFile ? configFile.replace(HOME, "~") : "none (inactive — add ~/.pi/agent/folder-gate.json)"}`,
				`Provider: ${ctx.model?.provider ?? "none"} (${granted(ctx) ? "ALLOWED" : "not allowed"} in restricted folders)`,
				`Session: ${lockedBy ? `LOCKED to ${config.allowedProviders.join(", ")} (saw ${lockedBy.root.replace(HOME, "~")}: ${lockedBy.reason})` : "not locked"}`,
				`Allowed providers: ${config.allowedProviders.join(", ") || "none"}`,
				`Restricted folders (${restricted.length}):`,
				...restricted.map((r) => `  ${r.replace(HOME, "~")}`),
				`Ask before: ${confirm.map((c) => c.label).join(", ") || "nothing"}`,
				`Bash: ${BWRAP ? "bwrap masking" : "bwrap not installed"}; Windows interop ${config.blockWindowsInterop ? "blocked (WSL)" : "allowed"}`,
			].join("\n"), "info");
		},
	});
}
