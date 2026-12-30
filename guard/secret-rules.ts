/**
 * Secret-file and secret-command rules shared by every agent guard.
 *
 * The strict set. ./policy.ts chooses between it and ./light-rules.ts for each agent.
 */

import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { parse, shellCommands, type ShellCommand, type Span } from "./shell.ts";

// ---- patterns -----------------------------------------------------------

/** File path patterns that contain secrets — blocked from read/edit. */
export const SECRET_FILE_PATTERNS: RegExp[] = [
  /(^|\/)\.dev\.vars(?:\..+)?$/,
  /\.env$/,
  /\.env\.[a-zA-Z0-9_.-]+$/,   // .env.local, .env.production, .env.development
  /\.secrets?$/,
  /\.secrets?\.[a-zA-Z0-9_.-]+$/,
  /credentials?\./i,
  /\.pem$/,
  /\.key$/,
  /\.p12$/,
  /\.pfx$/,
  /token\./i,
  /secret\./i,
  // credential stores & private keys with no tell-tale extension
  /(^|\/)\.netrc$/,
  /(^|\/)\.git-credentials$/,
  /(^|\/)config\/git\/credentials$/,
  /kubeconfig/i,
  /(^|\/)\.ssh\/id_/,          // id_rsa, id_ed25519, … (no extension)
  /(^|\/)\.(ssh|gnupg|aws|kube)(\/|$)/, // credential folders: keys, keyrings, cloud and cluster logins
];

/** Bash commands or patterns that leak secrets. */
export const SECRET_BASH_PATTERNS: RegExp[] = [
  // cat/grep/head/tail etc. on secret files
  /\b(cat|bat|less|more|head|tail|nl|tac|rev)\s+.*\.env/,
  /\b(cat|bat|less|more|head|tail|nl|tac|rev)\s+.*\.secrets?/,
  /\b(grep|rg|ag|ack|find|sed)\s+.*\.env/,
  /\b(grep|rg|ag|ack|find|sed)\s+.*\.secrets?/,
  /\b(wc|sort|uniq)\s+.*\.env/,
  /\b(wc|sort|uniq)\s+.*\.secrets?/,
  // Bitwarden read operations
  /\bbw\s+get\b/,
  /\bbw\s+list\b/,
  /\bbw\s+sync\b/,
  /\bbw\s+export\b/,
  // Printing env vars that likely hold secrets
  /\becho\s+\$[A-Z_]*(?:TOKEN|SECRET|KEY|PASSWORD|PASS|CREDENTIAL|API_KEY|SECRET_)\w*/,
  /\bprintenv\b/,
  // A bare `env` dump: `env` at a command position, optionally with flags, then a
  // pipe, a redirect, a separator or the end of the command. Anchored this way,
  // the word "env" inside `process.env.X = …`, `env_file:` or `environment:` is
  // not a dump, while `env`, `env | grep`, `env > f`, `x; env` and `$(env)` are.
  // The previous rule here required a trailing newline, so it missed a plain
  // `env` (the common case) and blocked any multi-line command mentioning env.
  /(^|[;&|()`]\s*|\bsudo\s+)env(\s+-{1,2}[\w-]+)*\s*($|[|>;&)`])/m,
  // OpenSSL reading private keys
  /\bopenssl\s+(?:pkey|rsa|ec|dsa)\s+.*-in\s+.*\.(?:pem|key)/,
];

/** Env-var name patterns that hold secrets — stripped from tool output. */

export const SECRET_VAR_PATTERNS: RegExp[] = [
  /TOKEN/i,
  /SECRET/i,
  /PASSWORD/i,
  /PASS(?:_|$)/i,
  /API_KEY/i,
  /APIKEY/i,
  /CREDENTIAL/i,
  /AUTH/i,
  /_KEY$/i,
  /_ID$/i,
];

// ---- helpers -----------------------------------------------------------

/** Check if a path matches any secret-file pattern. */
export function isSecretPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  return SECRET_FILE_PATTERNS.some((p) => p.test(normalized));
}

/** Resolve symlinks, including symlinked parents of a path that does not exist yet. */
function canonicalPath(rawPath: string, cwd: string): string {
  const lexical = resolve(cwd, rawPath);
  let existing = lexical;
  const missingSegments: string[] = [];

  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) return lexical;
    missingSegments.unshift(basename(existing));
    existing = parent;
  }

  return resolve(realpathSync(existing), ...missingSegments);
}

export function isSecretToolPath(rawPath: string, cwd: string, matches = isSecretPath): boolean {
  return matches(rawPath) || matches(canonicalPath(rawPath, cwd));
}

/** Build a readable list of matched patterns for the block reason. */
export function matchReason(path: string): string {
  const matched = SECRET_FILE_PATTERNS
    .filter((p) => p.test(path))
    .map((p) => p.source);
  return matched.length > 0 ? `(${matched.join(", ")})` : "(pattern match)";
}

/**
 * Tokens that look like a secret file but name a variable namespace in code:
 * `process.env.X`, `import.meta.env`, `os.environ`, `$env:PATH`. They are removed
 * before the secret-file patterns run, so searching code for `process.env` is not
 * mistaken for reading a dotenv file. A genuine `.env` path in the same command
 * survives the removal and still blocks it.
 */
export const ENV_NAMESPACE = /\b(?:process|import\.meta|Deno|Bun)\.env\b|\bos\.environ\b|\$env:(?=[A-Za-z_])/g;

/**
 * A field in a jq string, such as `"\(.key)"`. `.key` looks like a key file there. Only the whole
 * form counts. It never names a file: unquoted it is a shell syntax error, quoted it is this text.
 */
const JQ_INTERPOLATION = /\\\((?:\.[A-Za-z_]\w*)+\)/g;

/**
 * The quoted text of `rex -S HOST send ... '<text>'`. Rex types that text into a pane on another
 * host, so it runs there and cannot read a file on this machine. It is blanked out before the
 * rules run. A local `rex send` (no `-S`) and every other part of the command are still checked.
 */
export const REMOTE_REX_MESSAGE =
  /\brex\s+(?:-[A-Za-z-]+\s+\S+\s+)*-S\s+\S+\s+(?:-[A-Za-z-]+\s+\S+\s+)*send\s+(?:-[A-Za-z-]+\s+\S+\s+)*(?:'[^']*'|"(?:[^"\\$`]|\\.)*")/g;

/**
 * Every secret-looking path a command mentions.
 *
 * Extracted generously on purpose. The rule that uses this is an inversion: rather than
 * enumerating readers (`cat`, `head`, `awk`, `python3 -c`, `base64`, `tar`, `git show` …) and
 * losing to whichever one nobody listed, ANY reference to a secret path is refused unless the
 * command is one of the allowlisted shapes below. Over-extraction costs a blocked command with a
 * reason the caller can act on; under-extraction costs the secret.
 *
 * Splitting on shell metacharacters is what makes the embedded cases land: in
 * `python3 -c "open('.env').read()"` and `git show HEAD:.env` the split still yields `.env`, which
 * isSecretPath matches on its own.
 */
function secretPathsIn(command: string): string[] {
  const found = new Set<string>();
  // "credentials." before a space is the end of a sentence, not a file.
  const text = command.replace(/(credentials?|token|secret)\.(?=\s|$)/gi, "$1");
  for (const token of text.split(/[\s'"`|;&()<>=,:\[\]{}$\\]+/)) {
    if (token.length < 3) continue;
    if (isSecretPath(token)) found.add(token);
  }
  return [...found];
}

/**
 * Whether a command only NAMES a secret path rather than reading it.
 *
 * `printf 'env_file: .env\n' > compose.yml` writes a compose service that references the file; it
 * never opens it. Refusing that would obstruct ordinary config work while protecting nothing, and
 * the existing extension test encodes it as an allowed case.
 *
 * The exemption is deliberately narrow, because quoting alone proves nothing — an inline script
 * reads a quoted path (`python3 -c "open('.env').read()"`). It needs both a quoted path AND a verb
 * that only ever writes text, and `grep -n TOKEN .env` still blocks because there the path is bare.
 */
export function onlyMentionsSecretPath(command: string, probe: string): boolean {
  const firstWord = (command.trim().split(/[\s;|&(]+/)[0] ?? "").toLowerCase();
  if (firstWord !== "printf" && firstWord !== "echo") return false;
  if (!/['"][^'"]*\.(?:env|secrets?)(?:\.[A-Za-z0-9_.-]+)?[^'"]*['"]/.test(probe)) return false;
  // The exemption covers the text that echo and printf write, not the other commands. A command
  // that runs its input could still open the file.
  const { commands, complete } = parse(probe);
  if (!complete || commands.some((c) => RUNS_INPUT.test(basename(c.words[0] ?? "")))) return false;
  const writers = commands.filter((c) => !c.nested && !c.substitutes && /^(?:echo|printf)$/.test(c.words[0] ?? ""));
  return secretPathsIn(without(probe, writers)).length === 0;
}

export const RUNS_INPUT = /^(?:xargs|parallel|eval|read|source|\.|ssh|sh|bash|zsh|dash|ksh|python[\d.]*|node|bun|deno|perl|ruby|php|osascript)$/;

/** `text` with the source of these commands blanked out. */
function without(text: string, commands: ShellCommand[]): string {
  return blank(text, commands);
}

/** `text` with these parts replaced by spaces, so that every other position stays the same. */
export function blank(text: string, spans: Span[]): string {
  return spans.reduce((t, { start, end }) => t.slice(0, start) + " ".repeat(end - start) + t.slice(end), text);
}

/** Commands that store or pass on the text of a heredoc and cannot run it or open a file that it names. */
function onlyStoresText({ words }: ShellCommand): boolean {
  const [name, ...args] = words;
  if (/^(?:cat|tee|echo|cd|mkdir)$/.test(name ?? "")) return true;
  if (name === "gh") return /^(?:pr|issue|release)$/.test(args[0] ?? "");
  if (name !== "git") return false;
  const [command = "", ...rest] = args[0] === "-C" ? args.slice(2) : args;
  return /^(?:add|commit|push|fetch|status)$/.test(command) && !rest.some((w) => w.startsWith("--path"));
}

/**
 * `text` without its quoted heredocs, such as a note or a commit message. It applies only when every
 * command in the line is in onlyStoresText(), because any other command could run the text.
 */
export function withoutStoredText(text: string): string {
  const { commands, complete } = parse(text);
  if (!complete || !commands.every(onlyStoresText)) return text;
  // `$(cat <<'EOF' ...)` turns its text into an argument. That is a message only after one of these
  // options. Anywhere else it can name a file to open.
  const onlyMessages = commands.every((c) => c.nested
    ? c.words.length === 1 && c.words[0] === "cat" && !c.substitutes
    : !c.substitutes || (/^(?:git|gh)$/.test(c.words[0]) && !c.readsInput &&
      c.words.every((w, i) => !w.includes("$()") || MESSAGE_OPTION.test(c.words[i - 1]))));
  return blank(text, commands.filter((c) => !c.nested || onlyMessages).flatMap((c) => c.heredocs.filter((h) => h.quoted)));
}

export const MESSAGE_OPTION = /^(?:-[a-z]*m|--message|--body|-b|--title|--notes)$/;

const JQ_FLAG = /^(?:-[rcnsSjaeCMR]+|--(?:raw-output|compact-output|null-input|slurp|sort-keys|join-output|exit-status|raw-input|tab))$/;

/** The position of the filter in a `jq` or `gh --jq` command. An option that is not listed here gives -1. */
function jqFilterIndex(words: string[]): number {
  if (words[0] === "gh") {
    const at = words.findIndex((w) => /^(?:--jq|-q)$/.test(w));
    return at < 0 ? words.findIndex((w) => w.startsWith("--jq=")) : at + 1;
  }
  if (words[0] !== "jq") return -1;
  let at = 1;
  while (words[at]?.startsWith("-")) {
    if (/^--arg(?:json)?$/.test(words[at])) at += 3;
    else if (JQ_FLAG.test(words[at])) at += 1;
    else return -1;
  }
  return at;
}

/**
 * `text` with the code of each jq filter blanked out. There, `.key` and `.env` are fields, not files.
 * The strings in a filter stay, because jq can print them into another command.
 */
export function withoutJqFilters(text: string): string {
  return parse(text).commands.reduce((t, { words, spans }) => {
    const at = jqFilterIndex(words);
    const span = spans[at];
    if (!span || words[at].includes("$()")) return t;
    const source = t.slice(span.start, span.end);
    if (/^[^']*\\?"/.test(source) || printsEnvironment(words[at])) return t;
    const strings = source.replace(/"(?:[^"\\]|\\.)*"|[^"]/gs, (part) => (part.length > 1 ? part : " "));
    return t.slice(0, span.start) + strings + t.slice(span.end);
  }, text);
}

/** Whether a jq filter uses `env` or `$ENV`. `{env}` and `.env` are fields. */
function printsEnvironment(filter: string): boolean {
  return /\$ENV\b|(?<![.\w$])env\b(?!\s*:)/.test(filter.replace(/([{,]\s*)env(?=\s*[,}])/g, "$1"));
}

/** Whether a command sets a secret or loads it into the environment without printing it. */
function setsSecret({ words }: ShellCommand): boolean {
  const [name, first = ""] = words;
  if (name === "source" || name === ".") return /\.(?:env|secrets?)\b/.test(first);
  if (name === "export") return /^[A-Za-z_][A-Za-z0-9_]*=/.test(first);
  return name === "bw" && /^(?:unlock|encode|generate)$/.test(first);
}

/**
 * The command line without the commands at its start that only set or load a secret, such as
 * `source .env && npm start`. The rest is still checked, so `source .env; base64 .env` is blocked.
 * A command stays in when it holds a substitution or reads a file, or when a variable that it
 * exports is used later: `export F=.env; base64 $F`.
 */
export function withoutSetters(probe: string): string {
  const { commands, complete } = parse(probe);
  if (!complete || /^\s*[(#]/.test(probe)) return probe;
  const used = new Set(shellCommands(probe).flatMap((c) => c.expansions));
  const outer = commands.filter((c) => !c.nested);
  const others = outer.findIndex((c) => !setsSecret(c));
  return without(probe, outer.slice(0, others < 0 ? outer.length : others).filter((c) =>
    !c.substitutes && !c.readsInput &&
    !(c.words[0] === "export" && c.words.some((w) => used.has(w.split("=")[0])))));
}

/**
 * A property in program code, such as `row.key`, `item.info?.key` or `$0.key`. A name next to a quote,
 * a slash, a wildcard or a shell variable can be a file.
 */
const KEY_PROPERTY =
  /(?<![\w./~*?$}\\'"@%:-])(?:\$\d+|[A-Za-z_]\w*)(?:[?!]?\.[A-Za-z_]\w*)*[?!]?\.key(?![\w./*?\\'"-])/g;

/** The command can open a file in a folder that `visitedFolders` does not know. */
const CHANGES_FOLDER = /\b(?:cd|chdir|pushd|popd)\b|(?:^|\s)(?:-C|--directory|--cwd)\b/;

/** A folder that the shell uses as it is written: no variable, substitution, wildcard or escape. */
const PLAIN_FOLDER = /^(?:(?:~\/)?[\w./+@%,:=-]+|~|'[^']*'|"[^"$`\\]*")$/;

/**
 * `cwd` and each folder that a plain `cd` can lead to, or undefined when another part of the command can
 * change the folder. A relative `cd` counts from every folder before it, because an earlier one can fail
 * or be in a subshell.
 */
function visitedFolders(text: string, commands: ShellCommand[], cwd: string): string[] | undefined {
  const plain = commands.filter(({ words, spans, substitutes, nested }) =>
    !nested && !substitutes && words[0] === "cd" && words.length === 2 && !words[1].startsWith("-") &&
    PLAIN_FOLDER.test(text.slice(spans[1].start, spans[1].end)));
  if (CHANGES_FOLDER.test(without(text, plain))) return;
  const folders = [cwd];
  for (const { words, spans } of plain) {
    const target = text[spans[1].start] === "~" ? words[1].replace("~", homedir()) : words[1];
    folders.push(...folders.map((folder) => resolve(folder, target)));
  }
  return [...new Set(folders)];
}

/** Commands that can run the text of an argument or a heredoc as shell commands, here or on another host. */
const RUNS_TEXT = /^(?:sh|bash|zsh|dash|ksh|ssh|eval|source|\.|xargs|parallel|rex|docker|kubectl)$/;

/**
 * `text` without the key properties in its quoted arguments and quoted heredocs, where a program such as
 * `python3 - <<'EOF'` has its code. A bare word of the shell stays, because it can be a file for any
 * command: `find . -name server.key`. A property stays too when a file in one of the folders has its name.
 */
function withoutKeyProperties(text: string, cwd: string): string {
  if (!text.includes(".key")) return text;
  const { commands, complete } = parse(text);
  if (!complete || shellCommands(text).some((c) => RUNS_TEXT.test(basename(c.words[0] ?? "")))) return text;
  const folders = visitedFolders(text, commands, cwd);
  if (!folders) return text;
  const code = commands.flatMap(({ spans, heredocs }) => [
    ...heredocs.filter((h) => h.quoted),
    ...spans.filter(({ start, end }) => /^(?:'[^']*'|"[^"]*")$/.test(text.slice(start, end))),
  ]);
  return text.replace(KEY_PROPERTY, (name, at: number) => {
    const inCode = code.some(({ start, end }) => start <= at && at + name.length <= end);
    // `token.key` is also the name of a secret file for another reason.
    const otherSecret = isSecretPath(`${name.slice(0, -".key".length)}.x`);
    const file = folders.some((folder) => existsSync(resolve(folder, name.replace(/[?!]/g, ""))));
    return inCode && !otherSecret && !file ? " ".repeat(name.length) : name;
  });
}

/** A variable name whose last part names a secret. `MAX_TOKENS`, `SECRET_NAME` and a test
 * script's `PASS` hold no secret. */
export const SECRET_NAME =
  /^(?!PASS$)(?:[A-Z0-9_]*_)?(?:TOKEN|SECRET|PASSWORD|PASSWD|PASS|CREDENTIALS?|API_?KEY|KEY)(?:\d*$|_(?!(?:FILE|PATH|DIR|NAME|ID|URL|TYPE|COUNT|LENGTH)\b))/;

/** Why a command line prints secret variables, or undefined. */
export function printsSecret(probe: string): string | undefined {
  for (const { words: [name, ...args], expansions } of shellCommands(probe)) {
    const secret = expansions.find((v) => SECRET_NAME.test(v));
    if (secret && /^(?:echo|printf|print)$/.test(name)) return `prints $${secret}`;
    const dump = name === "set" ? args.length === 0
      : /^(?:export|declare|typeset)$/.test(name) && args.every((a) => /^-[xpg]+$/.test(a));
    if (dump) return `\`${[name, ...args].join(" ")}\` prints every variable`;
  }
}

/** Whether a command would read a secret. Without `cwd`, each name that ends in `.key` counts as a file. */
export function isSecretReadCommand(command: string, cwd?: string): { blocked: boolean; reason?: string } {
  // The command as it should be judged: namespaces that merely contain "env" are
  // blanked out first, so `rg process.env` is not a read of `.env`.
  let probe = command.replace(REMOTE_REX_MESSAGE, "rex send REMOTE_MESSAGE").replace(ENV_NAMESPACE, "ENV_NAMESPACE");
  if (/\bjq\b/.test(probe)) probe = probe.replace(JQ_INTERPOLATION, "JQ_FIELD");

  const printed = printsSecret(probe);
  if (printed) return { blocked: true, reason: printed };
  probe = withoutSetters(withoutJqFilters(withoutStoredText(probe)));
  if (cwd !== undefined) probe = withoutKeyProperties(probe, cwd);

  // Check against known secret-leaking patterns
  for (const pattern of SECRET_BASH_PATTERNS) {
    if (pattern.test(probe)) {
      return { blocked: true, reason: `matches secret-read pattern: ${pattern.source}` };
    }
  }

  // The inversion. The blocklist above only knows the readers somebody thought of, and shell
  // indirection is unbounded — a pipe to base64, an inline script, a copy to a temporary file all
  // read the file without matching any of it. So anything that names a secret path and is not one
  // of the allowlisted shapes above is refused, whether or not a pattern recognises the reader.
  // Run against `probe`, not `command`: `process.env` ends in `.env` and would otherwise be refused
  // as a secret file, which is precisely the false positive ENV_NAMESPACE exists to prevent.
  const referenced = secretPathsIn(probe);
  if (referenced.length > 0 && !onlyMentionsSecretPath(command, probe)) {
    return {
      blocked: true,
      reason:
        `references a secret file (${referenced.join(", ")}). Known readers are blocked by name, but ` +
        `the reader here was not recognised — so it is refused rather than allowed`,
    };
  }

  return { blocked: false };
}
