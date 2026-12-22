// Shows the signed-in ChatGPT account and its subscription usage limits in Pi's footer.
// Active only when the current model is `openai/*` or `openai-codex/*` with OAuth.
// OpenAI rejects the `openai` OAuth token on chatgpt.com usage endpoints, so this reads
// https://chatgpt.com/backend-api/wham/usage using Pi's `openai-codex` OAuth login.
// Only the `openai-codex` token carries the account email.
// `/usage reset` uses one ChatGPT usage limit reset, like Codex CLI's `/usage`, through the
// same backend endpoints (openai/codex `codex-rs/backend-client/src/client/rate_limit_resets.rs`).
import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "chatgpt-usage";
/** `pi.events` channel that carries each fetched `UsageSnapshot` to other extensions. */
export const USAGE_EVENT = "chatgpt-usage:usage";
const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const APPS_URL = "https://chatgpt.com/backend-api/wham/usage/chatpass/apps";
const RESET_CREDITS_URL = "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits";
const RESET_CONSUME_URL = `${RESET_CREDITS_URL}/consume`;
const JWT_AUTH_CLAIM = "https://api.openai.com/auth";
const JWT_PROFILE_CLAIM = "https://api.openai.com/profile";
const CLIENT_ID_RE = /^oaiapp_[a-zA-Z0-9_-]+$/;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 128_000;
const TURN_REFRESH_MIN_MS = 60_000;
const AUTO_REFRESH_MS = 15 * 60_000;
const UI_TICK_MS = 60_000;

export interface UsageWindow {
  label: string;
  usedPercent: number;
  resetAt: number; // Unix seconds, 0 if unknown
}

export interface UsageSnapshot {
  email?: string;
  planType?: string;
  rateLimited: boolean;
  /** Usage limit resets the account can use; undefined if the backend did not say. */
  resetCredits?: number;
  windows: UsageWindow[];
  fetchedAt: number; // epoch ms
}

type UsageState =
  | { status: "ok"; snapshot: UsageSnapshot }
  | { status: "mismatch" };

type ThemeColor = "dim" | "accent" | "warning" | "error";
export type ColorFn = (color: ThemeColor, text: string) => string;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function decodeJwtClaims(token: string): Record<string, unknown> | undefined {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    return asRecord(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")));
  } catch {
    return undefined;
  }
}

/** Extract ChatGPT workspace/account ID from an openai-codex OAuth JWT. */
export function decodeAccountId(token: string): string | undefined {
  const auth = asRecord(decodeJwtClaims(token)?.[JWT_AUTH_CLAIM]);
  const id = auth?.chatgpt_account_id;
  return typeof id === "string" && id.trim().length > 0 ? id.trim() : undefined;
}

/** Extract the account email from an openai-codex OAuth JWT. The `openai` token has none. */
export function decodeEmail(token: string): string | undefined {
  const email = asRecord(decodeJwtClaims(token)?.[JWT_PROFILE_CLAIM])?.email;
  return typeof email === "string" && email.includes("@") ? email.trim() : undefined;
}

/** Extract the dynamic app registration ID (`oaiapp_*`) from an openai OAuth JWT. */
export function decodeOpenAIClientId(token: string): string | undefined {
  const id = decodeJwtClaims(token)?.client_id;
  return typeof id === "string" && CLIENT_ID_RE.test(id) ? id : undefined;
}

/** Verify the active `openai` app registration belongs to the `openai-codex` account. */
export function hasMatchingAppRegistration(payload: unknown, clientId: string): boolean {
  const items = asRecord(payload)?.items;
  if (!Array.isArray(items)) return false;
  return items.some((item) => asRecord(item)?.id === clientId);
}

export function windowLabel(windowSeconds: number | undefined, fallback: string): string {
  if (!windowSeconds || windowSeconds <= 0) return fallback;
  const hours = Math.round(windowSeconds / 3600);
  if (hours >= 24 && hours % 24 === 0) return `${hours / 24}d`;
  if (hours >= 1) return `${hours}h`;
  return `${Math.max(1, Math.round(windowSeconds / 60))}m`;
}

function parseWindow(raw: unknown, fallbackLabel: string, nowSec: number): UsageWindow | undefined {
  const obj = asRecord(raw);
  if (!obj) return undefined;
  const used = finiteNumber(obj.used_percent);
  if (used === undefined || used < 0 || used > 100) return undefined;

  const limitSeconds = finiteNumber(obj.limit_window_seconds);
  const resetAtRaw = finiteNumber(obj.reset_at);
  const resetAfter = finiteNumber(obj.reset_after_seconds);
  const resetAt =
    resetAtRaw && resetAtRaw > 0
      ? Math.round(resetAtRaw)
      : resetAfter && resetAfter > 0
        ? nowSec + Math.round(resetAfter)
        : 0;

  return {
    label: windowLabel(limitSeconds, fallbackLabel),
    usedPercent: Math.round(used),
    resetAt,
  };
}

export function parseUsageResponse(payload: unknown, nowMs = Date.now()): UsageSnapshot | undefined {
  const root = asRecord(payload);
  const rateLimit = asRecord(root?.rate_limit);
  if (!rateLimit) return undefined;

  const nowSec = Math.round(nowMs / 1000);
  const windows: UsageWindow[] = [];
  const primary = parseWindow(rateLimit.primary_window, "5h", nowSec);
  if (primary) windows.push(primary);
  const secondary = parseWindow(rateLimit.secondary_window, "7d", nowSec);
  if (secondary) windows.push(secondary);
  if (windows.length === 0) return undefined;

  const planType = typeof root?.plan_type === "string" && root.plan_type.trim() ? root.plan_type.trim() : undefined;
  const resetCredits = parseResetCreditCount(root?.rate_limit_reset_credits);
  return {
    planType,
    ...(resetCredits === undefined ? {} : { resetCredits }),
    rateLimited: rateLimit.limit_reached === true,
    windows,
    fetchedAt: nowMs,
  };
}

/** Read `available_count` from a `rate_limit_reset_credits` summary or details object. */
export function parseResetCreditCount(raw: unknown): number | undefined {
  const count = finiteNumber(asRecord(raw)?.available_count);
  return count !== undefined && count >= 0 ? Math.floor(count) : undefined;
}

export type ResetOutcome = "reset" | "nothing_to_reset" | "no_credit" | "already_redeemed";

const RESET_OUTCOME_MESSAGES: Record<ResetOutcome, { text: string; level: "info" | "warning" }> = {
  reset: { text: "Usage limits reset.", level: "info" },
  nothing_to_reset: { text: "Nothing to reset. No reset was used.", level: "info" },
  no_credit: { text: "No usage limit reset is available.", level: "warning" },
  already_redeemed: { text: "This reset was already used.", level: "warning" },
};

/** Map a consume response to a user message. Unknown codes are reported, not guessed. */
export function describeResetOutcome(payload: unknown): { text: string; level: "info" | "warning" } {
  const root = asRecord(payload);
  const code = root?.code;
  const known = typeof code === "string" ? RESET_OUTCOME_MESSAGES[code as ResetOutcome] : undefined;
  if (!known) return { text: `Unexpected reset response (code: ${String(code)}).`, level: "warning" };
  const windows = finiteNumber(root?.windows_reset);
  return code === "reset" && windows && windows > 0
    ? { text: `Usage limits reset (${windows} window${windows === 1 ? "" : "s"}).`, level: known.level }
    : known;
}

export function formatDuration(resetAtSec: number, nowSec: number): string | undefined {
  if (resetAtSec <= 0) return undefined;
  const remaining = resetAtSec - nowSec;
  if (remaining <= 0) return "now";
  if (remaining < 3600) return `${Math.max(1, Math.ceil(remaining / 60))}m`;
  if (remaining < 48 * 3600) {
    const hours = remaining / 3600;
    return hours >= 10 ? `${Math.round(hours)}h` : `${hours.toFixed(1)}h`;
  }
  const days = Math.floor(remaining / 86400);
  const hours = Math.round((remaining % 86400) / 3600);
  return hours > 0 && hours < 24 ? `${days}d${hours}h` : `${days}d`;
}

export function usageColor(usedPercent: number, rateLimited: boolean): ThemeColor {
  if (rateLimited || usedPercent >= 90) return "error";
  if (usedPercent >= 75) return "warning";
  if (usedPercent >= 50) return "accent";
  return "dim";
}

export function formatFooter(snapshot: UsageSnapshot, fg: ColorFn, nowMs = Date.now()): string {
  const nowSec = Math.round(nowMs / 1000);
  const sep = fg("dim", " · ");
  const parts = snapshot.windows.map((w) => {
    const color = usageColor(w.usedPercent, snapshot.rateLimited);
    const reset = formatDuration(w.resetAt, nowSec);
    const pct = fg(color, `${w.usedPercent}%`);
    return reset
      ? `${fg("dim", `${w.label} `)}${pct}${fg("dim", ` (${reset})`)}`
      : `${fg("dim", `${w.label} `)}${pct}`;
  });
  if (snapshot.rateLimited) {
    parts.unshift(fg("error", "limited"));
  }
  if (snapshot.email) {
    parts.unshift(fg("dim", snapshot.email));
  }
  return parts.join(sep);
}

export function formatNotice(snapshot: UsageSnapshot, nowMs = Date.now()): string {
  const nowSec = Math.round(nowMs / 1000);
  const plan = snapshot.planType ? `ChatGPT (${snapshot.planType})` : "ChatGPT";
  const header = snapshot.email ? `${plan} ${snapshot.email}` : plan;
  const parts = snapshot.windows.map((w) => {
    const reset = formatDuration(w.resetAt, nowSec);
    return reset ? `${w.label}: ${w.usedPercent}% (resets in ${reset})` : `${w.label}: ${w.usedPercent}%`;
  });
  if (snapshot.rateLimited) parts.push("rate limited");
  if (snapshot.resetCredits) {
    parts.push(`${snapshot.resetCredits} limit reset${snapshot.resetCredits === 1 ? "" : "s"} available (/usage reset)`);
  }
  return `${header} — ${parts.join(" · ")}`;
}

async function readBoundedText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("Usage response exceeded size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function fetchCodexJson(
  url: string,
  token: string,
  accountId: string,
  signal: AbortSignal,
  body?: Record<string, unknown>,
): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "ChatGPT-Account-Id": accountId,
    Accept: "application/json",
  };
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await readBoundedText(response);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return JSON.parse(text);
}

/** Run `work` with a signal that aborts after FETCH_TIMEOUT_MS or when `parentSignal` aborts. */
async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>, parentSignal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  timeout.unref?.();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timeout);
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

function fetchCodexUsage(
  codexToken: string,
  accountId: string,
  openaiClientId: string | undefined,
  parentSignal?: AbortSignal,
): Promise<UsageState> {
  return withTimeout(async (signal) => {
    const [usagePayload, appsPayload] = await Promise.all([
      fetchCodexJson(USAGE_URL, codexToken, accountId, signal),
      openaiClientId ? fetchCodexJson(APPS_URL, codexToken, accountId, signal) : Promise.resolve(undefined),
    ]);
    if (openaiClientId && !hasMatchingAppRegistration(appsPayload, openaiClientId)) {
      return { status: "mismatch" };
    }
    const snapshot = parseUsageResponse(usagePayload);
    if (!snapshot) throw new Error("Unexpected usage response shape");
    return { status: "ok", snapshot };
  }, parentSignal);
}

const SIGN_IN_HINT =
  "Sign in to OpenAI Codex (legacy) via /login with the same ChatGPT account to read subscription limits.";

async function codexAuth(
  ctx: Pick<ExtensionContext, "modelRegistry">,
): Promise<{ codexToken: string; accountId: string } | undefined> {
  const codexToken = await ctx.modelRegistry.getApiKeyForProvider("openai-codex");
  const accountId = codexToken ? decodeAccountId(codexToken) : undefined;
  return codexToken && accountId ? { codexToken, accountId } : undefined;
}

const SUBSCRIPTION_PROVIDERS = new Set(["openai", "openai-codex"]);

export function isActiveOpenAISubscription(ctx: Pick<ExtensionContext, "model" | "modelRegistry">): boolean {
  return SUBSCRIPTION_PROVIDERS.has(ctx.model?.provider ?? "") && ctx.modelRegistry.isUsingOAuth(ctx.model!);
}

export default function (pi: ExtensionAPI) {
  registerUsage(pi, { footerOnly: false });
}

export function registerUsage(pi: ExtensionAPI, { footerOnly }: { footerOnly: boolean }) {
  let latestCtx: ExtensionContext | undefined;
  let state: UsageState | undefined;
  let lastAttemptAt = 0;
  let inFlight: AbortController | undefined;
  let autoTimer: ReturnType<typeof setInterval> | undefined;
  let uiTimer: ReturnType<typeof setInterval> | undefined;

  function render(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    if (!isActiveOpenAISubscription(ctx) || !state) {
      ctx.ui.setStatus(STATUS_KEY, undefined);
      return;
    }
    if (state.status === "mismatch") {
      ctx.ui.setStatus(STATUS_KEY, ctx.ui.theme.fg("warning", "usage: account mismatch"));
      return;
    }
    ctx.ui.setStatus(STATUS_KEY, formatFooter(state.snapshot, (color, text) => ctx.ui.theme.fg(color, text)));
  }

  function hasExpiredWindow(nowMs = Date.now()): boolean {
    if (state?.status !== "ok") return false;
    const nowSec = Math.round(nowMs / 1000);
    return state.snapshot.windows.some((w) => w.resetAt > 0 && w.resetAt <= nowSec);
  }

  async function refresh(ctx: ExtensionContext, options: { force?: boolean; notify?: boolean } = {}) {
    latestCtx = ctx;
    if (!isActiveOpenAISubscription(ctx)) {
      render(ctx);
      if (options.notify && ctx.hasUI) {
        ctx.ui.notify("ChatGPT usage is only active for OpenAI ChatGPT subscription models.", "info");
      }
      return;
    }

    const now = Date.now();
    if (!options.force && state?.status === "ok" && now - lastAttemptAt < TURN_REFRESH_MIN_MS) {
      render(ctx);
      return;
    }

    const [auth, openaiToken] = await Promise.all([
      codexAuth(ctx),
      ctx.modelRegistry.getApiKeyForProvider("openai"),
    ]);
    if (!auth) {
      render(ctx);
      if (options.notify && ctx.hasUI) ctx.ui.notify(SIGN_IN_HINT, "warning");
      return;
    }
    const { codexToken, accountId } = auth;

    // With an `openai` model, check that both logins are the same account. With an
    // `openai-codex` model, the usage token is the model's own token.
    const openaiClientId = ctx.model?.provider === "openai" && openaiToken
      ? decodeOpenAIClientId(openaiToken)
      : undefined;
    lastAttemptAt = now;

    inFlight?.abort();
    const controller = new AbortController();
    inFlight = controller;

    try {
      const next = await fetchCodexUsage(codexToken, accountId, openaiClientId, controller.signal);
      if (inFlight !== controller) return;
      if (!footerOnly && next.status === "ok") next.snapshot.email = decodeEmail(codexToken);
      state = next;
      if (next.status === "ok") pi.events.emit(USAGE_EVENT, next.snapshot);
      render(ctx);
      if (options.notify && ctx.hasUI) {
        if (next.status === "mismatch") {
          ctx.ui.notify(
            "OpenAI and OpenAI Codex (legacy) are signed into different ChatGPT accounts. Run /login → OpenAI Codex (legacy) for the active account.",
            "warning",
          );
        } else {
          ctx.ui.notify(formatNotice(next.snapshot), "info");
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (options.notify && ctx.hasUI) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(`Could not fetch ChatGPT usage (${message}).`, "warning");
      }
    } finally {
      if (inFlight === controller) inFlight = undefined;
    }
  }

  function stopTimers() {
    if (autoTimer) clearInterval(autoTimer);
    if (uiTimer) clearInterval(uiTimer);
    autoTimer = undefined;
    uiTimer = undefined;
  }

  function startTimers() {
    stopTimers();
    autoTimer = setInterval(() => {
      if (latestCtx && isActiveOpenAISubscription(latestCtx)) {
        void refresh(latestCtx, { force: true });
      }
    }, AUTO_REFRESH_MS);
    autoTimer.unref?.();

    uiTimer = setInterval(() => {
      if (!latestCtx || !isActiveOpenAISubscription(latestCtx)) return;
      if (hasExpiredWindow()) {
        void refresh(latestCtx);
      } else {
        render(latestCtx);
      }
    }, UI_TICK_MS);
    uiTimer.unref?.();
  }

  pi.on("session_start", (_event, ctx) => {
    latestCtx = ctx;
    startTimers();
    void refresh(ctx, { force: true });
  });

  pi.on("model_select", async (_event, ctx) => {
    latestCtx = ctx;
    if (!isActiveOpenAISubscription(ctx)) {
      render(ctx);
      return;
    }
    if (state) render(ctx);
    await refresh(ctx);
  });

  pi.on("agent_end", async (_event, ctx) => {
    latestCtx = ctx;
    if (isActiveOpenAISubscription(ctx)) {
      await refresh(ctx);
    }
  });

  pi.on("session_shutdown", () => {
    inFlight?.abort();
    inFlight = undefined;
    stopTimers();
    latestCtx = undefined;
  });

  /** Use one usage limit reset after the user confirms. Never runs without a UI. */
  async function useLimitReset(ctx: ExtensionCommandContext) {
    if (!ctx.hasUI) return;
    const auth = await codexAuth(ctx);
    if (!auth) {
      ctx.ui.notify(SIGN_IN_HINT, "warning");
      return;
    }
    const { codexToken, accountId } = auth;
    try {
      const details = await withTimeout((signal) => fetchCodexJson(RESET_CREDITS_URL, codexToken, accountId, signal));
      const available = parseResetCreditCount(details) ?? 0;
      if (available === 0) {
        ctx.ui.notify(RESET_OUTCOME_MESSAGES.no_credit.text, "info");
        return;
      }
      const email = decodeEmail(codexToken);
      const usage = state?.status === "ok" ? `\nCurrent usage: ${formatNotice(state.snapshot)}` : "";
      const confirmed = await ctx.ui.confirm(
        "Use a usage limit reset?",
        `Account: ${email ?? accountId}\nAvailable resets: ${available}${usage}\n\n` +
          "This resets the Codex usage windows and uses 1 reset. You cannot undo this.",
      );
      if (!confirmed) return;
      const result = await withTimeout((signal) =>
        fetchCodexJson(RESET_CONSUME_URL, codexToken, accountId, signal, { redeem_request_id: randomUUID() }),
      );
      const { text, level } = describeResetOutcome(result);
      ctx.ui.notify(text, level);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.ui.notify(`Usage limit reset failed (${message}). Check /usage before you try again.`, "warning");
    }
    await refresh(ctx, { force: true });
  }

  if (footerOnly) return;

  pi.registerCommand("usage", {
    description: "Show OpenAI ChatGPT subscription usage; `/usage reset` uses a usage limit reset",
    getArgumentCompletions: (prefix) =>
      "reset".startsWith(prefix.trim()) ? [{ value: "reset", label: "reset", description: "Use a usage limit reset" }] : null,
    handler: async (args, ctx) => {
      const sub = args.trim();
      if (sub === "reset") return useLimitReset(ctx);
      if (sub) {
        if (ctx.hasUI) ctx.ui.notify(`Unknown argument "${sub}". Use /usage or /usage reset.`, "warning");
        return;
      }
      await refresh(ctx, { force: true, notify: true });
    },
  });
}
