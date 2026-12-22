// Run: node --test pi/persist-check.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { readings } from "./persist-check.ts";

const SCRIPT = fileURLToPath(new URL("../persist-check/persist-check", import.meta.url));

test("readings carry context and each quota window keyed by reset time", () => {
  const list = readings(72.4, {
    rateLimited: false,
    fetchedAt: 0,
    windows: [{ label: "5h", usedPercent: 90, resetAt: 123 }],
  });
  assert.deepEqual(list, [
    { key: "context", label: "context", kind: "context", percent: 72.4 },
    { key: "5h:123", label: "5h quota", kind: "quota", percent: 90 },
  ]);
  assert.equal(readings(undefined, undefined)[0].percent, null);
});

test("the shared script answers once per crossed threshold", () => {
  const env = { ...process.env, PERSIST_CHECK_STATE_DIR: mkdtempSync(join(tmpdir(), "persist-check-")) };
  const input = JSON.stringify({ agent: "pi", session: "t", readings: readings(99, undefined) });
  const run = () => execFileSync(SCRIPT, ["check"], { input, env, encoding: "utf8" }).trim();
  assert.match(JSON.parse(run()).message, /context at 99%/);
  assert.equal(run(), "");
});
