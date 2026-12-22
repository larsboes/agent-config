import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childArgs, discoverAgents, resolveChildModel, type GatePolicy } from "./subagent.ts";

const root = mkdtempSync(join(tmpdir(), "subagent-test-"));
const userAgents = join(root, "user-agents");
const project = join(root, "project");
const projectAgents = join(project, ".pi", "agents");
const restricted = join(root, "confidential");
const open = join(root, "open");
for (const d of [userAgents, projectAgents, restricted, open]) mkdirSync(d, { recursive: true });

writeFileSync(join(userAgents, "scout.md"), `---\nname: scout\ndescription: User scout\ntools: [read, grep]\n---\nUser prompt.`);
writeFileSync(join(userAgents, "reviewer.md"), `---\nname: reviewer\ndescription: User reviewer\ntools: read, find\nmodel: external/model-b\n---\nReview prompt.`);
writeFileSync(join(projectAgents, "scout.md"), `---\nname: scout\ndescription: Project scout\ntools: [read]\n---\nProject prompt.`);

afterAll(() => rmSync(root, { recursive: true, force: true }));

const policy: GatePolicy = {
	allowedProviders: ["internal-a", "internal-b"],
	restrictedPaths: [restricted],
};

describe("discoverAgents", () => {
	test("only trusts regular user files with explicit read-only tools", () => {
		for (const [name, tools] of [["missing", ""], ["unsafe", "read, bash"], ["edit", "write"], ["add", "+read"]]) {
			writeFileSync(join(userAgents, name + ".md"), `---\nname: ${name}\ndescription: test\ntools: ${tools}\n---\n`);
		}
		symlinkSync(join(projectAgents, "scout.md"), join(userAgents, "linked.md"));
		const agents = discoverAgents(userAgents);
		expect(agents.map((a) => a.name).sort()).toEqual(["red-team", "reviewer", "scout"]);
		const scout = agents.find((a) => a.name === "scout")!;
		expect(scout.source).toBe("user");
		expect(scout.description).toBe("User scout");
		expect(scout.tools).toEqual(["read", "grep"]);
		const reviewer = agents.find((a) => a.name === "reviewer")!;
		expect(reviewer.tools).toEqual(["read", "find"]);
		expect(reviewer.model).toBe("external/model-b");
	});

	test("child loads only guards and named read-only tools", () => {
		const agent = discoverAgents(userAgents)[0];
		expect(agent.name).toBe("red-team");
		expect(agent.systemPrompt).toContain("one counterexample");
		expect(agent.systemPrompt).not.toContain("Attack from 4 angles");
		const args = childArgs(agent, "internal-a/model-a");
		expect(args[args.indexOf("--tools") + 1]).toBe("read,grep,find,ls");
		for (const flag of ["--no-approve", "--no-extensions", "--no-context-files", "--no-skills"]) {
			expect(args).toContain(flag);
		}
		expect(args.filter((arg) => arg.endsWith(".ts")).map((s) => s.split("/").pop())).toEqual(["command-guard.ts", "folder-gate.ts"]);
		expect(() => childArgs({ ...agent, tools: ["bash"] }, "internal-a/model-a")).toThrow();
	});
});

describe("resolveChildModel (folder-gate compliance)", () => {
	test("unrestricted session keeps the parent provider", () => {
		const res = resolveChildModel({
			agentModel: "external/model-b",
			parentProvider: "internal-a",
			parentModelId: "model-a",
			sessionLocked: false,
			targetCwd: open,
			policy,
		});
		expect(res.model).toBe("internal-a/model-a");
		expect(res.error).toBeUndefined();
	});

	test("locked session overrides non-allowed agent model to parent allowed provider", () => {
		const res = resolveChildModel({
			agentModel: "external/model-b",
			parentProvider: "internal-a",
			parentModelId: "model-a",
			sessionLocked: true,
			targetCwd: open,
			policy,
		});
		expect(res.model).toBe("internal-a/model-a");
		expect(res.overridden).toContain("Overrode agent model");
		expect(res.error).toBeUndefined();
	});

	test("restricted cwd blocks subagent when parent provider is not allowed", () => {
		const res = resolveChildModel({
			agentModel: "external/model-b",
			parentProvider: "external",
			parentModelId: "model-b",
			sessionLocked: false,
			targetCwd: restricted,
			policy,
		});
		expect(res.error).toContain("Blocked subagent");
	});

	test("restricted cwd permits another model on the same allowed provider", () => {
		const res = resolveChildModel({
			agentModel: "internal-a/model-b",
			parentProvider: "internal-a",
			parentModelId: "model-a",
			sessionLocked: true,
			targetCwd: restricted,
			policy,
		});
		expect(res.model).toBe("internal-a/model-b");
		expect(res.overridden).toBeUndefined();
		expect(res.error).toBeUndefined();
	});
});
