import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const QUOTA_CACHE_SCHEMA_VERSION = 1;
export const DEFAULT_QUOTA_CACHE_TTL_MS = 5 * 60 * 1000;

const CODEX_TIMEOUT_MS = 12_000;
const AGY_TIMEOUT_MS = 28_000;
const APPX_LOOKUP_TIMEOUT_MS = 5_000;

let cachedCodexAppxBin = undefined;
let cacheWriteChain = Promise.resolve();

function clampPercent(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.min(100, Math.max(0, num));
}

function roundPercent(value) {
  return Math.round(clampPercent(value) * 10) / 10;
}

function toIsoFromEpochSeconds(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num) || num <= 0) return null;
  const date = new Date(num * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function formatWindowInfo(windowMinutes, fallbackKind) {
  const mins = Number(windowMinutes);
  if (Number.isFinite(mins) && mins > 0) {
    if (mins === 300) return { window: "5h", label: "5 小时窗口", windowMinutes: 300 };
    if (mins === 10080) return { window: "weekly", label: "7 天周窗口", windowMinutes: 10080 };
    if (mins % 1440 === 0) {
      const days = mins / 1440;
      return { window: days >= 7 ? "weekly" : "other", label: `${days} 天窗口`, windowMinutes: mins };
    }
    if (mins % 60 === 0) {
      const hours = mins / 60;
      return { window: hours <= 6 ? "5h" : "other", label: `${hours} 小时窗口`, windowMinutes: mins };
    }
    return { window: "other", label: `${mins} 分钟窗口`, windowMinutes: mins };
  }
  if (fallbackKind === "primary") return { window: "5h", label: "短周期窗口", windowMinutes: null };
  if (fallbackKind === "secondary") return { window: "weekly", label: "长周期窗口", windowMinutes: null };
  return { window: "other", label: "配额窗口", windowMinutes: null };
}

function buildCodexWindowBucket(id, rawWindow, fallbackKind) {
  if (!rawWindow || typeof rawWindow !== "object") return null;
  const usedRaw = rawWindow.usedPercent ?? rawWindow.used_percent;
  if (usedRaw === undefined || usedRaw === null || !Number.isFinite(Number(usedRaw))) return null;
  const usedPercent = roundPercent(usedRaw);
  const remainingPercent = roundPercent(100 - usedPercent);
  const mins = rawWindow.windowDurationMins ?? rawWindow.window_minutes;
  const info = formatWindowInfo(mins, fallbackKind);
  const resetsAt = toIsoFromEpochSeconds(rawWindow.resetsAt ?? rawWindow.resets_at);
  return {
    id,
    label: info.label,
    window: info.window,
    windowMinutes: info.windowMinutes,
    remainingPercent,
    usedPercent,
    resetsAt,
    description: null
  };
}

function normalizeCodexGroupName(limitId, limitName) {
  if (limitName && String(limitName).trim()) return String(limitName).trim();
  if (!limitId || limitId === "codex") return "Codex 配额";
  return String(limitId);
}

function buildCodexGroupFromLimit(key, rl) {
  if (!rl || typeof rl !== "object") return null;
  const buckets = [];
  const primary = buildCodexWindowBucket(`${key}-primary`, rl.primary, "primary");
  const secondary = buildCodexWindowBucket(`${key}-secondary`, rl.secondary, "secondary");
  if (primary) buckets.push(primary);
  if (secondary) buckets.push(secondary);
  if (buckets.length === 0) return null;
  const limitId = rl.limitId ?? rl.limit_id ?? key;
  const limitName = rl.limitName ?? rl.limit_name ?? null;
  return {
    id: String(limitId || key),
    name: normalizeCodexGroupName(limitId, limitName),
    subtitle: rl.normalModelSlug ? String(rl.normalModelSlug) : null,
    buckets
  };
}

function extractCodexExtra(primaryLimit, resetCredits) {
  const credits = primaryLimit?.credits;
  const availableCount =
    resetCredits && typeof resetCredits === "object" && Number.isFinite(Number(resetCredits.availableCount))
      ? Number(resetCredits.availableCount)
      : null;

  const hasCredits = Boolean(credits?.hasCredits ?? credits?.has_credits);
  const unlimited = Boolean(credits?.unlimited);
  const rawBalance = credits?.balance;
  const creditsBalance =
    rawBalance !== undefined && rawBalance !== null && String(rawBalance).trim() !== ""
      ? String(rawBalance).trim()
      : null;

  if (!hasCredits && !unlimited && (creditsBalance === null || creditsBalance === "0") && !availableCount) {
    return null;
  }
  return {
    hasCredits,
    unlimited,
    creditsBalance,
    resetCreditsAvailable: availableCount
  };
}

/** Parse the JSON-RPC result from `codex app-server` `account/rateLimits/read`. */
export function parseCodexRateLimitsResult(result, fetchedAt = new Date().toISOString()) {
  if (!result || typeof result !== "object") return null;

  const groups = [];
  const byId = result.rateLimitsByLimitId;
  if (byId && typeof byId === "object" && !Array.isArray(byId)) {
    for (const [key, limit] of Object.entries(byId)) {
      const group = buildCodexGroupFromLimit(key, limit);
      if (group) groups.push(group);
    }
  }

  if (groups.length === 0 && result.rateLimits) {
    const group = buildCodexGroupFromLimit("codex", result.rateLimits);
    if (group) groups.push(group);
  }

  if (groups.length === 0) return null;

  const primaryLimit =
    result.rateLimits ??
    (byId && typeof byId === "object" ? Object.values(byId)[0] : null);

  return {
    id: "codex",
    name: "Codex",
    status: "ready",
    origin: "live",
    planType: primaryLimit?.planType ? String(primaryLimit.planType) : null,
    fetchedAt,
    snapshotAt: null,
    groups,
    extra: extractCodexExtra(primaryLimit, result.rateLimitResetCredits),
    errorMessage: null,
    cached: false
  };
}

/** Extract the latest non-empty `rate_limits` snapshot from a Codex session JSONL file's lines. */
export function parseCodexSnapshotLines(lines) {
  let latest = null;
  let latestMs = -1;

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line || !line.includes("token_count") || !line.includes("rate_limits")) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record?.type !== "event_msg" || record?.payload?.type !== "token_count") continue;
    const rl = record.payload.rate_limits;
    if (!rl || typeof rl !== "object" || (!rl.primary && !rl.secondary)) continue;
    const ms = Date.parse(record.timestamp || "");
    if (!Number.isFinite(ms)) continue;
    if (ms > latestMs) {
      latestMs = ms;
      latest = {
        timestamp: new Date(ms).toISOString(),
        timestampMs: ms,
        rateLimits: rl
      };
    }
    // Lines within a session JSONL are chronological; first valid entry from the tail is newest.
    break;
  }

  return latest;
}

export function buildCodexSnapshotQuota(snapshot, fetchedAt = new Date().toISOString()) {
  if (!snapshot?.rateLimits) return null;
  const rl = snapshot.rateLimits;
  const group = buildCodexGroupFromLimit(rl.limit_id || "codex", rl);
  if (!group) return null;
  return {
    id: "codex",
    name: "Codex",
    status: "ready",
    origin: "snapshot",
    planType: rl.plan_type ? String(rl.plan_type) : null,
    fetchedAt,
    snapshotAt: snapshot.timestamp,
    groups: [group],
    extra: extractCodexExtra(rl, null),
    errorMessage: null,
    cached: false
  };
}

function collectJsonlFilesSortedByMtime(roots) {
  const files = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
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
        if (!entry.name.endsWith(".jsonl")) continue;
        try {
          const stat = fs.statSync(full);
          files.push({ fullPath: full, mtimeMs: stat.mtimeMs });
        } catch {
          /* skip unreadable */
        }
      }
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files;
}

export function readCodexSnapshotQuota({
  home = os.homedir(),
  env = process.env,
  fetchedAt = new Date().toISOString()
} = {}) {
  const codexRoot = env.CODEX_HOME || path.join(home, ".codex");
  const files = collectJsonlFilesSortedByMtime([
    path.join(codexRoot, "sessions"),
    path.join(codexRoot, "archived_sessions")
  ]);

  let best = null;
  for (const file of files) {
    // Once we have a snapshot and remaining files are more than 24h older by mtime, stop early.
    if (best && file.mtimeMs < best.timestampMs - 86_400_000) break;
    try {
      const lines = fs.readFileSync(file.fullPath, "utf8").split("\n");
      const found = parseCodexSnapshotLines(lines);
      if (found && (!best || found.timestampMs > best.timestampMs)) {
        best = found;
      }
    } catch {
      /* ignore unreadable session */
    }
  }

  return best ? buildCodexSnapshotQuota(best, fetchedAt) : null;
}

function cleanAgyGroupSubtitle(description) {
  if (!description || typeof description !== "string") return null;
  const trimmed = description.trim();
  if (!trimmed) return null;
  return trimmed.replace(/^Models within this group:\s*/i, "").trim() || null;
}

function normalizeAgyBucketLabel(bucket) {
  if (bucket.window === "5h") return "5 小时窗口";
  if (bucket.window === "weekly") return "每周窗口";
  if (typeof bucket.name === "string" && bucket.name.trim()) return bucket.name.trim();
  return String(bucket.id || "配额窗口");
}

function normalizeAgyWindow(windowName) {
  if (windowName === "5h") return "5h";
  if (windowName === "weekly") return "weekly";
  return "other";
}

function parseJsonFromMixedOutput(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** Parse the JSON output from `agy usage --json`. */
export function parseAntigravityUsageJson(rawText, fetchedAt = new Date().toISOString()) {
  const parsed = parseJsonFromMixedOutput(rawText);
  if (!parsed || typeof parsed !== "object") {
    return {
      ok: false,
      errorMessage: "Antigravity CLI 返回格式异常"
    };
  }

  if (parsed.status && parsed.status !== "SUCCESS") {
    const detail = String(parsed.error || parsed.response || "").trim();
    const isAuth = /login|sign in|auth|unauthenticated|credential/i.test(detail);
    return {
      ok: false,
      errorMessage: isAuth
        ? "Antigravity CLI 未登录或登录已过期，请先运行 agy login"
        : detail || "Antigravity 配额查询失败"
    };
  }

  const data = parsed.command?.data;
  const rawGroups = Array.isArray(data?.groups) ? data.groups : [];
  const groups = [];

  for (const group of rawGroups) {
    if (!group || typeof group !== "object") continue;
    const rawBuckets = Array.isArray(group.buckets) ? group.buckets : [];
    const buckets = [];
    for (const bucket of rawBuckets) {
      if (!bucket || typeof bucket !== "object") continue;
      if (!Number.isFinite(Number(bucket.remaining_fraction))) continue;
      const remainingPercent = roundPercent(Number(bucket.remaining_fraction) * 100);
      const usedPercent = roundPercent(100 - remainingPercent);
      const resetRaw = typeof bucket.reset_time === "string" && bucket.reset_time.trim()
        ? bucket.reset_time.trim()
        : null;
      const resetsAt = resetRaw && !Number.isNaN(Date.parse(resetRaw))
        ? new Date(resetRaw).toISOString()
        : null;

      buckets.push({
        id: String(bucket.id || `${group.name || "group"}-${buckets.length}`),
        label: normalizeAgyBucketLabel(bucket),
        window: normalizeAgyWindow(bucket.window),
        windowMinutes: bucket.window === "5h" ? 300 : bucket.window === "weekly" ? 10080 : null,
        remainingPercent,
        usedPercent,
        resetsAt,
        description: typeof bucket.description === "string" ? bucket.description : null
      });
    }
    // Sort 5h before weekly for consistent visual scanning.
    buckets.sort((left, right) => {
      const order = { "5h": 0, weekly: 1, other: 2 };
      return order[left.window] - order[right.window];
    });
    if (buckets.length > 0) {
      groups.push({
        id: String(group.name || `group-${groups.length}`).toLowerCase().replace(/\s+/g, "-"),
        name: String(group.name || "模型组"),
        subtitle: cleanAgyGroupSubtitle(group.description),
        buckets
      });
    }
  }

  if (groups.length === 0) {
    const summaryText = String(data?.description || parsed.response || "").trim();
    return {
      ok: false,
      errorMessage: summaryText || "当前 Antigravity 账号未返回可展示的分段配额"
    };
  }

  return {
    ok: true,
    quota: {
      id: "antigravity",
      name: "Antigravity",
      status: "ready",
      origin: "live",
      planType: null,
      fetchedAt,
      snapshotAt: null,
      groups,
      extra: null,
      errorMessage: null,
      cached: false
    }
  };
}

export function resolveQuotaCachePath(
  env = process.env,
  platform = process.platform,
  homedir = os.homedir()
) {
  if (env.TOKENBOXES_DATA_DIR) {
    return path.join(env.TOKENBOXES_DATA_DIR, "quota-cache.json");
  }
  if (platform === "win32") {
    const base = env.LOCALAPPDATA || path.join(homedir, "AppData", "Local");
    return path.join(base, "TokenBoxes", "quota-cache.json");
  }
  if (platform === "darwin") {
    return path.join(homedir, "Library", "Application Support", "TokenBoxes", "quota-cache.json");
  }
  const base = env.XDG_DATA_HOME || path.join(homedir, ".local", "share");
  return path.join(base, "tokenboxes", "quota-cache.json");
}

export function emptyQuotaCache() {
  return {
    schemaVersion: QUOTA_CACHE_SCHEMA_VERSION,
    updatedAt: null,
    sources: {}
  };
}

export function loadQuotaCache(filePath = resolveQuotaCachePath()) {
  try {
    if (!fs.existsSync(filePath)) return emptyQuotaCache();
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.schemaVersion !== QUOTA_CACHE_SCHEMA_VERSION ||
      !parsed.sources ||
      typeof parsed.sources !== "object"
    ) {
      return emptyQuotaCache();
    }
    return parsed;
  } catch {
    return emptyQuotaCache();
  }
}

export function saveQuotaCacheAtomic(filePath, cache) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  cache.updatedAt = new Date().toISOString();
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tempPath, JSON.stringify(cache), "utf8");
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

function persistSourceToCache(filePath, sourceId, quota) {
  cacheWriteChain = cacheWriteChain
    .then(() => {
      const current = loadQuotaCache(filePath);
      current.sources[sourceId] = { ...quota, cached: false };
      saveQuotaCacheAtomic(filePath, current);
    })
    .catch(() => {
      /* ignore read-only cache dir errors */
    });
  return cacheWriteChain;
}

function isCacheFresh(entry, ttlMs, nowMs = Date.now()) {
  if (!entry || entry.status !== "ready" || !entry.fetchedAt) return false;
  const fetchedMs = Date.parse(entry.fetchedAt);
  if (!Number.isFinite(fetchedMs)) return false;
  return nowMs - fetchedMs < ttlMs;
}

function findExecutableInPath(names, env = process.env) {
  const pathEnv = env.PATH || env.Path || "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        /* ignore inaccessible entry */
      }
    }
  }
  return null;
}

function resolveCodexAppxBinary(platform = process.platform) {
  if (platform !== "win32") return Promise.resolve(null);
  if (cachedCodexAppxBin !== undefined) return Promise.resolve(cachedCodexAppxBin);

  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(Get-AppxPackage OpenAI.Codex -ErrorAction SilentlyContinue | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation"
      ],
      { timeout: APPX_LOOKUP_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => {
        if (error) {
          cachedCodexAppxBin = null;
          resolve(null);
          return;
        }
        const installDir = String(stdout || "").trim();
        if (!installDir) {
          cachedCodexAppxBin = null;
          resolve(null);
          return;
        }
        const candidate = path.join(installDir, "app", "resources", "codex.exe");
        cachedCodexAppxBin = fs.existsSync(candidate) ? candidate : null;
        resolve(cachedCodexAppxBin);
      }
    );
  });
}

function compareVersionDesc(left, right) {
  return right.localeCompare(left, undefined, { numeric: true, sensitivity: "base" });
}

export function findCodexInIdeExtensions({
  home = os.homedir(),
  platform = process.platform,
  arch = process.arch
} = {}) {
  const extRoots = [
    path.join(home, ".vscode", "extensions"),
    path.join(home, ".vscode-insiders", "extensions"),
    path.join(home, ".cursor", "extensions"),
    path.join(home, ".windsurf", "extensions")
  ];

  const relCandidates = platform === "win32"
    ? (arch === "arm64"
        ? [
            path.join("bin", "windows-arm64", "codex.exe"),
            path.join("bin", "win32-arm64", "codex.exe"),
            path.join("bin", "windows-x86_64", "codex.exe"),
            path.join("bin", "win32-x64", "codex.exe"),
            path.join("bin", "codex.exe")
          ]
        : [
            path.join("bin", "windows-x86_64", "codex.exe"),
            path.join("bin", "win32-x64", "codex.exe"),
            path.join("bin", "windows-arm64", "codex.exe"),
            path.join("bin", "win32-arm64", "codex.exe"),
            path.join("bin", "codex.exe")
          ])
    : [
        path.join("bin", `${platform}-${arch}`, "codex"),
        path.join("bin", "codex")
      ];

  const extensionDirs = [];
  for (const root of extRoots) {
    if (!fs.existsSync(root)) continue;
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!entry.name.toLowerCase().startsWith("openai.chatgpt-")) continue;
      extensionDirs.push({ name: entry.name, fullPath: path.join(root, entry.name) });
    }
  }

  extensionDirs.sort((a, b) => compareVersionDesc(a.name, b.name));

  for (const ext of extensionDirs) {
    for (const rel of relCandidates) {
      const candidate = path.join(ext.fullPath, rel);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        /* skip unreadable candidate */
      }
    }
  }

  return null;
}

export async function findCodexBinary({
  env = process.env,
  platform = process.platform,
  home = os.homedir()
} = {}) {
  if (env.CODEX_BIN && fs.existsSync(env.CODEX_BIN)) return env.CODEX_BIN;

  const pathNames = platform === "win32" ? ["codex.exe", "codex.cmd"] : ["codex"];
  const onPath = findExecutableInPath(pathNames, env);
  if (onPath) return onPath;

  const common = platform === "win32"
    ? [
        env.APPDATA ? path.join(env.APPDATA, "npm", "codex.cmd") : null,
        env.APPDATA ? path.join(env.APPDATA, "npm", "codex.exe") : null,
        env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Programs", "codex", "codex.exe") : null,
        path.join(home, ".cargo", "bin", "codex.exe"),
        path.join(home, ".local", "bin", "codex.exe")
      ]
    : [
        path.join(home, ".cargo", "bin", "codex"),
        path.join(home, ".local", "bin", "codex"),
        "/usr/local/bin/codex"
      ];

  for (const candidate of common) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }

  const appxBin = await resolveCodexAppxBinary(platform);
  if (appxBin) return appxBin;

  return findCodexInIdeExtensions({ home, platform });
}

export function findAgyBinary({
  env = process.env,
  platform = process.platform,
  home = os.homedir()
} = {}) {
  if (env.AGY_BIN && fs.existsSync(env.AGY_BIN)) return env.AGY_BIN;

  const pathNames = platform === "win32" ? ["agy.exe", "agy.cmd"] : ["agy"];
  const onPath = findExecutableInPath(pathNames, env);
  if (onPath) return onPath;

  const common = platform === "win32"
    ? [
        env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "agy", "bin", "agy.exe") : null,
        path.join(home, ".gemini", "bin", "agy.exe"),
        path.join(home, ".gemini", "antigravity", "bin", "agy.exe"),
        path.join(home, ".gemini", "antigravity-cli", "bin", "agy.exe")
      ]
    : [
        path.join(home, ".local", "bin", "agy"),
        path.join(home, ".gemini", "bin", "agy"),
        "/usr/local/bin/agy"
      ];

  for (const candidate of common) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }

  return null;
}

function normalizeCodexAuthMode(accountResult) {
  if (!accountResult || typeof accountResult !== "object") return "unknown";
  if (accountResult.account === null) return "signedOut";
  const rawType = String(accountResult.account?.type || "").trim().toLowerCase();
  if (!rawType) return "unknown";
  if (rawType === "apikey" || rawType === "api_key" || rawType === "api-key") return "apiKey";
  if (rawType === "chatgpt") return "chatgpt";
  return rawType;
}

function queryCodexAppServer(codexBin, env = process.env) {
  return new Promise((resolve) => {
    let settled = false;
    let buffer = "";
    let stderrText = "";
    let child;
    let accountDone = false;
    let rateLimitsDone = false;
    let accountResult = null;
    let rateLimitsOutcome = null;

    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child && !child.killed) {
        try {
          child.stdin?.end();
        } catch {
          /* ignore */
        }
        try {
          child.kill();
        } catch {
          /* ignore */
        }
      }
      resolve(outcome);
    };

    const maybeComplete = () => {
      if (!rateLimitsDone || !accountDone) return;
      const authMode = normalizeCodexAuthMode(accountResult);
      if (rateLimitsOutcome?.ok) {
        finish({ ok: true, result: rateLimitsOutcome.result, authMode });
      } else {
        finish({
          ok: false,
          authMode,
          errorMessage: rateLimitsOutcome?.errorMessage || "Codex 配额读取失败"
        });
      }
    };

    try {
      const isCmd = process.platform === "win32" && codexBin.toLowerCase().endsWith(".cmd");
      child = spawn(codexBin, ["app-server"], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: isCmd,
        env
      });
    } catch (error) {
      finish({
        ok: false,
        authMode: "unknown",
        errorMessage: `无法启动 Codex 服务：${error instanceof Error ? error.message : String(error)}`
      });
      return;
    }

    const timer = setTimeout(() => {
      if (rateLimitsDone) {
        accountDone = true;
        maybeComplete();
        return;
      }
      finish({ ok: false, authMode: "unknown", errorMessage: "Codex 实时配额查询超时" });
    }, CODEX_TIMEOUT_MS);

    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 1) {
          if (message.error) {
            finish({
              ok: false,
              authMode: "unknown",
              errorMessage: message.error.message || "Codex 初始化失败"
            });
            return;
          }
          try {
            child.stdin.write(
              `${JSON.stringify({ jsonrpc: "2.0", method: "initialized", params: {} })}\n`
            );
            child.stdin.write(
              `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "account/rateLimits/read", params: {} })}\n`
            );
            child.stdin.write(
              `${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "account/read", params: {} })}\n`
            );
          } catch {
            finish({ ok: false, authMode: "unknown", errorMessage: "Codex 通信通道已断开" });
          }
        } else if (message.id === 2) {
          rateLimitsDone = true;
          rateLimitsOutcome = message.error
            ? { ok: false, errorMessage: message.error.message || "Codex 配额读取失败" }
            : { ok: true, result: message.result };
          maybeComplete();
        } else if (message.id === 3) {
          accountDone = true;
          accountResult = message.error ? null : message.result;
          maybeComplete();
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      if (stderrText.length < 600) stderrText += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      finish({
        ok: false,
        authMode: "unknown",
        errorMessage: `Codex 进程异常：${error instanceof Error ? error.message : String(error)}`
      });
    });

    child.on("close", (code) => {
      if (rateLimitsDone) {
        accountDone = true;
        maybeComplete();
        return;
      }
      finish({
        ok: false,
        authMode: "unknown",
        errorMessage: stderrText.trim()
          ? `Codex 配额查询失败（退出码 ${code ?? "unknown"}）`
          : "Codex 服务未返回配额信息"
      });
    });

    try {
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { clientInfo: { name: "tokenboxes", version: "0.6.2" } }
        })}\n`
      );
    } catch {
      finish({ ok: false, authMode: "unknown", errorMessage: "无法向 Codex 发送初始化请求" });
    }
  });
}

function queryAgyCli(agyBin, env = process.env) {
  return new Promise((resolve) => {
    const isCmd = process.platform === "win32" && agyBin.toLowerCase().endsWith(".cmd");
    execFile(
      agyBin,
      ["usage", "--json"],
      {
        timeout: AGY_TIMEOUT_MS,
        windowsHide: true,
        shell: isCmd,
        maxBuffer: 2 * 1024 * 1024,
        env
      },
      (error, stdout, stderr) => {
        const out = String(stdout || "").trim();
        if (out) {
          resolve({ ok: true, stdout: out, stderr: String(stderr || "") });
          return;
        }
        if (error) {
          const isTimeout = Boolean(error.killed) || error.signal === "SIGTERM";
          const detail = String(stderr || error.message || "").trim();
          const isAuth = /login|sign in|auth|unauthenticated|credential/i.test(detail);
          resolve({
            ok: false,
            errorMessage: isTimeout
              ? "Antigravity 配额查询超时，请检查网络或代理设置"
              : isAuth
                ? "Antigravity CLI 未登录或会话已过期，请先运行 agy login"
                : "Antigravity 配额查询失败，请确认网络和登录状态"
          });
          return;
        }
        resolve({ ok: false, errorMessage: "Antigravity CLI 未返回数据" });
      }
    );
  });
}

function fallbackWithCache(cachedEntry, errorMessage) {
  if (cachedEntry && cachedEntry.status === "ready") {
    return {
      ...cachedEntry,
      cached: true,
      errorMessage: errorMessage ? `${errorMessage}，当前展示上次缓存` : null
    };
  }
  return null;
}

export async function fetchCodexQuota({
  force = false,
  home = os.homedir(),
  env = process.env,
  cachePath = resolveQuotaCachePath(env, process.platform, home),
  ttlMs = DEFAULT_QUOTA_CACHE_TTL_MS,
  nowMs = Date.now(),
  queryLive = null
} = {}) {
  const cache = loadQuotaCache(cachePath);
  const cachedEntry = cache.sources.codex ?? null;

  if (!force && isCacheFresh(cachedEntry, ttlMs, nowMs)) {
    return { ...cachedEntry, cached: true };
  }

  const fetchedAt = new Date(nowMs).toISOString();
  let liveError = null;
  let authMode = "unknown";

  const handleLiveOutcome = async (liveOutcome) => {
    authMode = liveOutcome?.authMode || "unknown";
    if (liveOutcome?.ok) {
      const parsed = parseCodexRateLimitsResult(liveOutcome.result, fetchedAt);
      if (parsed) {
        await persistSourceToCache(cachePath, "codex", parsed);
        return parsed;
      }
      liveError = "当前 Codex 账号未返回订阅配额";
      return null;
    }
    liveError = liveOutcome?.errorMessage || "Codex 实时配额查询失败";
    return null;
  };

  if (typeof queryLive === "function") {
    const ready = await handleLiveOutcome(await queryLive());
    if (ready) return ready;
  } else {
    const codexBin = await findCodexBinary({ env, home });
    if (codexBin) {
      const ready = await handleLiveOutcome(await queryCodexAppServer(codexBin, env));
      if (ready) return ready;
    } else {
      liveError = "未检测到 Codex 可执行程序";
    }
  }

  // API Key mode has no ChatGPT subscription window quota: show a clear neutral state instead of stale data or red error.
  if (authMode === "apiKey") {
    return {
      id: "codex",
      name: "Codex",
      status: "unsupported",
      origin: "none",
      planType: "API Key",
      fetchedAt,
      snapshotAt: null,
      groups: [],
      extra: null,
      errorMessage: "当前为 API Key 按量模式，无 5 小时 / 周订阅配额窗口",
      cached: false
    };
  }

  if (authMode === "signedOut") {
    liveError = "Codex 当前尚未登录 ChatGPT 账号";
  }

  const snapshot = readCodexSnapshotQuota({ home, env, fetchedAt });
  if (cachedEntry && cachedEntry.status === "ready" && cachedEntry.origin === "live") {
    const cachedMs = Date.parse(cachedEntry.fetchedAt || "");
    const snapMs = snapshot?.snapshotAt ? Date.parse(snapshot.snapshotAt) : -1;
    if (Number.isFinite(cachedMs) && cachedMs >= snapMs) {
      return fallbackWithCache(cachedEntry, liveError);
    }
  }

  if (snapshot) {
    const withNote = {
      ...snapshot,
      errorMessage: liveError ? `${liveError}，已回退本地会话快照` : null
    };
    await persistSourceToCache(cachePath, "codex", withNote);
    return withNote;
  }

  const cachedFallback = fallbackWithCache(cachedEntry, liveError);
  if (cachedFallback) return cachedFallback;

  if (authMode === "signedOut") {
    return {
      id: "codex",
      name: "Codex",
      status: "missing",
      origin: "none",
      planType: null,
      fetchedAt,
      snapshotAt: null,
      groups: [],
      extra: null,
      errorMessage: "Codex 尚未登录 ChatGPT 账号，登录后可查看实时配额",
      cached: false
    };
  }

  const codexRoot = env.CODEX_HOME || path.join(home, ".codex");
  const hasCodexDir = fs.existsSync(codexRoot);
  return {
    id: "codex",
    name: "Codex",
    status: hasCodexDir ? "error" : "missing",
    origin: "none",
    planType: null,
    fetchedAt,
    snapshotAt: null,
    groups: [],
    extra: null,
    errorMessage: hasCodexDir
      ? liveError || "未读取到 Codex 账户配额"
      : "未检测到 Codex 客户端或本地记录",
    cached: false
  };
}

export async function fetchAntigravityQuota({
  force = false,
  home = os.homedir(),
  env = process.env,
  cachePath = resolveQuotaCachePath(env, process.platform, home),
  ttlMs = DEFAULT_QUOTA_CACHE_TTL_MS,
  nowMs = Date.now(),
  queryLive = null
} = {}) {
  const cache = loadQuotaCache(cachePath);
  const cachedEntry = cache.sources.antigravity ?? null;

  if (!force && isCacheFresh(cachedEntry, ttlMs, nowMs)) {
    return { ...cachedEntry, cached: true };
  }

  const fetchedAt = new Date(nowMs).toISOString();
  let outcome;

  if (typeof queryLive === "function") {
    outcome = await queryLive();
  } else {
    const agyBin = findAgyBinary({ env, home });
    if (!agyBin) {
      const cachedFallback = fallbackWithCache(cachedEntry, "未检测到 agy CLI");
      if (cachedFallback) return cachedFallback;
      return {
        id: "antigravity",
        name: "Antigravity",
        status: "missing",
        origin: "none",
        planType: null,
        fetchedAt,
        snapshotAt: null,
        groups: [],
        extra: null,
        errorMessage: "未检测到 agy CLI，安装并登录 Antigravity CLI 后可查看实时配额",
        cached: false
      };
    }
    outcome = await queryAgyCli(agyBin, env);
  }

  if (outcome?.ok) {
    const parsed = parseAntigravityUsageJson(outcome.stdout, fetchedAt);
    if (parsed.ok) {
      await persistSourceToCache(cachePath, "antigravity", parsed.quota);
      return parsed.quota;
    }
    const cachedFallback = fallbackWithCache(cachedEntry, parsed.errorMessage);
    if (cachedFallback) return cachedFallback;
    return {
      id: "antigravity",
      name: "Antigravity",
      status: "error",
      origin: "none",
      planType: null,
      fetchedAt,
      snapshotAt: null,
      groups: [],
      extra: null,
      errorMessage: parsed.errorMessage,
      cached: false
    };
  }

  const errorMessage = outcome?.errorMessage || "Antigravity 配额查询失败";
  const cachedFallback = fallbackWithCache(cachedEntry, errorMessage);
  if (cachedFallback) return cachedFallback;

  return {
    id: "antigravity",
    name: "Antigravity",
    status: "error",
    origin: "none",
    planType: null,
    fetchedAt,
    snapshotAt: null,
    groups: [],
    extra: null,
    errorMessage,
    cached: false
  };
}

export function readCachedQuotas({
  home = os.homedir(),
  env = process.env,
  cachePath = resolveQuotaCachePath(env, process.platform, home)
} = {}) {
  const cache = loadQuotaCache(cachePath);
  const sources = {};
  for (const id of ["codex", "antigravity"]) {
    if (cache.sources[id]) {
      sources[id] = { ...cache.sources[id], cached: true };
    }
  }
  return { updatedAt: cache.updatedAt, sources };
}

export async function fetchQuota({ source = "all", force = false, cacheOnly = false, ...rest } = {}) {
  if (cacheOnly) {
    const cached = readCachedQuotas(rest);
    if (source === "codex" || source === "antigravity") {
      return cached.sources[source] ?? null;
    }
    return cached;
  }

  if (source === "codex") {
    return fetchCodexQuota({ force, ...rest });
  }
  if (source === "antigravity") {
    return fetchAntigravityQuota({ force, ...rest });
  }
  const [codex, antigravity] = await Promise.all([
    fetchCodexQuota({ force, ...rest }),
    fetchAntigravityQuota({ force, ...rest })
  ]);
  return {
    updatedAt: new Date().toISOString(),
    sources: { codex, antigravity }
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const args = process.argv.slice(2);
  let source = "all";
  let force = false;
  let cacheOnly = false;
  for (const arg of args) {
    if (arg === "--force") force = true;
    else if (arg === "--cache-only") cacheOnly = true;
    else if (arg.startsWith("--source=")) source = arg.slice("--source=".length);
  }
  const result = await fetchQuota({ source, force, cacheOnly });
  process.stdout.write(JSON.stringify(result));
}
