import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import review from "./review.ts";
import guard, { registerGuard } from "./command-guard.ts";
import { registerUsage } from "./chatgpt-usage.ts";

test("project mode keeps guards and review without vault tools or quota resets", async () => {
  const commands: string[] = [];
  const tools: string[] = [];
  const hooks = new Map<string, (event: object, ctx: object) => Promise<{ block: boolean } | undefined>>();
  const pi = {
    on(name: string, handler: never) { hooks.set(name, handler); },
    events: { on() {} },
    registerCommand(name: string) { commands.push(name); },
    registerTool(tool: { name: string }) { tools.push(tool.name); },
  } as unknown as ExtensionAPI;
  registerGuard(pi, { project: true });
  registerUsage(pi, { footerOnly: true });
  review(pi);
  expect(commands.sort()).toEqual(["end-review", "review"]);
  expect(tools).toEqual([]);
  expect(hooks.has("model_select")).toBe(true);
  const check = hooks.get("tool_call")!;
  const ctx = { cwd: "/work", hasUI: false };
  for (const command of ["git reset --hard", "head ~/.pi/agent/auth.json"]) {
    expect((await check({ toolName: "bash", input: { command } }, ctx))?.block).toBe(true);
  }
  expect(await check({ toolName: "bash", input: { command: "dispatch status" } }, ctx)).toBeUndefined();
});

test("both command tools check secrets and require approval before destructive actions", async () => {
  type Check = (event: { toolName: string; input: object }, ctx: object) => Promise<{ block: boolean } | undefined>;
  let check!: Check;
  guard({
    on(name: string, handler: Check) { if (name === "tool_call") check = handler; },
    registerCommand() {},
    registerTool() {},
  } as unknown as ExtensionAPI);
  for (const [toolName, field] of [["bash", "command"], ["env_exec", "cmd"]]) {
    const run = (command: string, confirm?: () => Promise<boolean>) =>
      check({ toolName, input: { [field]: command } }, {
        cwd: "/tmp/example", hasUI: Boolean(confirm), ui: { confirm },
      });
    expect((await run("cat .env"))?.block).toBe(true);
    expect((await run("git reset --hard"))?.block).toBe(true);
    expect((await run("git reset --hard", async () => false))?.block).toBe(true);
    expect(await run("git reset --hard", async () => true)).toBeUndefined();
    expect(await run("git status")).toBeUndefined();
  }
});

type Result = { content: { text: string }[]; isError?: boolean };
type Tool = {
  name: string;
  execute: (id: string, params: object, signal: undefined, update: undefined, ctx: object) => Promise<Result>;
};

const LONG = `${"a".repeat(320)}.short-tail.${"b".repeat(320)}`;
const tools = new Map<string, Tool>();
let dir = "";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "env-exec-"));
  writeFileSync(join(dir, "fixture-vars"), [
    "# comment",
    "PLAIN=plain-value",
    "export EXPORTED='exported-value'",
    'export\tTABBED="tabbed-value"',
    "exported_name=lower-value",
    "PREFIX=shared",
    "LONGER=shared-and-more",
    `LONG=${LONG}`,
    "not a name/+x==",
  ].join("\n"));
  registerGuard({
    on() {},
    registerCommand() {},
    registerTool(tool: Tool) { tools.set(tool.name, tool); },
  } as unknown as ExtensionAPI, { project: false });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function call(name: string, params: object) {
  const result = await tools.get(name)!.execute(
    "id", { env_file: "fixture-vars", ...params }, undefined, undefined, { cwd: dir },
  );
  return { text: result.content.map((block) => block.text).join("\n"), isError: Boolean(result.isError) };
}

test("env_exec reads plain and exported variables and redacts their values", async () => {
  for (const [key, value] of [
    ["PLAIN", "plain-value"],
    ["EXPORTED", "exported-value"],
    ["TABBED", "tabbed-value"],
    ["exported_name", "lower-value"],
  ]) {
    // The comparison proves that the command got the real value.
    const cmd = `[ "$${key}" = "${value}" ] && echo match; echo "<$${key}>"`;
    expect(await call("env_exec", { cmd, keys: [key] })).toEqual({ text: "match\n<****>\n", isError: false });
  }
});

test("env_exec redacts stdout and stderr of a failing command", async () => {
  const both = await call("env_exec", { cmd: 'echo "out $PLAIN"; echo "err $PLAIN" >&2; exit 3', keys: ["PLAIN"] });
  expect(both).toEqual({ text: "out ****\n\nstderr: err ****\n", isError: true });
  // Without stdout the tool returns the error message, which quotes stderr.
  const quiet = await call("env_exec", { cmd: 'echo "err $PLAIN" >&2; exit 3', keys: ["PLAIN"] });
  expect(quiet.text).toContain("err ****");
  expect(quiet.text).not.toContain("plain-value");
});

test("env_exec redacts a value that contains another one, in any key order", async () => {
  for (const keys of [["PREFIX", "LONGER"], ["LONGER", "PREFIX"]]) {
    expect((await call("env_exec", { cmd: 'echo "$LONGER $PREFIX"', keys })).text).toBe("**** ****\n");
  }
});

test("env_exec redacts all of a long token with separators", async () => {
  expect((await call("env_exec", { cmd: 'echo "$LONG"', keys: ["LONG"] })).text).toBe("****\n");
});

test("env_exec exposes only the named variables", async () => {
  const other = await call("env_exec", { cmd: 'echo "<${EXPORTED-unset}>"', keys: ["PLAIN"] });
  expect(other.text).toBe("<unset>\n");
  const missing = await call("env_exec", { cmd: "true", keys: ["PLAIN", "ABSENT"] });
  expect(missing.isError).toBe(true);
  expect(missing.text).toContain("ABSENT not present");
  expect(missing.text).not.toContain("plain-value");
  expect((await call("env_exec", { cmd: "true" })).text).toContain("keys is required");
});

test("env_keys lists names without the export prefix, values or lines that are no assignment", async () => {
  const names = (await call("env_keys", {})).text.split("\n").slice(1).map((line) => line.trim());
  expect(names).toEqual(["EXPORTED", "LONG", "LONGER", "PLAIN", "PREFIX", "TABBED", "exported_name"]);
});
