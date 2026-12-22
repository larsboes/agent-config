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

const blocked = (command: string) => isSecretReadCommand(command).blocked;

test("an allowed first command does not end the check for the rest", () => {
  for (const command of [
    "export X=1; cat .env",
    "export X=1 && base64 ~/.ssh/id_ed25519",
    "export A=1\nbase64 .env",
    "bw unlock; cat .env",
    "bw unlock && bw get password x",
    "bw encode < .env",
    "bw generate && base64 server.pem",
    "echo 'see app.env'; base64 .env",
    "echo 'app.env' | xargs base64",
    "echo 'base64 .env' | sh",
    "export X='1; base64 .env",
  ]) expect(blocked(command), command).toBe(true);
});

test("checks a command substitution inside an allowed command", () => {
  for (const command of [
    "export X=$(cat .env)",
    'export X="$(base64 .env)"',
    "export X=`base64 .env`",
    "source $(ls .env)",
    'echo "x.env $(base64 .env)"',
  ]) expect(blocked(command), command).toBe(true);
});

test("blocks a dotenv file that is loaded and then read", () => {
  for (const command of [
    "source .env; base64 .env",
    ". .env && python3 -c \"open('.env')\"",
    "export F=.env; base64 $F",
    'export F=.env; python3 x.py "${F}"',
    "source .env; set",
    "source .env && export -p",
    "source .env; declare -x",
  ]) expect(blocked(command), command).toBe(true);
});

test("blocks printing a variable with a secret name", () => {
  for (const command of [
    'echo "$GITHUB_TOKEN"',
    "echo ${GITHUB_TOKEN}",
    'echo "token: ${GITHUB_TOKEN:-none}"',
    "printf %s $API_KEY",
    'printf "%s\\n" "$DB_PASSWORD"',
    'source .env && echo "$AWS_SECRET_ACCESS_KEY"',
    "bash -c 'echo \"$GITHUB_TOKEN\"'",
  ]) expect(blocked(command), command).toBe(true);
});

test("allows loading, setting and checking secrets without printing them", () => {
  for (const command of [
    "source .env",
    "source .env && npm start",
    ". ./.env; npm start",
    "export A=1 && source .env && npm start",
    "export API_KEY=abc",
    "export GOOGLE_APPLICATION_CREDENTIALS=~/app/credentials.json && npm start",
    "export BW_SESSION=$(bw unlock --raw)",
    "export NOW=$(date +%s); npm test",
    "bw unlock",
    "bw generate -l 20 && npm start",
    "echo 'env_file: .env' > compose.yml && npm start",
    "echo 'env_file: .env' | tee compose.yml",
    'echo "${GITHUB_TOKEN:+set}"',
    "echo ${#GITHUB_TOKEN}",
    "echo '$GITHUB_TOKEN'",
    'echo start; curl -H "Authorization: Bearer $GITHUB_TOKEN" https://example.com',
    'echo "passed: $PASSED of $MAX_TOKENS, name $SECRET_NAME"',
    "set -e; npm test",
    "declare -a list",
  ]) expect(blocked(command), command).toBe(false);
});

test("tells jq string interpolation from a key file", () => {
  expect(blocked(String.raw`jq -r '.[] | "\(.key)=\(.value.key)"' data.json`)).toBe(false);
  for (const command of [
    String.raw`jq -r '"\(.key)"' server.key`,
    String.raw`jq -r '"\(.key)"' .key`,
    "jq . .key",
    String.raw`python3 x.py '\(.key)'`,
  ]) expect(blocked(command), command).toBe(true);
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
