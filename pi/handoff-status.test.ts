import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import handoffStatus from "./handoff-status.ts";

const folder = mkdtempSync(join(tmpdir(), "handoff-status-"));
const file = join(folder, "status.json");
afterEach(() => {
  delete process.env.PI_HANDOFF_STATUS;
  rmSync(folder, { recursive: true, force: true });
});

test("reports a provider error instead of the reply of an earlier run", async () => {
  process.env.PI_HANDOFF_STATUS = file;
  const handlers: Record<string, (event: object, ctx: object) => Promise<void>> = {};
  handoffStatus({ on: (name: string, handler: never) => { handlers[name] = handler; } } as never);

  const assistant = (message: object) => ({ type: "message", message: { role: "assistant", ...message } });
  const branch = [assistant({ stopReason: "stop", content: [{ type: "text", text: "First review" }] })];
  const ctx = { sessionManager: { getBranch: () => branch, getSessionFile: () => "session.jsonl" } };
  const settle = async () => {
    await handlers.agent_settled({ aborted: false }, ctx);
    return JSON.parse(readFileSync(file, "utf8"));
  };

  expect(await settle()).toMatchObject({ state: "idle", last: "First review" });
  branch.push(assistant({ stopReason: "error", errorMessage: "flagged", content: [{ type: "thinking" }] }));
  expect(await settle()).toMatchObject({ state: "aborted", error: "flagged", last: "" });
});
