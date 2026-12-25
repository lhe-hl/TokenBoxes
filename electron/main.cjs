const { app, BrowserWindow, ipcMain, nativeTheme } = require("electron");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const DEV_URL = "http://127.0.0.1:1212";

app.setAppUserModelId("local.tokenboxes.widget");

// Run the scan in a worker thread so synchronous SQLite/file IO never stalls
// window compositing or the prism loading animation.
let scanWorker = null;
let scanRequestId = 0;
let inFlightScan = null;
const pendingScans = new Map();

function rejectPendingScans(error) {
  for (const { reject } of pendingScans.values()) {
    reject(error);
  }
  pendingScans.clear();
  inFlightScan = null;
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

function runScanInWorker() {
  if (inFlightScan) return inFlightScan;
  const id = (scanRequestId += 1);
  const promise = new Promise((resolve, reject) => {
    pendingScans.set(id, { resolve, reject });
    try {
      getScanWorker().postMessage({ id });
    } catch (error) {
      pendingScans.delete(id);
      reject(error);
    }
  }).finally(() => {
    if (inFlightScan === promise) inFlightScan = null;
  });
  inFlightScan = promise;
  return promise;
}

ipcMain.handle("widget:week", () => runScanInWorker());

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
