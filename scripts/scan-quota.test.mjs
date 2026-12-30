import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_QUOTA_CACHE_TTL_MS,
  fetchAntigravityQuota,
  fetchCodexQuota,
  findCodexInIdeExtensions,
  loadQuotaCache,
  parseAntigravityUsageJson,
  parseCodexRateLimitsResult,
  parseCodexSnapshotLines,
  readCachedQuotas,
  readCodexSnapshotQuota,
  saveQuotaCacheAtomic
} from "./scan-quota.mjs";

test("parseCodexRateLimitsResult normalizes live app-server rateLimits payload", () => {
  const result = {
    ordinaryUsageAllowed: true,
    rateLimits: {
      limitId: "codex",
      limitName: null,
      primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1798204088 },
      secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1798347716 },
      credits: { hasCredits: false, unlimited: false, balance: "0" },
      planType: "plus"
    },
    rateLimitsByLimitId: {
      codex: {
        limitId: "codex",
        limitName: null,
        primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1798204088 },
        secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1798347716 },
        credits: { hasCredits: false, unlimited: false, balance: "0" },
        planType: "plus"
      }
    },
    rateLimitResetCredits: { availableCount: 2, credits: [] }
  };

  const quota = parseCodexRateLimitsResult(result, "2026-12-26T08:00:00.000Z");
  assert.ok(quota);
  assert.equal(quota.id, "codex");
  assert.equal(quota.status, "ready");
  assert.equal(quota.origin, "live");
  assert.equal(quota.planType, "plus");
  assert.equal(quota.groups.length, 1);
  assert.equal(quota.groups[0].buckets.length, 2);
  assert.deepEqual(quota.groups[0].buckets[0], {
    id: "codex-primary",
    label: "5 小时窗口",
    window: "5h",
    windowMinutes: 300,
    remainingPercent: 88,
    usedPercent: 12,
    resetsAt: new Date(1798204088 * 1000).toISOString(),
    description: null
  });
  assert.equal(quota.groups[0].buckets[1].remainingPercent, 0);
  assert.equal(quota.groups[0].buckets[1].usedPercent, 100);
  assert.equal(quota.extra?.resetCreditsAvailable, 2);
});

test("parseCodexSnapshotLines finds latest non-null rate_limits and ignores null custom relays", () => {
  const lines = [
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-12-23T07:05:54.720Z",
      payload: {
        type: "token_count",
        rate_limits: {
          limit_id: "codex",
          primary: { used_percent: 9, window_minutes: 300, resets_at: 1798027476 },
          secondary: { used_percent: 65, window_minutes: 10080, resets_at: 1798347716 },
          plan_type: "plus"
        }
      }
    }),
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-12-23T07:46:46.706Z",
      payload: {
        type: "token_count",
        rate_limits: {
          limit_id: "codex",
          primary: { used_percent: 91, window_minutes: 300, resets_at: 1798027476 },
          secondary: { used_percent: 78, window_minutes: 10080, resets_at: 1798347716 },
          plan_type: "plus"
        }
      }
    }),
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-12-23T07:46:47.179Z",
      payload: {
        type: "token_count",
        rate_limits: { limit_id: "codex", primary: null, secondary: null, plan_type: null }
      }
    })
  ];

  const snapshot = parseCodexSnapshotLines(lines);
  assert.ok(snapshot);
  assert.equal(snapshot.timestamp, "2026-12-23T07:46:46.706Z");
  assert.equal(snapshot.rateLimits.primary.used_percent, 91);
  assert.equal(snapshot.rateLimits.secondary.used_percent, 78);
});

test("parseAntigravityUsageJson parses agy usage --json groups and sorts 5h before weekly", () => {
  const payload = JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            description: "Models within this group: Gemini Neon, Gemini Carbon",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 0.73697,
                reset_time: "2026-12-28T01:41:00Z"
              },
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 0.74324,
                reset_time: "2026-12-25T10:54:14Z"
              }
            ]
          },
          {
            name: "Claude and GPT models",
            description: "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
            buckets: [
              {
                id: "3p-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 1
              }
            ]
          }
        ]
      }
    }
  });

  const parsed = parseAntigravityUsageJson(payload, "2026-12-26T08:00:00.000Z");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.quota.groups.length, 2);
  assert.equal(parsed.quota.groups[0].subtitle, "Gemini Neon, Gemini Carbon");
  assert.equal(parsed.quota.groups[0].buckets[0].window, "5h");
  assert.equal(parsed.quota.groups[0].buckets[0].remainingPercent, 74.3);
  assert.equal(parsed.quota.groups[0].buckets[1].window, "weekly");
  assert.equal(parsed.quota.groups[0].buckets[1].remainingPercent, 73.7);
  assert.equal(parsed.quota.groups[1].buckets[0].resetsAt, null);
});

test("fetchCodexQuota respects cache TTL, bypasses on force, and falls back to snapshot on error", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenboxes-quota-"));
  const cachePath = path.join(tempDir, "quota-cache.json");
  const fakeHome = path.join(tempDir, "home");
  const archivedDir = path.join(fakeHome, ".codex", "archived_sessions");
  fs.mkdirSync(archivedDir, { recursive: true });
  fs.writeFileSync(
    path.join(archivedDir, "session-1.jsonl"),
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-12-25T07:00:00.000Z",
      payload: {
        type: "token_count",
        rate_limits: {
          limit_id: "codex",
          primary: { used_percent: 30, window_minutes: 300, resets_at: 1798200000 },
          secondary: { used_percent: 45, window_minutes: 10080, resets_at: 1798347716 },
          plan_type: "plus"
        }
      }
    }) + "\n",
    "utf8"
  );

  try {
    let calls = 0;
    const t0 = Date.parse("2026-12-26T08:00:00.000Z");

    const first = await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath,
      nowMs: t0,
      queryLive: async () => {
        calls += 1;
        return {
          ok: true,
          result: {
            rateLimits: {
              limitId: "codex",
              primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 1798280000 },
              secondary: { usedPercent: 55, windowDurationMins: 10080, resetsAt: 1798347716 },
              planType: "plus"
            }
          }
        };
      }
    });
    assert.equal(calls, 1);
    assert.equal(first.origin, "live");
    assert.equal(first.cached, false);

    // Within TTL: served from cache without calling queryLive.
    const second = await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath,
      nowMs: t0 + 60_000,
      queryLive: async () => {
        calls += 1;
        return { ok: false, errorMessage: "should not run" };
      }
    });
    assert.equal(calls, 1);
    assert.equal(second.cached, true);
    assert.equal(second.groups[0].buckets[0].remainingPercent, 80);

    // Forced refresh fails -> falls back to newer cached live result with warning.
    const third = await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath,
      force: true,
      nowMs: t0 + DEFAULT_QUOTA_CACHE_TTL_MS + 10_000,
      queryLive: async () => {
        calls += 1;
        return { ok: false, errorMessage: "网络不可用" };
      }
    });
    assert.equal(calls, 2);
    assert.equal(third.origin, "live");
    assert.equal(third.cached, true);
    assert.match(third.errorMessage || "", /网络不可用/);

    // Fresh cache dir with live error -> falls back to local archived_sessions snapshot.
    const freshCachePath = path.join(tempDir, "quota-cache-2.json");
    const snapFallback = await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath: freshCachePath,
      nowMs: t0,
      queryLive: async () => ({ ok: false, errorMessage: "未检测到 Codex" })
    });
    assert.equal(snapFallback.status, "ready");
    assert.equal(snapFallback.origin, "snapshot");
    assert.equal(snapFallback.groups[0].buckets[0].remainingPercent, 70);
    assert.equal(snapFallback.groups[0].buckets[1].remainingPercent, 55);

    const directSnap = readCodexSnapshotQuota({ home: fakeHome, env: {} });
    assert.ok(directSnap);
    assert.equal(directSnap.snapshotAt, "2026-12-25T07:00:00.000Z");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("fetchAntigravityQuota caches result and serves stale cache on transient failure", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenboxes-agy-"));
  const cachePath = path.join(tempDir, "quota-cache.json");
  const t0 = Date.parse("2026-12-26T08:00:00.000Z");

  try {
    const first = await fetchAntigravityQuota({
      cachePath,
      nowMs: t0,
      queryLive: async () => ({
        ok: true,
        stdout: JSON.stringify({
          status: "SUCCESS",
          command: {
            name: "usage",
            data: {
              groups: [
                {
                  name: "Gemini Models",
                  buckets: [{ id: "g-5h", window: "5h", remaining_fraction: 0.85 }]
                }
              ]
            }
          }
        })
      })
    });
    assert.equal(first.status, "ready");
    assert.equal(first.groups[0].buckets[0].remainingPercent, 85);

    const cachedSnapshot = readCachedQuotas({ cachePath });
    assert.equal(cachedSnapshot.sources.antigravity?.groups[0].buckets[0].remainingPercent, 85);

    const onError = await fetchAntigravityQuota({
      cachePath,
      force: true,
      nowMs: t0 + 10_000,
      queryLive: async () => ({ ok: false, errorMessage: "超时" })
    });
    assert.equal(onError.status, "ready");
    assert.equal(onError.cached, true);
    assert.match(onError.errorMessage || "", /超时/);

    const loaded = loadQuotaCache(cachePath);
    saveQuotaCacheAtomic(cachePath, loaded);
    assert.equal(loadQuotaCache(cachePath).sources.antigravity?.status, "ready");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("fetchCodexQuota returns neutral unsupported state for API Key mode and missing state when signed out", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenboxes-codex-auth-"));
  const cachePath = path.join(tempDir, "quota-cache.json");
  const fakeHome = path.join(tempDir, "home");

  try {
    const apiKeyRes = await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath,
      queryLive: async () => ({ ok: true, result: { rateLimits: null }, authMode: "apiKey" })
    });
    assert.equal(apiKeyRes.status, "unsupported");
    assert.equal(apiKeyRes.planType, "API Key");
    assert.match(apiKeyRes.errorMessage || "", /API Key/);

    const signedOutRes = await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath,
      queryLive: async () => ({ ok: false, authMode: "signedOut", errorMessage: "unauthorized" })
    });
    assert.equal(signedOutRes.status, "missing");
    assert.match(signedOutRes.errorMessage || "", /尚未登录/);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("findCodexInIdeExtensions picks the highest versioned VS Code or Cursor extension binary", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenboxes-ide-ext-"));
  try {
    const oldBin = path.join(tempDir, ".vscode", "extensions", "openai.chatgpt-0.4.2-win32-x64", "bin", "windows-x86_64", "codex.exe");
    const newBin = path.join(tempDir, ".cursor", "extensions", "openai.chatgpt-0.5.10-win32-x64", "bin", "windows-x86_64", "codex.exe");
    fs.mkdirSync(path.dirname(oldBin), { recursive: true });
    fs.mkdirSync(path.dirname(newBin), { recursive: true });
    fs.writeFileSync(oldBin, "");
    fs.writeFileSync(newBin, "");

    const found = findCodexInIdeExtensions({ home: tempDir, platform: "win32", arch: "x64" });
    assert.equal(found, newBin);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("scan-quota supports lang='en' across parsing, errors, and cross-language cache reads", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenboxes-quota-en-"));
  const cachePath = path.join(tempDir, "quota-cache.json");
  const fakeHome = path.join(tempDir, "home");
  const t0 = Date.parse("2026-12-30T08:00:00.000Z");

  try {
    const codexEn = parseCodexRateLimitsResult(
      {
        rateLimits: {
          limitId: "codex",
          primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: 1798204088 },
          secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1798347716 },
          planType: "plus"
        }
      },
      "2026-12-30T08:00:00.000Z",
      "en"
    );
    assert.equal(codexEn?.groups[0].name, "Codex Quota");
    assert.equal(codexEn?.groups[0].buckets[0].label, "5-Hour Window");
    assert.equal(codexEn?.groups[0].buckets[1].label, "7-Day Window");

    const agyEn = parseAntigravityUsageJson(
      JSON.stringify({
        status: "SUCCESS",
        command: {
          name: "usage",
          data: {
            groups: [
              {
                name: "Gemini Models",
                buckets: [
                  { id: "g-5h", window: "5h", remaining_fraction: 0.9 },
                  { id: "g-w", window: "weekly", remaining_fraction: 0.8 }
                ]
              }
            ]
          }
        }
      }),
      "2026-12-30T08:00:00.000Z",
      "en"
    );
    assert.equal(agyEn.ok, true);
    assert.equal(agyEn.quota.groups[0].buckets[0].label, "5-Hour Window");
    assert.equal(agyEn.quota.groups[0].buckets[1].label, "Weekly Window");

    // Fetch & persist in default zh-CN, then read back via cache in en.
    await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath,
      nowMs: t0,
      queryLive: async () => ({
        ok: true,
        result: {
          rateLimits: {
            limitId: "codex",
            primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1798280000 },
            secondary: { usedPercent: 20, windowDurationMins: 10080, resetsAt: 1798347716 },
            planType: "plus"
          }
        }
      })
    });

    const cachedEn = readCachedQuotas({ cachePath, lang: "en" });
    assert.equal(cachedEn.sources.codex?.groups[0].name, "Codex Quota");
    assert.equal(cachedEn.sources.codex?.groups[0].buckets[0].label, "5-Hour Window");
    assert.equal(cachedEn.sources.codex?.groups[0].buckets[1].label, "7-Day Window");

    const ttlHitEn = await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath,
      nowMs: t0 + 30_000,
      lang: "en",
      queryLive: async () => ({ ok: false, errorMessage: "should not run" })
    });
    assert.equal(ttlHitEn.cached, true);
    assert.equal(ttlHitEn.groups[0].buckets[0].label, "5-Hour Window");

    // English API Key & signedOut messages
    const apiKeyEn = await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath: path.join(tempDir, "cache-auth.json"),
      lang: "en",
      queryLive: async () => ({ ok: true, result: { rateLimits: null }, authMode: "apiKey" })
    });
    assert.equal(apiKeyEn.status, "unsupported");
    assert.match(apiKeyEn.errorMessage || "", /API Key pay-as-you-go mode/i);

    const signedOutEn = await fetchCodexQuota({
      home: fakeHome,
      env: {},
      cachePath: path.join(tempDir, "cache-auth.json"),
      lang: "en",
      queryLive: async () => ({ ok: false, authMode: "signedOut", errorMessage: "unauthorized" })
    });
    assert.equal(signedOutEn.status, "missing");
    assert.match(signedOutEn.errorMessage || "", /not signed in/i);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
