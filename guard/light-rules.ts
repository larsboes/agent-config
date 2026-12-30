/**
 * The lighter secret rule, for the agents in the `light` list of guard.json. It blocks a command that reads a
 * secret file that exists, prints secret variables or opens a password store. ./secret-rules.ts blocks every
 * command that names such a file. That also stops notes, search patterns and commit messages.
 *
 * It prevents accidents. A file with an unusual name, or one that a script opens, gets past it.
 */

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { remoteText, RUNS_TEXT, SEPARATORS } from "./destructive-rules.ts";
import {
  blank, ENV_NAMESPACE, isSecretPath, isSecretToolPath, MESSAGE_OPTION, onlyMentionsSecretPath, printsSecret,
  REMOTE_REX_MESSAGE, RUNS_INPUT, SECRET_NAME, withoutJqFilters, withoutSetters, withoutStoredText,
} from "./secret-rules.ts";
import { commandsAndText, parse, shellCommands, type ShellCommand, type Span } from "./shell.ts";

/** Templates, public keys and lists of hosts hold no secret. */
const PUBLIC = /[._-](?:example|sample|template|dist)(?:\.\w+)?$|\.pub$|(?:^|\/)known_hosts$/i;
/** Program code and notes, such as `token.ts`. A name that starts with a dot does not count, such as `.env.js`. */
const SOURCE = /(?:^|\/)[^./][^/]*\.(?:[cm]?[jt]sx?|py|swift|svelte|vue|rs|go|rb|java|kt|html|s?css|mdx?|snap)$/;
/** Credential stores in the home folder. They count without a look at the disk. */
const STORE = /^\/(?:\.(?:ssh|gnupg|aws|kube)(?:\/|$)|\.netrc$|\.git-credentials$|\.config\/git\/credentials$)/;
const CREDENTIAL_FOLDER = /(?:^|\/)\.(?:ssh|gnupg|aws|kube)(?:\/|$)/;

/** Whether a path names a file that can hold a secret. */
function holdsSecret(path: string): boolean {
  return isSecretPath(path) && !PUBLIC.test(path) && (CREDENTIAL_FOLDER.test(path) || !SOURCE.test(path));
}

/** Whether a file tool may not open this path. A template that links to a real secret file still counts. */
export function isLightSecretPath(path: string, cwd: string): boolean {
  return isSecretToolPath(path, cwd, holdsSecret);
}

/** Stands for a shell value that is not known here. */
const VALUE = "\u0001";
const WILD = /[*?\u0001]/;

/** The folders that the command can be in. `known` is false when one depends on a value. */
function folders(commands: ShellCommand[], cwd: string): { list: string[]; known: boolean } {
  const list = [cwd];
  let known = true;
  for (const { words: [name, ...args] } of commands) {
    const at = args.findIndex((w) => /^(?:-C|--directory|--cwd)$/.test(w));
    const changes = /^(?:cd|pushd)$/.test(name ?? "");
    const target = changes ? args.find((w) => !w.startsWith("-")) ?? "~" : at < 0 ? undefined : args[at + 1];
    if (target === undefined) continue;
    const path = target.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir());
    if (/[$*?]/.test(path) || (changes && args[0] === "-")) known = false;
    else list.push(...list.map((folder) => resolve(folder, path)));
  }
  return { list: [...new Set(list)], known };
}

/** Whether a name with `*`, `?` or a shell value fits a secret file in one of the folders. */
function fitsSecret(token: string, list: string[], isWord: boolean): boolean {
  const folder = dirname(token);
  const name = basename(token);
  // The folder is not known, or the value can hold one, as in `${DIR}server.key`.
  if (WILD.test(folder) || new RegExp(`^${VALUE}[^.]`).test(name)) return isWord && holdsSecret(token.replace(/[*?\u0001]+/g, "x"));
  const shape = new RegExp(`^${name.replace(/[.+^$()|[\]\\{}]/g, "\\$&").replace(/[*\u0001]+/g, ".*").replace(/\?/g, ".")}$`);
  return list.some((base) => {
    try {
      return readdirSync(resolve(base, folder)).some((file) =>
        (!file.startsWith(".") || name.startsWith(".")) && shape.test(file) && holdsSecret(resolve(base, folder, file)));
    } catch {
      return false;
    }
  });
}

/** Commands that show names and dates, not what a file holds. */
function onlyNames({ words: [name, ...args] }: ShellCommand): boolean {
  if (/^(?:ls|test|\[|\[\[|stat|du)$/.test(name ?? "")) return true;
  if (/^(?:find|fd)$/.test(name ?? "")) return !args.some((w) => /^(?:-exec|-ok|-x$|-X$|--exec)/.test(w));
  return name === "git" && /^(?:check-ignore|ls-files|status)$/.test(args[0] ?? "");
}

/** The positions of the words that hold a search pattern or a message. */
function textWords({ words }: ShellCommand): number[] {
  const git = words[0] === "git";
  const at = git && words[1] === "-C" ? 3 : 1;
  const verb = words[at] ?? "";
  if ((git && /^(?:commit|tag|merge)$/.test(verb)) || (words[0] === "gh" && /^(?:pr|issue|release)$/.test(verb))) {
    return words.flatMap((w, i) => (MESSAGE_OPTION.test(words[i - 1] ?? "") || /^--(?:message|body|title|notes)=/.test(w) ? [i] : []));
  }
  if (git && verb === "log") return words.flatMap((w, i) => (/^--grep=/.test(w) || words[i - 1] === "--grep" ? [i] : []));
  const from = /^(?:rg|e?grep|ag|ack)$/.test(words[0] ?? "") ? 1 : git && verb === "grep" ? at + 1 : 0;
  if (!from) return [];
  // `grep -eTEXT FILE` has no pattern word, so its first plain word is a file.
  const given = words.findIndex((w) => /^(?:-[a-zA-Z]*[ef]|--regexp|--file)/.test(w));
  if (given >= 0) return words[given] === "-e" ? [given + 1] : [];
  const pattern = words.findIndex((w, i) => i >= from && !w.startsWith("-"));
  return pattern < 0 ? [] : [pattern];
}

/** Parts of the line that cannot open the file that they name. */
function harmlessParts(text: string, commands: ShellCommand[]): Span[] {
  const passesOn = shellCommands(text).some((c) => RUNS_INPUT.test(basename(c.words[0] ?? "")));
  return commands.flatMap((c) => {
    const texts = textWords(c);
    const names = onlyNames(c) && !c.nested && !passesOn;
    return c.spans.filter((_, i) => !c.words[i].includes("$()") && (names || texts.includes(i)));
  });
}

/** Words such as `row.key`, which are a property in program code. */
const PROPERTY = /^[A-Za-z_$][\w$]*(?:[?!]?\.[A-Za-z_]\w*)+$/;

/** Secret files that `text` can open. `everywhere`: the files are on another host, so each name counts. */
function secretFiles(text: string, cwd: string, everywhere = false): string[] {
  const { commands, complete } = parse(text);
  const { list, known } = folders(commands, cwd);
  const values = (part: string) =>
    part.replace(/(?<![\w/.])~(?=\/)|\$HOME\b|\$\{HOME\}/g, homedir()).replace(/\$\{[^}\s]*\}|\$\w+/g, VALUE);
  // The whole words of the shell, also the path in `HEAD:path`. A name that is part of program code is not one.
  const words = new Set(shellCommands(text).flatMap((c) => c.words.map(values).flatMap((w) => [w, w.replace(/^[^:]*:/, "")])));
  const rest = values(complete ? blank(text, harmlessParts(text, commands)) : text)
    .replace(/(credentials?|token|secret)\.(?=\s|$)/gi, "$1")
    .replace(/([^\s'"]*)\{([^{}\s]*,[^{}\s]*)\}([^\s'"]*)/g, (_, before: string, all: string, after: string) =>
      all.split(",").map((part) => before + part + after).join(" "));
  const inHistory = commands.some(({ words: w }) => w[0] === "git" && w.some((x) => /^(?:show|cat-file|archive)$/.test(x)));
  return [...new Set(rest.split(/[\s'"`|;&()<>=,:\[\]{}$\\@]+/))].filter((token) => {
    if (token.length < 3 || token.startsWith("!")) return false; // `!NAME` leaves files out of a search.
    // Program code holds patterns such as `.*?`. Without a letter, only a word of the shell can name files.
    if (WILD.test(token)) return (/\w/.test(token) || words.has(token)) && fitsSecret(token, list, words.has(token));
    if (!holdsSecret(token)) return false;
    if (token.startsWith(homedir()) && STORE.test(token.slice(homedir().length))) return true;
    if (inHistory && words.has(token)) return true;
    // `f(x).key` in program code leaves `.key`, which is no file name.
    const isName = !/^\.(?:key|pem|p12|pfx)$/.test(token);
    if (isName && (everywhere || (!known && !token.startsWith("/")))) return !PROPERTY.test(token) || words.has(token);
    return list.some((folder) => existsSync(resolve(folder, token)));
  });
}

/** Why one command prints secret variables or opens a password store, or undefined. */
function opensSecrets([name, ...args]: string[], nested: boolean): string | undefined {
  if (name === "printenv" && (!args.length || args.some((w) => SECRET_NAME.test(w)))) return "`printenv` prints secret variables";
  if (name === "env" && args.every((w, i) => /^-|^\w+=/.test(w) || /^-[uCPS]$/.test(args[i - 1] ?? ""))) {
    return "`env` prints every variable";
  }
  if (name === "bw" && /^(?:get|list|sync|export)$/.test(args[0] ?? "")) return `\`bw ${args[0]}\` reads the password store`;
  // A password that goes into a variable or another command is not shown.
  if (name === "security" && !nested) {
    const shows = /^find-\w+-password$/.test(args[0] ?? "") && args.some((w) => /^-[a-z]*[wg]$/.test(w));
    if (shows || (args[0] === "dump-keychain" && args.includes("-d"))) return `\`security ${args[0]}\` prints from the keychain`;
  }
}

/** `env | cut -d= -f1` shows the names only. */
const NAMES_ONLY = /\benv\s*\|\s*(?:cut\s+-d\s*['"]?=['"]?\s+-f\s*1(?![\d,-])|sed\s+(['"])s\/=\.\*\/\/\1)/g;

export function readsSecret(command: string, cwd: string): { blocked: boolean; reason?: string } {
  const block = (reason: string) => ({ blocked: true, reason });
  const probe = command.replace(REMOTE_REX_MESSAGE, "rex send REMOTE_MESSAGE").replace(ENV_NAMESPACE, "ENV_NAMESPACE");
  const printed = printsSecret(probe);
  if (printed) return block(printed);

  const line = probe.replace(NAMES_ONLY, "ENV_NAMES");
  const real = shellCommands(line);
  const runsText = real.some((c) => RUNS_TEXT.test(c.words[0]) || c.words.includes("ssh"));
  const opened = real.map((c) => opensSecrets(c.words, c.nested)).find(Boolean) ??
    (runsText ? commandsAndText(line, SEPARATORS).map((words) => opensSecrets(words, false)).find(Boolean) : undefined);
  if (opened) return block(opened);

  const text = withoutSetters(withoutJqFilters(withoutStoredText(probe)));
  // The files of another host are not here to look at, so there each name counts.
  const container = ({ words }: ShellCommand) => /^(?:docker|kubectl)$/.test(words[0] ?? "") && words.includes("exec");
  const remote = parse(text).commands.filter((c) => !c.nested && !c.substitutes &&
    (c.words.includes("ssh") || (c.words[0] === "rex" && c.words.includes("-S")) || container(c)));
  const files = [
    ...secretFiles(blank(text, remote.flatMap((c) => [{ start: c.start, end: c.end }, ...c.heredocs])), cwd),
    ...remoteText(text, remote.map((c) => c.words)).flatMap((t) => secretFiles(t, cwd, true)),
    ...remote.filter(container).flatMap((c) => secretFiles(c.words.slice(1).join(" "), cwd, true)),
  ];
  if (!files.length || onlyMentionsSecretPath(command, probe)) return { blocked: false };
  return block(`opens a secret file (${files.map((f) => f.replaceAll(VALUE, "…")).join(", ")})`);
}
