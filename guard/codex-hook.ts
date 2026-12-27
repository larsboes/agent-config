#!/usr/bin/env bun
/**
 * Codex PreToolUse hook: the rules of the Antigravity hook (./agy-hook.ts), with one difference.
 * Codex does not support permissionDecision "ask": it reports an error and runs the command
 * (https://developers.openai.com/codex/hooks, 0.180.0). So a command that is hard to undo is denied here,
 * and the reason tells the agent to hand it to the user.
 *
 * Codex sends {tool_name, tool_input, cwd} on stdin. Shell commands are "Bash" with tool_input.command. A file edit
 * is "apply_patch", and its tool_input.command is the patch, so only the paths in it are checked.
 * Input it cannot read is denied. Codex does not call hooks for text sent to a running command, and it skips a
 * hook until the user trusts it in /hooks. The permission profile in ../codex/config.toml covers reads as well.
 */
import { decide as decideCall } from "./agy-hook.ts";

const PATCH_PATH = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm;

export function decide(event: { cwd?: string; tool_name?: string; tool_input?: unknown }) {
  const name = event.tool_name ?? "";
  let args = event.tool_input;
  if (name === "Bash" || name === "apply_patch") {
    const command = (args as { command?: unknown } | undefined)?.command;
    if (typeof command !== "string") return deny(`command-guard: the ${name} command is missing.`);
    args = name === "Bash" ? { command } : { paths: [...command.matchAll(PATCH_PATH)].map((m) => m[1].trim()) };
  }
  const result = decideCall({ toolCall: { name, args }, cwd: event.cwd }) as { decision?: string; reason?: string };
  if (!result.decision) return {};
  if (result.decision === "deny") return deny(result.reason ?? "command-guard: denied.");
  return deny(`${result.reason} Do not work around this. Show the user the exact command, so that they can run it.`);
}

function deny(reason: string) {
  return {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  };
}

if (import.meta.main) {
  let result: object;
  try {
    result = decide(JSON.parse(await Bun.stdin.text()));
  } catch (error) {
    result = deny(`command-guard: could not check this call (${String(error)}).`);
  }
  console.log(JSON.stringify(result));
}
