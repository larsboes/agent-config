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
import { gatedPath, vaultDenial } from "./vault.ts";
import { destructiveReason } from "./destructive-rules.ts";
import { isSecretReadCommand, isSecretToolPath } from "./secret-rules.ts";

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

export function decide(event: { toolCall?: { name?: string; args?: unknown }; cwd?: string }) {
  const tool = event.toolCall?.name ?? "";
  const args = event.toolCall?.args;
  const cwd = event.cwd ?? process.cwd();

  for (const command of strings(args, COMMAND_KEY)) {
    const denial = vaultDenial(command, cwd);
    if (denial) return deny(denial);
    const check = isSecretReadCommand(command, cwd);
    if (check.blocked) return deny(`command-guard: ${check.reason}`);
  }
  const hit = strings(args, PATH_KEY).find((s) => gatedPath(s, cwd) || isSecretToolPath(s, cwd));
  if (hit) return deny(`command-guard: ${tool} on ${hit} could expose a secret file.`);
  for (const command of strings(args, COMMAND_KEY)) {
    const risk = destructiveReason(command);
    if (risk) return { decision: "force_ask", reason: `damage-control: ${risk}.` };
  }
  return {};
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
