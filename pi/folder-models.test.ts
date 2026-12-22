import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "folder-models-"));
const dev = join(root, "dev");
for (const d of ["confidential/monorepo", "utils/sub", "other"]) {
	mkdirSync(join(dev, d), { recursive: true });
}
const configFile = join(root, "folder-models.json");
process.env.PI_FOLDER_MODELS_CONFIG = configFile;

const { default: folderModels } = await import("./folder-models.ts");
afterAll(() => rmSync(root, { recursive: true, force: true }));

function harness() {
	const handlers: Record<string, ((ev: any, ctx: any) => Promise<any>)[]> = {};
	const commands: Record<string, (args: string, ctx: any) => Promise<any>> = {};
	const notes: string[] = [];
	const setModelCalls: any[] = [];
	const models = new Map<string, any>([
		["internal/model-a", { provider: "internal", id: "model-a" }],
		["external/model-b", { provider: "external", id: "model-b" }],
	]);
	const state = { model: models.get("internal/model-a") };

	const pi: any = {
		on: (name: string, h: any) => (handlers[name] ??= []).push(h),
		registerCommand: (name: string, def: any) => { commands[name] = def.handler; },
		setModel: async (m: any) => { setModelCalls.push(m); state.model = m; return true; },
	};
	folderModels(pi);

	const ctx = (cwd: string, entries: any[] = []) => ({
		cwd,
		get model() { return state.model; },
		sessionManager: { getEntries: () => entries },
		modelRegistry: { find: (p: string, id: string) => models.get(`${p}/${id}`) },
		ui: { notify: (msg: string) => notes.push(msg) },
	});

	return { handlers, commands, notes, setModelCalls, state, ctx };
}

beforeEach(() => {
	writeFileSync(configFile, JSON.stringify({
		[join(dev, "confidential")]: "internal/model-a",
		[join(dev, "utils")]: "external/model-b",
	}, null, 2));
});

describe("folder-models", () => {
	test("switches model on fresh session in matching folder or subfolder", async () => {
		const h = harness();
		await h.handlers.session_start[0]({}, h.ctx(join(dev, "utils/sub")));
		expect(h.setModelCalls).toHaveLength(1);
		expect(h.state.model).toEqual({ provider: "external", id: "model-b" });
	});

	test("does not switch when already on matching model or when session has messages", async () => {
		const h = harness();
		await h.handlers.session_start[0]({}, h.ctx(join(dev, "confidential/monorepo")));
		expect(h.setModelCalls).toHaveLength(0);

		await h.handlers.session_start[0]({}, h.ctx(join(dev, "utils"), [{ type: "message" }]));
		expect(h.setModelCalls).toHaveLength(0);
	});

	test("does nothing in unmatched folders", async () => {
		const h = harness();
		await h.handlers.session_start[0]({}, h.ctx(join(dev, "other")));
		expect(h.setModelCalls).toHaveLength(0);
	});

	test("/folder-model set and remove update folder-models.json", async () => {
		const h = harness();
		await h.commands["folder-model"]("set external/model-b", h.ctx(join(dev, "other")));
		const afterSet = JSON.parse(readFileSync(configFile, "utf8"));
		expect(Object.values(afterSet)).toContain("external/model-b");
		expect(h.state.model.id).toBe("model-b");

		await h.commands["folder-model"]("remove", h.ctx(join(dev, "other")));
		const afterRm = JSON.parse(readFileSync(configFile, "utf8"));
		expect(Object.keys(afterRm)).toHaveLength(2);
	});
});
