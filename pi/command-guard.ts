/**
 * Command Guard — pi agent extension
 *
 * Prevents the agent from reading secrets files (.env, .secrets, *credentials*),
 * Bitwarden items, and other sensitive material. Blocks at the tool-call boundary
 * for every provider, including ephemeral sessions.
 *
 * == What is blocked ==
 *
 *   read  — any path matching *.env, *.secrets, *credentials*, *.pem, *.key,
 *           ~/.netrc, ~/.git-credentials, git credential store, kubeconfig,
 *           ~/.ssh/id_* private keys
 *
 *   ls/grep/find — listing/searching a secret path, or a pattern/glob that
 *         targets those files (e.g. `find . -name '*.env'`)
 *
 *   bash  — cat/grep/head/tail/less/more/nl/wc/type on those file patterns
 *         — bw get, bw list, bw sync (reading secrets from Bitwarden)
 *         — echo $SECRET_VAR (echoing env vars that match known secret names)
 *         — env, env | …, env > f (dumping the whole environment; the word
 *           "env" in `process.env.X`, `env_file:` or `environment:` is not that)
 *
 *   edit/write — any mutation targeting a path matching *.env, *.secrets, etc.
 *
 * == Damage control ==
 *
 *   bash and env_exec — a command that is hard to undo (../guard/destructive-rules.ts) runs only
 *           after the owner confirms it in a dialog. Without a UI it is blocked.
 *
 * == What is allowed ==
 *
 *   bash  — source .env && …  (sources secrets into env, doesn't print them)
 *         — bw unlock          (unlocks vault, session token not a secret value)
 *         — bw encode, bw generate
 *         — export VAR=…
 *
 * == Custom tool: env_exec ==
 *
 *   A registered tool that runs a command with an env file sourced, captures
 *   stdout/stderr, and strips env-file values from the output before the LLM
 *   sees it. Use when you need to call an API that needs a credential:
 *
 *     env_exec({cmd: "client status", env_file: ".env", keys: ["CLIENT_TOKEN"]})
 *
 *   The secret values are never part of the tool-call input the LLM constructs
 *   and never appear in the output — the extension resolves them directly.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { chmodSync, readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { resolve } from "node:path";

import {
  SECRET_FILE_PATTERNS,
  SECRET_VAR_PATTERNS,
  matchReason,
} from "../guard/secret-rules.ts";
import { checkCommand, isGuardedPath } from "../guard/policy.ts";
import { gatedPath, isLight } from "../guard/vault.ts";

/** Strip known secret values from a string (for tool-result sanitization). */
function sanitizeOutput(text: string): string {
  if (!text) return text;

  let result = text;

  // Strip lines that look like secret env assignments
  result = result.replace(
    /^(export\s+)?([A-Za-z_][A-Za-z0-9_]*)=['"]?[^\s'"]{8,}['"]?$/gm,
    (match, _export, key) => {
      if (SECRET_VAR_PATTERNS.some((p) => p.test(key))) {
        return `${_export || ""}${key}=****`;
      }
      return match;
    },
  );

  // Strip base64-encoded OAuth tokens and similar long random strings
  // Typical refresh tokens are long (300+ chars)
  result = result.replace(/[A-Za-z0-9_-]{300,}(?:[=]{1,2})?/g, "****");

  return result;
}

/** Load an env file and return the parsed key-value pairs (values never returned). */
function loadEnvFile(envPath: string, cwd: string): Record<string, string> {
  const resolved = resolve(cwd, envPath);

  if (!existsSync(resolved)) {
    throw new Error(`env file not found: ${resolved}`);
  }

  const body = readFileSync(resolved, "utf-8");
  const vars: Record<string, string> = {};

  for (const line of body.split("\n")) {
    // Skip a line without a valid name. It can be part of a multi-line secret, and env_keys prints names.
    const assignment = line.trim().match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (!assignment) continue;
    const key = assignment[1];
    let value = assignment[2].trim();
    // Strip surrounding quotes
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    vars[key] = value;
  }

  return vars;
}

// ---- extension ---------------------------------------------------------

export default function (pi: ExtensionAPI) {
  registerGuard(pi, { project: process.env.PI_SUBAGENT_DEPTH === "1" });
}

/** `project` is for a shared or restricted account: the guards without the env tools and the vault command. */
export function registerGuard(pi: ExtensionAPI, { project }: { project: boolean }) {
  const hardenSessionFile = (ctx: ExtensionContext): void => {
    const sessionFile = ctx.sessionManager.getSessionFile();
    if (!sessionFile || process.platform === "win32" || !existsSync(sessionFile)) return;

    try {
      chmodSync(sessionFile, 0o600);
    } catch (error) {
      ctx.ui?.notify?.(
        `[command-guard] could not set session file permissions to 600: ${String(error)}`,
        "warning",
      );
    }
  };

  pi.on("session_start", async (_event, ctx) => hardenSessionFile(ctx));
  pi.on("agent_end", async (_event, ctx) => hardenSessionFile(ctx));

  if (!project) {
    pi.registerCommand("vault-guard", {
      description: "Check that the global vault guard is loaded",
      async handler(_args, ctx) {
        ctx.ui.notify("Vault guard loaded. Path and command checks are not a sandbox.", "info");
      },
    });
  }

  pi.on("tool_call", async (event, ctx) => {
    const input = event.input as Record<string, unknown>;
    if (project && [input.path, input.command, input.glob, input.pattern].some(
      value => typeof value === "string" && /(?:\.pi\/agent\b|\bauth\.json\b)/.test(value),
    )) {
      return { block: true, reason: "Keep Pi login and session data outside project tools." };
    }
    const path = ["env_keys", "env_exec"].includes(event.toolName) ? input.env_file : input.path;
    if (typeof path === "string" && gatedPath(path, ctx.cwd)) {
      return { block: true, reason: "guard.json protects this path." };
    }
    if (event.toolName === "read") {
      const path = event.input.path as string;
      if (isGuardedPath(path, ctx.cwd, "pi")) {
        ctx.ui?.notify?.(
          `[command-guard] blocked read of ${path} — use env_exec for commands needing credentials`,
          "warning",
        );
        return {
          block: true,
          reason: `command-guard: reading ${path} would expose secrets (${matchReason(path)}). Use env_exec with a scoped list of keys instead.`,
        };
      }
    }

    if (event.toolName === "edit" || event.toolName === "write") {
      const path = event.input.path as string;
      if (isGuardedPath(path, ctx.cwd, "pi")) {
        return {
          block: true,
          reason: `command-guard: ${event.toolName} on ${path} is blocked — secret files cannot be mutated through model tools.`,
        };
      }
    }

    if (event.toolName === "ls" || event.toolName === "grep" || event.toolName === "find") {
      const input = event.input as { path?: string; pattern?: string; glob?: string };
      const p = input.path ?? "";
      if (p && isGuardedPath(p, ctx.cwd, "pi")) {
        return {
          block: true,
          reason: `command-guard: ${event.toolName} on ${p} could expose secrets ${matchReason(p)}. Use env_keys to list env-file variable names without values.`,
        };
      }
      // A pattern/glob that targets secret files (e.g. find -name '*.env')
      // The lighter rules let a search for text through. Its glob still selects files to read.
      const needle = isLight("pi") ? (event.toolName === "grep" ? input.glob ?? "" : "") : `${input.pattern ?? ""} ${input.glob ?? ""}`;
      if (needle.trim() && SECRET_FILE_PATTERNS.some((rx) => rx.test(needle))) {
        return {
          block: true,
          reason: `command-guard: ${event.toolName} pattern/glob targets secret files (${needle.trim()}).`,
        };
      }
    }

    if (event.toolName === "bash" || event.toolName === "env_exec") {
      const command = event.toolName === "bash" ? input.command : input.cmd;
      if (typeof command !== "string") return { block: true, reason: "Missing shell command." };
      const check = checkCommand(command, ctx.cwd, "pi");
      if (check.deny?.startsWith("command-guard")) {
        ctx.ui?.notify?.(
          `[command-guard] blocked ${event.toolName} command that would read secrets`,
          "warning",
        );
        return { block: true, reason: `${check.deny}. Use a scoped environment, not a command that reads secrets.` };
      }
      if (check.deny) return { block: true, reason: check.deny };
      if (check.ask) {
        const ok = ctx.hasUI && (await ctx.ui.confirm("damage-control", `${check.ask}\n\n${command}\n\nRun it?`));
        if (!ok) {
          return {
            block: true,
            reason: `${check.ask} ${ctx.hasUI ? "The owner declined." : "No UI to ask the owner; ask in chat instead."}`,
          };
        }
      }
    }
  });

  // ── Sanitize tool results so leaked secrets don't reach the LLM ──────

  pi.on("tool_result", async (event) => {
    if (event.toolName === "bash" || event.toolName === "read") {
      const sanitized = event.content?.map((block) => {
        if (block.type === "text") {
          return { ...block, text: sanitizeOutput(block.text) };
        }
        return block;
      });

      if (sanitized) {
        return {
          content: sanitized,
          details: event.details,
          isError: event.isError,
        };
      }
    }
  });

  if (project) return;

  // ── Register env_exec tool ──────────────────────────────────────────

  pi.registerTool({
    name: "env_exec",
    label: "Env Exec",
    description:
      "Run a shell command with a minimal environment. When env_file is supplied, keys is required and only those variables plus PATH and HOME are exposed. The extension reads the file directly, and strips exposed values from output. Use for API calls or commands that need credentials from .env / .secrets files.",

    parameters: Type.Object({
      cmd: Type.String({
        description: "The shell command to run (e.g., 'curl -s https://api.example.com/endpoint')",
      }),
      env_file: Type.Optional(
        Type.String({
          description: "Path to an env file to source before running the command (e.g., '.env' or 'config/secrets.env'). The file is read by the extension, never seen by the LLM.",
        }),
      ),
      keys: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Names of the environment variables to expose. Required with env_file. Only these variables plus PATH and HOME exist in the child environment.",
        }),
      ),
      timeout: Type.Optional(
        Type.Number({
          description: "Timeout in seconds (default 30)",
        }),
      ),
    }),

    async execute(toolCallId, params, signal, onUpdate, ctx) {
      // execSync cannot be interrupted, so a call that is already cancelled is
      // refused up front rather than pretending the signal is honoured mid-command.
      if (signal?.aborted) throw new Error("env_exec: cancelled before the command started");

      /**
       * Every value this call put into the child environment.
       *
       * sanitizeOutput is SHAPE-based: it redacts lines that look like `KEY=value` with a
       * secret-looking key. That misses the value printed on its own, which is exactly what
       * `printenv API_TOKEN` produces — and this tool is the one place that knows the values, so it
       * can strip them by value as well as by shape. Held outside the try so the error path, which
       * is where a failing command dumps its stderr, gets the same treatment.
       */
      const exposedValues: string[] = [];
      const scrub = (text: string): string => {
        // Exact values first, because sanitizeOutput can cut one apart. Longest first, because one
        // value can contain another.
        let out = text;
        for (const value of [...exposedValues].sort((a, b) => b.length - a.length)) {
          if (value) out = out.split(value).join("****");
        }
        return sanitizeOutput(out);
      };

      try {
        const wanted = params.keys && params.keys.length > 0 ? [...new Set(params.keys)] : [];
        if (params.env_file && wanted.length === 0) {
          throw new Error("env_exec: keys is required when env_file is supplied");
        }

        const env: NodeJS.ProcessEnv = {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
        };
        const source = params.env_file ? loadEnvFile(params.env_file, ctx.cwd) : process.env;
        const present = wanted.filter((key) => source[key] !== undefined);
        const absent = wanted.filter((key) => source[key] === undefined);
        if (absent.length > 0) {
          const sourceName = params.env_file ?? "the Pi process environment";
          throw new Error(
            `env_exec: ${absent.join(", ")} not present in ${sourceName}` +
              (present.length > 0 ? ` (found: ${present.join(", ")})` : ""),
          );
        }

        for (const key of present) {
          const value = source[key];
          if (value === undefined) continue;
          env[key] = value;
          exposedValues.push(value);
        }

        if (params.env_file) {
          ctx.ui?.notify?.(
            `[env_exec] sourced ${params.env_file} (${present.length} scoped var${present.length === 1 ? "" : "s"})`,
            "info",
          );
        }

        const result = execSync(params.cmd, {
          cwd: ctx.cwd,
          env,
          encoding: "utf-8",
          maxBuffer: 10 * 1024 * 1024,
          stdio: ["ignore", "pipe", "pipe"],
          timeout: (params.timeout ?? 30) * 1000,
        });

        const sanitized = scrub(result);

        return {
          content: [{ type: "text", text: sanitized }],
          details: {
            exitCode: 0,
            cmd: params.cmd,
            env_file: params.env_file ?? null,
          },
        };
      } catch (error: unknown) {
        const err = error as Error & { stderr?: string; stdout?: string; status?: number };
        const stderr = err.stderr ? scrub(err.stderr) : "";
        const stdout = err.stdout ? scrub(err.stdout) : "";
        const message = scrub(err.message || String(error));

        const content: { type: "text"; text: string }[] = [{ type: "text", text: stdout || message }];
        if (stderr) content.push({ type: "text", text: `stderr: ${stderr}` });

        return {
          content,
          details: {
            exitCode: err.status ?? -1,
            cmd: params.cmd,
            env_file: params.env_file ?? null,
          },
          isError: true,
        };
      }
    },
  });

  // ── Register env_keys tool (safe read of env files — shows keys, not values) ──

  pi.registerTool({
    name: "env_keys",
    label: "Env Keys",
    description:
      "List the variable names (not values) from an env file. Use this to discover what secrets are available without exposing their values.",

    parameters: Type.Object({
      env_file: Type.String({
        description: "Path to env file (e.g., '.env', 'config/secrets.env')",
      }),
    }),

    async execute(toolCallId, params, signal, onUpdate, ctx) {
      try {
        const loaded = loadEnvFile(params.env_file, ctx.cwd);
        const keys = Object.keys(loaded).sort();

        return {
          content: [{
            type: "text",
            text: `Keys in ${params.env_file} (${keys.length} vars):\n${keys.map((k) => `  ${k}`).join("\n")}`,
          }],
          details: {
            count: keys.length,
            env_file: params.env_file,
          },
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `Error reading ${params.env_file}: ${error}` }],
          isError: true,
          details: {},
        };
      }
    },
  });
}
