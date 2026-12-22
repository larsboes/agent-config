import { expect, test } from "bun:test";
import { decide } from "./agy-hook.ts";

const run = (name: string, args: unknown) => decide({ toolCall: { name, args }, cwd: "/tmp" });

test("denies shell reads of secret files", () => {
  expect(run("run_command", { CommandLine: "cat .env" })).toMatchObject({ decision: "deny" });
  expect(run("run_command", { CommandLine: "python3 -c open('.env')" })).toMatchObject({ decision: "deny" });
});

test("allows commands that only name an env namespace", () => {
  expect(run("run_command", { CommandLine: "rg process.env src" })).toEqual({});
});

test("denies file tools on secret paths and patterns", () => {
  expect(run("view_file", { AbsolutePath: "/tmp/app/.env.local" })).toMatchObject({ decision: "deny" });
  expect(run("find_by_name", { SearchDirectory: "/tmp", Pattern: "*.pem" })).toMatchObject({ decision: "deny" });
  expect(run("write_to_file", { TargetFile: "/tmp/id.key", CodeContent: "x" })).toMatchObject({ decision: "deny" });
});

test("ignores file contents and ordinary paths", () => {
  expect(run("view_file", { AbsolutePath: "/tmp/app/main.ts" })).toEqual({});
  expect(run("replace_file_content", { TargetFile: "/tmp/a.ts", ReplacementContent: "cat .env" })).toEqual({});
});

test("force-asks before a command that is hard to undo", () => {
  expect(decide({ toolCall: { name: "run_command", args: { CommandLine: "git push --force" } } }))
    .toMatchObject({ decision: "force_ask" });
});
