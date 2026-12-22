import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverAgents, resolveChildModel, type GatePolicy } from "./subagent.ts";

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
	test("loads user agents and lets project agents override by name", () => {
		const agents = discoverAgents(project, userAgents);
		expect(agents.map((a) => a.name).sort()).toEqual(["reviewer", "scout"]);
		const scout = agents.find((a) => a.name === "scout")!;
		expect(scout.source).toBe("project");
		expect(scout.description).toBe("Project scout");
		expect(scout.tools).toEqual(["read"]);
		const reviewer = agents.find((a) => a.name === "reviewer")!;
		expect(reviewer.tools).toEqual(["read", "find"]);
		expect(reviewer.model).toBe("external/model-b");
	});
});

describe("resolveChildModel (folder-gate compliance)", () => {
	test("unrestricted session uses agent frontmatter model", () => {
		const res = resolveChildModel({
			agentModel: "external/model-b",
			parentProvider: "internal-a",
			parentModelId: "model-a",
			sessionLocked: false,
			targetCwd: open,
			policy,
		});
		expect(res.model).toBe("external/model-b");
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

	test("restricted cwd permits agent frontmatter model if its provider is allowed", () => {
		const res = resolveChildModel({
			agentModel: "internal-b/model-a",
			parentProvider: "internal-a",
			parentModelId: "model-a",
			sessionLocked: true,
			targetCwd: restricted,
			policy,
		});
		expect(res.model).toBe("internal-b/model-a");
		expect(res.overridden).toBeUndefined();
		expect(res.error).toBeUndefined();
	});
});
