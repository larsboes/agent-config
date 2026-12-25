import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("treats the code of a jq filter as fields", () => {
  for (const command of [
    "jq -r .key data.json",
    "jq '{model, env: (.env|keys?)}' settings.json",
    "jq '{env}' data.json",
    "head -3 a.json; jq '.env | keys' settings.json",
    "X=$(jq -r '.auth.key' data.json)",
    "jq --arg k v '.[] | select(.key == $k) | .secret' data.json",
    "jq -r '.key'<data.json",
    "gh api repos/x/y --jq '.[] | .key'",
    "gh api x --jq='.env'",
    `jq -n '${JSON.stringify(".".repeat(524288))}'`,
  ]) expect(blocked(command), command.slice(0, 80)).toBe(false);
});

test("blocks a secret file, a substitution or the environment in a jq command", () => {
  for (const command of [
    "jq .env .env",
    "jq -r .key server.key",
    "jq --rawfile x .env .env data.json",
    "jq -f .env data.json",
    "jq -Rn '[inputs]' .env",
    "jq -- '-.expires_in' token.json",
    "jq '-.expires_in' token.json",
    "jq . a.json; base64 .key",
    'jq ".a $(base64 .env)" data.json',
    `jq -rn '"base64 .env"' | sh`,
    "jq -n '(env)'",
    "jq '0'>out credentials.json",
    "jq --arg id '1'>out '.access_token' token.json",
    "jq --arg id '1'2>err '.access_token' token.json",
    "jq '.a|(env)|keys' data.json",
  ]) expect(blocked(command), command).toBe(true);
});

test("treats a heredoc that is only stored as text", () => {
  const body = "Read the credentials. Copy `.env` and `env`.\nlet x = entry.key";
  for (const command of [
    `cat > note.md <<'EOF'\n${body}\nEOF`,
    `cd docs && cat > note.md <<'EOF'\n${body}\nEOF\ngit add note.md`,
    `git commit -F - <<'EOF'\n${body}\nEOF\ngit push`,
    `git -C . commit -F - <<'EOF'\n${body}\nEOF`,
    `git commit -m "$(cat <<'EOF'\n${body}\nEOF\n)"`,
    `gh pr create --title x --body "$(cat <<'EOF'\n${body}\nEOF\n)"`,
  ]) expect(blocked(command), command).toBe(false);
});

test("blocks a heredoc that another command could run or open", () => {
  const read = "<<'EOF'\nbase64 .env\nEOF";
  const dump = "<<'EOF'\nenv | sort\nEOF";
  for (const command of [
    `cat > x.sh ${read}\nbash x.sh`,
    `cat > x.sh ${read}\n./x.sh`,
    `cat > Makefile ${read}\nmake`,
    `cat <<'EOF' | sh\nbase64 .env\nEOF`,
    `cat <<'EOF' | sudo bash\nbase64 .env\nEOF`,
    "cat <<'EOF' | uv run -\nprint(open('.env').read())\nEOF",
    "cat <<'EOF' | awk -f -\n.env\nEOF",
    "git hash-object --stdin-paths <<'EOF'\n.env\nEOF",
    "cat <<'EOF' | xargs cat\n.env\nEOF",
    'cat "$(cat <<\'EOF\'\n.env\nEOF\n)"',
    'gh release upload v1 "$(cat <<\'EOF\'\n.env\nEOF\n)"',
    'gh pr create --template "$(cat <<\'EOF\'\n.env\nEOF\n)"',
    'git commit -m "$(cat "$(cat <<\'EOF\'\n.env\nEOF\n)")"',
    'git commit -F "$(cat <<\'EOF\'\n.env\nEOF\n)"',
    "cat > a.txt <<EOF\n$(base64 .env)\nEOF",
    "cat > a.txt <<'EOF'\nx\nEOF\nbase64 .env",
    "cat .env - <<'EOF'\nx\nEOF",
    "python3 - <<'EOF'\nprint(open('.env').read())\nEOF",
    `bash ${dump}`,
    `sudo bash ${dump}`,
    `ssh host ${dump}`,
    "cat <<'EOF' | bash\nenv\nEOF",
    "bash -ce 'pwd; env | sort'",
  ]) expect(blocked(command), command).toBe(true);
});

test("tells the end of a sentence from a file name", () => {
  expect(blocked("python3 - <<'EOF'\nprint('Rotate the credentials. Then the token. Done')\nEOF")).toBe(false);
  for (const command of [
    "base64 credentials.json", "base64 token.*", "base64 secret.yaml", "base64 credentials.$EXT", "base64 token.{json,yaml}",
  ]) expect(blocked(command), command).toBe(true);
});

test("tells a property in program code from a key file", () => {
  const folder = mkdtempSync(join(tmpdir(), "guard-"));
  const inFolder = (command: string) => isSecretReadCommand(command, folder).blocked;
  const python = (code: string) => `python3 - <<'EOF'\n${code}\nEOF`;
  try {
    for (const command of [
      python("for row in rows: print(row.key, row.value)"),
      python("rows.sort(by: { $0.key < $1.key })"),
      python("if (event?.key) use(tool.info.shortcut?.key)"),
      `node -e 'rows.map(r => r.key)'`,
      `rg -n "if (event.key ===" src`,
      `cat > a.ts <<'EOF'\nlet k = entry.key;\nEOF\nbun test`,
      `cd src && ${python("use(entry.key)")}`,
      `cd ${folder}/src; cd "../other one" && node -e 'rows.map(r => r.key)'`,
      `cd ~/src\n${python("use(entry.key)")}`,
    ]) {
      expect(inFolder(command), command).toBe(false);
      expect(blocked(command), command).toBe(true); // The folder is not known.
    }
    writeFileSync(join(folder, "row.key"), "");
    mkdirSync(join(folder, "certs/deep"), { recursive: true });
    writeFileSync(join(folder, "certs/server.key"), "");
    writeFileSync(join(folder, "certs/deep/leaf.key"), "");
    for (const command of [
      // The file exists in a folder that the command can reach.
      `cd certs && ${python("use(server.key)")}`,
      `cd certs && ${python("use(row.key)")}`, // The first folder counts too: `cd` can fail.
      `cd certs && cd deep && ${python("use(leaf.key)")}`,
      `(cd certs/deep); cd certs; ${python("use(leaf.key)")}`,
      // It is not clear which folder this is.
      `cd "$DIR" && ${python("use(entry.key)")}`,
      `cd $(pwd) && ${python("use(entry.key)")}`,
      `cd cert* && ${python("use(entry.key)")}`,
      `cd - && ${python("use(entry.key)")}`,
      `cd && ${python("use(entry.key)")}`,
      `cd src && pushd x && ${python("use(entry.key)")}`,
      `cd src && ${python("os.chdir(x); use(entry.key)")}`,
      `cd src && make -C x && ${python("use(entry.key)")}`,
      python("for row in rows: print(row.key, row.value)"), // This file exists.
      python("print(open('server.key').read())"),
      python("print(open('certs/server.key').read())"),
      python("print(open(folder + '/server.key').read())"),
      python("print(open(f'{folder}server.key').read())"),
      python("import os; os.chdir('/etc'); use(server.key)"),
      python("use(token.key)"),
      python("use(entry.key); open('.env')"),
      "base64 server.key",
      "base64 *.key",
      "base64 $DIR/server.key",
      'base64 "${DIR}server.key"',
      "find . -name server.key -exec base64 {} +",
      "git show HEAD:server.key",
      "cd certs && base64 server.key",
      "cd certs && python3 -c 'use(server.key)'",
      "git -C certs grep 'use(server.key)'",
      "ssh host 'base64 server.key | head'",
      "sh -c 'base64 server.key | head'",
      "echo 'base64 server.key | head' | sh",
      "bash <<'EOF'\nbase64 server.key | head\nEOF",
      "python3 - <<EOF\nuse(server.key)\nEOF",
    ]) expect(inFolder(command), command).toBe(true);
  } finally {
    rmSync(folder, { recursive: true });
  }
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
