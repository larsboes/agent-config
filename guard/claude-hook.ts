#!/usr/bin/env bun
/**
 * Claude Code PreToolUse hook for Bash: deny a command that reads a secret file or prints
 * secret environment variables. The rules are Pi's (./secret-rules.ts), so a command that only
 * names a variable such as GITHUB_TOKEN, or searches for the word "credentials", is allowed.
 *
 * Claude Code sends {tool_name, tool_input: {command}, cwd} on stdin. To block, the hook prints
 * {hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny", ...}}
 * (https://code.claude.com/docs/en/hooks). Input it cannot read is denied, so the hook fails
 * closed. `permissions.deny` in ~/.claude/settings.json still covers the Read and Edit tools.
 * A command that is hard to undo (./destructive-rules.ts) gets permissionDecision "ask".
 */
import { vaultDenial } from "./vault.ts";
import { destructiveReason } from "./destructive-rules.ts";
import { isSecretReadCommand } from "./secret-rules.ts";

export function decide(event: { cwd?: string; tool_name?: string; tool_input?: { command?: unknown } }) {
  if (event.tool_name !== "Bash") return {};
  const command = event.tool_input?.command;
  if (typeof command !== "string") return deny("command-guard: the Bash command is missing.");
  const denial = vaultDenial(command, event.cwd ?? process.cwd());
  if (denial) return deny(denial);
  const check = isSecretReadCommand(command, event.cwd ?? process.cwd());
  if (check.blocked) return deny(`command-guard: ${check.reason}`);
  const risk = destructiveReason(command);
  return risk ? decision("ask", `damage-control: ${risk}.`) : {};
}

function deny(reason: string) {
  return decision("deny", reason);
}

function decision(permissionDecision: "deny" | "ask", reason: string) {
  return {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason: reason },
  };
}

if (import.meta.main) {
  let result: object;
  try {
    result = decide(JSON.parse(await Bun.stdin.text()));
  } catch (error) {
    result = deny(`command-guard: could not check this command (${String(error)}).`);
  }
  console.log(JSON.stringify(result));
}
