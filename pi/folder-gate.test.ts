import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "folder-gate-"));
const dev = join(root, "dev");
for (const d of ["confidential", "project/confidential", "project/src", "secret-repo/data", "open"]) mkdirSync(join(dev, d), { recursive: true });
writeFileSync(join(dev, "confidential/a.txt"), "x");
writeFileSync(join(dev, "project/confidential/b.txt"), "x");
writeFileSync(join(dev, "secret-repo/data/c.txt"), "x");
symlinkSync(join(dev, "confidential"), join(dev, "open/link"));

const example = JSON.parse(readFileSync(new URL("../example/folder-gate.json", import.meta.url), "utf8")) as {
	confirmPatterns: { label: string; regex: string }[];
};
const configFile = join(root, "folder-gate.json");
writeFileSync(configFile, JSON.stringify({
	allowedProviders: ["internal-a", "internal-b"],
	restrictedPaths: [join(dev, "confidential"), join(dev, "secret-repo")],
	confirmCommands: ["git commit", "git push"],
	confirmPatterns: example.confirmPatterns,
	blockWindowsInterop: true,
}));
process.env.FOLDER_GATE_CONFIG = configFile;
const { default: gate } = await import("./folder-gate.ts");
afterAll(() => rmSync(root, { recursive: true, force: true }));

type Handler = (event: any, ctx: any) => Promise<any>;
function harness() {
	const handlers: Record<string, Handler[]> = {};
	const entries: any[] = [];
	const notes: string[] = [];
	let confirmAnswer = false;
	let confirms = 0;
	const state = { model: { provider: "external-a", id: "m" } as any, setModelCalls: [] as any[] };
	const pi: any = {
		on: (name: string, h: Handler) => (handlers[name] ??= []).push(h),
		registerCommand() {},
		appendEntry: (customType: string, data: any) => entries.push({ type: "custom", customType, data }),
		setModel: async (m: any) => { state.setModelCalls.push(m); state.model = m; return true; },
	};
	gate(pi);
	const ctx = (cwd = join(dev, "open")) => ({
		cwd, hasUI: true, model: state.model,
		sessionManager: { getEntries: () => entries },
		ui: { confirm: async () => { confirms++; return confirmAnswer; }, notify: (m: string) => notes.push(m), setStatus() {} },
	});
	const emit = async (name: string, event: any, cwd?: string) => {
		let result: any;
		for (const h of handlers[name] ?? []) result = (await h(event, ctx(cwd))) ?? result;
		return result;
	};
	return {
		state, entries, notes, emit,
		use: (provider: string) => { state.model = { provider, id: "m" }; },
		answer: (yes: boolean) => { confirmAnswer = yes; confirms = 0; },
		get confirms() { return confirms; },
		tool: async (toolName: string, input: any, cwd?: string) => {
			const event = { toolName, input: { ...input } };
			const r = await emit("tool_call", event, cwd);
			return { blocked: Boolean(r?.block), input: event.input };
		},
	};
}

let h: ReturnType<typeof harness>;
beforeEach(async () => { h = harness(); await h.emit("session_start", {}); });

describe("missing config", () => {
	test("no-ops cleanly when config file does not exist", async () => {
		const prev = process.env.FOLDER_GATE_CONFIG;
		process.env.FOLDER_GATE_CONFIG = join(root, "does-not-exist.json");
		try {
			const inactive = harness();
			await inactive.emit("session_start", {});
			expect((await inactive.tool("read", { path: join(dev, "confidential/a.txt") })).blocked).toBe(false);
		} finally {
			process.env.FOLDER_GATE_CONFIG = prev;
		}
	});
});

describe("file tools", () => {
	const cases: [string, any, string, boolean][] = [
		["read", { path: join(dev, "confidential/a.txt") }, "external-a", true],
		["read", { path: join(dev, "project/confidential/b.txt") }, "external-b", false],
		["read", { path: join(dev, "secret-repo/data/c.txt") }, "external-c", true],
		["read", { path: "../confidential/a.txt" }, "external-a", true],
		["read", { path: join(dev, "open/link/a.txt") }, "external-a", true],
		["read", { path: join(dev, "project/src/x.ts") }, "external-a", false],
		["grep", { pattern: "x", path: dev }, "external-a", true],
		["find", { pattern: "*", path: join(dev, "project") }, "external-a", false],
		["ls", { path: dev }, "external-a", false],
		["read", { path: join(dev, "confidential/a.txt") }, "internal-a", false],
		["read", { path: join(dev, "confidential/a.txt") }, "internal-b", false],
		["grep", { pattern: "x", path: dev }, "internal-a", false],
	];
	for (const [tool, input, provider, blocked] of cases) {
		test(`${provider} ${tool} ${JSON.stringify(input).replace(dev, "<dev>")} -> ${blocked ? "blocked" : "allowed"}`, async () => {
			h.use(provider);
			expect((await h.tool(tool, input)).blocked).toBe(blocked);
		});
	}
});

describe("bash", () => {
	const run = (command: string) => execSync(command, { shell: "/bin/bash" }).toString().trim();
	const hasBwrap = ["/usr/bin/bwrap", "/bin/bwrap"].some((p) => existsSync(p));
	test("without bwrap even a harmless command must fail closed for an external provider", async () => {
		if (!hasBwrap) expect((await h.tool("bash", { command: "git status" })).blocked).toBe(true);
	});
	test("non-allowed provider: restricted folders are empty", async () => {
		if (!hasBwrap) return;
		const r = await h.tool("bash", { command: `ls -A ${dev}/confidential | wc -l; ls -A ${dev}/secret-repo | wc -l; ls -A ${dev}/project/src | wc -l` });
		expect(r.blocked).toBe(false);
		expect(run(r.input.command).split("\n")).toEqual(["0", "0", "0"]);
		const r2 = await h.tool("bash", { command: `cat ${dev}/open/link/a.txt 2>/dev/null | wc -c` });
		expect(run(r2.input.command)).toBe("0");
	});
	test("allowed provider: content visible", async () => {
		h.use("internal-a");
		const r = await h.tool("bash", { command: `ls -A ${dev}/confidential | wc -l` });
		expect(run(r.input.command)).toBe("1");
	});
	test("non-allowed provider cannot run bash inside a restricted folder", async () => {
		expect((await h.tool("bash", { command: "ls" }, join(dev, "confidential"))).blocked).toBe(true);
	});
	test("Windows interop is hidden for every provider on WSL", async () => {
		h.use("internal-a");
		const r = await h.tool("bash", { command: "true" });
		if (hasBwrap && existsSync("/run/WSL")) expect(r.input.command).toContain("--tmpfs /run/WSL");
	});
});

describe("confirm commands", () => {
	// Test confirmation separately from the external-provider masking requirement.
	beforeEach(() => { h.use("internal-a"); });
	const cases: [string, boolean][] = [
		["git commit -m x", true], ["git -C repo push origin main", true], ["cd x && git push", true],
		["git add . && git commit -am y", true], ["git status", false], ["git log --oneline", false], ["echo commit", false],
		["rm -rf build", true], ["rm -fr x", true], ["rm -r -f x", true], ["rm --recursive x", true], ["cd a && rm -Rf b", true],
		["rm file.txt", false], ["rm -f a.log", false], ["npm run format", false],
	];
	for (const [command, asks] of cases) {
		test(`${command} -> ${asks ? "asks" : "runs"}`, async () => {
			h.answer(false);
			const r = await h.tool("bash", { command });
			expect(h.confirms > 0).toBe(asks);
			expect(r.blocked).toBe(asks);
		});
	}
	test("confirmed push runs", async () => {
		h.answer(true);
		expect((await h.tool("bash", { command: "git push" })).blocked).toBe(false);
	});
});

describe("session lock", () => {
	const lockEntries = () => h.entries.filter((e) => e.customType === "folder-gate-lock").length;
	test("no lock for normal work", async () => {
		h.use("internal-a");
		await h.tool("read", { path: join(dev, "project/src/x.ts") });
		await h.tool("bash", { command: "ls" }, join(dev, "project/src"));
		expect(lockEntries()).toBe(0);
		h.use("external-a");
		expect(await h.emit("context", { messages: [{ role: "user", content: "hi" }] })).toBeUndefined();
	});
	for (const [label, act] of [
		["internal-a reads a restricted file", () => h.tool("read", { path: join(dev, "confidential/a.txt") })],
		["internal-a greps from above", () => h.tool("grep", { pattern: "x", path: dev })],
		["internal-a bash names a restricted folder", () => h.tool("bash", { command: "cat secret-repo/data/c.txt" }, dev)],
		["user ! command on a restricted folder", () => h.emit("user_bash", { command: `cat ${dev}/confidential/a.txt`, cwd: dev })],
		["user ! command names it relative to cwd", () => h.emit("user_bash", { command: "ls ./confidential", cwd: dev })],
	] as [string, () => Promise<unknown>][]) {
		test(`locks when ${label}`, async () => {
			h.use("internal-a");
			await act();
			expect(lockEntries()).toBe(1);
		});
	}
	test.each([
		"This is confidential",
		`look at ${dev}/confidential.`,
		`look at @${dev}/confidential/a.txt`,
	])("prompt does not lock: %s", async (text) => {
		expect((await h.emit("input", { text }))?.action).toBe("continue");
		expect(lockEntries()).toBe(0);
	});
	for (const [label, act] of [
		["internal-a bash runs above a restricted folder", () => h.tool("bash", { command: "grep -r foo ." }, dev)],
		["user ! command mentions the word", () => h.emit("user_bash", { command: "grep -ri confidential notes.txt", cwd: root })],
		["user ! command on a same-named folder elsewhere", () => h.emit("user_bash", { command: "ls project/confidential", cwd: dev })],
	] as [string, () => Promise<unknown>][]) {
		test(`does not lock when ${label}`, async () => {
			h.use("internal-a");
			await act();
			expect(lockEntries()).toBe(0);
		});
	}
	test("!! command (excluded from context) does not lock", async () => {
		await h.emit("user_bash", { command: `cat ${dev}/confidential/a.txt`, cwd: dev, excludeFromContext: true });
		expect(lockEntries()).toBe(0);
	});
	test("starting inside a restricted folder locks", async () => {
		const fresh = harness();
		await fresh.emit("session_start", {}, join(dev, "confidential"));
		expect(fresh.entries.length).toBe(1);
	});
	test("locked session: every path to a non-allowed provider is closed", async () => {
		h.use("internal-a");
		await h.tool("read", { path: join(dev, "confidential/a.txt") });
		h.use("external-a");
		await h.emit("model_select", { model: h.state.model, previousModel: { provider: "internal-a", id: "m" } });
		expect(h.state.setModelCalls.at(-1)?.provider).toBe("internal-a");
		h.use("external-a");
		expect((await h.emit("input", { text: "continue" }))?.action).toBe("handled");
		const ctxResult = await h.emit("context", { messages: [{ role: "user", content: "SECRET from confidential" }] });
		expect(JSON.stringify(ctxResult.messages)).not.toContain("SECRET");
		expect((await h.emit("session_before_compact", {}))?.cancel).toBe(true);
		expect((await h.emit("session_before_tree", {}))?.cancel).toBe(true);
		expect((await h.emit("cache_warming_decision", {}))?.action).toBe("stop");
		h.use("internal-b");
		expect(await h.emit("context", { messages: [{ role: "user", content: "SECRET" }] })).toBeUndefined();
		expect((await h.emit("input", { text: "continue" }))?.action).toBe("continue");
	});
	test("lock records why, and the refusal says it", async () => {
		h.use("internal-a");
		await h.tool("read", { path: join(dev, "confidential/a.txt") });
		expect(h.entries.at(-1)?.data.reason).toBe(`read ${realpathSync(join(dev, "confidential/a.txt"))}`);
		h.use("external-a");
		await h.emit("input", { text: "hi" });
		expect(h.notes.at(-1)).toContain("(read ");
	});
	test("older lock without a reason still locks and says so", async () => {
		h.entries.push({ type: "custom", customType: "folder-gate-lock", data: { root: join(dev, "confidential") } });
		await h.emit("session_start", {});
		h.use("external-a");
		expect((await h.emit("input", { text: "hi" }))?.action).toBe("handled");
		expect(h.notes.at(-1)).toContain("reason not recorded");
	});
	test("delegation locks the parent before a child can return sensitive results", async () => {
		h.use("internal-a");
		await h.tool("subagent", { agent: "red-team", task: "review" });
		expect(lockEntries()).toBe(1);
	});
	test("lock survives a session resume", async () => {
		h.use("internal-a");
		await h.tool("read", { path: join(dev, "confidential/a.txt") });
		await h.emit("session_start", {});
		h.use("external-a");
		expect((await h.emit("input", { text: "hi" }))?.action).toBe("handled");
	});
	test("lock on a folder that is no longer restricted is ignored on resume", async () => {
		h.entries.push({ type: "custom", customType: "folder-gate-lock", data: { root: join(dev, "project") } });
		await h.emit("session_start", {});
		expect((await h.emit("input", { text: "hi" }))?.action).toBe("continue");
	});
});
