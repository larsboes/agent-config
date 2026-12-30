#!/usr/bin/env bun
/**
 * Antigravity PreToolUse hook: deny tool calls that read or change secret files.
 *
 * Antigravity sends {toolCall: {name, args}, cwd, ...} on stdin and reads one JSON object
 * from stdout: {} allows, {"decision": "deny", "reason": ...} blocks. The contract is in
 * ~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/hooks.md. The rules are
 * Pi's (./secret-rules.ts). ~/.gemini/config/hooks.json registers it; see ../README.md.
 * A command that is hard to undo (./destructive-rules.ts) gets "force_ask", which ignores the
 * "Always Allow" cache.
 */
import { checkCommand, isGuardedPath } from "./policy.ts";
import { gatedPath, type Agent } from "./vault.ts";

/** Argument keys that hold a shell command. */
const COMMAND_KEY = /^command(line)?$/i;

/** Argument keys that hold a path or a path pattern. File contents (CodeContent,
 * ReplacementContent) are not checked: code that mentions `token.` is not a secret file. */
const PATH_KEY = /path|file(?!_?(text|content))|dir|glob|pattern|uri/i;

function strings(value: unknown, match: RegExp, key = ""): string[] {
  if (typeof value === "string") return match.test(key) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((v) => strings(v, match, key));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => strings(v, match, k));
  }
  return [];
}

export function decide(event: { toolCall?: { name?: string; args?: unknown }; cwd?: string }, agent: Agent = "agy", mode?: string) {
  const tool = event.toolCall?.name ?? "";
  const args = event.toolCall?.args;
  const cwd = event.cwd ?? process.cwd();

  const checks = strings(args, COMMAND_KEY).map((command) => checkCommand(command, cwd, agent, mode));
  const denied = checks.find((c) => c.deny)?.deny;
  if (denied) return deny(denied);
  const hit = strings(args, PATH_KEY).find((s) => gatedPath(s, cwd) || isGuardedPath(s, cwd, agent));
  if (hit) return deny(`command-guard: ${tool} on ${hit} could expose a secret file.`);
  const ask = checks.find((c) => c.ask)?.ask;
  return ask ? { decision: "force_ask", reason: ask } : {};
}

function deny(reason: string) {
  return { decision: "deny", reason };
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
