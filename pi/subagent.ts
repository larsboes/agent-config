/**
 * subagent — Minimal, folder-gate-aware subagent extension for Pi.
 *
 * Loads agent definitions from ~/.pi/agent/agents/*.md (and nearest .pi/agents/*.md).
 * Runs one task or a small parallel batch in isolated `pi --mode json -p --no-session` children.
 * Enforces folder-gate: if the parent session is locked or cwd is restricted, child agents
 * may only use allowedProviders (non-allowed frontmatter models are overridden or refused).
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { resolveFolderGateConfigPath } from "./folder-gate.ts";

export interface AgentDef {
	name: string;
	description: string;
	tools?: string[];
	model?: string;
	thinking?: string;
	systemPrompt: string;
	source: "user" | "project";
	filePath: string;
}

export interface GatePolicy {
	allowedProviders: string[];
	restrictedPaths: string[];
}

const HOME = homedir();
const MAX_CONCURRENCY = 4;
const MAX_OUTPUT_CHARS = 32_000;
const expand = (p: string) => resolve(p.replace(/^~(?=\/|$)/, HOME));
const inside = (p: string, root: string) => p === root || p.startsWith(root + sep);
const canonical = (p: string) => {
	let head = p;
	const tail: string[] = [];
	while (!existsSync(head) && dirname(head) !== head) {
		tail.unshift(head.slice(dirname(head).length + 1));
		head = dirname(head);
	}
	try { return join(realpathSync(head), ...tail); } catch { return p; }
};

function parseSimpleFrontmatter(raw: string): { frontmatter: Record<string, string | string[]>; body: string } {
	const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!m) return { frontmatter: {}, body: raw };
	const frontmatter: Record<string, string | string[]> = {};
	for (const line of m[1].split(/\r?\n/)) {
		const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
		if (!kv) continue;
		const key = kv[1];
		const val = kv[2].trim();
		if (val.startsWith("[") && val.endsWith("]")) {
			frontmatter[key] = val.slice(1, -1).split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
		} else {
			frontmatter[key] = val.replace(/^["']|["']$/g, "");
		}
	}
	return { frontmatter, body: m[2] };
}

function parseToolList(value: unknown): string[] | undefined {
	const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
	const tools = raw.filter((t): t is string => typeof t === "string").map((t) => t.trim()).filter(Boolean);
	return tools.length > 0 ? tools : undefined;
}

function loadAgentsFromDir(dir: string, source: "user" | "project"): AgentDef[] {
	if (!existsSync(dir)) return [];
	const agents: AgentDef[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (!entry.name.endsWith(".md") || (!entry.isFile() && !entry.isSymbolicLink())) continue;
		const filePath = join(dir, entry.name);
		try {
			const { frontmatter, body } = parseSimpleFrontmatter(readFileSync(filePath, "utf8"));
			if (typeof frontmatter.name !== "string" || typeof frontmatter.description !== "string") continue;
			agents.push({
				name: frontmatter.name.trim(),
				description: frontmatter.description.trim(),
				tools: parseToolList(frontmatter.tools),
				model: typeof frontmatter.model === "string" ? frontmatter.model.trim() : undefined,
				thinking: typeof frontmatter.thinking === "string" ? frontmatter.thinking.trim() : undefined,
				systemPrompt: body.trim(),
				source,
				filePath,
			});
		} catch {
			// Skip malformed agent file without breaking other agents.
		}
	}
	return agents;
}

function findProjectAgentsDir(cwd: string): string | null {
	let cur = resolve(cwd);
	while (true) {
		const candidate = join(cur, ".pi", "agents");
		try {
			if (statSync(candidate).isDirectory()) return candidate;
		} catch {}
		const parent = dirname(cur);
		if (parent === cur) return null;
		cur = parent;
	}
}

export function discoverAgents(cwd: string, userDir = join(process.env.PI_CODING_AGENT_DIR ?? join(HOME, ".pi", "agent"), "agents")): AgentDef[] {
	const map = new Map<string, AgentDef>();
	for (const a of loadAgentsFromDir(userDir, "user")) map.set(a.name.toLowerCase(), a);
	const projectDir = findProjectAgentsDir(cwd);
	if (projectDir) {
		for (const a of loadAgentsFromDir(projectDir, "project")) map.set(a.name.toLowerCase(), a);
	}
	return [...map.values()];
}

export function loadGatePolicy(): GatePolicy {
	const file = resolveFolderGateConfigPath();
	if (!file || !existsSync(file)) return { allowedProviders: [], restrictedPaths: [] };
	try {
		const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<GatePolicy>;
		return {
			allowedProviders: (raw.allowedProviders ?? []).map((p) => p.toLowerCase()),
			restrictedPaths: (raw.restrictedPaths ?? []).map(expand).filter((p) => existsSync(p)).map(canonical),
		};
	} catch {
		return { allowedProviders: [], restrictedPaths: [] };
	}
}

export function hasSessionLock(ctx: ExtensionContext): boolean {
	try {
		const entries = (ctx.sessionManager as unknown as { getEntries?: () => Array<{ type?: string; customType?: string }> })?.getEntries?.() ?? [];
		return entries.some((e) => e?.type === "custom" && e?.customType === "folder-gate-lock");
	} catch {
		return false;
	}
}

export function resolveChildModel(opts: {
	agentModel?: string;
	parentProvider?: string;
	parentModelId?: string;
	sessionLocked: boolean;
	targetCwd: string;
	policy: GatePolicy;
}): { model?: string; overridden?: string; error?: string } {
	const allowed = new Set(opts.policy.allowedProviders.map((p) => p.toLowerCase()));
	const cwdCanonical = canonical(opts.targetCwd);
	const cwdRestricted = opts.policy.restrictedPaths.some((root) => inside(cwdCanonical, root));
	const restricted = opts.sessionLocked || cwdRestricted;
	const parentFull = opts.parentProvider && opts.parentModelId ? `${opts.parentProvider}/${opts.parentModelId}` : undefined;

	if (!restricted) {
		return { model: opts.agentModel || parentFull };
	}

	const parentAllowed = Boolean(opts.parentProvider && allowed.has(opts.parentProvider.toLowerCase()));
	if (opts.agentModel) {
		const slash = opts.agentModel.indexOf("/");
		const agentProv = slash > 0 ? opts.agentModel.slice(0, slash).toLowerCase() : "";
		if (agentProv && allowed.has(agentProv)) {
			return { model: opts.agentModel };
		}
		if (parentAllowed && parentFull) {
			return {
				model: parentFull,
				overridden: `Overrode agent model "${opts.agentModel}" -> "${parentFull}" (restricted/locked session).`,
			};
		}
	}
	if (parentAllowed && parentFull) {
		return { model: parentFull };
	}
	return {
		error: `Blocked subagent: restricted/locked session requires an allowed provider (${opts.policy.allowedProviders.join(" or ")}), but current provider is "${opts.parentProvider ?? "none"}".`,
	};
}

function getPiInvocation(args: string[]): { command: string; args: string[] } {
	const script = process.argv[1];
	const isBunVirtual = script !== undefined && (script.startsWith("/$bunfs/root/") || /^[A-Za-z]:[\\/]~BUN[\\/]root[\\/]/.test(script));
	if (script && !isBunVirtual && existsSync(script)) {
		return { command: process.execPath, args: [script, ...args] };
	}
	if (!/^(node|bun)(\.exe)?$/i.test(basename(process.execPath))) {
		return { command: process.execPath, args };
	}
	return { command: "pi", args };
}

function runChild(agent: AgentDef, task: string, cwd: string, model: string | undefined, depth: number, signal?: AbortSignal): Promise<{ ok: boolean; output: string }> {
	return new Promise((resolveRun) => {
		const tmpDir = mkdtempSync(join(tmpdir(), "pi-subagent-"));
		const args = ["--mode", "json", "-p", "--no-session"];
		if (model) args.push("--model", model);
		if (agent.tools?.length) args.push("--tools", agent.tools.join(","));
		if (agent.thinking) args.push("--thinking", agent.thinking);
		if (agent.systemPrompt) {
			const promptFile = join(tmpDir, "system.md");
			writeFileSync(promptFile, agent.systemPrompt, { mode: 0o600 });
			args.push("--append-system-prompt", promptFile);
		}
		args.push(`Task: ${task}`);

		const inv = getPiInvocation(args);
		const proc = spawn(inv.command, inv.args, {
			cwd,
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, PI_SUBAGENT_DEPTH: String(depth + 1) },
		});

		let buf = "";
		let lastAssistantText = "";
		let stderr = "";
		const processLine = (line: string) => {
			if (!line.trim()) return;
			try {
				const ev = JSON.parse(line) as { type?: string; message?: { role?: string; content?: Array<{ type?: string; text?: string }> } };
				if (ev.type === "message_end" && ev.message?.role === "assistant") {
					const parts = Array.isArray(ev.message.content) ? ev.message.content : [];
					const text = parts.filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text!).join("\n").trim();
					if (text) lastAssistantText = text;
				}
			} catch {}
		};

		proc.stdout.on("data", (chunk: Buffer) => {
			buf += chunk.toString("utf8");
			let nl: number;
			while ((nl = buf.indexOf("\n")) !== -1) {
				processLine(buf.slice(0, nl));
				buf = buf.slice(nl + 1);
			}
		});
		proc.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });

		const onAbort = () => { proc.kill("SIGTERM"); };
		signal?.addEventListener("abort", onAbort, { once: true });

		proc.on("close", (code) => {
			signal?.removeEventListener("abort", onAbort);
			if (buf.trim()) processLine(buf);
			rmSync(tmpDir, { recursive: true, force: true });
			const out = lastAssistantText || stderr.trim() || "(no output)";
			const clipped = out.length > MAX_OUTPUT_CHARS ? `${out.slice(0, MAX_OUTPUT_CHARS)}\n\n[truncated]` : out;
			resolveRun({ ok: code === 0, output: clipped });
		});
		proc.on("error", (err) => {
			signal?.removeEventListener("abort", onAbort);
			rmSync(tmpDir, { recursive: true, force: true });
			resolveRun({ ok: false, output: `Failed to spawn pi: ${err.message}` });
		});
	});
}

async function runPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	const results = new Array<R>(items.length);
	let i = 0;
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (i < items.length) {
				const idx = i++;
				results[idx] = await fn(items[idx]);
			}
		}),
	);
	return results;
}

type TaskItem = { agent: string; task: string; cwd?: string };
type SubagentParams = { agent?: string; task?: string; cwd?: string; tasks?: TaskItem[] };

const SUBAGENT_PARAMETERS = {
	type: "object",
	properties: {
		agent: { type: "string", description: "Agent name (single-task mode)" },
		task: { type: "string", description: "Task prompt (single-task mode)" },
		cwd: { type: "string", description: "Optional working directory" },
		tasks: {
			type: "array",
			description: "Parallel batch of subagent tasks (max 4 concurrent)",
			items: {
				type: "object",
				properties: {
					agent: { type: "string", description: "Agent name from ~/.pi/agent/agents/ or .pi/agents/" },
					task: { type: "string", description: "Task prompt for the subagent" },
					cwd: { type: "string", description: "Optional working directory (relative or absolute)" },
				},
				required: ["agent", "task"],
			},
		},
	},
} as never;

export default function (pi: ExtensionAPI) {
	pi.registerCommand("agents", {
		description: "List available subagents",
		handler: async (_args, ctx) => {
			const agents = discoverAgents(ctx.cwd);
			if (!agents.length) {
				ctx.ui.notify("No subagents found in ~/.pi/agent/agents/ or .pi/agents/.", "info");
				return;
			}
			const lines = agents.map((a) => `• ${a.name} (${a.source}) — ${a.description}${a.tools ? ` [${a.tools.join(", ")}]` : ""}`);
			ctx.ui.notify(lines.join("\n"), "info");
		},
	});

	pi.registerTool({
		name: "subagent",
		label: "Subagent",
		description:
			"Delegate one task (agent + task) or parallel tasks (tasks[]) to isolated read-only/focused Pi subagents defined in ~/.pi/agent/agents/*.md. Inherits folder-gate provider locks.",
		parameters: SUBAGENT_PARAMETERS,
		async execute(_toolCallId, rawParams, signal, _onUpdate, ctx) {
			const params = (rawParams ?? {}) as SubagentParams;
			const depth = Number(process.env.PI_SUBAGENT_DEPTH ?? "0");
			if (depth >= 1) {
				return {
					content: [{ type: "text", text: "Blocked: nested subagents are disabled (max depth 1)." }],
					details: {},
					isError: true,
				};
			}

			const items: TaskItem[] = params.tasks?.length
				? params.tasks
				: params.agent && params.task
					? [{ agent: params.agent, task: params.task, cwd: params.cwd }]
					: [];

			if (!items.length) {
				return {
					content: [{ type: "text", text: "Provide either (agent + task) or tasks[]." }],
					details: {},
					isError: true,
				};
			}

			const policy = loadGatePolicy();
			const sessionLocked = hasSessionLock(ctx);

			const runs = await runPool(items, MAX_CONCURRENCY, async (item) => {
				const targetCwd = item.cwd ? resolve(ctx.cwd, item.cwd) : ctx.cwd;
				const agents = discoverAgents(targetCwd);
				const def = agents.find((a) => a.name.toLowerCase() === item.agent.toLowerCase());
				if (!def) {
					const names = agents.map((a) => a.name).join(", ") || "none";
					return { agent: item.agent, ok: false, output: `Unknown agent "${item.agent}". Available: ${names}` };
				}

				const resolved = resolveChildModel({
					agentModel: def.model,
					parentProvider: ctx.model?.provider,
					parentModelId: ctx.model?.id,
					sessionLocked,
					targetCwd,
					policy,
				});
				if (resolved.error) {
					return { agent: def.name, ok: false, output: resolved.error };
				}

				const res = await runChild(def, item.task, targetCwd, resolved.model, depth, signal);
				const prefix = resolved.overridden ? `[${resolved.overridden}]\n\n` : "";
				return { agent: def.name, ok: res.ok, output: prefix + res.output };
			});

			const text =
				runs.length === 1
					? runs[0].output
					: runs.map((r, i) => `### [${i + 1}] ${r.agent} (${r.ok ? "ok" : "failed"})\n\n${r.output}`).join("\n\n---\n\n");

			return {
				content: [{ type: "text", text }],
				details: {},
				isError: runs.every((r) => !r.ok),
			};
		},
	});
}
