/**
 * What a guard does with one shell command or path, for every agent. guard.json chooses the rules (isLight and
 * isReviewed in ./vault.ts). `deny` stops the call. `ask` needs a yes from the owner.
 */
import { destructiveReason, lightRisk } from "./destructive-rules.ts";
import { isLightSecretPath, readsSecret } from "./light-rules.ts";
import { isSecretReadCommand, isSecretToolPath } from "./secret-rules.ts";
import { isLight, isReviewed, vaultDenial, type Agent } from "./vault.ts";

export function checkCommand(command: string, cwd: string, agent: Agent, mode?: string): { deny?: string; ask?: string } {
  const light = isLight(agent);
  const denial = vaultDenial(command, cwd);
  if (denial) return { deny: denial };
  const secret = light ? readsSecret(command, cwd) : isSecretReadCommand(command, cwd);
  if (secret.blocked) return { deny: `command-guard: ${secret.reason}` };
  if (isReviewed(agent, mode)) return {};
  const risk = light ? lightRisk(command) : { ask: destructiveReason(command) };
  if ("refuse" in risk && risk.refuse) return { deny: `damage-control: ${risk.refuse}.` };
  return risk.ask ? { ask: `damage-control: ${risk.ask}.` } : {};
}

export function isGuardedPath(path: string, cwd: string, agent: Agent): boolean {
  return isLight(agent) ? isLightSecretPath(path, cwd) : isSecretToolPath(path, cwd);
}
