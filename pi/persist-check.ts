// Asks the agent to run the persist check when the session nears its context or quota limit,
// and to update the docs when files changed but no doc did. At the first run of a session it
// shows the agent the project's open docs notes.
// Thresholds, once-per-threshold state and the messages belong to ../persist-check/.
// Quota comes from chatgpt-usage's snapshots, so only ChatGPT subscription models report it.
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { USAGE_EVENT, type UsageSnapshot } from "./chatgpt-usage.ts";

const SCRIPT = fileURLToPath(new URL("../persist-check/persist-check", import.meta.url));
const TIMEOUT_MS = 5_000;

export interface Reading {
  key: string;
  label: string;
  kind: "context" | "quota";
  percent: number | null;
}

export function readings(contextPercent: number | null | undefined, quota: UsageSnapshot | undefined): Reading[] {
  const list: Reading[] = [
    { key: "context", label: "context", kind: "context", percent: contextPercent ?? null },
  ];
  for (const w of quota?.windows ?? []) {
    list.push({ key: `${w.label}:${w.resetAt}`, label: `${w.label} quota`, kind: "quota", percent: w.usedPercent });
  }
  return list;
}

export default function (pi: ExtensionAPI) {
  let quota: UsageSnapshot | undefined;
  pi.events.on(USAGE_EVENT, (snapshot) => {
    quota = snapshot as UsageSnapshot; // chatgpt-usage is the only sender on this channel.
  });

  const run = (command: "start" | "check", input: object) =>
    pi.exec("/bin/sh", ["-c", `printf '%s' "$1" | "$2" "$3"`, "sh", JSON.stringify(input), SCRIPT, command], {
      timeout: TIMEOUT_MS,
    });

  // Before the first run of a session: record the working tree for the docs check and show the
  // agent the open docs notes of the project.
  const started = new Set<string>();
  pi.on("before_agent_start", async (_event, ctx) => {
    const session = ctx.sessionManager.getSessionId();
    if (!ctx.hasUI || started.has(session)) return;
    started.add(session);
    const result = await run("start", { agent: "pi", session, cwd: ctx.cwd });
    if (result.code !== 0 || !result.stdout.trim()) return;
    const { context } = JSON.parse(result.stdout) as { context: string };
    return { message: { customType: "project-state", content: context, display: false } };
  });

  pi.on("agent_before_settle", async (event, ctx) => {
    if (!ctx.hasUI) return; // print and RPC runs have nobody to act on the message
    const result = await run("check", {
      agent: "pi",
      session: ctx.sessionManager.getSessionId(),
      cwd: ctx.cwd,
      readings: readings(ctx.getContextUsage()?.percent, quota),
    });
    if (result.code !== 0 || !result.stdout.trim()) return;
    const { message } = JSON.parse(result.stdout) as { message: string };
    return {
      entries: [...event.entries, { type: "custom_message", customType: "persist-check", content: message, display: true }],
      continue: true,
    };
  });
}
