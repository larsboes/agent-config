// Loaded by the handoff CLI only for the visible interactive worker.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createHash, randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { isText, listen, REQUEST_ID, UUID, type Receipt, type Reply, type WorkerState } from "./wire.ts";

const MAX_SENDS = 64; // Keep receipts and deduplication for the entire runtime, without eviction.
const marker = (receipt: string) => `\n[rex-handoff:${receipt}]`;
const fingerprint = (delivery: string, text: string) => createHash("sha256").update(delivery + "\0" + text).digest("hex");

export default function (pi: ExtensionAPI) {
  const { REX_BLOCK: blockId, PI_HANDOFF_STATUS: statusPath, PI_HANDOFF_CONTROL_SESSION: sessionId } = process.env;
  if (!statusPath || !sessionId || !UUID.test(sessionId) || !isText(blockId, 128)) return;

  const requests = new Map<string, { digest: string; tracking: Receipt }>();
  let kickoff: Receipt | undefined;
  let close: (() => Promise<void>) | undefined;
  let dialog = false;
  let aborted = false;

  function* receipts() {
    if (kickoff) yield kickoff;
    for (const { tracking } of requests.values()) yield tracking;
  }

  pi.on("session_start", async (event, ctx) => {
    if (ctx.mode !== "tui" || ctx.sessionManager.getSessionId() !== sessionId) return;
    if (event.reason === "startup") kickoff = { receipt: sessionId, requestId: "kickoff", delivery: "prompt", observed: false };
    try {
      close = await listen(dirname(statusPath), { blockId, sessionId, runtimeId: randomUUID() }, (request): Reply => {
        const state: WorkerState = dialog ? "pending-dialog" : !ctx.isIdle() || ctx.hasPendingMessages() ? "busy" : aborted ? "aborted" : "idle";
        if (request?.action === "status") {
          const tracking = request.receipt === undefined ? undefined : [...receipts()].find((entry) => entry.receipt === request.receipt);
          return { result: request.receipt !== undefined && !tracking ? "unknown-receipt" : "status", state, tracking };
        }
        if (request?.action !== "send" || typeof request.requestId !== "string" || !REQUEST_ID.test(request.requestId) ||
          !isText(request.text) || (request.delivery !== "prompt" && request.delivery !== "steer")) {
          return { result: "rejected", state, reason: "Invalid send request" };
        }
        const { requestId, delivery, text } = request;
        const digest = fingerprint(delivery, text);
        const previous = requests.get(requestId);
        if (previous) return previous.digest === digest ? { result: "accepted", state, tracking: previous.tracking } :
          { result: "rejected", state, reason: "Request ID already used with different content or delivery" };
        if (dialog) return { result: "pending-dialog", state };
        if (state === "busy" && delivery === "prompt") return { result: "busy", state, reason: "Use an explicit steer request or wait for idle" };
        if (requests.size >= MAX_SENDS) return { result: "rejected", state, reason: "Worker receipt limit reached" };

        const tracking: Receipt = { receipt: randomUUID(), requestId, delivery, observed: false };
        requests.set(requestId, { digest, tracking });
        try {
          pi.sendUserMessage(text + marker(tracking.receipt), {
            expandPromptTemplates: false,
            deliverAs: delivery === "steer" ? "steer" : undefined,
          });
        } catch {
          requests.delete(requestId);
          return { result: "rejected", state, reason: "Pi rejected the dispatch" };
        }
        // The API is fire-and-forget. Auth, input hooks and Pi's queue can still affect delivery.
        return { result: "accepted", state, tracking };
      });
    } catch (error) {
      ctx.ui.notify(`Rex handoff control unavailable: ${(error as Error).message}`, "warning");
    }
  });
  pi.on("session_shutdown", async () => { await close?.(); });
  pi.on("ui_prompt_start", () => { dialog = true; });
  pi.on("ui_prompt_end", () => { dialog = false; });
  pi.on("agent_start", () => { aborted = false; });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "user") return;
    const text = typeof message.content === "string" ? message.content : message.content.find((part) => part.type === "text")?.text;
    if (!text) return;
    if (kickoff && !kickoff.outcome && text.endsWith(marker(kickoff.receipt))) kickoff.observed = true;
    for (const { tracking, digest } of requests.values()) {
      const suffix = marker(tracking.receipt);
      if (!tracking.outcome && text.endsWith(suffix) && fingerprint(tracking.delivery, text.slice(0, -suffix.length)) === digest) {
        tracking.observed = true;
      }
    }
  });
  pi.on("agent_settled", (event) => {
    aborted = event.aborted;
    for (const tracking of receipts()) {
      // An ordinary settle cannot finish an unobserved request (e.g. consumed by an input hook).
      // Abort describes the session, including when steering had not reached the conversation.
      if (!tracking.outcome && (tracking.observed || aborted)) tracking.outcome = aborted ? "aborted" : "settled";
    }
  });
}
