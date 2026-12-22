/** Run trusted read-only Pi reviewers with the parent's provider and explicit guards. */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { canonical, loadConfig } from "./folder-gate.ts";

export interface AgentDef {
	name: string;
	description: string;
	tools: string[];
	model?: string;
	thinking?: string;
	systemPrompt: string;
	source: "user" | "built-in";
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
const SAFE_TOOLS = new Set(["read", "grep", "find", "ls"]);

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

export function discoverAgents(userDir = join(process.env.PI_CODING_AGENT_DIR ?? join(HOME, ".pi", "agent"), "agents")): AgentDef[] {
	const filePath = join(import.meta.dirname, "../skills/red-team/challenge.md");
	const agents: AgentDef[] = [{
		name: "red-team", source: "built-in", filePath,
		description: "Challenge one claim against named evidence on explicit request",
		tools: [...SAFE_TOOLS],
		systemPrompt: readFileSync(filePath, "utf8").trim(),
	}];
	if (!existsSync(userDir) || !lstatSync(userDir).isDirectory()) return agents;
	for (const entry of readdirSync(userDir, { withFileTypes: true })) {
		if (!entry.name.endsWith(".md") || !entry.isFile()) continue;
		const filePath = join(userDir, entry.name);
		const { frontmatter: f, body } = parseSimpleFrontmatter(readFileSync(filePath, "utf8"));
		if (typeof f.name !== "string" || !f.name.trim() || typeof f.description !== "string") continue;
		const name = f.name.trim();
		if (agents.some((a) => a.name.toLowerCase() === name.toLowerCase())) continue;
		const tools = parseToolList(f.tools);
		if (!tools?.length || !tools.every((t) => SAFE_TOOLS.has(t))) continue;
		agents.push({
			name, description: f.description.trim(), tools, source: "user", filePath,
			model: typeof f.model === "string" ? f.model.trim() : undefined,
			thinking: typeof f.thinking === "string" ? f.thinking.trim() : undefined,
			systemPrompt: body.trim(),
		});
	}
	return agents;
}

export function loadGatePolicy(): GatePolicy {
	const { config } = loadConfig();
	return {
		allowedProviders: config.allowedProviders.map((p) => p.toLowerCase()),
		restrictedPaths: config.restrictedPaths.map(expand).map(canonical),
	};
}

export function hasSessionLock(ctx: ExtensionContext): boolean {
	return ctx.sessionManager.getEntries().some((e) => e.type === "custom" && e.customType === "folder-gate-lock");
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
	const cwdRestricted = opts.policy.restrictedPaths.some((root) => inside(cwdCanonical, canonical(root)));
	const restricted = opts.sessionLocked || cwdRestricted;
	const parentFull = opts.parentProvider && opts.parentModelId ? `${opts.parentProvider}/${opts.parentModelId}` : undefined;

	if (!parentFull || !opts.parentProvider || (restricted && !allowed.has(opts.parentProvider.toLowerCase()))) {
		return { error: "Blocked subagent: the parent provider is missing or not allowed for this session or folder." };
	}
	if (!opts.agentModel) return { model: parentFull };
	if (opts.agentModel.startsWith(opts.parentProvider + "/")) return { model: opts.agentModel };
	return { model: parentFull, overridden: `Overrode agent model "${opts.agentModel}" to keep the parent provider.` };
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

export function childArgs(agent: AgentDef, model: string): string[] {
	if (!agent.tools.length || agent.tools.some((name) => !SAFE_TOOLS.has(name))) {
		throw new Error("Subagents require explicit read-only tools.");
	}
	const args = [
		"--mode", "json", "-p", "--no-session", "--no-approve", "--no-context-files",
		"--no-skills", "--no-prompt-templates", "--no-extensions",
		"-e", join(import.meta.dirname, "command-guard.ts"), "-e", join(import.meta.dirname, "folder-gate.ts"),
		"--provider", model.split("/", 1)[0], "--model", model, "--tools", agent.tools.join(","),
	];
	if (agent.thinking) args.push("--thinking", agent.thinking);
	return args;
}

function runChild(agent: AgentDef, task: string, cwd: string, model: string, depth: number, signal?: AbortSignal): Promise<{ ok: boolean; output: string }> {
	return new Promise((resolveRun) => {
		signal?.throwIfAborted();
		const args = childArgs(agent, model);
		const tmpDir = mkdtempSync(join(tmpdir(), "pi-subagent-"));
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
					agent: { type: "string", description: "Trusted reviewer listed by /agents" },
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
			const agents = discoverAgents();
			const lines = agents.map((a) => `• ${a.name} (${a.source}) — ${a.description} [${a.tools.join(", ")}]`);
			ctx.ui.notify(lines.join("\n"), "info");
		},
	});

	pi.registerTool({
		name: "subagent",
		label: "Subagent",
		description:
			"Use red-team only for a requested independent challenge to one claim. Name the allowed evidence. Trusted user reviewers also support batches. All use read-only tools and the parent provider.",
		parameters: SUBAGENT_PARAMETERS,
		async execute(_toolCallId, rawParams, signal, _onUpdate, ctx) {
			const params = (rawParams ?? {}) as SubagentParams;
			const depth = Number(process.env.PI_SUBAGENT_DEPTH ?? "0");
			if (depth !== 0) {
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

			const agents = discoverAgents();
			const policy = loadGatePolicy();
			const sessionLocked = hasSessionLock(ctx);

			const runs = await runPool(items, MAX_CONCURRENCY, async (item) => {
				const targetCwd = item.cwd ? resolve(ctx.cwd, item.cwd) : ctx.cwd;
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
				if (!resolved.model) {
					return { agent: def.name, ok: false, output: resolved.error ?? "Missing model" };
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
