import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { commandsAndText, findDeletion, recursiveRm } from "./shell.ts";

/**
 * Extra rules for one folder of private notes (a "vault"), from guard.json in the private overlay:
 * {"vault": "~/Notes", "protected": ["Inbox/Credentials"]}. `protected` holds paths inside the
 * vault that no agent may read or change. `addresses` holds web addresses that no agent may open,
 * such as "https://notes.example/people". Without guard.json no vault rule applies. A guard.json
 * that cannot be read throws, and every guard then blocks the call.
 */
export interface Vault {
  root: string;
  protected: string[];
  addresses: URL[];
}

const normal = (text: string) => text.normalize("NFC").toLowerCase();
const expand = (path: string) => path.replace(/^~(?=\/|$)/, homedir());

export type Agent = "claude" | "pi" | "agy" | "codex";
/** The lists in guard.json, and the agents that each may name. Pi has no Auto mode that reviews commands. */
const LISTS = {
  light: ["claude", "pi", "agy", "codex"],
  auto: ["claude", "agy", "codex"],
} satisfies Record<string, Agent[]>;

function readGuard(): Record<string, unknown> | undefined {
  const overlay = expand(process.env.AGENT_CONFIG_PRIVATE || "~/.config/agent-config");
  let text: string;
  try {
    text = readFileSync(join(overlay, "guard.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  return JSON.parse(text) as Record<string, unknown>;
}

function listed(list: keyof typeof LISTS, agent: Agent): boolean {
  const names = readGuard()?.[list] ?? [];
  if (!Array.isArray(names) || !names.every((name) => (LISTS[list] as unknown[]).includes(name))) {
    throw new Error(`\`${list}\` in guard.json needs a list of agents: ${LISTS[list].join(", ")}`);
  }
  return names.includes(agent);
}

/** Whether the agent gets the lighter rules (./light-rules.ts). Without a list, every agent keeps the strict rules. */
export function isLight(agent: Agent): boolean {
  return [listed("light", agent), listed("auto", agent)].includes(true);
}

/**
 * Whether the agent's own Auto mode judges a risky command, so that the guard only protects secrets and the vault.
 * `mode` is the permission mode that Claude Code and Codex report. Without permission checks nobody judges the
 * command, so the lighter rules apply. Antigravity reports no mode.
 */
export function isReviewed(agent: Agent, mode?: string): boolean {
  return listed("auto", agent) && mode !== "bypassPermissions";
}

export function loadVault(): Vault | undefined {
  const config = readGuard();
  if (!config || ((config.light || config.auto) && !("vault" in config || "protected" in config || "addresses" in config))) return;
  const paths = config.protected ?? [];
  const addresses = config.addresses ?? [];
  if (typeof config.vault !== "string" || !config.vault || !Array.isArray(paths) ||
      !paths.every((p) => typeof p === "string" && p.replace(/^\/+|\/+$/g, ""))) {
    throw new Error("guard.json needs a `vault` path and a `protected` list of paths inside it");
  }
  if (!Array.isArray(addresses) || !addresses.every((a) => typeof a === "string" && /^https?:\/\/[^/]+\/[^/?#]/.test(a))) {
    throw new Error("`addresses` in guard.json needs web addresses with a path");
  }
  return {
    root: resolve(expand(config.vault)),
    protected: paths.map((p) => normal(p.replace(/^\/+|\/+$/g, ""))),
    addresses: addresses.map((a) => new URL(a.replace(/\/+$/, ""))),
  };
}

function isProtected(path: string, root: string, vault: Vault) {
  const rel = relative(normal(root), normal(path));
  return vault.protected.some((p) => rel === p || rel.startsWith(p + "/"));
}

function inside(path: string, root: string) {
  const rel = relative(normal(root), normal(path));
  return rel !== ".." && !rel.startsWith(".." + sep);
}

export function gatedPath(raw: string, cwd: string, vault = loadVault()): boolean {
  if (!vault) return false;
  const { root } = vault;
  const path = raw.replace(/^@/, "").replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ");
  const gated = (p: string) => isProtected(p, root, vault);
  try {
    let candidate = resolve(cwd, path.startsWith("file://") ? fileURLToPath(path)
      : expand(path));
    if (gated(candidate)) return true;
    const target = candidate;
    // A proposed file can be missing under a symlink to a protected folder.
    for (;;) {
      try {
        const canonical = resolve(realpathSync(candidate), relative(candidate, target));
        if (gated(canonical)) return true;
        if (canonical === target || !existsSync(root)) return false;
        return isProtected(canonical, realpathSync(root), vault);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTDIR") return true;
        const parent = dirname(candidate);
        if (candidate === parent) return true;
        candidate = parent;
      }
    }
  } catch {
    return true;
  }
}

// Programs that show an agent what a web address holds.
const CLIENT = /(?:^|[;&|()\n`]|\b(?:command|time|xargs|do|then))\s*(?:\S*\/)?(?:curl|wget|xh|https?|interceptor|playwright-cli|agent-browser|defuddle)\s/;

/**
 * Finds the address with its host, and its path after a shell value such as `$URL/people`, because scripts keep
 * the host in a variable. It prevents a careless read. A program that builds the address itself gets past it.
 */
function opensAddress(command: string, addresses: URL[]): boolean {
  if (!addresses.length || !CLIENT.test(command)) return false;
  const text = normal(command);
  return addresses.some(({ host, pathname }) =>
    text.split(normal(decodeURI(pathname))).some((before, i, parts) =>
      i < parts.length - 1 && /^(?:[\/?#\s'"`;|&()<>]|$)/.test(parts[i + 1]!) &&
      (before.endsWith(normal(host)) || /(?:\$\w+|\$\{[^}]*\}|\$\([^()]*\)|`[^`]*`)["']?$/.test(before))));
}

export function vaultDenial(command: string, cwd: string, vault = loadVault()): string | undefined {
  if (!vault) return;
  if (opensAddress(command, vault.addresses)) return "guard.json protects this web address.";
  // Match text as well as words: a path with a space spans several words. A one-part path such as
  // "Private" is common, so its text counts only after the name of the vault folder.
  const text = normal(command).replaceAll("\\ ", " ");
  const named = vault.protected.some((p) =>
    [`${basename(normal(vault.root))}/${p}`, ...(p.includes("/") ? [p] : [])].some((path) =>
      text.split(path).slice(1).some((rest) => /^(?:[\/\s'";|&()<>]|$)/.test(rest))));
  if (named || command.split(/[\s'";|&()<>]+/).some((word) =>
    vault.protected.some((p) => normal(word).includes(basename(p))) && gatedPath(word, cwd, vault))) {
    return "guard.json protects this path.";
  }
  const local = inside(cwd, vault.root);
  if (!local) return;
  for (const words of commandsAndText(command, /[;&|()\n]/)) {
    if ((words[0] === "git" && words[1] === "clean") || findDeletion(words)) {
      return "git clean and deletion with find are blocked in the vault.";
    }
    if (recursiveRm(words)) return "Recursive removal is blocked in the vault. Ask before moving files to Trash.";
  }
}
