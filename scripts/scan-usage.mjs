import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import {
  addDayModel,
  ensureFileSourceLedger,
  ensureSqliteSourceLedger,
  hasDayData,
  loadLedger,
  resolveLedgerPath,
  saveLedgerAtomic,
  syncFileSource,
  syncSqliteSource,
  totalCount
} from "./usage-ledger.mjs";
import { loadModelPricing } from "./model-pricing.mjs";

const CLAUDE_PARSER_VERSION = 2;
const CODEX_PARSER_VERSION = 2;
const ANTIGRAVITY_PARSER_VERSION = 3;
const ZCODE_PARSER_VERSION = 2;
const DSH_PARSER_VERSION = 1;
const WORKBUDDY_PARSER_VERSION = 1;
const DSH_LOG_NAME = /^session\.v(\d+)\.jsonl(?:\.zstd)?$/;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

export function localDay(time) {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return null;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function localHour(time) {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return null;
  return date.getHours();
}

function number(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.floor(parsed);
}

export function splitInclusiveInput(input, cacheRead, cacheWrite) {
  const read = Math.min(cacheRead, input);
  const write = Math.min(cacheWrite, Math.max(0, input - read));
  return { freshInput: Math.max(0, input - read - write), cacheRead: read, cacheWrite: write };
}

function collectFiles(roots, accept, includeWal = false) {
  const result = new Map();
  let anyRootExists = false;
  for (let rootIndex = 0; rootIndex < roots.length; rootIndex += 1) {
    const root = roots[rootIndex];
    if (!fs.existsSync(root)) continue;
    anyRootExists = true;
    const stack = [root];
    while (stack.length > 0) {
      const current = stack.pop();
      let entries;
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
          continue;
        }
        if (!accept(full)) continue;
        try {
          const stat = fs.statSync(full);
          let mtimeMs = Math.trunc(stat.mtimeMs);
          let size = stat.size;
          if (includeWal) {
            try {
              const walStat = fs.statSync(`${full}-wal`);
              mtimeMs = Math.max(mtimeMs, Math.trunc(walStat.mtimeMs));
              size += walStat.size;
            } catch {
              /* no wal file */
            }
          }
          const rel = path.relative(root, full).replaceAll("\\", "/");
          result.set(`${rootIndex}:${rel}`, { fullPath: full, mtimeMs, size });
        } catch {
          /* skip unreadable file */
        }
      }
    }
  }
  return { anyRootExists, files: result };
}

function publishProduct({ id, name, status, sourcePresent, errorMessage, days }) {
  const publishedDays = {};
  for (const [day, models] of Object.entries(days)) {
    publishedDays[day] = Object.entries(models).map(([modelId, counts]) => ({
      id: modelId,
      counts
    }));
  }
  const product = {
    id,
    name,
    status,
    sourcePresent,
    days: publishedDays
  };
  if (errorMessage) product.errorMessage = errorMessage;
  return product;
}

export function parseClaudeLines(lines, fileKey, rangeEnd) {
  const seen = new Map();
  for (const line of lines) {
    if (!line.includes('"usage"')) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record.type !== "assistant" || !record.message?.usage) continue;
    const timestamp = Date.parse(record.timestamp || "");
    const day = localDay(timestamp);
    if (!day || day > rangeEnd) continue;
    const usage = record.message.usage;
    const counts = {
      freshInput: number(usage.input_tokens),
      cacheRead: number(usage.cache_read_input_tokens),
      cacheWrite: number(usage.cache_creation_input_tokens),
      output: number(usage.output_tokens)
    };
    if (totalCount(counts) === 0) continue;
    const key = `${record.message.id || record.timestamp}|${record.sessionId || fileKey}`;
    const side = record.isSidechain === true;
    const existing = seen.get(key);
    const candidate = { day, hour: localHour(timestamp), model: record.message.model || "unknown", counts, side };
    if (!existing) {
      seen.set(key, candidate);
      continue;
    }
    const sameSide = existing.side === side;
    if ((existing.side && !side) || (sameSide && totalCount(counts) > totalCount(existing.counts))) {
      seen.set(key, candidate);
    }
  }
  const days = {};
  for (const item of seen.values()) {
    addDayModel(days, item.day, item.model, item.counts, item.hour);
  }
  return days;
}

function scanClaude(ledger, home, rangeEnd) {
  const claudeRoot = process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  const root = path.join(claudeRoot, "projects");
  const { anyRootExists, files } = collectFiles([root], (item) => item.endsWith(".jsonl"));
  const sourceLedger = ensureFileSourceLedger(ledger, "claude");

  const synced = syncFileSource({
    sourceLedger,
    parserVersion: CLAUDE_PARSER_VERSION,
    currentFiles: files,
    parseFile: (fullPath, key) => {
      try {
        const lines = fs.readFileSync(fullPath, "utf8").split("\n");
        return { days: parseClaudeLines(lines, key, rangeEnd) };
      } catch {
        return null;
      }
    }
  });

  const hasData = hasDayData(synced.days);
  return {
    changed: synced.changed,
    product: publishProduct({
      id: "claude",
      name: "Claude Code",
      status: anyRootExists || hasData ? "ready" : "missing",
      sourcePresent: anyRootExists,
      days: synced.days
    })
  };
}

export function normalizeCodex(raw) {
  if (!raw || typeof raw !== "object") return null;
  const input = number(raw.input_tokens ?? raw.prompt_tokens ?? raw.input);
  const cached = Math.min(
    number(raw.cached_input_tokens ?? raw.cache_read_input_tokens ?? raw.cached_tokens),
    input
  );
  const cacheWrite = Math.min(
    number(raw.cache_write_input_tokens ?? raw.cache_creation_input_tokens),
    Math.max(0, input - cached)
  );
  const output = number(raw.output_tokens ?? raw.completion_tokens ?? raw.output);
  if (input === 0 && output === 0) return null;
  return { input, cached, cacheWrite, output };
}

function sameUsage(left, right) {
  return Boolean(
    left &&
      right &&
      left.input === right.input &&
      left.cached === right.cached &&
      left.cacheWrite === right.cacheWrite &&
      left.output === right.output
  );
}

function isMonotonicAdvance(previous, current) {
  return Boolean(
    previous &&
      current &&
      current.input >= previous.input &&
      current.cached >= previous.cached &&
      current.cacheWrite >= previous.cacheWrite &&
      current.output >= previous.output
  );
}

function subtractUsage(current, previous) {
  return {
    input: Math.max(0, current.input - (previous?.input || 0)),
    cached: Math.max(0, current.cached - (previous?.cached || 0)),
    cacheWrite: Math.max(0, current.cacheWrite - (previous?.cacheWrite || 0)),
    output: Math.max(0, current.output - (previous?.output || 0))
  };
}

export function parseCodexLines(lines, rangeEnd) {
  const days = {};
  let model = "unknown";
  let previous = null;

  for (const line of lines) {
    if (!line.includes("turn_context") && !line.includes("token_count")) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record.type === "turn_context") {
      model = record.payload?.model || model;
      continue;
    }
    if (record.type !== "event_msg" || record.payload?.type !== "token_count") continue;
    const info = record.payload.info || {};
    const totalUsage = normalizeCodex(info.total_token_usage);
    const lastUsage = normalizeCodex(info.last_token_usage);

    let delta = null;
    if (totalUsage) {
      if (previous) {
        if (sameUsage(previous, totalUsage)) {
          delta = null;
        } else if (isMonotonicAdvance(previous, totalUsage)) {
          delta = subtractUsage(totalUsage, previous);
        } else {
          delta = lastUsage || totalUsage;
        }
      } else {
        delta = lastUsage || totalUsage;
      }
      previous = totalUsage;
    } else if (lastUsage) {
      delta = lastUsage;
    }

    const timestamp = Date.parse(record.timestamp || "");
    const day = localDay(timestamp);
    if (!delta || !day || day > rangeEnd) continue;
    const split = splitInclusiveInput(delta.input, delta.cached, delta.cacheWrite);
    addDayModel(days, day, model, { ...split, output: delta.output }, localHour(timestamp));
  }

  return days;
}

function scanCodex(ledger, home, rangeEnd) {
  const codexRoot = process.env.CODEX_HOME || path.join(home, ".codex");
  const root = path.join(codexRoot, "sessions");
  const { anyRootExists, files } = collectFiles([root], (item) => item.endsWith(".jsonl"));
  const sourceLedger = ensureFileSourceLedger(ledger, "codex");

  const synced = syncFileSource({
    sourceLedger,
    parserVersion: CODEX_PARSER_VERSION,
    currentFiles: files,
    parseFile: (fullPath) => {
      try {
        const lines = fs.readFileSync(fullPath, "utf8").split("\n");
        return { days: parseCodexLines(lines, rangeEnd) };
      } catch {
        return null;
      }
    }
  });

  const hasData = hasDayData(synced.days);
  return {
    changed: synced.changed,
    product: publishProduct({
      id: "codex",
      name: "Codex",
      status: anyRootExists || hasData ? "ready" : "missing",
      sourcePresent: anyRootExists,
      days: synced.days
    })
  };
}

async function loadDatabaseSync() {
  try {
    const sqlite = await import("node:sqlite");
    return sqlite.DatabaseSync;
  } catch {
    return null;
  }
}

function normalizeScanLang(raw) {
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === "en" || trimmed.startsWith("en-")) return "en";
  }
  return "zh-CN";
}

function scanErrorMessages(lang) {
  if (lang === "en") {
    return {
      noNodeSqlite: "Current Node.js version does not support node:sqlite (requires >= 22.5)",
      zcodeReadFailed: "Failed to read local Zcode database"
    };
  }
  return {
    noNodeSqlite: "当前 Node.js 版本不支持 node:sqlite（需 >= 22.5）",
    zcodeReadFailed: "Zcode 本地数据库读取失败"
  };
}

async function scanZcode(ledger, home, rangeEndMs, lang = "zh-CN") {
  const errMsg = scanErrorMessages(lang);
  const file = path.join(home, ".zcode", "cli", "db", "db.sqlite");
  const sourceLedger = ensureSqliteSourceLedger(ledger, "zcode");
  const DatabaseSync = await loadDatabaseSync();

  if (!DatabaseSync) {
    const existingDays = {};
    for (const [day, models] of Object.entries(sourceLedger.archivedDays)) existingDays[day] = models;
    for (const [day, models] of Object.entries(sourceLedger.liveDays)) existingDays[day] = models;
    const present = fs.existsSync(file);
    const hasData = hasDayData(existingDays);
    return {
      changed: false,
      product: publishProduct({
        id: "zcode",
        name: "Zcode",
        status: !present && !hasData ? "missing" : hasData ? "ready" : "error",
        sourcePresent: present,
        errorMessage: present ? errMsg.noNodeSqlite : undefined,
        days: existingDays
      })
    };
  }

  const synced = await syncSqliteSource({
    sourceLedger,
    parserVersion: ZCODE_PARSER_VERSION,
    dbFile: file,
    readAllDays: (dbFile) => {
      const db = new DatabaseSync(dbFile, { readOnly: true });
      try {
        const rows = db
          .prepare(
            `SELECT model_id, started_at, input_tokens, output_tokens,
                    cache_creation_input_tokens, cache_read_input_tokens
             FROM model_usage
             WHERE status = 'completed' AND started_at < ?`
          )
          .all(rangeEndMs);
        const days = {};
        for (const row of rows) {
          const split = splitInclusiveInput(
            number(row.input_tokens),
            number(row.cache_read_input_tokens),
            number(row.cache_creation_input_tokens)
          );
          const startedAt = Number(row.started_at);
          addDayModel(days, localDay(startedAt), row.model_id || "unknown", {
            ...split,
            output: number(row.output_tokens)
          }, localHour(startedAt));
        }
        return days;
      } finally {
        db.close();
      }
    }
  });

  const hasData = hasDayData(synced.days);
  const status = synced.error && !hasData
    ? "error"
    : synced.sourcePresent || hasData
      ? "ready"
      : "missing";

  return {
    changed: synced.changed,
    product: publishProduct({
      id: "zcode",
      name: "Zcode",
      status,
      sourcePresent: synced.sourcePresent,
      errorMessage: synced.error ? errMsg.zcodeReadFailed : undefined,
      days: synced.days
    })
  };
}

async function scanAntigravity(ledger, home, rangeEnd, lang = "zh-CN") {
  const errMsg = scanErrorMessages(lang);
  const roots = [
    "antigravity/conversations",
    "antigravity-cli/conversations",
    "antigravity-ide/conversations"
  ].map((relative) => path.join(home, ".gemini", relative));

  const { anyRootExists, files } = collectFiles(roots, (item) => item.endsWith(".db"), true);
  const sourceLedger = ensureFileSourceLedger(ledger, "antigravity");
  if (!sourceLedger.modelNames || typeof sourceLedger.modelNames !== "object") {
    sourceLedger.modelNames = {};
  }

  const DatabaseSync = await loadDatabaseSync();
  if (!DatabaseSync) {
    const existingDays = {};
    for (const entry of Object.values(sourceLedger.files)) {
      for (const [day, models] of Object.entries(entry?.days ?? {})) {
        existingDays[day] = { ...(existingDays[day] ?? {}), ...models };
      }
    }
    for (const [day, models] of Object.entries(sourceLedger.archivedDays)) {
      existingDays[day] = { ...(existingDays[day] ?? {}), ...models };
    }
    const hasData = hasDayData(existingDays);
    return {
      changed: false,
      product: publishProduct({
        id: "antigravity",
        name: "Antigravity",
        status: !anyRootExists && !hasData ? "missing" : hasData ? "ready" : "error",
        sourcePresent: anyRootExists,
        errorMessage: anyRootExists ? errMsg.noNodeSqlite : undefined,
        days: existingDays
      })
    };
  }

  // Refresh modelNames incrementally from new or modified conversation DBs before parsing steps.
  const needsReset = sourceLedger.parserVersion !== ANTIGRAVITY_PARSER_VERSION;
  let modelNamesChanged = false;
  for (const [key, meta] of files.entries()) {
    const cached = !needsReset ? sourceLedger.files[key] : null;
    if (cached && cached.mtimeMs === meta.mtimeMs && cached.size === meta.size) continue;
    try {
      const db = new DatabaseSync(meta.fullPath, { readOnly: true });
      if (rememberModelNames(db, sourceLedger.modelNames)) {
        modelNamesChanged = true;
      }
    } catch {
      /* skip busy or unreadable db */
    }
  }

  const synced = syncFileSource({
    sourceLedger,
    parserVersion: ANTIGRAVITY_PARSER_VERSION,
    currentFiles: files,
    parseFile: (fullPath) => {
      try {
        const db = new DatabaseSync(fullPath, { readOnly: true });
        let rows;
        try {
          const hasTable = db
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='steps'")
            .get();
          if (!hasTable) return { days: {} };
          rows = db.prepare("SELECT metadata FROM steps WHERE metadata IS NOT NULL").all();
        } finally {
          db.close();
        }
        const days = {};
        for (const row of rows) {
          readAntigravityStep(days, row.metadata, sourceLedger.modelNames, rangeEnd);
        }
        return { days };
      } catch {
        return null;
      }
    }
  });

  const hasData = hasDayData(synced.days);
  return {
    changed: synced.changed || modelNamesChanged,
    product: publishProduct({
      id: "antigravity",
      name: "Antigravity",
      status: anyRootExists || hasData ? "ready" : "missing",
      sourcePresent: anyRootExists,
      days: synced.days
    })
  };
}

function rememberModelNames(db, modelNames) {
  let updated = false;
  try {
    const hasTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='gen_metadata'")
      .get();
    if (!hasTable) return false;
    for (const row of db.prepare("SELECT data FROM gen_metadata").all()) {
      const named = modelNameFromGenerator(row.data);
      if (named && modelNames[String(named.id)] !== named.label) {
        modelNames[String(named.id)] = named.label;
        updated = true;
      }
    }
  } finally {
    db.close();
  }
  return updated;
}

function modelNameFromGenerator(data) {
  if (!data) return null;
  try {
    const blob = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (blob.length === 0 || blob.length > 8_000_000) return null;
    const chat = fieldBytes(decodeFields(blob), 1);
    if (!chat) return null;
    const fields = decodeFields(chat);
    const id = varint(fields, 3);
    const label = modelLabel(fields, 19) || modelLabel(fields, 21);
    return id && label ? { id, label } : null;
  } catch {
    return null;
  }
}

function modelLabel(fields, fieldNumber) {
  const text = fieldText(fields, fieldNumber);
  if (!text || text.length > 80 || /[\r\n]/.test(text)) return "";
  return text;
}

function readAntigravityStep(days, data, modelNames, rangeEnd) {
  if (!data) return;
  const blob = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (blob.length === 0 || blob.length > 8_000_000) return;
  let fields;
  try {
    fields = decodeFields(blob);
  } catch {
    return;
  }
  const usageBlob = fieldBytes(fields, 9);
  if (!usageBlob) return;
  let usage;
  try {
    usage = parseAntigravityUsage(usageBlob);
  } catch {
    return;
  }
  const stamp = fieldBytes(fields, 8) || fieldBytes(fields, 1);
  const time = stamp ? timestampMessage(stamp) : null;
  if (time === null) return;
  const day = localDay(time);
  if (!day || day > rangeEnd) return;
  const modelInfo = fieldBytes(fields, 24);
  let model = "";
  if (modelInfo) {
    try {
      const info = decodeFields(modelInfo);
      model = fieldText(info, 12) || fieldText(info, 8);
    } catch {
      /* keep fallback */
    }
  }
  const named =
    model ||
    modelNames[String(usage.modelId)] ||
    (usage.modelId ? `model-${usage.modelId}` : "unknown");
  addDayModel(days, day, named, usage.counts, localHour(time));
}

export function parseAntigravityUsage(blob) {
  const fields = decodeFields(blob);
  const input = varint(fields, 2);
  const totalOutput = varint(fields, 3);
  const reasoning = varint(fields, 9);
  const visible = varint(fields, 10);
  const output = Math.max(totalOutput, visible + reasoning);
  return {
    modelId: varint(fields, 1),
    counts: {
      freshInput: input,
      cacheRead: varint(fields, 5),
      cacheWrite: varint(fields, 4),
      output
    }
  };
}

function timestampMessage(blob) {
  try {
    const fields = decodeFields(blob);
    const seconds = varint(fields, 1);
    if (!seconds) return null;
    return seconds * 1000 + Math.floor(Math.min(varint(fields, 2), 999_999_999) / 1_000_000);
  } catch {
    return null;
  }
}

export function decodeFields(buffer) {
  const fields = [];
  let offset = 0;
  while (offset < buffer.length) {
    const tag = readVarint(buffer, offset);
    offset = tag.offset;
    const fieldNumber = Number(tag.value >> 3n);
    const wire = Number(tag.value & 7n);
    if (fieldNumber === 0) throw new Error("field");
    if (wire === 0) {
      const decoded = readVarint(buffer, offset);
      offset = decoded.offset;
      fields.push({ number: fieldNumber, kind: "varint", value: decoded.value });
    } else if (wire === 2) {
      const length = readVarint(buffer, offset);
      offset = length.offset;
      const size = Number(length.value);
      if (!Number.isSafeInteger(size) || size < 0 || offset + size > buffer.length) {
        throw new Error("length");
      }
      fields.push({ number: fieldNumber, kind: "bytes", value: buffer.subarray(offset, offset + size) });
      offset += size;
    } else if (wire === 1) offset += 8;
    else if (wire === 5) offset += 4;
    else throw new Error("wire");
  }
  return fields;
}

function readVarint(buffer, offset) {
  let value = 0n;
  let shift = 0n;
  let position = offset;
  while (position < buffer.length && shift <= 63n) {
    const byte = buffer[position];
    position += 1;
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, offset: position };
    shift += 7n;
  }
  throw new Error("varint");
}

function fieldBytes(fields, fieldNumber) {
  return fields.find((field) => field.number === fieldNumber && field.kind === "bytes")?.value ?? null;
}

function fieldText(fields, fieldNumber) {
  const bytes = fieldBytes(fields, fieldNumber);
  if (!bytes || bytes.length === 0) return "";
  const text = bytes.toString("utf8").trim();
  return text.length > 0 && !text.includes("\u0000") ? text : "";
}

function varint(fields, fieldNumber) {
  const field = fields.find((item) => item.number === fieldNumber && item.kind === "varint");
  if (!field) return 0;
  const value = Number(field.value);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function decompressDshLog(buffer) {
  if (!buffer || buffer.length === 0) return "";
  if (typeof zlib.zstdDecompressSync !== "function") return null;
  const chunks = [];
  let offset = 0;
  while (offset + ZSTD_MAGIC.length <= buffer.length) {
    if (!buffer.subarray(offset, offset + ZSTD_MAGIC.length).equals(ZSTD_MAGIC)) break;
    let searchFrom = offset + ZSTD_MAGIC.length;
    let decoded = null;
    let end = -1;
    while (searchFrom <= buffer.length) {
      const found = buffer.indexOf(ZSTD_MAGIC, searchFrom);
      const candidateEnd = found === -1 ? buffer.length : found;
      try {
        decoded = zlib.zstdDecompressSync(buffer.subarray(offset, candidateEnd));
        end = candidateEnd;
        break;
      } catch {
        if (found === -1) break;
        searchFrom = found + ZSTD_MAGIC.length;
      }
    }
    if (!decoded || end < 0) break;
    chunks.push(decoded);
    offset = end;
  }
  if (chunks.length === 0) return null;
  return Buffer.concat(chunks).toString("utf8");
}

export function chooseDshSessionFiles(files) {
  const bestByDir = new Map();
  for (const [key, meta] of files) {
    const base = path.basename(meta.fullPath);
    const match = DSH_LOG_NAME.exec(base);
    if (!match) continue;
    const version = Number(match[1]);
    const dir = path.dirname(meta.fullPath);
    const compressed = base.endsWith(".zstd");
    const current = bestByDir.get(dir);
    const newer =
      !current ||
      version > current.version ||
      (version === current.version && meta.size > current.size) ||
      (version === current.version && meta.size === current.size && compressed && !current.compressed);
    if (newer) bestByDir.set(dir, { key, meta, version, size: meta.size, compressed });
  }
  const selected = new Map();
  for (const item of bestByDir.values()) selected.set(item.key, item.meta);
  return selected;
}

export function parseDshLines(lines, rangeEnd) {
  const seen = new Map();
  for (const line of lines) {
    if (!line.includes('"usage"')) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const data = record?.data;
    const usage = data?.usage;
    if (!usage || typeof usage !== "object") continue;
    const counts = {
      freshInput: number(usage.inputTokens),
      cacheRead: number(usage.cacheReadTokens),
      cacheWrite: number(usage.cacheWriteTokens),
      output: number(usage.outputTokens)
    };
    if (totalCount(counts) === 0) continue;
    const timestamp = Number(record.time);
    const day = localDay(timestamp);
    if (!day || day > rangeEnd) continue;
    let model = "unknown";
    let key = "";
    if (record.type === "assistant/message") {
      model = data.message?.source?.model || "unknown";
      const messageId = data.message?.id;
      key = messageId ? `m:${messageId}` : `m:${line}`;
    } else if (record.type === "compaction/summary" && data.compactionId) {
      model = data.model || "unknown";
      key = `c:${data.compactionId}`;
    } else {
      continue;
    }
    const candidate = { day, hour: localHour(timestamp), model, counts };
    const existing = seen.get(key);
    if (!existing || totalCount(counts) > totalCount(existing.counts)) seen.set(key, candidate);
  }
  const days = {};
  for (const item of seen.values()) {
    addDayModel(days, item.day, item.model, item.counts, item.hour);
  }
  return days;
}

function readDshLog(fullPath) {
  const buffer = fs.readFileSync(fullPath);
  if (fullPath.endsWith(".zstd")) return decompressDshLog(buffer);
  return buffer.toString("utf8");
}

function scanDsh(ledger, home, rangeEnd) {
  const root = path.join(process.env.DSH_HOME || path.join(home, ".dsh"), "sessions");
  const collected = collectFiles([root], (item) => DSH_LOG_NAME.test(path.basename(item)));
  const files = chooseDshSessionFiles(collected.files);
  const sourceLedger = ensureFileSourceLedger(ledger, "dsh");
  const synced = syncFileSource({
    sourceLedger,
    parserVersion: DSH_PARSER_VERSION,
    currentFiles: files,
    parseFile: (fullPath) => {
      try {
        const text = readDshLog(fullPath);
        if (text === null) return null;
        return { days: parseDshLines(text.split("\n"), rangeEnd) };
      } catch {
        return null;
      }
    }
  });
  const hasData = hasDayData(synced.days);
  return {
    changed: synced.changed,
    product: publishProduct({
      id: "dsh",
      name: "DeepSeek Harness",
      status: collected.anyRootExists || hasData ? "ready" : "missing",
      sourcePresent: collected.anyRootExists,
      days: synced.days
    })
  };
}

function workbuddyModel(provider) {
  const raw = String(provider?.model || provider?.requestModelId || "").trim();
  if (!raw) return "unknown";
  const colon = raw.indexOf(":");
  if (colon > 0 && raw.slice(0, colon).startsWith("custom-")) {
    const id = raw.slice(colon + 1).trim();
    if (id) return id;
  }
  return raw;
}

function workbuddyCounts(record) {
  if (record?.role === "user") return null;
  const provider = record?.providerData;
  if (!provider || typeof provider !== "object") return null;
  const raw = provider.rawUsage;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const cacheRead = Math.max(
      number(raw.prompt_cache_hit_tokens),
      number(raw.cache_read_input_tokens),
      number(raw.cached_tokens),
      number(raw.prompt_tokens_details?.cached_tokens)
    );
    const cacheWrite = Math.max(
      number(raw.cache_creation_input_tokens),
      number(raw.prompt_cache_write_tokens)
    );
    return {
      ...splitInclusiveInput(number(raw.prompt_tokens), cacheRead, cacheWrite),
      output: number(raw.completion_tokens)
    };
  }
  if (record.type !== "message" || record.role !== "assistant" || !provider.usage) return null;
  const details = Array.isArray(provider.usage.inputTokensDetails) ? provider.usage.inputTokensDetails : [];
  const cacheRead = details.reduce((sum, item) => sum + number(item?.cached_tokens), 0);
  return {
    ...splitInclusiveInput(number(provider.usage.inputTokens), cacheRead, 0),
    output: number(provider.usage.outputTokens)
  };
}

export function parseWorkbuddyLines(lines, rangeEnd) {
  const seen = new Map();
  for (const line of lines) {
    if (!line.includes('"providerData"')) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const counts = workbuddyCounts(record);
    if (!counts || totalCount(counts) === 0 || !record.id) continue;
    const timestamp = Number(record.timestamp);
    const day = localDay(timestamp);
    if (!day || day > rangeEnd) continue;
    const candidate = {
      day,
      hour: localHour(timestamp),
      model: workbuddyModel(record.providerData),
      counts
    };
    const existing = seen.get(record.id);
    if (!existing || totalCount(counts) > totalCount(existing.counts)) seen.set(record.id, candidate);
  }
  const days = {};
  for (const item of seen.values()) {
    addDayModel(days, item.day, item.model, item.counts, item.hour);
  }
  return days;
}

function workbuddyProjectRoots(home) {
  const override = process.env.WORKBUDDY_CONFIG_DIR;
  if (override && override.trim()) return [path.join(override.trim(), "projects")];
  return [
    path.join(home, ".workbuddy", "projects"),
    path.join(home, ".workbuddy-ai", "projects")
  ];
}

function scanWorkbuddy(ledger, home, rangeEnd) {
  const roots = workbuddyProjectRoots(home);
  const collected = collectFiles(roots, (item) => item.endsWith(".jsonl"));
  const sourceLedger = ensureFileSourceLedger(ledger, "workbuddy");
  const synced = syncFileSource({
    sourceLedger,
    parserVersion: WORKBUDDY_PARSER_VERSION,
    currentFiles: collected.files,
    parseFile: (fullPath) => {
      try {
        const lines = fs.readFileSync(fullPath, "utf8").split("\n");
        return { days: parseWorkbuddyLines(lines, rangeEnd) };
      } catch {
        return null;
      }
    }
  });
  const hasData = hasDayData(synced.days);
  return {
    changed: synced.changed,
    product: publishProduct({
      id: "workbuddy",
      name: "WorkBuddy",
      status: collected.anyRootExists || hasData ? "ready" : "missing",
      sourcePresent: collected.anyRootExists,
      days: synced.days
    })
  };
}

export function earliestDayAcross(products, fallbackDay) {
  let earliest = null;
  for (const product of products) {
    for (const day of Object.keys(product.days)) {
      if (earliest === null || day < earliest) earliest = day;
    }
  }
  return earliest ?? fallbackDay;
}

export async function runScan({ home = os.homedir(), ledgerPath = resolveLedgerPath(), lang = "zh-CN" } = {}) {
  const activeLang = normalizeScanLang(lang);
  const today = new Date();
  const rangeEnd = localDay(today);
  const rangeEndMs = new Date(`${rangeEnd}T00:00:00`).getTime() + 86_400_000;

  const ledger = loadLedger(ledgerPath);
  const results = [
    scanClaude(ledger, home, rangeEnd),
    scanCodex(ledger, home, rangeEnd),
    await scanAntigravity(ledger, home, rangeEnd, activeLang),
    await scanZcode(ledger, home, rangeEndMs, activeLang),
    scanDsh(ledger, home, rangeEnd),
    scanWorkbuddy(ledger, home, rangeEnd)
  ];

  const changed = results.some((item) => item.changed);
  if (changed) {
    try {
      saveLedgerAtomic(ledgerPath, ledger);
    } catch {
      /* keep scan working even if data dir is read-only */
    }
  }

  const products = results.map((item) => item.product);
  const rangeStart = earliestDayAcross(products, rangeEnd);
  const pricing = await loadModelPricing();
  return { rangeStart, rangeEnd, products, pricing };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  let lang = "zh-CN";
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--lang=")) lang = arg.slice("--lang=".length);
  }
  const report = await runScan({ lang });
  process.stdout.write(JSON.stringify(report));
}
