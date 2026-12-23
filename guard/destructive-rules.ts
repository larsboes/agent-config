/**
 * Bash commands that are hard to undo. The guards ask the owner before such a command runs:
 * Claude Code with permissionDecision "ask", Antigravity with "force_ask", Pi with a confirm
 * dialog (blocked when Pi has no UI). Pure functions only, so all three guards ask for the same
 * commands. A rule earns its place by what cannot be undone: an owner who confirms everything reads
 * nothing. Git keeps the commits of a deleted branch or a rebase, so neither asks. The prompt states the same rules in words (../prompt/preferences.md, ../prompt/core.md).
 */

import { posix } from "node:path";
import { commandsAndText, findDeletion, parse, recursiveRm, shellCommands } from "./shell.ts";

/** Paths that `rm -r` may delete without asking: build output, caches and temporary files. */
const DISPOSABLE = /^(?:\/tmp\/|\/private\/tmp\/|\$TMPDIR\/|\/var\/folders\/)|(?:^|\/)(?:node_modules|dist|build|\.build|target|out|coverage|__pycache__|\.pytest_cache|\.ruff_cache|\.cache|\.next|\.turbo|DerivedData)\/?$/;

/** Names that `find -name` may delete everywhere. */
const JUNK = /^(?:\.DS_Store|\*\.pyc)$/;

interface Rule {
  pattern: RegExp;
  reason: string;
}

/** Each rule matches the words of one command, as shell.ts returns them, joined by spaces. */
export const DESTRUCTIVE_RULES: Rule[] = [
  { pattern: /^git\s+reset\s+.*--hard\b/, reason: "git reset --hard discards uncommitted work" },
  { pattern: /^git\s+clean\s+(?:.*\s)?-[a-zA-Z]*f/, reason: "git clean -f deletes untracked files" },
  { pattern: /^git\s+(?:checkout|restore)\s+(?:[^-\s]\S*\s+)?(?:--\s+)?\.\s*$/, reason: "discards all unstaged changes" },
  { pattern: /^git\s+stash(?:\s+(?:push|save|drop|clear|pop)\b|\s*$|\s+-)/, reason: "git stash can hide or drop another session's changes" },
  { pattern: /^git\s+push\s+(?:.*\s)?(?:-f\b|--force\b|--force-with-lease\b|--mirror\b|\+\S)/, reason: "force push rewrites the remote history" },
  { pattern: /^git\s+(?:filter-branch|filter-repo)\b/, reason: "rewrites history; take a fresh-clone backup first" },
  { pattern: /^(?:sudo\s+)?(?:diskutil\s+(?:erase\w*|partitionDisk|zeroDisk)|mkfs\S*|dd\s+.*\bof=\/dev\/)/, reason: "erases a disk" },
  { pattern: /^chmod\s+(?:.*\s)?-R\s+.*\b777\b/, reason: "makes a tree world-writable" },
];

/** Whether every path is disposable. `..` is resolved first: `/tmp/../Users` is not in `/tmp`. */
function disposable(paths: string[]): boolean {
  return paths.length > 0 && paths.every((p) => DISPOSABLE.test(posix.normalize(p)));
}

/** `find` that deletes, unless it deletes only disposable paths or names. */
function riskyFind(words: string[]): boolean {
  const found = findDeletion(words);
  return !!found && !disposable(found.paths) && !(found.name && (JUNK.test(found.name) || disposable([found.name])));
}

const SEPARATORS = /;|&&|\|\||\||\n/;
/** Commands that run text on this machine. */
const RUNS_TEXT = /^(?:sh|bash|zsh|dash|ksh|watch|tmux|screen|osascript|script|expect)$/;
const SSH_VALUES = /^-[bcDEeFIiJLlmOopQRSWw]$/;

/** The text that these commands run on another host, through `ssh`, a wrapper such as `node ssh HOST -- ...`, or `rex -S`. */
function remoteText(line: string, commands: string[][]): string[] {
  const input = parse(line).commands.filter((c) => c.words.includes("ssh")).flatMap((c) => c.heredocs);
  return [...input.map(({ start, end }) => line.slice(start, end)), ...commands.flatMap((words) => {
    if (words[0] === "rex" && words.includes("-S")) return rexText(words);
    let at = words.indexOf("ssh") + 1;
    if (!at) return [];
    while (words[at]?.startsWith("-")) at += SSH_VALUES.test(words[at]) ? 2 : 1;
    return [words.slice(words[at + 1] === "--" ? at + 2 : at + 1).join(" ")];
  })];
}

/** What `rex` runs or types: one command after `--`, otherwise any of its arguments. */
function rexText(words: string[]): string[] {
  const at = words.indexOf("--");
  return at < 0 ? words : [words.slice(at + 1).join(" ")];
}

/** Whether this machine runs `sudo`, also as text that `rex` types into a local pane. */
function localSudo(line: string, real: string[][]): boolean {
  const typed = real.filter((words) => words[0] === "rex" && !words.includes("-S") && !words.includes("ssh")).flatMap(rexText);
  const clear = parse(line).complete && !real.some(([name]) => RUNS_TEXT.test(name));
  const run = clear ? real : commandsAndText(line, SEPARATORS);
  return [...run, ...typed.flatMap((text) => commandsAndText(text, SEPARATORS))].some(([name]) => name === "sudo");
}

/**
 * The variables that this line sets once, to a new folder from `mktemp`. Only the folder itself is
 * disposable: with an empty variable, `$d/lib` would be `/lib`. A name such as TMPDIR can hold a real
 * folder when the assignment does not run, so names in capitals do not count.
 */
function mktempFolders(line: string): Set<string> {
  const found = new Set<string>();
  // `d=$(mktemp -d) make` sets the variable only for `make`, and a subshell keeps it to itself.
  for (const { 1: name, index } of line.matchAll(/(?:^|[\s;&|])(\w+)="?\$\(mktemp\s+-d[^()|;&<>\n]*\)"?(?=\s*(?:[;&|\n]|$))/g)) {
    if (/^[A-Z_]{3,}$/.test(name)) continue;
    if (new RegExp(`\\$\\{?${name}\\b`).test(line.slice(0, index))) continue;
    const sets = line.match(new RegExp(`\\b${name}\\+?=|\\b(?:for|read)\\b[^;\\n]*\\b${name}\\b`, "g"));
    if (sets?.length === 1) found.add(`$${name}`).add(`\${${name}}`);
  }
  return found;
}

/** Pipe a download into a shell: runs code nobody reviewed. */
const CURL_TO_SHELL = /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh)\b/;

/** The reason to ask before this command line runs, or undefined when it is not destructive. */
export function destructiveReason(line: string): string | undefined {
  if (CURL_TO_SHELL.test(line)) return "pipes a download into a shell";
  const real = shellCommands(line).map((c) => c.words);
  // On another host, `sudo` alone does not ask. The other rules still check the command after it.
  if (localSudo(line, real)) return "runs as root";
  const texts = [line, ...remoteText(line, real)];
  const temporary = mktempFolders(line);
  for (const words of texts.flatMap((text) => commandsAndText(text, SEPARATORS))) {
    const targets = recursiveRm(words);
    const kept = targets?.filter((path) => !temporary.has(path));
    // Without a visible target, as in `xargs rm -r`, nobody can tell what goes.
    if (kept && (kept.length || !targets?.length) && !disposable(kept)) {
      return "rm -r deletes files that are not build output or temporary files; use `trash`";
    }
    if (riskyFind(words)) return "find deletes files that are not build output or temporary files";
    const rule = DESTRUCTIVE_RULES.find((r) => r.pattern.test(words.join(" ")));
    if (rule) return rule.reason;
  }
  return undefined;
}
