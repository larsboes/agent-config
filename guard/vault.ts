import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Extra rules for one folder of private notes (a "vault"), from guard.json in the private overlay:
 * {"vault": "~/Notes", "protected": ["Inbox/Credentials"]}. `protected` holds paths inside the
 * vault that no agent may read or change. Without guard.json no vault rule applies. A guard.json
 * that cannot be read throws, and every guard then blocks the call.
 */
export interface Vault {
  root: string;
  protected: string[];
}

const normal = (text: string) => text.normalize("NFC").toLowerCase();
const expand = (path: string) => path.replace(/^~(?=\/|$)/, homedir());

export function loadVault(): Vault | undefined {
  const overlay = expand(process.env.AGENT_CONFIG_PRIVATE || "~/.config/agent-config");
  let text: string;
  try {
    text = readFileSync(join(overlay, "guard.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const config = JSON.parse(text) as { vault?: unknown; protected?: unknown };
  const paths = config.protected ?? [];
  if (typeof config.vault !== "string" || !config.vault || !Array.isArray(paths) ||
      !paths.every((p) => typeof p === "string" && p.replace(/^\/+|\/+$/g, ""))) {
    throw new Error("guard.json needs a `vault` path and a `protected` list of paths inside it");
  }
  return { root: resolve(expand(config.vault)), protected: paths.map((p) => normal(p.replace(/^\/+|\/+$/g, ""))) };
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

export function vaultDenial(command: string, cwd: string, vault = loadVault()): string | undefined {
  if (!vault) return;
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
  if (/(?:^|[;&|(\n])\s*(?:git\s+clean\b|find\b[^;&|\n]*\s-delete\b)/.test(command)) {
    return "git clean and find -delete are blocked in the vault.";
  }
  for (const match of command.matchAll(/(?:^|[;&|(\n])\s*(?:(?:command|sudo|env)\s+(?:--\s+)?)*['"]?(?:[^\s;&|()'"/]+\/|\/)*rm['"]?(?=\s|$)([^;&|()\n]*)/g)) {
    for (const token of match[1].trim().split(/\s+/)) {
      const flag = token.replaceAll(/['"]/g, "");
      if (flag === "--") break;
      if (flag === "--recursive" || /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(flag)) {
        return "Recursive removal is blocked in the vault. Ask before moving files to Trash.";
      }
    }
  }
}
