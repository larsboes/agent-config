/**
 * Finds the commands in a shell command line, for secret-rules.ts, destructive-rules.ts and
 * vault.ts. It never expands or runs anything. It covers the shell syntax that agents write by
 * accident, not every way to hide a command.
 */

import { posix } from "node:path";

export interface Span {
  start: number;
  end: number;
}

export interface ShellCommand {
  /** The words without quotes, assignments kept, redirections left out. "$()" stands for a substitution. */
  words: string[];
  /** Where each word is in the source. Empty when the command comes from text that was parsed again. */
  spans: Span[];
  /** Variables whose value the command expands. `${#X}` and `${X:+text}` do not count. */
  expansions: string[];
  /** Holds `$(...)`, backticks or `<(...)`. */
  substitutes: boolean;
  /** Has a `<` redirection or a heredoc. */
  readsInput: boolean;
  /** Where the bodies of its heredocs are. The shell passes on a quoted one unchanged. */
  heredocs: (Span & { quoted: boolean })[];
  /** Inside a substitution or a heredoc of another command. */
  nested: boolean;
  /** Position in the source. Not meaningful for a nested command. */
  start: number;
  end: number;
}

const SHELL = /^(?:sh|bash|zsh|dash|ksh)$/;

/** The commands in `src`. `complete` is false when a quote, substitution or heredoc has no end. */
export function parse(src: string): { commands: ShellCommand[]; complete: boolean } {
  const commands: ShellCommand[] = [];
  let complete = true;
  let i = 0;
  // The command and the word being read. A substitution saves and restores them.
  let command: ShellCommand | undefined;
  let word: string | undefined;
  let wordStart = 0;

  const current = () => (command ??= {
    words: [], spans: [], expansions: [], substitutes: false, readsInput: false, heredocs: [], nested: false,
    start: i, end: i,
  });
  const add = (text: string) => {
    current();
    word = (word ?? "") + text;
  };
  const nest = (inner: ReturnType<typeof parse>) => {
    commands.push(...inner.commands.map((c) => ({ ...c, spans: [], heredocs: [], nested: true })));
    complete &&= inner.complete;
  };

  function substitution() {
    current().substitutes = true;
    const saved = { command, word, wordStart };
    const first = commands.length;
    command = word = undefined;
    list(true);
    for (const c of commands.slice(first)) c.nested = true;
    ({ command, word, wordStart } = saved);
    add("$()");
  }

  function backticks() {
    let end = i + 1;
    while (end < src.length && src[end] !== "`") end += src[end] === "\\" ? 2 : 1;
    if (end >= src.length) complete = false;
    current().substitutes = true;
    nest(parse(src.slice(i + 1, end).replace(/\\([`$\\])/g, "$1")));
    add("$()");
    i = end + 1;
  }

  function dollar() {
    if (src[i + 1] === "(") {
      i += 2;
      return substitution();
    }
    const [text, brace, prefix, name, operator] = /^\$(\{([#!]?))?(\w+|[@*#?$!-])?(:?[-+=?])?/.exec(src.slice(i, i + 200))!;
    const used = brace ? text : text.slice(0, text.length - (operator?.length ?? 0));
    if (name && prefix !== "#" && !(brace && operator?.endsWith("+"))) current().expansions.push(name);
    add(used);
    i += used.length;
  }

  function doubleQuotes() {
    add("");
    for (i++; src[i] !== '"';) {
      if (i >= src.length) return void (complete = false);
      if (src[i] === "\\") {
        // Only these characters lose the backslash inside double quotes.
        add(/[$`"\\]/.test(src[i + 1] ?? "") ? src[i + 1] : src[i + 1] === "\n" ? "" : src.slice(i, i + 2));
        i += 2;
      } else if (src[i] === "`") backticks();
      else if (src[i] === "$") dollar();
      else add(src[i++]);
    }
    i++;
  }

  function singleQuotes(escapes: boolean) {
    add("");
    for (i++; src[i] !== "'"; i++) {
      if (i >= src.length) return void (complete = false);
      if (escapes && src[i] === "\\") i++;
      add(src[i] ?? "");
    }
    i++;
  }

  function heredoc(owner: ShellCommand, delimiter: string, quoted: boolean, tabs: boolean) {
    const body: string[] = [];
    const start = i;
    let bodyEnd = i;
    for (;;) {
      if (i >= src.length) {
        complete = false;
        break;
      }
      const end = src.indexOf("\n", i) < 0 ? src.length : src.indexOf("\n", i);
      const line = src.slice(i, end);
      i = Math.min(end + 1, src.length);
      if ((tabs ? line.replace(/^\t+/, "") : line) === delimiter) break;
      body.push(line);
      bodyEnd = i;
    }
    owner.heredocs.push({ start, end: bodyEnd, quoted });
    if (SHELL.test(posix.basename(owner.words[0] ?? ""))) nest(parse(body.join("\n")));
    else if (!quoted) {
      const inner = parse(`"${body.join("\n").replaceAll('"', '\\"')}"`);
      nest({ ...inner, commands: inner.commands.filter((c) => c.nested) });
      owner.substitutes ||= inner.commands.some((c) => c.substitutes);
    }
  }

  function list(inSubstitution: boolean) {
    const heredocs: Parameters<typeof heredoc>[] = [];
    let next: "word" | "target" | "heredoc" | "heredoc-tabs" = "word";
    let quoted = false;
    const endWord = () => {
      if (word === undefined) return;
      if (next === "word") {
        current().words.push(word);
        current().spans.push({ start: wordStart, end: i });
      }
      else if (next !== "target") heredocs.push([current(), word, quoted, next === "heredoc-tabs"]);
      word = undefined;
      next = "word";
      quoted = false;
    };
    const endCommand = () => {
      endWord();
      if (command) commands.push({ ...command, end: i });
      command = undefined;
      next = "word";
    };
    const redirection = () => {
      if (!quoted && word !== undefined && /^\d+$/.test(word)) word = undefined;
      endWord();
      current();
      const [operator] = /^(?:<<<|<<-?|<[&>]?|&?>[>|&]?)/.exec(src.slice(i, i + 3))!;
      if (operator.startsWith("<")) current().readsInput = true;
      next = operator === "<<" ? "heredoc" : operator === "<<-" ? "heredoc-tabs" : "target";
      i += operator.length;
    };

    while (i < src.length) {
      const c = src[i];
      if (word === undefined) wordStart = i;
      if (c === "\\") {
        if (src[i + 1] !== "\n") {
          quoted = true;
          add(src[i + 1] ?? "");
        }
        i += 2;
      } else if (c === "'") {
        quoted = true;
        singleQuotes(false);
      } else if (c === '"') {
        quoted = true;
        doubleQuotes();
      } else if (c === "$" && src[i + 1] === "'") {
        i++;
        singleQuotes(true);
      } else if (c === "`") backticks();
      else if (c === "$") dollar();
      else if (c === "#" && word === undefined) {
        while (i < src.length && src[i] !== "\n") i++;
      } else if (c === "\n") {
        endCommand();
        i++;
        for (const entry of heredocs.splice(0)) heredoc(...entry);
      } else if (/\s/.test(c)) {
        endWord();
        i++;
      } else if (/[<>]/.test(c) && src[i + 1] === "(") {
        endWord();
        i += 2;
        substitution();
      } else if (/[<>]/.test(c) || (c === "&" && src[i + 1] === ">")) redirection();
      else if (c === ")" && inSubstitution) {
        endCommand();
        i++;
        return;
      } else if (/[;&|()]/.test(c)) {
        endCommand();
        i++;
      } else {
        add(c);
        i++;
      }
    }
    endCommand();
    if (inSubstitution || heredocs.length) complete = false;
  }

  list(false);
  return { commands, complete };
}

const KEYWORD = /^(?:if|then|elif|else|fi|while|until|do|done|case|esac|time|!|\{|\})$/;
const ASSIGNMENT = /^\w+\+?=/;

/** Commands that run the command in their arguments: options that take a value, and how many
 * arguments come before the command. */
const WRAPPERS: Record<string, { values?: RegExp; skip?: number }> = {
  command: {},
  builtin: {},
  arch: {},
  nohup: {},
  exec: { values: /^-a$/ },
  sudo: { values: /^(?:-[AbBEeHiKklNnPSsVv]*[ughpCTDRrtU]|--(?:user|group|host|prompt|close-from|command-timeout|chdir|chroot|role|type|other-user))$/ },
  env: { values: /^-[uCPS]$/ },
  nice: { values: /^-n$/ },
  timeout: { values: /^-[ks]$/, skip: 1 },
  caffeinate: { values: /^-[tw]$/ },
  xargs: { values: /^-[InPLsdEaJRS]$/ },
};
const GIT_VALUES = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/;

/** The index of the first word after `from` that is not an option or an option's value. */
function afterOptions(words: string[], from: number, values?: RegExp): number {
  let at = from;
  while (words[at]?.startsWith("-")) at += values?.test(words[at]) ? 2 : 1;
  return at;
}

/** The command itself, then each command that it runs. Names lose their folder. */
function expand(command: ShellCommand): ShellCommand[] {
  const from = command.words.findIndex((w) => !KEYWORD.test(w) && !ASSIGNMENT.test(w));
  if (from < 0) return [];
  const name = posix.basename(command.words[from]);
  const args = command.words.slice(from + 1);
  const run = (words: string[]) => (words.length ? expand({ ...command, words }) : []);
  if (name === "git") return [{ ...command, words: [name, ...args.slice(afterOptions(args, 0, GIT_VALUES))] }];
  const self = { ...command, words: [name, ...args] };
  const wrapper = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined;
  if (wrapper) return [self, ...run(args.slice(afterOptions(args, 0, wrapper.values) + (wrapper.skip ?? 0)))];
  if (name === "eval") return [self, ...shellCommands(args.join(" "))];
  if (SHELL.test(name)) {
    const script = args.findIndex((w) => /^-[a-zA-Z]*c$/.test(w));
    return [self, ...(script < 0 ? [] : shellCommands(args[afterOptions(args, script)] ?? ""))];
  }
  if (name === "find") {
    // findDeletion judges `-exec rm` with the paths and names of the search.
    return [self, ...findRuns(args).filter((words) => posix.basename(words[0] ?? "") !== "rm").flatMap(run)];
  }
  return [self];
}

/** Every command that a command line runs, also in substitutions, `sh -c` and `find -exec`. */
export function shellCommands(line: string): ShellCommand[] {
  return parse(line).commands.flatMap(expand);
}

/**
 * The words of every command that a line runs, and of the pieces of its text between
 * `separators`. A quoted string or a heredoc can hold a script for another shell or host. A piece
 * can only add a false alarm. It never hides a command.
 */
export function commandsAndText(line: string, separators: RegExp): string[][] {
  const pieces = line.split(separators).map((p) => p.trim().replace(/^\(+|\)+$/g, "").trim()).filter(Boolean);
  return [...shellCommands(line).map((c) => c.words), ...pieces.flatMap((piece) => {
    const [first, ...rest] = piece.split(/\s+/);
    const words = [first.replace(/^['"]?(?:\S*\/)?rm['"]?$/, "rm"), ...rest.map((w) => w.replace(/['"]/g, ""))];
    return /^(?:sudo|command|env)$/.test(first) ? shellCommands(words.join(" ")).map((c) => c.words) : [words];
  })];
}

/** The targets of `rm` with a recursive flag, or undefined for any other command. */
export function recursiveRm([name, ...args]: string[]): string[] | undefined {
  if (name !== "rm") return;
  const end = args.includes("--") ? args.indexOf("--") : args.length;
  const flags = args.slice(0, end).filter((w) => w.startsWith("-"));
  if (!flags.some((w) => /^(?:--recursive|-[a-zA-Z]*[rR][a-zA-Z]*)$/.test(w))) return;
  return [...args.slice(0, end).filter((w) => !w.startsWith("-")), ...args.slice(end + 1)];
}

/**
 * What `find` deletes with `-delete` or `-exec rm`, or undefined when it deletes nothing.
 * `name` is the `-name` value that limits the whole search.
 */
export function findDeletion([command, ...args]: string[]): { paths: string[]; name?: string } | undefined {
  if (command !== "find") return;
  if (!args.includes("-delete") && !findRuns(args).some((words) => posix.basename(words[0] ?? "") === "rm")) return;
  const from = afterOptions(args, 0, /^-f$/);
  const length = args.slice(from).findIndex((w) => /^[-(!]/.test(w));
  const names = args.flatMap((w, at) => (w === "-name" ? [args[at + 1] ?? ""] : []));
  const limited = names.length === 1 && !args.some((w) => /^(?:!|-not|-o|-or|,)$/.test(w));
  return { paths: args.slice(from, length < 0 ? args.length : from + length), name: limited ? names[0] : undefined };
}

/** The commands after `-exec` and its variants in the arguments of `find`. */
function findRuns(args: string[]): string[][] {
  return args.flatMap((arg, at) => {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(arg)) return [];
    const words = args.slice(at + 1);
    const end = words.findIndex((w) => w === ";" || w === "+");
    return [end < 0 ? words : words.slice(0, end)];
  });
}
