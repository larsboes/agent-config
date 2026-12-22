/** folder-models: per-folder default Pi model from ~/.pi/agent/folder-models.json (or private overlay). */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

type FolderModelsMap = Record<string, string>;

const HOME = homedir();

function writeConfigPath(): string {
	if (process.env.PI_FOLDER_MODELS_CONFIG) return process.env.PI_FOLDER_MODELS_CONFIG;
	const agentDir = process.env.PI_CODING_AGENT_DIR || join(HOME, ".pi", "agent");
	return join(agentDir, "folder-models.json");
}

function readConfigPath(): string {
	const primary = writeConfigPath();
	if (existsSync(primary) || process.env.PI_FOLDER_MODELS_CONFIG) return primary;
	const privateDir = process.env.AGENT_CONFIG_PRIVATE || join(HOME, ".config", "agent-config");
	const overlay = join(privateDir, "folder-models.json");
	return existsSync(overlay) ? overlay : primary;
}

function expand(p: string): string {
	const t = p.trim();
	if (t === "~") return resolve(HOME);
	if (t.startsWith("~/") || t.startsWith(`~${sep}`)) return resolve(HOME, t.slice(2));
	return resolve(t);
}

function compact(p: string): string {
	const r = resolve(p);
	const h = resolve(HOME);
	if (r === h) return "~";
	if (r.startsWith(h + sep)) return `~${r.slice(h.length).split(sep).join("/")}`;
	return r;
}

function canonical(p: string): string {
	let head = resolve(p);
	const tail: string[] = [];
	while (!existsSync(head) && dirname(head) !== head) {
		tail.unshift(head.slice(dirname(head).length + 1));
		head = dirname(head);
	}
	try {
		return join(realpathSync(head), ...tail);
	} catch {
		return resolve(p);
	}
}

function splitModel(spec: string): { provider: string; modelId: string } | null {
	const i = spec.indexOf("/");
	if (i <= 0 || i === spec.length - 1) return null;
	return { provider: spec.slice(0, i), modelId: spec.slice(i + 1) };
}

function loadMap(): FolderModelsMap {
	const file = readConfigPath();
	if (!existsSync(file)) return {};
	try {
		const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
		const out: FolderModelsMap = {};
		for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
			if (typeof k === "string" && k.trim() && typeof v === "string" && splitModel(v.trim())) {
				out[k.trim()] = v.trim();
			}
		}
		return out;
	} catch {
		return {};
	}
}

function saveMap(map: FolderModelsMap): void {
	const file = writeConfigPath();
	mkdirSync(dirname(file), { recursive: true });
	const sorted: FolderModelsMap = {};
	for (const k of Object.keys(map).sort((a, b) => a.localeCompare(b))) {
		sorted[k] = map[k];
	}
	writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`, "utf8");
}

function matchFolder(cwd: string, map: FolderModelsMap) {
	const here = canonical(expand(cwd));
	let best: { key: string; root: string; modelKey: string; provider: string; modelId: string } | null = null;
	for (const [key, modelKey] of Object.entries(map)) {
		const parsed = splitModel(modelKey);
		if (!parsed) continue;
		const root = canonical(expand(key));
		if (here !== root && !here.startsWith(root + sep)) continue;
		if (!best || root.length > best.root.length) {
			best = { key, root, modelKey, ...parsed };
		}
	}
	return best;
}

function hasCliModelOverride(argv = process.argv): boolean {
	return argv.some((a) => a === "--model" || a === "--provider" || a.startsWith("--model=") || a.startsWith("--provider="));
}

function hasExistingMessages(ctx: ExtensionContext): boolean {
	return (ctx.sessionManager?.getEntries?.() ?? []).some(
		(e: unknown) => (e as { type?: string })?.type === "message",
	);
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		if (hasCliModelOverride() || hasExistingMessages(ctx)) return;
		const match = matchFolder(ctx.cwd, loadMap());
		if (!match) return;
		if (ctx.model?.provider === match.provider && ctx.model?.id === match.modelId) return;
		const target = ctx.modelRegistry?.find?.(match.provider, match.modelId);
		if (target) await pi.setModel(target);
	});

	pi.registerCommand("folder-model", {
		description: "Show, set, or clear per-folder default models (~/.pi/agent/folder-models.json)",
		handler: async (args, ctx) => {
			const parts = (args ?? "").trim().split(/\s+/).filter(Boolean);
			const sub = parts[0]?.toLowerCase();
			const map = loadMap();

			if (sub === "set") {
				const spec =
					parts[1] ??
					(ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : "");
				const parsed = splitModel(spec);
				if (!parsed) {
					ctx.ui.notify("Usage: /folder-model set [provider/modelId]", "warning");
					return;
				}
				const targetCanon = canonical(ctx.cwd);
				for (const k of Object.keys(map)) {
					if (canonical(expand(k)) === targetCanon) delete map[k];
				}
				const key = compact(ctx.cwd);
				map[key] = spec;
				saveMap(map);
				const found = ctx.modelRegistry?.find?.(parsed.provider, parsed.modelId);
				if (found && (ctx.model?.provider !== parsed.provider || ctx.model?.id !== parsed.modelId)) {
					await pi.setModel(found);
				}
				ctx.ui.notify(`Default model for ${key} set to ${spec}.`, "info");
				return;
			}

			if (sub === "remove" || sub === "clear" || sub === "rm") {
				const targetCanon = canonical(ctx.cwd);
				let removed = false;
				for (const k of Object.keys(map)) {
					if (canonical(expand(k)) === targetCanon) {
						delete map[k];
						removed = true;
					}
				}
				if (removed) {
					saveMap(map);
					ctx.ui.notify(`Removed default model rule for ${compact(ctx.cwd)}.`, "info");
				} else {
					ctx.ui.notify(`No exact rule for ${compact(ctx.cwd)}.`, "info");
				}
				return;
			}

			const matched = matchFolder(ctx.cwd, map);
			const lines = [
				`Folder: ${compact(ctx.cwd)}`,
				`Active rule: ${matched ? `${matched.key} → ${matched.modelKey}` : "none (uses global default)"}`,
				`Config: ${compact(readConfigPath())}`,
				...Object.entries(map).map(([k, v]) => `  ${k} → ${v}`),
				"Commands: /folder-model set [provider/modelId] · /folder-model remove",
			];
			ctx.ui.notify(lines.join("\n"), "info");
		},
	});
}
