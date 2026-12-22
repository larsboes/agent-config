import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decodeAccountId,
  decodeEmail,
  decodeOpenAIClientId,
  describeResetOutcome,
  formatDuration,
  formatFooter,
  formatNotice,
  hasMatchingAppRegistration,
  isActiveOpenAISubscription,
  parseResetCreditCount,
  parseUsageResponse,
  usageColor,
  windowLabel,
} from "./chatgpt-usage.ts";

function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

describe("decodeAccountId", () => {
  it("extracts chatgpt_account_id from the OpenAI auth claim", () => {
    const token = fakeJwt({
      "https://api.openai.com/auth": { chatgpt_account_id: "acct_123" },
    });
    assert.equal(decodeAccountId(token), "acct_123");
  });

  it("returns undefined for missing claims or malformed tokens", () => {
    assert.equal(decodeAccountId("not-a-jwt"), undefined);
    assert.equal(decodeAccountId(fakeJwt({ sub: "user_1" })), undefined);
    assert.equal(decodeAccountId(fakeJwt({ "https://api.openai.com/auth": { chatgpt_account_id: "   " } })), undefined);
  });
});

describe("decodeEmail", () => {
  it("extracts the email from the OpenAI profile claim", () => {
    const token = fakeJwt({ "https://api.openai.com/profile": { email: "a@example.com" } });
    assert.equal(decodeEmail(token), "a@example.com");
  });

  it("returns undefined for an openai token without a profile claim", () => {
    assert.equal(decodeEmail(fakeJwt({ client_id: "oaiapp_x" })), undefined);
    assert.equal(decodeEmail("not-a-jwt"), undefined);
  });
});

describe("account mismatch guard", () => {
  it("extracts valid oaiapp_* client_id from openai OAuth JWT", () => {
    assert.equal(decodeOpenAIClientId(fakeJwt({ client_id: "oaiapp_abc-123_XYZ" })), "oaiapp_abc-123_XYZ");
    assert.equal(decodeOpenAIClientId(fakeJwt({ client_id: "other_client" })), undefined);
    assert.equal(decodeOpenAIClientId("not-a-jwt"), undefined);
  });

  it("matches only when the active client_id exists in chatpass apps", () => {
    const payload = { items: [{ id: "oaiapp_one" }, { id: "oaiapp_two" }] };
    assert.equal(hasMatchingAppRegistration(payload, "oaiapp_two"), true);
    assert.equal(hasMatchingAppRegistration(payload, "oaiapp_other"), false);
    assert.equal(hasMatchingAppRegistration({}, "oaiapp_one"), false);
  });
});

describe("parseUsageResponse", () => {
  const nowMs = 1_700_000_000_000;
  const nowSec = Math.round(nowMs / 1000);

  it("parses primary and secondary windows with reset_at and plan_type", () => {
    const snapshot = parseUsageResponse(
      {
        plan_type: "plus",
        rate_limit: {
          limit_reached: false,
          primary_window: {
            used_percent: 18.4,
            limit_window_seconds: 18_000,
            reset_at: nowSec + 12_240,
          },
          secondary_window: {
            used_percent: 42,
            limit_window_seconds: 604_800,
            reset_after_seconds: 345_600,
          },
        },
      },
      nowMs,
    );

    assert.deepEqual(snapshot, {
      planType: "plus",
      rateLimited: false,
      fetchedAt: nowMs,
      windows: [
        { label: "5h", usedPercent: 18, resetAt: nowSec + 12_240 },
        { label: "7d", usedPercent: 42, resetAt: nowSec + 345_600 },
      ],
    });
  });

  it("rejects malformed or out-of-range windows instead of inventing 0%", () => {
    assert.equal(parseUsageResponse(null, nowMs), undefined);
    assert.equal(parseUsageResponse({ rate_limit: {} }, nowMs), undefined);
    assert.equal(
      parseUsageResponse({ rate_limit: { primary_window: { used_percent: 150 } } }, nowMs),
      undefined,
    );
    assert.equal(
      parseUsageResponse({ rate_limit: { primary_window: { used_percent: -1 } } }, nowMs),
      undefined,
    );
  });

  it("handles a single weekly window without fabricating a second row", () => {
    const snapshot = parseUsageResponse(
      {
        rate_limit: {
          limit_reached: true,
          primary_window: {
            used_percent: 100,
            limit_window_seconds: 604_800,
            reset_at: nowSec + 86_400,
          },
        },
      },
      nowMs,
    );
    assert.equal(snapshot?.rateLimited, true);
    assert.equal(snapshot?.windows.length, 1);
    assert.equal(snapshot?.windows[0]?.label, "7d");
  });
});

describe("formatting", () => {
  it("formats durations cleanly across minutes, hours, and days", () => {
    assert.equal(formatDuration(0, 1000), undefined);
    assert.equal(formatDuration(1000, 1000), "now");
    assert.equal(formatDuration(1000 + 25 * 60, 1000), "25m");
    assert.equal(formatDuration(1000 + 3.4 * 3600, 1000), "3.4h");
    assert.equal(formatDuration(1000 + 14 * 3600, 1000), "14h");
    assert.equal(formatDuration(1000 + 3 * 86_400 + 5 * 3600, 1000), "3d5h");
    assert.equal(formatDuration(1000 + 4 * 86_400, 1000), "4d");
  });

  it("formats window labels", () => {
    assert.equal(windowLabel(18_000, "5h"), "5h");
    assert.equal(windowLabel(604_800, "7d"), "7d");
    assert.equal(windowLabel(900, "5h"), "15m");
  });

  it("applies usage color thresholds and formats footer/notice text", () => {
    assert.equal(usageColor(20, false), "dim");
    assert.equal(usageColor(55, false), "accent");
    assert.equal(usageColor(80, false), "warning");
    assert.equal(usageColor(95, false), "error");
    assert.equal(usageColor(10, true), "error");

    const nowMs = 1_700_000_000_000;
    const nowSec = Math.round(nowMs / 1000);
    const snapshot = {
      planType: "plus",
      rateLimited: false,
      fetchedAt: nowMs,
      windows: [
        { label: "5h", usedPercent: 18, resetAt: nowSec + 12_240 },
        { label: "7d", usedPercent: 80, resetAt: nowSec + 4 * 86_400 },
      ],
    };

    const plain = formatFooter(snapshot, (_c, text) => text, nowMs);
    assert.equal(plain, "5h 18% (3.4h) · 7d 80% (4d)");

    const limited = formatFooter({ ...snapshot, rateLimited: true }, (_c, text) => text, nowMs);
    assert.ok(limited.startsWith("limited · "));

    const withEmail = formatFooter({ ...snapshot, email: "a@example.com" }, (_c, text) => text, nowMs);
    assert.equal(withEmail, "a@example.com · 5h 18% (3.4h) · 7d 80% (4d)");

    assert.equal(
      formatNotice(snapshot, nowMs),
      "ChatGPT (plus) — 5h: 18% (resets in 3.4h) · 7d: 80% (resets in 4d)",
    );
  });
});

describe("isActiveOpenAISubscription", () => {
  it("matches only openai and openai-codex models authenticated via OAuth", () => {
    const oauthCtx = {
      model: { provider: "openai" } as never,
      modelRegistry: { isUsingOAuth: () => true } as never,
    };
    const apiKeyCtx = {
      model: { provider: "openai" } as never,
      modelRegistry: { isUsingOAuth: () => false } as never,
    };
    const codexCtx = {
      model: { provider: "openai-codex" } as never,
      modelRegistry: { isUsingOAuth: () => true } as never,
    };
    const noModelCtx = {
      model: undefined,
      modelRegistry: { isUsingOAuth: () => true } as never,
    };

    assert.equal(isActiveOpenAISubscription(oauthCtx), true);
    assert.equal(isActiveOpenAISubscription(apiKeyCtx), false);
    assert.equal(isActiveOpenAISubscription(codexCtx), true);
    assert.equal(isActiveOpenAISubscription(noModelCtx), false);
  });
});

describe("usage limit resets", () => {
  it("reads available_count from usage and details payloads", () => {
    assert.equal(parseResetCreditCount({ available_count: 2 }), 2);
    assert.equal(parseResetCreditCount({ credits: [], available_count: 0 }), 0);
    assert.equal(parseResetCreditCount({ available_count: -1 }), undefined);
    assert.equal(parseResetCreditCount(undefined), undefined);
    const snapshot = parseUsageResponse({
      rate_limit: { primary_window: { used_percent: 100, limit_window_seconds: 18000 } },
      rate_limit_reset_credits: { available_count: 1 },
    });
    assert.equal(snapshot?.resetCredits, 1);
    assert.match(formatNotice(snapshot!), /1 limit reset available \(\/usage reset\)/);
  });

  it("omits the reset hint when the backend reports none", () => {
    const snapshot = parseUsageResponse({
      rate_limit: { primary_window: { used_percent: 10 } },
      rate_limit_reset_credits: { available_count: 0 },
    });
    assert.doesNotMatch(formatNotice(snapshot!), /reset available/);
  });

  it("maps consume outcomes and reports unknown codes", () => {
    assert.deepEqual(describeResetOutcome({ code: "reset", windows_reset: 2 }), {
      text: "Usage limits reset (2 windows).",
      level: "info",
    });
    assert.equal(describeResetOutcome({ code: "nothing_to_reset" }).level, "info");
    assert.equal(describeResetOutcome({ code: "no_credit" }).level, "warning");
    assert.equal(describeResetOutcome({ code: "already_redeemed" }).level, "warning");
    assert.match(describeResetOutcome({ code: "surprise" }).text, /Unexpected reset response/);
    assert.match(describeResetOutcome(null).text, /Unexpected reset response/);
  });
});
