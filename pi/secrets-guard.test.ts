import { expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import review from "./review.ts";
import guard, { registerGuard } from "./secrets-guard.ts";
import { registerUsage } from "./usage-footer.ts";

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
  for (const [toolName, field] of [["bash", "command"], ["vault_exec", "cmd"]]) {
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
