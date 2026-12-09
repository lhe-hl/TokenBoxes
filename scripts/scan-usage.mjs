import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = os.homedir();
const today = new Date();
const monthAgo = new Date(today);
monthAgo.setMonth(monthAgo.getMonth() - 1);
const twoMonthsAgo = new Date(today);
twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);
const rangeStart = localDay(monthAgo);
const longStart = localDay(twoMonthsAgo);
const rangeEnd = localDay(today);
const rangeStartMs = new Date(`${rangeStart}T00:00:00`).getTime();
const longStartMs = new Date(`${longStart}T00:00:00`).getTime();
const rangeEndMs = new Date(`${rangeEnd}T00:00:00`).getTime() + 86400000;

function localDay(time) {
  const date = new Date(time);
  if (Number.isNaN(date.getTime())) return null;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function emptyCounts() {
  return { freshInput: 0, cacheRead: 0, cacheWrite: 0, output: 0, requests: 0 };
}

function number(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.floor(parsed);
}

function total(counts) {
  return counts.freshInput + counts.cacheRead + counts.cacheWrite + counts.output;
}

function add(bucket, day, model, counts) {
  if (!day || day < bucket.since || day > rangeEnd || total(counts) === 0) return;
  const models = bucket.days[day] ?? (bucket.days[day] = {});
  const current = models[model] ?? emptyCounts();
  current.freshInput += counts.freshInput;
  current.cacheRead += counts.cacheRead;
  current.cacheWrite += counts.cacheWrite;
  current.output += counts.output;
  current.requests += 1;
  models[model] = current;
}

function walkFiles(dir, accept) {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  const stack = [dir];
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
      if (entry.isDirectory()) stack.push(full);
      else if (accept(full)) files.push(full);
    }
  }
  return files;
}

function splitInclusiveInput(input, cacheRead, cacheWrite) {
  const read = Math.min(cacheRead, input);
  const write = Math.min(cacheWrite, Math.max(0, input - read));
  return { freshInput: Math.max(0, input - read - write), cacheRead: read, cacheWrite: write };
}

function publish(bucket) {
  const days = {};
  for (const [day, models] of Object.entries(bucket.days)) {
    days[day] = Object.entries(models).map(([id, counts]) => ({ id, counts }));
  }
  return { id: bucket.id, name: bucket.name, status: bucket.status, days };
}

function scanClaude() {
  const root = path.join(home, ".claude", "projects");
  const bucket = { id: "claude", name: "Claude Code", status: fs.existsSync(root) ? "ready" : "missing", since: longStart, days: {} };
  if (bucket.status !== "ready") return bucket;
  const seen = new Map();
  let claudeLines = 0;
  for (const file of walkFiles(root, (item) => item.endsWith(".jsonl"))) {
    if (fs.statSync(file).mtimeMs < longStartMs - 86400000) continue;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.includes('"usage"')) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      if (record.type !== "assistant" || !record.message?.usage) continue;
      const day = localDay(Date.parse(record.timestamp || ""));
      if (!day || day < longStart || day > rangeEnd) continue;
      const usage = record.message.usage;
      const counts = {
        freshInput: number(usage.input_tokens),
        cacheRead: number(usage.cache_read_input_tokens),
        cacheWrite: number(usage.cache_creation_input_tokens),
        output: number(usage.output_tokens)
      };
      if (total(counts) === 0) continue;
      claudeLines += 1;
      const key = `${record.message.id || record.timestamp}|${record.sessionId || file}`;
      const side = record.isSidechain === true;
      const existing = seen.get(key);
      const candidate = { day, model: record.message.model || "unknown", counts, side };
      if (!existing) {
        seen.set(key, candidate);
        continue;
      }
      const sameSide = existing.side === side;
      if ((existing.side && !side) || (sameSide && total(counts) > total(existing.counts))) seen.set(key, candidate);
    }
  }
  for (const item of seen.values()) add(bucket, item.day, item.model, item.counts);
  if (process.env.SCAN_DEBUG) console.error(JSON.stringify({ claudeLines, claudeKept: seen.size }));
  return bucket;
}

function scanCodex() {
  const root = path.join(home, ".codex", "sessions");
  const bucket = { id: "codex", name: "Codex", status: fs.existsSync(root) ? "ready" : "missing", since: rangeStart, days: {} };
  if (bucket.status !== "ready") return bucket;
  for (const file of walkFiles(root, (item) => item.endsWith(".jsonl"))) {
    if (fs.statSync(file).mtimeMs < rangeStartMs - 86400000) continue;
    let model = "unknown";
    let previous = null;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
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
      const advanced = !totalUsage || !sameUsage(previous, totalUsage);
      const delta = advanced && lastUsage ? lastUsage : totalUsage ? subtractUsage(totalUsage, previous) : null;
      if (totalUsage) previous = totalUsage;
      const day = localDay(Date.parse(record.timestamp || ""));
      if (!delta || !day) continue;
      const split = splitInclusiveInput(delta.input, delta.cached, delta.cacheWrite);
      add(bucket, day, model, { ...split, output: delta.output });
    }
  }
  return bucket;
}

function normalizeCodex(raw) {
  if (!raw || typeof raw !== "object") return null;
  const input = number(raw.input_tokens ?? raw.prompt_tokens ?? raw.input);
  const cached = Math.min(number(raw.cached_input_tokens ?? raw.cache_read_input_tokens ?? raw.cached_tokens), input);
  const cacheWrite = Math.min(number(raw.cache_write_input_tokens ?? raw.cache_creation_input_tokens), Math.max(0, input - cached));
  const output = number(raw.output_tokens ?? raw.completion_tokens ?? raw.output);
  if (input === 0 && output === 0) return null;
  return { input, cached, cacheWrite, output };
}

function sameUsage(left, right) {
  return Boolean(left && right && left.input === right.input && left.cached === right.cached && left.cacheWrite === right.cacheWrite && left.output === right.output);
}

function subtractUsage(current, previous) {
  return {
    input: Math.max(0, current.input - (previous?.input || 0)),
    cached: Math.max(0, current.cached - (previous?.cached || 0)),
    cacheWrite: Math.max(0, current.cacheWrite - (previous?.cacheWrite || 0)),
    output: Math.max(0, current.output - (previous?.output || 0))
  };
}

async function scanZcode() {
  const file = path.join(home, ".zcode", "cli", "db", "db.sqlite");
  const bucket = { id: "zcode", name: "Zcode", status: fs.existsSync(file) ? "ready" : "missing", since: longStart, days: {} };
  if (bucket.status !== "ready") return bucket;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare(`
      SELECT model_id, started_at, input_tokens, output_tokens,
             cache_creation_input_tokens, cache_read_input_tokens
      FROM model_usage
      WHERE status = 'completed' AND started_at >= ? AND started_at < ?
    `).all(longStartMs, rangeEndMs);
    db.close();
    for (const row of rows) {
      const split = splitInclusiveInput(number(row.input_tokens), number(row.cache_read_input_tokens), number(row.cache_creation_input_tokens));
      add(bucket, localDay(Number(row.started_at)), row.model_id || "unknown", { ...split, output: number(row.output_tokens) });
    }
  } catch {
    bucket.status = "error";
  }
  return bucket;
}

async function scanAntigravity() {
  const roots = ["antigravity/conversations", "antigravity-cli/conversations", "antigravity-ide/conversations"]
    .map((relative) => path.join(home, ".gemini", relative));
  const bucket = { id: "antigravity", name: "Antigravity", status: roots.some((root) => fs.existsSync(root)) ? "ready" : "missing", since: rangeStart, days: {} };
  if (bucket.status !== "ready") return bucket;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const files = roots.flatMap((root) => walkFiles(root, (item) => item.endsWith(".db")));
    const modelNames = new Map();
    for (const file of files) {
      try { rememberModelNames(new DatabaseSync(file, { readOnly: true }), modelNames); } catch { /* skip unread names */ }
    }
    for (const file of files) {
      if (fs.statSync(file).mtimeMs < rangeStartMs - 86400000) continue;
      try {
        const db = new DatabaseSync(file, { readOnly: true });
        const hasTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='steps'").get();
        if (!hasTable) {
          db.close();
          continue;
        }
        const rows = db.prepare("SELECT metadata FROM steps WHERE metadata IS NOT NULL").all();
        db.close();
        for (const row of rows) readAntigravityStep(bucket, row.metadata, modelNames);
      } catch { /* skip unread conversation */ }
    }
  } catch {
    bucket.status = "error";
  }
  return bucket;
}

function rememberModelNames(db, modelNames) {
  try {
    const hasTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='gen_metadata'").get();
    if (!hasTable) return;
    for (const row of db.prepare("SELECT data FROM gen_metadata").all()) {
      const named = modelNameFromGenerator(row.data);
      if (named) modelNames.set(named.id, named.label);
    }
  } finally {
    db.close();
  }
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

function modelLabel(fields, number) {
  const text = fieldText(fields, number);
  if (!text || text.length > 80 || /[\r\n]/.test(text)) return "";
  return text;
}

const antiStats = { rows: 0, noUsage: 0, noTime: 0, outOfWeek: 0, added: 0, days: {} };
function readAntigravityStep(bucket, data, modelNames) {
  antiStats.rows += 1;
  if (!data) return;
  const blob = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (blob.length === 0 || blob.length > 8_000_000) return;
  let fields;
  try {
    fields = decodeFields(blob);
  } catch {
    antiStats.noUsage += 1;
    return;
  }
  const usageBlob = fieldBytes(fields, 9);
  if (!usageBlob) { antiStats.noUsage += 1; return; }
  let usage;
  try {
    usage = parseAntigravityUsage(usageBlob);
  } catch {
    antiStats.noUsage += 1;
    return;
  }
  const stamp = fieldBytes(fields, 8) || fieldBytes(fields, 1);
  const time = stamp ? timestampMessage(stamp) : null;
  if (time === null) { antiStats.noTime += 1; return; }
  const day = localDay(time);
  if (!day || day < rangeStart || day > rangeEnd) {
    antiStats.outOfWeek += 1;
    antiStats.days[day || "none"] = (antiStats.days[day || "none"] || 0) + 1;
    return;
  }
  const modelInfo = fieldBytes(fields, 24);
  let model = "";
  if (modelInfo) {
    try {
      const info = decodeFields(modelInfo);
      model = fieldText(info, 12) || fieldText(info, 8);
    } catch { /* keep fallback */ }
  }
  antiStats.added += 1;
  const named = model || modelNames.get(usage.modelId) || (usage.modelId ? `model-${usage.modelId}` : "unknown");
  add(bucket, day, named, usage.counts);
}
function parseAntigravityUsage(blob) {
  const fields = decodeFields(blob);
  const input = varint(fields, 2);
  const totalOutput = varint(fields, 3);
  const reasoning = varint(fields, 9);
  const visible = varint(fields, 10);
  const combinedOutput = Math.max(totalOutput, visible + reasoning);
  const output = Math.max(visible, Math.max(0, combinedOutput - reasoning));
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

function decodeFields(buffer) {
  const fields = [];
  let offset = 0;
  while (offset < buffer.length) {
    const tag = readVarint(buffer, offset);
    offset = tag.offset;
    const number = Number(tag.value >> 3n);
    const wire = Number(tag.value & 7n);
    if (number === 0) throw new Error("field");
    if (wire === 0) {
      const decoded = readVarint(buffer, offset);
      offset = decoded.offset;
      fields.push({ number, kind: "varint", value: decoded.value });
    } else if (wire === 2) {
      const length = readVarint(buffer, offset);
      offset = length.offset;
      const size = Number(length.value);
      if (!Number.isSafeInteger(size) || size < 0 || offset + size > buffer.length) throw new Error("length");
      fields.push({ number, kind: "bytes", value: buffer.subarray(offset, offset + size) });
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

function fieldBytes(fields, number) {
  return fields.find((field) => field.number === number && field.kind === "bytes")?.value ?? null;
}

function fieldText(fields, number) {
  const bytes = fieldBytes(fields, number);
  if (!bytes || bytes.length === 0) return "";
  const text = bytes.toString("utf8").trim();
  return text.length > 0 && !text.includes("\u0000") ? text : "";
}

function varint(fields, number) {
  const field = fields.find((item) => item.number === number && item.kind === "varint");
  if (!field) return 0;
  const value = Number(field.value);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

const products = [scanClaude(), scanCodex(), await scanAntigravity(), await scanZcode()].map(publish);
if (process.env.SCAN_DEBUG) console.error(JSON.stringify(antiStats));
process.stdout.write(JSON.stringify({ rangeStart: longStart, rangeEnd, products }));
