/**
 * Bash commands that are hard to undo. The guards ask the owner before such a command runs:
 * Claude Code with permissionDecision "ask", Antigravity with "force_ask", Pi with a confirm
 * dialog (blocked when Pi has no UI). Pure functions only, so all three guards ask for the same
 * commands. The prompt states the same rules in words (../prompt/preferences.md, ../prompt/core.md).
 */

import { posix } from "node:path";
import { commandsAndText, findDeletion, recursiveRm } from "./shell.ts";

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
  { pattern: /^git\s+branch\s+(?:.*\s)?-D\b/, reason: "git branch -D deletes an unmerged branch" },
  { pattern: /^git\s+(?:filter-branch|filter-repo)\b/, reason: "rewrites history; take a fresh-clone backup first" },
  { pattern: /^git\s+rebase\b(?!\s+--(?:abort|continue|skip)\b)/, reason: "rebase rewrites history" },
  { pattern: /^(?:sudo\s+)?(?:diskutil\s+(?:erase\w*|partitionDisk|zeroDisk)|mkfs\S*|dd\s+.*\bof=\/dev\/)/, reason: "erases a disk" },
  { pattern: /^sudo\b/, reason: "runs as root" },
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

/** Pipe a download into a shell: runs code nobody reviewed. */
const CURL_TO_SHELL = /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh)\b/;

/** The reason to ask before this command line runs, or undefined when it is not destructive. */
export function destructiveReason(line: string): string | undefined {
  if (CURL_TO_SHELL.test(line)) return "pipes a download into a shell";
  for (const words of commandsAndText(line, /;|&&|\|\||\||\n/)) {
    const targets = recursiveRm(words);
    if (targets && !disposable(targets)) {
      return "rm -r deletes files that are not build output or temporary files; use `trash`";
    }
    if (riskyFind(words)) return "find deletes files that are not build output or temporary files";
    const rule = DESTRUCTIVE_RULES.find((r) => r.pattern.test(words.join(" ")));
    if (rule) return rule.reason;
  }
  return undefined;
}
