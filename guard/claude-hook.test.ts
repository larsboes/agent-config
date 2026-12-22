import { expect, test } from "bun:test";
import { decide } from "./claude-hook.ts";

const bash = (command: string) => decide({ tool_name: "Bash", tool_input: { command } });
const denied = { hookSpecificOutput: { permissionDecision: "deny" } };

test("denies reads of secret files and credential folders", () => {
  for (const command of [
    "cat .env",
    "head -5 app/.env.local",
    "python3 -c \"open('.env').read()\"",
    "cat ~/.netrc",
    "cp ~/.git-credentials /tmp/x",
    "ls ~/.ssh",
    "cat ~/.ssh/id_ed25519",
    "tar czf /tmp/k.tgz ~/.gnupg",
    "cat ~/.aws/credentials",
    "cat ~/.kube/config",
    "openssl rsa -in server.key -text",
  ]) expect(bash(command)).toMatchObject(denied);
});

test("denies printing secret environment variables", () => {
  for (const command of ["env", "env | sort", "printenv GITHUB_TOKEN", "echo $GITHUB_TOKEN"]) {
    expect(bash(command)).toMatchObject(denied);
  }
});

test("allows commands that only mention a gated name", () => {
  for (const command of [
    'rg -l "git-credentials" agents',
    "rg -n GITHUB_TOKEN src",
    "rg -n OPENAI_API_KEY docs",
    "rg process.env src",
    "printf 'env_file: .env\\n' > compose.yml",
  ]) expect(bash(command)).toEqual({});
});

test("ignores other tools and fails closed on a missing command", () => {
  expect(decide({ tool_name: "Read", tool_input: {} })).toEqual({});
  expect(decide({ tool_name: "Bash", tool_input: {} })).toMatchObject(denied);
});

test("asks before a command that is hard to undo", () => {
  expect(bash("git reset --hard")).toMatchObject({ hookSpecificOutput: { permissionDecision: "ask" } });
  expect(bash("rm -rf node_modules")).toEqual({});
});
