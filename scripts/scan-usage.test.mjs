import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { loadModelPricing } from "./model-pricing.mjs";
import { canonicalModelId, findModelPrice, modelCost, normalizeModelId } from "./pricing-rules.mjs";
import {
  chooseDshSessionFiles,
  decompressDshLog,
  earliestDayAcross,
  parseAntigravityUsage,
  parseClaudeLines,
  parseCodexLines,
  parseDshLines,
  parseWorkbuddyLines,
  runScan,
  splitInclusiveInput
} from "./scan-usage.mjs";
import {
  addDayModel,
  emptyLedger,
  ensureFileSourceLedger,
  ensureSqliteSourceLedger,
  loadLedger,
  saveLedgerAtomic,
  syncFileSource,
  syncSqliteSource
} from "./usage-ledger.mjs";

function expectDailyCounts(actual, expected, timestamp) {
  const { hours, ...rest } = actual;
  assert.deepEqual(rest, expected);
  const hour = String(new Date(timestamp).getHours());
  assert.equal(hours[hour].freshInput, expected.freshInput);
  assert.equal(hours[hour].output, expected.output);
}

function encodeVarint(value) {
  let n = BigInt(value);
  const bytes = [];
  do {
    let byte = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (n > 0n);
  return Buffer.from(bytes);
}

function encodeVarintField(fieldNumber, value) {
  return Buffer.concat([encodeVarint((BigInt(fieldNumber) << 3n) | 0n), encodeVarint(value)]);
}

test("parseAntigravityUsage includes reasoning tokens in output", () => {
  const blob = Buffer.concat([
    encodeVarintField(1, 42),
    encodeVarintField(2, 2790),
    encodeVarintField(3, 4542),
    encodeVarintField(4, 120),
    encodeVarintField(5, 44875),
    encodeVarintField(9, 4405),
    encodeVarintField(10, 137)
  ]);

  const parsed = parseAntigravityUsage(blob);
  assert.equal(parsed.modelId, 42);
  assert.deepEqual(parsed.counts, {
    freshInput: 2790,
    cacheRead: 44875,
    cacheWrite: 120,
    output: 4542
  });
});

test("parseAntigravityUsage sums visible + reasoning when totalOutput is smaller", () => {
  const blob = Buffer.concat([
    encodeVarintField(2, 100),
    encodeVarintField(3, 50),
    encodeVarintField(9, 300),
    encodeVarintField(10, 120)
  ]);
  const parsed = parseAntigravityUsage(blob);
  assert.equal(parsed.counts.output, 420);
});

test("parseCodexLines handles monotonic deltas, duplicate events, and session reset", () => {
  const lines = [
    JSON.stringify({ type: "turn_context", payload: { model: "gpt-5.4" } }),
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-05-13T10:00:00.000Z",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100 },
          last_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100 }
        }
      }
    }),
    // Duplicate snapshot should not double count
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-05-13T10:00:01.000Z",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100 },
          last_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100 }
        }
      }
    }),
    // Monotonic advance where last_token_usage is smaller than real total delta (missed intermediate event)
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-05-13T10:05:00.000Z",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: { input_tokens: 2500, cached_input_tokens: 1400, output_tokens: 350 },
          last_token_usage: { input_tokens: 500, cached_input_tokens: 400, output_tokens: 50 }
        }
      }
    }),
    // Session counter reset
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-05-14T08:00:00.000Z",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: { input_tokens: 600, cached_input_tokens: 200, output_tokens: 80 },
          last_token_usage: { input_tokens: 600, cached_input_tokens: 200, output_tokens: 80 }
        }
      }
    })
  ];

  const days = parseCodexLines(lines, "2026-12-09");
  expectDailyCounts(days["2026-05-13"]["gpt-5.4"], {
    freshInput: 1100,
    cacheRead: 1400,
    cacheWrite: 0,
    output: 350,
    requests: 2
  }, "2026-05-13T10:00:00.000Z");
  expectDailyCounts(days["2026-05-14"]["gpt-5.4"], {
    freshInput: 400,
    cacheRead: 200,
    cacheWrite: 0,
    output: 80,
    requests: 1
  }, "2026-05-14T08:00:00.000Z");
});

test("parseClaudeLines deduplicates streaming chunks and keeps full history", () => {
  const lines = [
    JSON.stringify({
      type: "assistant",
      timestamp: "2026-06-01T12:00:00.000Z",
      sessionId: "s1",
      message: {
        id: "m1",
        model: "claude-sonnet-4-6",
        usage: { input_tokens: 100, cache_read_input_tokens: 500, cache_creation_input_tokens: 50, output_tokens: 20 }
      }
    }),
    JSON.stringify({
      type: "assistant",
      timestamp: "2026-06-01T12:00:01.000Z",
      sessionId: "s1",
      message: {
        id: "m1",
        model: "claude-sonnet-4-6",
        usage: { input_tokens: 100, cache_read_input_tokens: 500, cache_creation_input_tokens: 50, output_tokens: 90 }
      }
    })
  ];

  const days = parseClaudeLines(lines, "0:s1.jsonl", "2026-12-09");
  expectDailyCounts(days["2026-06-01"]["claude-sonnet-4-6"], {
    freshInput: 100,
    cacheRead: 500,
    cacheWrite: 50,
    output: 90,
    requests: 1
  }, "2026-06-01T12:00:00.000Z");
});

test("syncFileSource caches unchanged files and archives deleted files without double counting", () => {
  const ledger = emptyLedger();
  const sourceLedger = ensureFileSourceLedger(ledger, "claude");
  let parseCalls = 0;

  const current1 = new Map([
    ["0:a.jsonl", { fullPath: "/a.jsonl", mtimeMs: 1000, size: 500 }],
    ["0:b.jsonl", { fullPath: "/b.jsonl", mtimeMs: 2000, size: 800 }]
  ]);

  const parseFile = (fullPath) => {
    parseCalls += 1;
    const days = {};
    if (fullPath === "/a.jsonl") {
      addDayModel(days, "2026-10-01", "claude-sonnet", { freshInput: 100, cacheRead: 200, cacheWrite: 0, output: 50 });
    } else {
      addDayModel(days, "2026-12-09", "claude-sonnet", { freshInput: 300, cacheRead: 400, cacheWrite: 0, output: 150 });
    }
    return { days };
  };

  // Initial scan parses both files
  const first = syncFileSource({ sourceLedger, parserVersion: 1, currentFiles: current1, parseFile });
  assert.equal(parseCalls, 2);
  assert.equal(first.changed, true);
  assert.equal(first.days["2026-10-01"]["claude-sonnet"].freshInput, 100);
  assert.equal(first.days["2026-12-09"]["claude-sonnet"].freshInput, 300);

  // Second scan with identical mtime/size hits cache (0 parses)
  const second = syncFileSource({ sourceLedger, parserVersion: 1, currentFiles: current1, parseFile });
  assert.equal(parseCalls, 2);
  assert.equal(second.changed, false);

  // Old log a.jsonl deleted (simulating 30-day cleanup): history is archived, no double count
  const current2 = new Map([
    ["0:b.jsonl", { fullPath: "/b.jsonl", mtimeMs: 2000, size: 800 }]
  ]);
  const third = syncFileSource({ sourceLedger, parserVersion: 1, currentFiles: current2, parseFile });
  assert.equal(parseCalls, 2);
  assert.equal(third.changed, true);
  assert.equal(third.hasArchived, true);
  assert.equal(third.days["2026-10-01"]["claude-sonnet"].freshInput, 100);
  assert.equal(third.days["2026-12-09"]["claude-sonnet"].freshInput, 300);

  // Fourth scan keeps exact archived total without duplicating
  const fourth = syncFileSource({ sourceLedger, parserVersion: 1, currentFiles: current2, parseFile });
  assert.equal(fourth.changed, false);
  assert.equal(fourth.days["2026-10-01"]["claude-sonnet"].freshInput, 100);
  assert.equal(fourth.days["2026-12-09"]["claude-sonnet"].freshInput, 300);
});

test("syncSqliteSource caches unchanged DB and archives deleted DB history", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenboxes-sqlite-"));
  const dbFile = path.join(dir, "db.sqlite");
  try {
    fs.writeFileSync(dbFile, "stub-db");
    const ledger = emptyLedger();
    const sourceLedger = ensureSqliteSourceLedger(ledger, "zcode");
    let queryCount = 0;

    const readAllDays = () => {
      queryCount += 1;
      const days = {};
      addDayModel(days, "2026-10-16", "glm-4.6", { freshInput: 50, cacheRead: 950, cacheWrite: 0, output: 40 });
      return days;
    };

    const first = await syncSqliteSource({ sourceLedger, parserVersion: 1, dbFile, readAllDays });
    assert.equal(queryCount, 1);
    assert.equal(first.sourcePresent, true);
    assert.equal(first.days["2026-10-16"]["glm-4.6"].cacheRead, 950);

    // Unchanged file skips SQLite query
    const second = await syncSqliteSource({ sourceLedger, parserVersion: 1, dbFile, readAllDays });
    assert.equal(queryCount, 1);
    assert.equal(second.changed, false);

    // Delete DB: history migrates to archivedDays
    fs.unlinkSync(dbFile);
    const third = await syncSqliteSource({ sourceLedger, parserVersion: 1, dbFile, readAllDays });
    assert.equal(third.sourcePresent, false);
    assert.equal(third.hasArchived, true);
    assert.equal(third.days["2026-10-16"]["glm-4.6"].cacheRead, 950);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ledger atomic save/load and corrupt recovery work safely", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenboxes-ledger-"));
  const filePath = path.join(dir, "nested", "usage-ledger.json");
  try {
    const ledger = emptyLedger();
    const claude = ensureFileSourceLedger(ledger, "claude");
    addDayModel(claude.archivedDays, "2026-05-01", "claude-haiku", {
      freshInput: 10,
      cacheRead: 20,
      cacheWrite: 5,
      output: 15
    });
    saveLedgerAtomic(filePath, ledger);

    const loaded = loadLedger(filePath);
    assert.equal(loaded.sources.claude.archivedDays["2026-05-01"]["claude-haiku"].output, 15);

    // Corrupt file recovers gracefully to empty ledger
    fs.writeFileSync(filePath, "{broken json", "utf8");
    const recovered = loadLedger(filePath);
    assert.deepEqual(recovered.sources, {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("splitInclusiveInput and earliestDayAcross behave accurately", () => {
  assert.deepEqual(splitInclusiveInput(27879, 27776, 0), {
    freshInput: 103,
    cacheRead: 27776,
    cacheWrite: 0
  });
  const earliest = earliestDayAcross(
    [
      { days: { "2026-11-10": [] } },
      { days: { "2026-05-13": [], "2026-10-22": [] } }
    ],
    "2026-12-09"
  );
  assert.equal(earliest, "2026-05-13");
});

test("loadModelPricing reads the bundled price table", async () => {
  const pricing = await loadModelPricing();
  assert.equal(Object.keys(pricing).length, 250);
  assert.deepEqual(pricing["longcat-2.5"], {
    inputPerMillion: 0.3,
    outputPerMillion: 1.2,
    cacheReadPerMillion: 0.006,
    cacheWritePerMillion: 0
  });
  assert.deepEqual(pricing["deepseek-flash"], {
    inputPerMillion: 0.3,
    outputPerMillion: 1.2,
    cacheReadPerMillion: 0.006,
    cacheWritePerMillion: 0
  });
});

test("addDayModel keeps daily totals and merges the same local hour", () => {
  const days = {};
  addDayModel(days, "2026-12-09", "glm-5.3", { freshInput: 10, cacheRead: 5, cacheWrite: 0, output: 2 }, 9);
  addDayModel(days, "2026-12-09", "glm-5.3", { freshInput: 4, cacheRead: 1, cacheWrite: 0, output: 3 }, 9);
  addDayModel(days, "2026-12-09", "glm-5.3", { freshInput: 7, cacheRead: 0, cacheWrite: 0, output: 1 }, 15);
  const counts = days["2026-12-09"]["glm-5.3"];
  assert.equal(counts.freshInput, 21);
  assert.equal(counts.output, 6);
  assert.equal(counts.hours["9"].freshInput, 14);
  assert.equal(counts.hours["15"].freshInput, 7);
  assert.equal(counts.hours["0"], undefined);
});

const dshStamp = new Date(2026, 11, 9, 15, 4).getTime();

function dshMessage(id, tokens) {
  return JSON.stringify({
    type: "assistant/message",
    time: dshStamp,
    data: {
      message: {
        id,
        source: { kind: "model", provider: "deepseek-account", model: "deepseek-flash" }
      },
      usage: {
        inputTokens: tokens.input,
        outputTokens: tokens.output,
        cacheReadTokens: tokens.cacheRead,
        cacheWriteTokens: tokens.cacheWrite ?? 0
      }
    }
  });
}

test("parseDshLines counts assistant messages and compaction, once per id", () => {
  const lines = [
    dshMessage("m1", { input: 10, output: 4, cacheRead: 100, cacheWrite: 0 }),
    dshMessage("m1", { input: 30, output: 8, cacheRead: 200, cacheWrite: 5 }),
    JSON.stringify({
      type: "assistant/message",
      time: dshStamp,
      data: { message: { id: "empty" }, usage: { inputTokens: 0, outputTokens: 0 } }
    }),
    JSON.stringify({
      type: "compaction/summary",
      time: dshStamp,
      data: {
        compactionId: "compact-1",
        model: "deepseek-flash",
        usage: { inputTokens: 40, outputTokens: 6, cacheReadTokens: 10, cacheWriteTokens: 0 }
      }
    }),
    JSON.stringify({ type: "user/message", time: dshStamp, data: { usage: { inputTokens: 999 } } })
  ];
  const days = parseDshLines(lines, "2026-12-09");
  expectDailyCounts(
    days["2026-12-09"]["deepseek-flash"],
    { freshInput: 70, cacheRead: 210, cacheWrite: 5, output: 14, requests: 2 },
    dshStamp
  );
});

test("decompressDshLog joins complete zstd frames and leaves a torn tail", () => {
  const line = `${dshMessage("m2", { input: 3, output: 1, cacheRead: 2 })}\n`;
  const frame = zlib.zstdCompressSync(Buffer.from(line));
  const joined = decompressDshLog(Buffer.concat([frame, frame]));
  assert.equal(joined, line + line);
  const torn = decompressDshLog(Buffer.concat([frame, Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 1, 2])]));
  assert.equal(torn, line);
  const days = parseDshLines(joined.split("\n"), "2026-12-09");
  assert.equal(days["2026-12-09"]["deepseek-flash"].freshInput, 3);
});

test("chooseDshSessionFiles keeps the highest session version in each directory", () => {
  const files = new Map([
    ["low", { fullPath: path.join("sess", "session.v1.jsonl"), mtimeMs: 1, size: 10 }],
    ["mid", { fullPath: path.join("sess", "session.v2.jsonl"), mtimeMs: 1, size: 40 }],
    ["high", { fullPath: path.join("sess", "session.v4.jsonl.zstd"), mtimeMs: 1, size: 20 }],
    ["other", { fullPath: path.join("other", "session.v1.jsonl"), mtimeMs: 1, size: 5 }]
  ]);
  assert.deepEqual([...chooseDshSessionFiles(files).keys()].sort(), ["high", "other"]);
});

test("parseWorkbuddyLines counts messages and function calls, and ignores credit", () => {
  const stamp = new Date(2026, 11, 9, 16, 8).getTime();
  const lines = [
    JSON.stringify({
      id: "u1",
      timestamp: stamp,
      type: "message",
      role: "user",
      providerData: { rawUsage: { prompt_tokens: 999, completion_tokens: 1 } }
    }),
    JSON.stringify({
      id: "c0",
      timestamp: stamp,
      type: "function_call",
      providerData: { model: "glm-test" }
    }),
    JSON.stringify({
      id: "a1",
      timestamp: stamp,
      type: "message",
      role: "assistant",
      providerData: {
        model: "glm-test",
        rawUsage: {
          prompt_tokens: 1200,
          completion_tokens: 34,
          prompt_cache_hit_tokens: 1000,
          cached_tokens: 1000,
          prompt_tokens_details: { cached_tokens: 1000 },
          credit: 0.5
        }
      }
    }),
    JSON.stringify({
      id: "c1",
      timestamp: stamp,
      type: "function_call",
      providerData: {
        model: "custom-local:deepseek-v4",
        rawUsage: {
          prompt_tokens: 1000,
          completion_tokens: 20,
          prompt_cache_hit_tokens: 900,
          cache_creation_input_tokens: 50
        }
      }
    })
  ];
  const days = parseWorkbuddyLines(lines, "2026-12-09");
  expectDailyCounts(
    days["2026-12-09"]["glm-test"],
    { freshInput: 200, cacheRead: 1000, cacheWrite: 0, output: 34, requests: 1 },
    stamp
  );
  expectDailyCounts(
    days["2026-12-09"]["deepseek-v4"],
    { freshInput: 50, cacheRead: 900, cacheWrite: 50, output: 20, requests: 1 },
    stamp
  );
  assert.equal(days["2026-12-09"]["u1"], undefined);
});

test("model pricing includes gpt-6.3-astra and normalizes thinking levels", async () => {
  const pricing = await loadModelPricing();
  assert.deepEqual(pricing["gpt-6.3-astra"], {
    inputPerMillion: 8,
    outputPerMillion: 40,
    cacheReadPerMillion: 0.4,
    cacheWritePerMillion: 10
  });

  assert.equal(normalizeModelId("Gemini 4 Hydrogen (High)"), "gemini-4-hydrogen");
  assert.equal(normalizeModelId("GPT-6.3 Astra (High)"), "gpt-6.3-astra");

  assert.deepEqual(findModelPrice("Gemini 4 Hydrogen (High)", pricing), pricing["gemini-4-hydrogen"]);
  assert.deepEqual(findModelPrice("Gemini 4 Hydrogen (Medium)", pricing), pricing["gemini-4-hydrogen"]);
  assert.deepEqual(findModelPrice("GPT-6.3 Astra (High)", pricing), pricing["gpt-6.3-astra"]);
  assert.deepEqual(findModelPrice("Claude Opus 4.6 (Thinking)", pricing), pricing["claude-opus-4-6"]);

  assert.deepEqual(findModelPrice("claude-opus-4-6-thinking", pricing), pricing["claude-opus-4-6"]);
  assert.deepEqual(findModelPrice("gemini-4-hydrogen-tiered-high", pricing), pricing["gemini-4-hydrogen"]);
  assert.deepEqual(findModelPrice("claude-opus-5-5-medium", pricing), pricing["claude-opus-5-5"]);

  // Native-suffixed models keep exact prices without over-stripping
  assert.deepEqual(findModelPrice("qwen4-max", pricing), pricing["qwen4-max"]);
  assert.deepEqual(findModelPrice("kimi-k2-thinking", pricing), pricing["kimi-k2-thinking"]);
  assert.deepEqual(findModelPrice("devstral-medium", pricing), pricing["devstral-medium"]);
  assert.deepEqual(findModelPrice("gpt-5.1-codex-max", pricing), pricing["gpt-5.1-codex-max"]);
});

test("findModelPrice handles orchestrators, free models, and unpriced variants", async () => {
  const pricing = await loadModelPricing();
  const expectedOrchestrator = {
    inputPerMillion: 2.25,
    outputPerMillion: 11.25,
    cacheReadPerMillion: 0.1125,
    cacheWritePerMillion: 0
  };
  assert.deepEqual(findModelPrice("gemini-pro-orchestrator-neon", pricing), expectedOrchestrator);
  assert.deepEqual(findModelPrice("gemini-pro-orchestrator-g1-pro", pricing), expectedOrchestrator);

  const freePrice = findModelPrice("hy4-flash-free", pricing);
  assert.deepEqual(freePrice, {
    inputPerMillion: 0,
    outputPerMillion: 0,
    cacheReadPerMillion: 0,
    cacheWritePerMillion: 0
  });
  assert.deepEqual(findModelPrice("demo-model-free", pricing), freePrice);
  assert.equal(
    modelCost({ freshInput: 1_000_000, output: 500_000, cacheRead: 2_000_000, cacheWrite: 0 }, freePrice),
    0
  );

  for (const unpriced of [
    "codex-auto-review",
    "gemini-4-argon-trial",
    "gemini-3.7-flash-exp-b",
    "gemini-3.8-flash-n",
    "gemini-flash-worker-agy",
    "gemini-pro-default"
  ]) {
    assert.equal(findModelPrice(unpriced, pricing), null);
  }
});

test("canonicalModelId merges thinking-level variants while keeping distinct models separate", async () => {
  const pricing = await loadModelPricing();

  // Reported Gemini 4 Hydrogen variants collapse together
  assert.equal(canonicalModelId("Gemini 4 Hydrogen (Medium)", pricing), "gemini-4-hydrogen");
  assert.equal(canonicalModelId("Gemini 4 Hydrogen (High)", pricing), "gemini-4-hydrogen");
  assert.equal(canonicalModelId("gemini-4-hydrogen", pricing), "gemini-4-hydrogen");
  assert.equal(canonicalModelId("gemini-4-hydrogen-tiered-high", pricing), "gemini-4-hydrogen");

  // Claude variants collapse to base keys
  assert.equal(canonicalModelId("claude-sonnet-5-5-medium", pricing), "claude-sonnet-5-5");
  assert.equal(canonicalModelId("claude-opus-5-5-medium", pricing), "claude-opus-5-5");
  assert.equal(canonicalModelId("Claude Opus 4.6 (Thinking)", pricing), "claude-opus-4-6");
  assert.equal(canonicalModelId("claude-opus-4-6-thinking", pricing), "claude-opus-4-6");
  assert.equal(canonicalModelId("claude-opus-4-6-20260206", pricing), "claude-opus-4-6");

  // GPT & Codex effort variants collapse to base keys without stripping -max
  assert.equal(canonicalModelId("GPT-6.3 Astra (High)", pricing), "gpt-6.3-astra");
  assert.equal(canonicalModelId("gpt-6.3-astra-high", pricing), "gpt-6.3-astra");
  assert.equal(canonicalModelId("gpt-5.2-high", pricing), "gpt-5.2");
  assert.equal(canonicalModelId("gpt-5.2-xhigh", pricing), "gpt-5.2");
  assert.equal(canonicalModelId("gpt-5-codex-medium", pricing), "gpt-5-codex");
  assert.equal(canonicalModelId("gpt-5.1-codex-max", pricing), "gpt-5.1-codex-max");
  assert.equal(canonicalModelId("gpt-5.1-codex-max-high", pricing), "gpt-5.1-codex-max");
  assert.equal(canonicalModelId("gpt-5.1-codex-max-xhigh", pricing), "gpt-5.1-codex-max");

  // Distinct native-suffixed models stay untouched
  for (const distinct of [
    "qwen4-max",
    "kimi-k2-thinking",
    "devstral-medium",
    "magistral-medium",
    "grok-4.7-build-fast",
    "grok-4-1-fast-reasoning",
    "grok-4-1-fast-non-reasoning"
  ]) {
    assert.equal(canonicalModelId(distinct, pricing), distinct);
  }

  // Unpriced effort variants still collapse consistently
  assert.equal(canonicalModelId("custom-model-high", pricing), "custom-model");
  assert.equal(canonicalModelId("Custom Model (Medium)", pricing), "custom-model");

  // Cost invariance across every key in model-prices.json plus extra test variants
  const samples = [
    ...Object.keys(pricing),
    "Gemini 4 Hydrogen (Medium)",
    "Gemini 4 Hydrogen (High)",
    "gemini-4-hydrogen-tiered-high",
    "claude-sonnet-5-5-medium",
    "claude-opus-5-5-medium",
    "Claude Opus 4.6 (Thinking)",
    "claude-opus-4-6-thinking",
    "GPT-6.3 Astra (High)",
    "gpt-6.3-astra-high",
    "gpt-5.1-codex-max-high",
    "gpt-5.1-codex-max-xhigh",
    "gemini-pro-orchestrator-neon",
    "hy4-flash-free",
    "demo-model-free-high",
    "custom-model-high",
    "Custom Model (Medium)"
  ];
  for (const modelId of samples) {
    assert.deepEqual(
      findModelPrice(canonicalModelId(modelId, pricing), pricing),
      findModelPrice(modelId, pricing),
      `price mismatch after canonicalizing ${modelId}`
    );
  }
});

test("model pricing includes gemini-helium (aliasing gemini-4-helium), claude-opus-5-6, and claude-sonnet-5-6", async () => {
  const pricing = await loadModelPricing();

  assert.deepEqual(pricing["claude-opus-5-6"], {
    inputPerMillion: 4,
    outputPerMillion: 20,
    cacheReadPerMillion: 0.2,
    cacheWritePerMillion: 5
  });
  assert.deepEqual(pricing["claude-sonnet-5-6"], {
    inputPerMillion: 2,
    outputPerMillion: 10,
    cacheReadPerMillion: 0.1,
    cacheWritePerMillion: 2.5
  });
  const heliumPrice = {
    inputPerMillion: 1.5,
    outputPerMillion: 7.5,
    cacheReadPerMillion: 0.075,
    cacheWritePerMillion: 0
  };
  assert.equal(pricing["gemini-4-helium"], undefined);
  assert.deepEqual(pricing["gemini-helium"], heliumPrice);

  for (const variant of ["Claude Opus 5.6 (Thinking)", "claude-opus-5.6", "claude-opus-5-6-medium"]) {
    assert.equal(canonicalModelId(variant, pricing), "claude-opus-5-6");
    assert.deepEqual(findModelPrice(variant, pricing), pricing["claude-opus-5-6"]);
  }

  for (const variant of ["Claude Sonnet 5.6 (High)", "claude-sonnet-5.6", "claude-sonnet-5-6-medium"]) {
    assert.equal(canonicalModelId(variant, pricing), "claude-sonnet-5-6");
    assert.deepEqual(findModelPrice(variant, pricing), pricing["claude-sonnet-5-6"]);
  }

  for (const variant of [
    "Gemini 4 Helium (High)",
    "Gemini 4 Helium (Medium)",
    "gemini-4-helium",
    "gemini-4-helium-high",
    "gemini-4-helium-tiered-high",
    "Gemini Helium (Medium)",
    "gemini-helium-high",
    "gemini-helium"
  ]) {
    assert.equal(canonicalModelId(variant, pricing), "gemini-helium");
    assert.equal(canonicalModelId(variant), "gemini-helium");
    assert.deepEqual(findModelPrice(variant, pricing), heliumPrice);
  }

  // Other Gemini 4 models are not aliased
  for (const other of ["gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon"]) {
    assert.equal(canonicalModelId(other, pricing), other);
    assert.equal(canonicalModelId(other), other);
  }
});

test("runScan localizes Zcode read error according to lang option while keeping zh-CN default", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tokenboxes-scan-lang-"));
  const zcodeDbDir = path.join(tempDir, ".zcode", "cli", "db");
  fs.mkdirSync(zcodeDbDir, { recursive: true });
  fs.writeFileSync(path.join(zcodeDbDir, "db.sqlite"), "not-a-valid-sqlite-database");
  const ledgerPath = path.join(tempDir, "usage-ledger.json");

  try {
    const zhReport = await runScan({ home: tempDir, ledgerPath });
    const zhZcode = zhReport.products.find((item) => item.id === "zcode");
    assert.equal(zhZcode?.status, "error");
    assert.equal(zhZcode?.errorMessage, "Zcode 本地数据库读取失败");

    const enReport = await runScan({ home: tempDir, ledgerPath, lang: "en" });
    const enZcode = enReport.products.find((item) => item.id === "zcode");
    assert.equal(enZcode?.status, "error");
    assert.equal(enZcode?.errorMessage, "Failed to read local Zcode database");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
