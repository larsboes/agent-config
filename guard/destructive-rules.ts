/**
 * Bash commands that are hard to undo. The guards ask the owner before such a command runs:
 * Claude Code with permissionDecision "ask", Antigravity with "force_ask", Pi with a confirm
 * dialog (blocked when Pi has no UI). Pure functions only, so all three guards ask for the same
 * commands. The prompt states the same rules in words (../prompt/preferences.md, ../prompt/core.md).
 */

/** Paths that `rm -r` may delete without asking: build output, caches and temporary files. */
const DISPOSABLE = /^(?:\/tmp\/|\/private\/tmp\/|\$TMPDIR\/|"\$TMPDIR"\/|\/var\/folders\/)|(?:^|\/)(?:node_modules|dist|build|\.build|target|out|coverage|__pycache__|\.pytest_cache|\.ruff_cache|\.cache|\.next|\.turbo|DerivedData)\/?$/;

interface Rule {
  pattern: RegExp;
  reason: string;
}

/** Each rule matches a single shell command, without its separators. */
export const DESTRUCTIVE_RULES: Rule[] = [
  { pattern: /^git\s+reset\s+.*--hard\b/, reason: "git reset --hard discards uncommitted work" },
  { pattern: /^git\s+clean\s+(?:.*\s)?-[a-zA-Z]*f/, reason: "git clean -f deletes untracked files" },
  { pattern: /^git\s+(?:checkout|restore)\s+(?:--\s+)?\.\s*$/, reason: "discards all unstaged changes" },
  { pattern: /^git\s+stash(?:\s+(?:push|save|drop|clear|pop))?\s*(?:$|\s-)/, reason: "git stash can hide or drop another session's changes" },
  { pattern: /^git\s+push\s+(?:.*\s)?(?:-f\b|--force\b|--force-with-lease\b|\+\S)/, reason: "force push rewrites the remote history" },
  { pattern: /^git\s+branch\s+(?:.*\s)?-D\b/, reason: "git branch -D deletes an unmerged branch" },
  { pattern: /^git\s+(?:filter-branch|filter-repo)\b/, reason: "rewrites history; take a fresh-clone backup first" },
  { pattern: /^git\s+rebase\b(?!\s+--(?:abort|continue|skip)\b)/, reason: "rebase rewrites history" },
  { pattern: /^(?:sudo\s+)?(?:diskutil\s+(?:erase\w*|partitionDisk|zeroDisk)|mkfs\S*|dd\s+.*\bof=\/dev\/)/, reason: "erases a disk" },
  { pattern: /^sudo\b/, reason: "runs as root" },
  { pattern: /^chmod\s+(?:.*\s)?-R\s+.*\b777\b/, reason: "makes a tree world-writable" },
];

/** Split a command line at `;`, `&&`, `||`, `|` and newlines. Quotes are not parsed; a split
 * inside a quoted string can only add a false ask, never hide a command. */
function commands(line: string): string[] {
  return line.split(/;|&&|\|\||\||\n/).map((c) => c.trim().replace(/^\(+|\)+$/g, "").trim()).filter(Boolean);
}

/** `rm` with a recursive flag, unless every target is disposable. */
function riskyRm(command: string): boolean {
  const words = command.split(/\s+/);
  if (words[0] === "sudo") words.shift();
  if (words[0] !== "rm") return false;
  const flags = words.slice(1).filter((w) => w.startsWith("-"));
  const recursive = flags.some((f) => f === "--recursive" || /^-[a-zA-Z]*[rR]/.test(f));
  if (!recursive) return false;
  const targets = words.slice(1).filter((w) => !w.startsWith("-"));
  return targets.length === 0 || !targets.every((t) => DISPOSABLE.test(t.replace(/^['"]|['"]$/g, "")));
}

/** Pipe a download into a shell: runs code nobody reviewed. */
const CURL_TO_SHELL = /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/;

/** The reason to ask before this command line runs, or undefined when it is not destructive. */
export function destructiveReason(line: string): string | undefined {
  if (CURL_TO_SHELL.test(line)) return "pipes a download into a shell";
  for (const command of commands(line)) {
    if (riskyRm(command)) return "rm -r deletes files that are not build output or temporary files; use `trash`";
    const rule = DESTRUCTIVE_RULES.find((r) => r.pattern.test(command));
    if (rule) return rule.reason;
  }
  return undefined;
}
