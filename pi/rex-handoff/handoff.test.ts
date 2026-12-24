import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import workerExtension from "./worker.ts";
import { exchange, resolveTarget, UUID } from "./wire.ts";

// Exercise the entry point with the host-supplied TypeBox, without starting Pi or reading agent config.
// PI_INSTALL overrides the active managed release named in install/current-version.
const piInstallRoot = join(homedir(), ".pi/agent/install");
const piRelease = process.env.PI_INSTALL ??
  join(piInstallRoot, "releases", readFileSync(join(piInstallRoot, "current-version"), "utf8").trim());
const requirePi = createRequire(join(piRelease,
  "node_modules/@earendil-works/pi-coding-agent/package.json"));
const jiti = requirePi("jiti").createJiti(import.meta.url, {
  alias: { typebox: requirePi.resolve("typebox") }, fsCache: false,
});
const parentExtension = jiti("./index.ts").default;
const driver = new URL("../../skills/pi-handoff/handoff", import.meta.url).pathname;

const parentBlock = "block-00000000-0000-0000-0000-000000000001";
const workerBlock = "block-00000000-0000-0000-0000-000000000002";
const rexSession = "session-00000000-0000-0000-0000-000000000003";
const exec = promisify(execFile);

function env(t: TestContext, values: Record<string, string | undefined>) {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const set = (vars: typeof values) => {
    for (const [key, value] of Object.entries(vars)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  set(values);
  t.after(() => set(saved));
}

function fixture(t: TestContext) {
  const root = mkdtempSync(join(process.cwd(), ".rex-handoff-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "fixture repo");
  const state = join(root, "state");
  const bin = join(root, "bin");
  const log = join(root, "rex.log");
  mkdirSync(repo);
  mkdirSync(bin);
  env(t, { PATH: `${bin}:${process.env.PATH}`, TMPDIR: root, PI_HANDOFF_HOME: state, REX_BLOCK: parentBlock,
    REX_SESSION: undefined, PI_HANDOFF_STATUS: undefined, PI_HANDOFF_CONTROL_SESSION: undefined,
    REX_FIXTURE_LOG: log, REX_FIXTURE_BLOCK: parentBlock, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  writeFileSync(join(bin, "rex"), `#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
with open(os.environ["REX_FIXTURE_LOG"], "a") as f:
    f.write(json.dumps(args) + "\\n")
if "whoami" in args:
    print(json.dumps(dict(block_id=os.environ["REX_FIXTURE_BLOCK"], session_id=${JSON.stringify(rexSession)})))
elif args[0] == "split" or args[:2] == ["--autostart=false", "split"]:
    print(json.dumps(dict(block_ids=[${JSON.stringify(workerBlock)}])))
else:
    sys.exit("Unexpected Rex action")
`, { mode: 0o700 });
  // Catch accidental setup or a direct Pi invocation rather than using the real binaries.
  for (const command of ["npm", "pi"]) writeFileSync(join(bin, command), "#!/bin/sh\nexit 93\n", { mode: 0o700 });
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, "package-lock.json"), "{}\n");
  git("add", "package-lock.json");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture");
  return { repo, state, git, calls: () => existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [] };
}

function parent(cwd: string) {
  const handlers: Record<string, any> = {};
  const notifications: { text: string; level: string }[] = [];
  const approvals: string[] = [];
  let approved = false;
  parentExtension({
    registerCommand: (name: string, command: unknown) => { handlers[name] = command; },
    registerTool: (tool: { name: string }) => { handlers[tool.name] = tool; },
    async exec(file: string, args: string[], options: object) {
      try { return { ...await exec(file, args, options), code: 0 }; }
      catch (error) { return error; }
    },
  });
  const ctx = { cwd, mode: "tui", ui: {
    notify: (text: string, level: string) => notifications.push({ text, level }),
    confirm: async (_title: string, text: string) => { approvals.push(text); return approved; },
  } };
  return {
    handlers, notifications, approvals, approve: () => { approved = true; },
    async slash(args?: object) {
      await handlers["rex-handoff"].handler(args ? JSON.stringify(args) : "", ctx);
      const last = notifications.at(-1)!;
      return last.level === "info" && args ? JSON.parse(last.text) : last;
    },
    async tool(args: object, signal?: AbortSignal) {
      return (await handlers.rex_handoff.execute("fixture", args, signal, undefined, ctx)).details;
    },
  };
}

function worker(t: TestContext, dir: string, sessionId: string, options: { mode?: string; reason?: string; blockId?: string } = {}) {
  const hooks: Record<string, (event: any, ctx: any) => unknown> = {};
  const messages: { text: string; options: object }[] = [];
  const saved = { REX_BLOCK: process.env.REX_BLOCK, PI_HANDOFF_STATUS: process.env.PI_HANDOFF_STATUS,
    PI_HANDOFF_CONTROL_SESSION: process.env.PI_HANDOFF_CONTROL_SESSION };
  Object.assign(process.env, { REX_BLOCK: options.blockId ?? workerBlock, PI_HANDOFF_STATUS: join(dir, "status.json"),
    PI_HANDOFF_CONTROL_SESSION: sessionId });
  try {
    workerExtension({
      on: (event: string, handler: (event: any, ctx: any) => unknown) => { hooks[event] = handler; },
      sendUserMessage: (text: string, options: object) => messages.push({ text, options }),
    } as any);
    assert.deepEqual(parent(dir).handlers, {}, "worker does not expose controller or tool");
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  let idle = true;
  const ctx = { mode: options.mode ?? "tui", sessionManager: { getSessionId: () => sessionId },
    isIdle: () => idle, hasPendingMessages: () => false,
    ui: { notify: (text: string) => assert.fail(text) } };
  const event = (name: string, value?: unknown) => hooks[name]?.(value, ctx);
  const stop = () => event("session_shutdown");
  t.after(stop);
  return {
    messages, start: () => event("session_start", { reason: options.reason ?? "startup" }), stop, event,
    userMessage: (text: string) => event("message_end", { message: { role: "user", content: [{ type: "text", text }] } }),
    busy: () => { idle = false; event("agent_start"); },
    settle: (aborted = false) => { idle = true; event("agent_settled", { aborted }); },
  };
}

const start = { action: "start", name: "demo", ref: "main", brief: "Reply FIXTURE, then wait." };

test("slash start delegates once to the CLI: verified Rex context, no setup, interactive Pi and unchanged focus", async (t) => {
  const f = fixture(t);
  const p = parent(f.repo);
  assert.match((await p.slash()).text, /Use \/rex-handoff/);
  assert.equal((await p.slash({ ...start, brief: " " })).level, "error");
  assert.deepEqual(await p.tool(start), { result: "cancelled", name: "demo" });
  assert.equal(f.calls().length, 0);
  writeFileSync(join(f.repo, ".git/hooks/post-checkout"), "#!/bin/sh\necho fixture checkout hook\n", { mode: 0o700 });
  const result = await p.slash(start);
  const dir = join(f.state, "demo");
  const receipt = readFileSync(join(dir, "session"), "utf8").trim();
  assert.match(receipt, UUID);
  assert.deepEqual(result, { result: "started", name: "demo", blockId: workerBlock, worktree: `${f.repo}-demo`,
    branch: "handoff/demo", receipt });
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(readFileSync(join(dir, "prompt.md"), "utf8"), start.brief);
  assert.equal(f.git("branch", "--show-current"), "main");
  assert.equal(f.git("rev-parse", result.branch), f.git("rev-parse", start.ref));
  assert.equal(existsSync(join(dir, "setup.log")), false);
  const calls = f.calls();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], ["--autostart=false", "whoami", "--json"]);
  const split = calls[1];
  const separator = split.indexOf("--");
  assert.deepEqual(split.slice(0, separator), ["--autostart=false", "split", "-s", rexSession, "-b", parentBlock,
    "--split=right", "--focus=false", "--keep-open", "--label", "pi demo", "-c", result.worktree, "--json"]);
  const command = split.slice(separator + 1);
  assert.deepEqual(command.slice(0, 4), ["env", `PI_HANDOFF_STATUS=${dir}/status.json`, `PI_HANDOFF_CONTROL_SESSION=${result.receipt}`, "pi"]);
  assert.match(command[command.indexOf("-e", 5) + 1], /\/rex-handoff\/worker\.ts$/);
  assert.equal(command[command.indexOf("--session-id") + 1], result.receipt);
  assert.equal(command.at(-2), `@${dir}/prompt.md`);
  assert.match(command.at(-1), new RegExp(`\\[rex-handoff:${result.receipt}\\]$`));
  assert.equal(command.some((arg: string) => ["-p", "--print", "--mode", "--approve"].includes(arg)), false);
});

test("model Start uses the same path after owner approval; wrong/missing Rex identity and invalid refs never split", async (t) => {
  const f = fixture(t);
  const p = parent(f.repo);
  p.approve();
  delete process.env.REX_BLOCK;
  await assert.rejects(p.tool(start), /requires REX_BLOCK/);
  assert.equal(f.calls().length, 0);
  process.env.REX_BLOCK = parentBlock;
  process.env.REX_FIXTURE_BLOCK = workerBlock;
  await assert.rejects(p.tool(start), /cannot verify Rex context/);
  process.env.REX_FIXTURE_BLOCK = parentBlock;
  await assert.rejects(p.tool({ ...start, ref: "--help" }), /base is not a commit/);
  assert.deepEqual(f.calls().map((call) => call[1]), ["whoami", "whoami"]);
  assert.equal(existsSync(join(f.state, "demo")), false);
  const result = await p.tool(start);
  assert.equal(result.blockId, workerBlock);
  assert.equal(f.calls().filter((call) => call[1] === "split").length, 1);
});

test("legacy CLI still exposes its original interactive launch and result", async (t) => {
  const f = fixture(t);
  const prompt = join(f.repo, "brief.md");
  writeFileSync(prompt, start.brief);
  const { stdout } = await exec(driver, ["start", "demo", prompt, "--repo", f.repo, "--setup", "none"], {
    env: { ...process.env, REX_SESSION: rexSession },
  });
  assert.equal(stdout.trim(), `started demo: block ${workerBlock}, worktree ${f.repo}-demo, branch handoff/demo`);
  const [call, ...rest] = f.calls();
  assert.equal(rest.length, 0);
  assert.deepEqual(call.slice(0, 7), ["split", "-s", rexSession, "-b", parentBlock, "--split=right", "--focus=false"]);
  assert.equal(call[call.indexOf("env") + 2], "pi");
  assert.equal(call.some((arg: string) => arg.includes("/rex-handoff/worker.ts") || arg.startsWith("PI_HANDOFF_CONTROL_SESSION=")), false);
  assert.equal(call.at(-1), "Do the task in the attached file. Work only in this directory.");
});

for (const action of ["start", "review"]) {
  test(`legacy ${action} works with only REX_BLOCK and refuses a mismatched Rex identity`, async (t) => {
    const f = fixture(t);
    const prompt = join(f.repo, "brief.md");
    writeFileSync(prompt, start.brief);
    const args = [action, "demo", prompt, "--repo", f.repo];
    process.env.REX_FIXTURE_BLOCK = workerBlock;
    await assert.rejects(exec(driver, args), /cannot verify Rex context/);
    assert.equal(existsSync(f.state), false);
    assert.deepEqual(f.calls(), [["--autostart=false", "whoami", "--json"]]);

    process.env.REX_FIXTURE_BLOCK = parentBlock;
    const { stdout } = await exec(driver, args);
    assert.match(stdout, new RegExp(workerBlock));
    assert.deepEqual(f.calls()[1], ["--autostart=false", "whoami", "--json"]);
    assert.deepEqual(f.calls()[2].slice(0, 7), ["split", "-s", rexSession, "-b", parentBlock,
      "--split=right", "--focus=false"]);
  });
}

test("CLI wait-any prioritizes input, returns the worker name without its transcript, and keeps single wait output", async (t) => {
  const f = fixture(t);
  const sent = "2026-01-01T00:00:01.000Z";
  const before = "2026-01-01T00:00:00.000Z";
  const after = "2026-01-01T00:00:02.000Z";
  const status = (name: string, state: string, at: string, turns: number) => {
    const dir = join(f.state, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "sent_at"), sent);
    const record = { state, at, turns, last: "fixture assistant reply" };
    writeFileSync(join(dir, "status.json"), JSON.stringify(record));
    return record;
  };
  const done = status("done", "idle", after, 4);
  status("ask", "prompt", before, 0);
  await assert.rejects(exec(driver, ["wait-any", "2", "done", "ask"]), (error: unknown) => {
    const result = error as { code: number; stdout: string };
    assert.equal(result.code, 2);
    assert.deepEqual(JSON.parse(result.stdout), { name: "ask", state: "prompt", at: before });
    return true;
  });
  status("ask", "aborted", after, 1);
  await assert.rejects(exec(driver, ["wait-any", "2", "done", "ask"]), { code: 3 });
  status("ask", "idle", before, 1);
  status("starting", "idle", after, 0);
  assert.deepEqual(JSON.parse((await exec(driver, ["wait-any", "2", "ask", "starting", "done"])).stdout),
    { name: "done", state: "idle", at: after });
  assert.deepEqual(JSON.parse((await exec(driver, ["wait", "done", "2"])).stdout), done);
  await assert.rejects(exec(driver, ["wait-any", "1", "ask", "starting"]), { code: 124 });
  assert.equal(f.calls().length, 0);
});

test("live socket tracking ignores stale idle and manual turns, and distinguishes acceptance, settlement, dialogs and abort", async (t) => {
  const f = fixture(t);
  const p = parent(f.repo);
  const started = await p.slash(start);
  const dir = join(f.state, "demo");
  const selector = { name: "demo" };
  const w = worker(t, dir, started.receipt);
  await w.start();
  // Legacy disk status is deliberately stale: native status comes from the running extension.
  writeFileSync(join(dir, "status.json"), '{"state":"idle"}');
  w.busy();
  assert.equal((await p.tool({ action: "status", ...selector })).state, "busy");
  w.userMessage("Manual turn only");
  w.settle();
  const wait = (receipt: string) => p.tool({ action: "wait", ...selector, receipt, seconds: 1 });
  const t0 = performance.now();
  assert.equal((await wait(started.receipt)).result, "timeout");
  assert.ok(performance.now() - t0 < 1500, "deadline cannot be extended by the poll interval");
  w.busy();
  w.userMessage(`Attached task text\n[rex-handoff:${started.receipt}]`);
  w.settle();
  assert.deepEqual(await wait(started.receipt), { name: "demo", blockId: workerBlock, result: "settled", state: "idle",
    scope: "session", tracking: { receipt: started.receipt, requestId: "kickoff", delivery: "prompt", observed: true, outcome: "settled" } });

  const send = { action: "send", ...selector, requestId: "review-1", delivery: "prompt", text: "/reload" };
  assert.equal((await p.tool(send)).result, "cancelled");
  assert.equal(w.messages.length, 0);
  p.approve();
  const ack = await p.tool(send);
  assert.equal(ack.result, "accepted");
  assert.equal(ack.tracking.requestId, send.requestId);
  assert.equal(ack.tracking.observed, false);
  assert.deepEqual(w.messages, [{ text: `/reload\n[rex-handoff:${ack.tracking.receipt}]`,
    options: { expandPromptTemplates: false, deliverAs: undefined } }]);
  assert.equal((await p.slash(send)).tracking.receipt, ack.tracking.receipt);
  assert.equal((await p.slash({ ...send, text: "Conflicting retry" })).result, "rejected");
  assert.equal(w.messages.length, 1);
  w.busy();
  w.userMessage(`Unrelated manual message after acknowledgement\n[rex-handoff:${ack.tracking.receipt}]`);
  w.settle();
  assert.equal((await wait(ack.tracking.receipt)).result, "timeout");
  w.busy();
  w.userMessage(w.messages[0].text);
  w.event("agent_end"); // not final idle; no implicit transition or acknowledgement
  w.event("ui_prompt_start", { kind: "confirm" });
  assert.equal((await wait(ack.tracking.receipt)).result, "pending-dialog");
  assert.equal((await p.slash({ ...send, requestId: "blocked", delivery: "steer" })).result, "pending-dialog");
  assert.equal(w.messages.length, 1);
  w.event("ui_prompt_end"); // only the worker owner dismisses it
  w.settle();
  assert.equal((await wait(ack.tracking.receipt)).result, "settled");
  w.busy();
  assert.equal((await p.slash({ ...send, requestId: "busy" })).result, "busy");
  const steer = await p.slash({ ...send, requestId: "steer-1", delivery: "steer", text: "Wait here" });
  assert.equal(steer.result, "accepted");
  assert.equal(steer.tracking.delivery, "steer");
  assert.equal(w.messages.length, 2);
  assert.deepEqual(w.messages[1].options, { expandPromptTemplates: false, deliverAs: "steer" });
  w.settle(true); // abort before the steering reaches the conversation
  assert.equal((await wait(ack.tracking.receipt)).result, "settled", "later runs do not replace a recorded settlement");
  const aborted = await wait(steer.tracking.receipt);
  assert.equal(aborted.result, "aborted");
  assert.equal(aborted.tracking.observed, false);
  assert.equal(f.calls().length, 2, "no Rex calls after split — no keystrokes or capture");
});

test("endpoints fail closed for unknown/wrong targets, exit, reload and non-TUI mode", async (t) => {
  const f = fixture(t);
  const p = parent(f.repo);
  const started = await p.slash(start);
  const dir = join(f.state, "demo");
  const status = (name: string) => p.tool({ action: "status", name });
  assert.equal((await status("unknown")).result, "unavailable");
  const headless = worker(t, dir, started.receipt, { mode: "rpc" });
  await headless.start();
  assert.equal((await status("demo")).result, "unavailable");
  const w = worker(t, dir, started.receipt);
  await w.start();
  const target = resolveTarget(dir);
  const send = { action: "send" as const, requestId: "wrong", delivery: "prompt" as const, text: "Never deliver" };
  await assert.rejects(exchange({ ...target, runtimeId: randomUUID() }, send, performance.now() + 1000));
  const oversized = { ...send, text: "x".repeat(9000) };
  assert.equal((await exchange(target, oversized, performance.now() + 1000)).result, "rejected");
  await assert.rejects(exchange(target, { ...send, text: "x".repeat(70_000) }, performance.now() + 1000));
  assert.equal(w.messages.length, 0);
  writeFileSync(join(dir, "block"), parentBlock);
  assert.equal((await p.slash({ ...send, name: "demo" })).result, "unavailable");
  writeFileSync(join(dir, "block"), workerBlock);
  const receipt = (await p.slash({ ...send, name: "demo" })).tracking.receipt;
  assert.equal(w.messages.length, 1);
  await w.stop();
  assert.equal(existsSync(target.path), false);
  assert.equal(existsSync(join(dir, "control.json")), false);
  assert.equal((await status("demo")).result, "unavailable");
  const reload = worker(t, dir, started.receipt, { reason: "reload" });
  await reload.start();
  assert.notEqual(resolveTarget(dir).runtimeId, target.runtimeId);
  assert.equal((await status("demo")).result, "status");
  assert.equal((await p.tool({ action: "wait", name: "demo", receipt, seconds: 1 })).result, "unavailable");
  assert.equal(reload.messages.length, 0, "no stale replay after reload");
});
