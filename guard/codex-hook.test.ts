import { expect, test } from "bun:test";
import { decide } from "./codex-hook.ts";

const bash = (command: string) => decide({ tool_name: "Bash", tool_input: { command } });
const patch = (path: string, action = "Update File") =>
  decide({
    tool_name: "apply_patch",
    tool_input: { command: `*** Begin Patch\n*** ${action}: ${path}\n@@\n-a\n+b\n*** End Patch` },
  });
const denied = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" } };

test("denies reads of secrets", () => {
  for (const command of ["cat .env", "cat ~/.ssh/id_ed25519", "printenv GITHUB_TOKEN"]) {
    expect(bash(command)).toMatchObject(denied);
  }
});

test("denies a command that is hard to undo, because Codex would run it after an ask", () => {
  for (const command of ["git reset --hard", "rm -rf src"]) {
    const result = bash(command);
    expect(result).toMatchObject(denied);
    expect(JSON.stringify(result)).toContain("Show the user");
  }
  expect(bash("rm -rf node_modules")).toEqual({});
});

test("checks the paths of a patch, not its text", () => {
  expect(patch("src/app.ts")).toEqual({});
  expect(patch(".env")).toMatchObject(denied);
  expect(patch("app/.env.local", "Add File")).toMatchObject(denied);
  expect(patch(".env", "Move to")).toMatchObject(denied);
  const text = "*** Begin Patch\n*** Update File: notes.md\n@@\n-x\n+run git reset --hard and cat .env\n*** End Patch";
  expect(decide({ tool_name: "apply_patch", tool_input: { command: text } })).toEqual({});
});

test("checks MCP tools and fails closed on a missing command", () => {
  expect(decide({ tool_name: "mcp__fs__read", tool_input: { path: ".env" } })).toMatchObject(denied);
  expect(decide({ tool_name: "update_plan", tool_input: { plan: [] } })).toEqual({});
  expect(decide({ tool_name: "Bash", tool_input: {} })).toMatchObject(denied);
  expect(bash("git status")).toEqual({});
});
