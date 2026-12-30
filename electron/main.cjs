const { app, BrowserWindow, ipcMain, nativeTheme } = require("electron");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const DEV_URL = "http://127.0.0.1:1212";

app.setAppUserModelId("local.tokenboxes.widget");

// Run the scan in a worker thread so synchronous SQLite/file IO never stalls
// window compositing or the prism loading animation.
let scanWorker = null;
let scanRequestId = 0;
let currentLanguage = "zh-CN";
const inFlightScans = new Map();
const pendingScans = new Map();

function normalizeLanguage(raw) {
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === "en" || trimmed.startsWith("en-")) return "en";
  }
  return "zh-CN";
}

function rejectPendingScans(error) {
  for (const { reject } of pendingScans.values()) {
    reject(error);
  }
  pendingScans.clear();
  inFlightScans.clear();
}

function getScanWorker() {
  if (scanWorker) return scanWorker;
  const worker = new Worker(path.join(__dirname, "scan-worker.mjs"));
  worker.on("message", (msg) => {
    const entry = pendingScans.get(msg?.id);
    if (!entry) return;
    pendingScans.delete(msg.id);
    if (msg.ok) {
      entry.resolve(msg.data);
    } else {
      entry.reject(new Error(msg.error || "scan failed"));
    }
  });
  worker.on("error", (error) => {
    if (scanWorker === worker) scanWorker = null;
    rejectPendingScans(error);
  });
  worker.on("exit", (code) => {
    if (scanWorker === worker) scanWorker = null;
    if (pendingScans.size > 0) {
      rejectPendingScans(new Error(`scan worker exited with code ${code}`));
    }
  });
  scanWorker = worker;
  return worker;
}

function runScanInWorker(rawOptions) {
  const lang = normalizeLanguage(rawOptions?.lang ?? currentLanguage);
  const existing = inFlightScans.get(lang);
  if (existing) return existing;
  const id = (scanRequestId += 1);
  const promise = new Promise((resolve, reject) => {
    pendingScans.set(id, { resolve, reject });
    try {
      getScanWorker().postMessage({ id, lang });
    } catch (error) {
      pendingScans.delete(id);
      reject(error);
    }
  }).finally(() => {
    if (inFlightScans.get(lang) === promise) inFlightScans.delete(lang);
  });
  inFlightScans.set(lang, promise);
  return promise;
}

ipcMain.handle("widget:week", (_event, rawOptions) => runScanInWorker(rawOptions));

let quotaModulePromise = null;
const inFlightQuotas = new Map();

function loadQuotaModule() {
  if (!quotaModulePromise) {
    const moduleUrl = require("node:url").pathToFileURL(
      path.join(__dirname, "..", "scripts", "scan-quota.mjs")
    ).href;
    quotaModulePromise = import(moduleUrl).catch((error) => {
      quotaModulePromise = null;
      throw error;
    });
  }
  return quotaModulePromise;
}

function normalizeQuotaOptions(options) {
  const source =
    options?.source === "codex" || options?.source === "antigravity"
      ? options.source
      : "all";
  return {
    source,
    force: Boolean(options?.force),
    cacheOnly: Boolean(options?.cacheOnly),
    lang: normalizeLanguage(options?.lang ?? currentLanguage)
  };
}

ipcMain.handle("widget:quota", async (_event, rawOptions) => {
  const options = normalizeQuotaOptions(rawOptions);
  const mod = await loadQuotaModule();
  if (options.cacheOnly) {
    return mod.fetchQuota(options);
  }
  const dedupKey = `${options.source}:${options.force ? "force" : "auto"}:${options.lang}`;
  const existing = inFlightQuotas.get(dedupKey);
  if (existing) return existing;
  const promise = Promise.resolve(mod.fetchQuota(options)).finally(() => {
    if (inFlightQuotas.get(dedupKey) === promise) {
      inFlightQuotas.delete(dedupKey);
    }
  });
  inFlightQuotas.set(dedupKey, promise);
  return promise;
});

function createWindow() {
  const window = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 760,
    minHeight: 560,
    show: false,
    frame: false,
    thickFrame: true,
    transparent: false,
    backgroundColor: "#00000000",
    backgroundMaterial: "acrylic",
    roundedCorners: true,
    alwaysOnTop: false,
    hasShadow: true,
    resizable: true,
    title: "TokenBoxes",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  window.once("ready-to-show", () => {
    window.show();
    window.focus();
  });
  window.webContents.on("did-fail-load", (_e, code, desc) => {
    console.error("did-fail-load:", code, desc);
  });
  if (app.isPackaged) {
    window.loadFile(path.join(__dirname, "..", "dist", "renderer", "index.html"));
  } else {
    window.loadURL(DEV_URL);
  }
}

app.whenReady().then(() => {
  ipcMain.on("widget:minimize", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });
  ipcMain.on("widget:close", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });
  ipcMain.on("widget:set-theme", (_event, theme) => {
    nativeTheme.themeSource = theme === "dark" ? "dark" : "light";
  });
  ipcMain.on("widget:set-language", (_event, lang) => {
    currentLanguage = normalizeLanguage(lang);
  });
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  if (scanWorker) {
    const worker = scanWorker;
    scanWorker = null;
    void worker.terminate();
  }
});

app.on("window-all-closed", () => {
  app.quit();
});
