// Writes pi's run state to a JSON file so another agent can tell when a handed-off task is
// waiting for input. Active only when PI_HANDOFF_STATUS names the file; load it per launch with
// `pi -e`, never globally. Events: docs/extensions.md in @earendil-works/pi-coding-agent
// ("agent_settled" is the final idle signal; "ui_prompt_start" means a dialog waits for a person).
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { renameSync, writeFileSync } from "node:fs";

type State = "busy" | "idle" | "aborted" | "prompt";

export default function (pi: ExtensionAPI) {
  const target = process.env.PI_HANDOFF_STATUS;
  if (!target) return;
  const file: string = target;
  let turns = 0;

  function lastAssistantText(ctx: ExtensionContext): string {
    const branch = ctx.sessionManager.getBranch() as { type?: string; message?: { role?: string; content?: unknown } }[];
    for (let i = branch.length - 1; i >= 0; i--) {
      const message = branch[i]?.message;
      if (branch[i]?.type !== "message" || message?.role !== "assistant" || !Array.isArray(message.content)) continue;
      const text = message.content
        .filter((part: { type?: string }) => part.type === "text")
        .map((part: { text?: string }) => part.text ?? "")
        .join("\n")
        .trim();
      if (text) return text.length > 4000 ? `[start cut, full reply in the session file]\n${text.slice(-4000)}` : text;
    }
    return "";
  }

  /** The provider error that ended the last run. Without it, `last` would show an older reply as the result. */
  function lastError(ctx: ExtensionContext): string | undefined {
    const branch = ctx.sessionManager.getBranch() as { message?: { role?: string; stopReason?: string; errorMessage?: string } }[];
    const message = branch.filter((entry) => entry.message?.role === "assistant").pop()?.message;
    return message?.stopReason === "error" ? (message.errorMessage ?? "unknown error").slice(0, 500) : undefined;
  }

  function write(state: State, ctx: ExtensionContext, extra: Record<string, unknown> = {}) {
    const body = {
      state,
      at: new Date().toISOString(),
      turns,
      session: ctx.sessionManager.getSessionFile() ?? null,
      last: state === "busy" ? undefined : lastAssistantText(ctx),
      ...extra,
    };
    const temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify(body, null, 2));
    renameSync(temp, file);
  }

  pi.on("session_start", async (_event, ctx) => write("idle", ctx));
  pi.on("agent_start", async (_event, ctx) => write("busy", ctx));
  pi.on("turn_end", async () => { turns++; });
  pi.on("agent_settled", async (event, ctx) => {
    const error = lastError(ctx);
    write(event.aborted || error ? "aborted" : "idle", ctx, error ? { error, last: "" } : {});
  });
  pi.on("ui_prompt_start", async (event, ctx) => write("prompt", ctx, { prompt: { kind: event.kind, title: event.title ?? null } }));
  pi.on("ui_prompt_end", async (_event, ctx) => write(ctx.isIdle() ? "idle" : "busy", ctx));
}
