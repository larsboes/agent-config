import { expect, test } from "bun:test";
import { isSecretReadCommand, isSecretToolPath } from "./secret-rules.ts";

test("blocks shell reads of secret files, including unknown readers", () => {
  expect(isSecretReadCommand("cat .env").blocked).toBe(true);
  expect(isSecretReadCommand("python3 -c open('.env')").blocked).toBe(true);
});

test("allows code that only names an env namespace", () => {
  expect(isSecretReadCommand("rg process.env src").blocked).toBe(false);
});

test("allows text typed into a pane on another Rex host, and nothing else", () => {
  const msg = "'stat -c %s ~/.claude/.credentials.json'";
  expect(isSecretReadCommand(`rex -S Server send -b $B ${msg} && rex -S Server send-key -b $B enter`).blocked).toBe(false);
  expect(isSecretReadCommand(`rex send -b $B ${msg}`).blocked).toBe(true);
  expect(isSecretReadCommand(`rex -S Server send -b $B ${msg}; cat ~/.claude/.credentials.json`).blocked).toBe(true);
  expect(isSecretReadCommand(`rex -S Server send -b $B "$(cat .env)"`).blocked).toBe(true);
});

test("blocks file tools on secret paths and patterns", () => {
  expect(isSecretToolPath("/tmp/app/.env.local", "/tmp")).toBe(true);
  expect(isSecretToolPath("**/*.pem", "/tmp")).toBe(true);
  expect(isSecretToolPath("/tmp/id.key", "/tmp")).toBe(true);
});

test("allows ordinary paths", () => {
  expect(isSecretToolPath("/tmp/app/main.ts", "/tmp")).toBe(false);
  expect(isSecretToolPath("/tmp/a.ts", "/tmp")).toBe(false);
});
