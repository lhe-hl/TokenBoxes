import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SCHEMA_VERSION = 1;

export function emptyCounts() {
  return { freshInput: 0, cacheRead: 0, cacheWrite: 0, output: 0, requests: 0 };
}

export function totalCount(counts) {
  return counts.freshInput + counts.cacheRead + counts.cacheWrite + counts.output;
}

export function addCountsInto(target, counts) {
  target.freshInput += counts.freshInput || 0;
  target.cacheRead += counts.cacheRead || 0;
  target.cacheWrite += counts.cacheWrite || 0;
  target.output += counts.output || 0;
  target.requests += counts.requests || 0;
  if (!counts.hours || typeof counts.hours !== "object") return;
  const hours = target.hours ?? (target.hours = {});
  for (const [hour, hourCounts] of Object.entries(counts.hours)) {
    if (!hourCounts || typeof hourCounts !== "object") continue;
    const current = hours[hour] ?? emptyCounts();
    current.freshInput += hourCounts.freshInput || 0;
    current.cacheRead += hourCounts.cacheRead || 0;
    current.cacheWrite += hourCounts.cacheWrite || 0;
    current.output += hourCounts.output || 0;
    current.requests += hourCounts.requests || 0;
    hours[hour] = current;
  }
}

export function addDayModel(days, day, model, counts, hour = null) {
  if (!day || totalCount(counts) === 0) return;
  const models = days[day] ?? (days[day] = {});
  const current = models[model] ?? emptyCounts();
  const bucket = {
    freshInput: counts.freshInput || 0,
    cacheRead: counts.cacheRead || 0,
    cacheWrite: counts.cacheWrite || 0,
    output: counts.output || 0,
    requests: counts.requests ?? 1
  };
  addCountsInto(current, bucket);
  if (Number.isInteger(hour) && hour >= 0 && hour <= 23) {
    const hours = current.hours ?? (current.hours = {});
    const key = String(hour);
    const hourCounts = hours[key] ?? emptyCounts();
    addCountsInto(hourCounts, bucket);
    hours[key] = hourCounts;
  }
  models[model] = current;
}

export function mergeDayModels(target, addition) {
  if (!addition || typeof addition !== "object") return target;
  for (const [day, models] of Object.entries(addition)) {
    if (!models || typeof models !== "object") continue;
    const targetModels = target[day] ?? (target[day] = {});
    for (const [model, counts] of Object.entries(models)) {
      if (!counts || typeof counts !== "object") continue;
      const current = targetModels[model] ?? emptyCounts();
      addCountsInto(current, counts);
      targetModels[model] = current;
    }
  }
  return target;
}

export function hasDayData(days) {
  return Boolean(days && Object.keys(days).length > 0);
}

export function resolveLedgerPath(
  env = process.env,
  platform = process.platform,
  homedir = os.homedir()
) {
  if (env.TOKENBOXES_DATA_DIR) {
    return path.join(env.TOKENBOXES_DATA_DIR, "usage-ledger.json");
  }
  if (platform === "win32") {
    const base = env.LOCALAPPDATA || path.join(homedir, "AppData", "Local");
    return path.join(base, "TokenBoxes", "usage-ledger.json");
  }
  if (platform === "darwin") {
    return path.join(homedir, "Library", "Application Support", "TokenBoxes", "usage-ledger.json");
  }
  const base = env.XDG_DATA_HOME || path.join(homedir, ".local", "share");
  return path.join(base, "tokenboxes", "usage-ledger.json");
}

export function emptyLedger() {
  return { schemaVersion: SCHEMA_VERSION, updatedAt: null, sources: {} };
}

export function loadLedger(filePath) {
  try {
    if (!fs.existsSync(filePath)) return emptyLedger();
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.schemaVersion !== SCHEMA_VERSION ||
      !parsed.sources ||
      typeof parsed.sources !== "object"
    ) {
      return emptyLedger();
    }
    return parsed;
  } catch {
    return emptyLedger();
  }
}

export function saveLedgerAtomic(filePath, ledger) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  ledger.updatedAt = new Date().toISOString();
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(ledger), "utf8");
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      /* ignore cleanup error */
    }
    throw error;
  }
}

export function ensureFileSourceLedger(ledger, sourceId) {
  const existing = ledger.sources[sourceId];
  if (
    existing &&
    typeof existing === "object" &&
    existing.files &&
    typeof existing.files === "object" &&
    existing.archivedDays &&
    typeof existing.archivedDays === "object"
  ) {
    return existing;
  }
  const created = { parserVersion: 0, files: {}, archivedDays: {} };
  ledger.sources[sourceId] = created;
  return created;
}

export function ensureSqliteSourceLedger(ledger, sourceId) {
  const existing = ledger.sources[sourceId];
  if (
    existing &&
    typeof existing === "object" &&
    existing.liveDays &&
    typeof existing.liveDays === "object" &&
    existing.archivedDays &&
    typeof existing.archivedDays === "object"
  ) {
    return existing;
  }
  const created = { parserVersion: 0, dbMeta: null, liveDays: {}, archivedDays: {} };
  ledger.sources[sourceId] = created;
  return created;
}

/**
 * Incrementally sync a file-based log source (e.g. Claude, Codex, Antigravity).
 * - Reuses cached per-file daily totals when (mtimeMs, size, parserVersion) match.
 * - Promotes disappeared files into archivedDays so deleted logs are never lost or double-counted.
 */
export function syncFileSource({
  sourceLedger,
  parserVersion,
  currentFiles,
  parseFile,
  onVersionReset
}) {
  let changed = false;

  if (sourceLedger.parserVersion !== parserVersion) {
    sourceLedger.files = {};
    sourceLedger.parserVersion = parserVersion;
    if (onVersionReset) onVersionReset(sourceLedger);
    changed = true;
  }

  for (const key of Object.keys(sourceLedger.files)) {
    if (!currentFiles.has(key)) {
      mergeDayModels(sourceLedger.archivedDays, sourceLedger.files[key]?.days);
      delete sourceLedger.files[key];
      changed = true;
    }
  }

  for (const [key, meta] of currentFiles.entries()) {
    const cached = sourceLedger.files[key];
    if (cached && cached.mtimeMs === meta.mtimeMs && cached.size === meta.size) {
      continue;
    }
    const parsed = parseFile(meta.fullPath, key, meta);
    if (parsed === null) {
      // Transient read/lock error: keep previous cache entry if any.
      continue;
    }
    sourceLedger.files[key] = {
      mtimeMs: meta.mtimeMs,
      size: meta.size,
      days: parsed.days
    };
    changed = true;
  }

  const days = {};
  mergeDayModels(days, sourceLedger.archivedDays);
  for (const entry of Object.values(sourceLedger.files)) {
    mergeDayModels(days, entry?.days);
  }

  return {
    days,
    changed,
    hasArchived: hasDayData(sourceLedger.archivedDays)
  };
}

function statSignature(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return { mtimeMs: Math.trunc(stat.mtimeMs), size: stat.size };
  } catch {
    return null;
  }
}

export function sqliteFileMeta(dbFile) {
  const main = statSignature(dbFile);
  if (!main) return null;
  const wal = statSignature(`${dbFile}-wal`);
  return {
    mtimeMs: main.mtimeMs,
    size: main.size,
    walMtimeMs: wal ? wal.mtimeMs : 0,
    walSize: wal ? wal.size : 0
  };
}

function sameDbMeta(left, right) {
  return Boolean(
    left &&
      right &&
      left.mtimeMs === right.mtimeMs &&
      left.size === right.size &&
      left.walMtimeMs === right.walMtimeMs &&
      left.walSize === right.walSize
  );
}

/**
 * Incrementally sync a single-SQLite-database source (e.g. Zcode).
 * - Skips querying SQLite when db + wal signatures and parserVersion match.
 * - Preserves disappeared days (or entire liveDays if db is deleted) in archivedDays.
 */
export async function syncSqliteSource({
  sourceLedger,
  parserVersion,
  dbFile,
  readAllDays
}) {
  let changed = false;
  const currentMeta = sqliteFileMeta(dbFile);

  if (!currentMeta) {
    if (hasDayData(sourceLedger.liveDays)) {
      mergeDayModels(sourceLedger.archivedDays, sourceLedger.liveDays);
      sourceLedger.liveDays = {};
      sourceLedger.dbMeta = null;
      changed = true;
    }
    const days = {};
    mergeDayModels(days, sourceLedger.archivedDays);
    return {
      days,
      changed,
      sourcePresent: false,
      hasArchived: hasDayData(sourceLedger.archivedDays),
      error: null
    };
  }

  let error = null;
  const cacheValid =
    sourceLedger.parserVersion === parserVersion &&
    sameDbMeta(sourceLedger.dbMeta, currentMeta);

  if (!cacheValid) {
    try {
      const freshDays = await readAllDays(dbFile);
      const previousLive = sourceLedger.liveDays || {};
      if (sourceLedger.parserVersion === parserVersion) {
        for (const [day, models] of Object.entries(previousLive)) {
          if (!freshDays[day]) {
            mergeDayModels(sourceLedger.archivedDays, { [day]: models });
          }
        }
      }
      sourceLedger.liveDays = freshDays;
      sourceLedger.dbMeta = currentMeta;
      sourceLedger.parserVersion = parserVersion;
      changed = true;
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
  }

  const days = {};
  mergeDayModels(days, sourceLedger.archivedDays);
  mergeDayModels(days, sourceLedger.liveDays);

  return {
    days,
    changed,
    sourcePresent: true,
    hasArchived: hasDayData(sourceLedger.archivedDays),
    error
  };
}
