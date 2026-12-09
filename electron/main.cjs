const { app, BrowserWindow, ipcMain, nativeTheme } = require("electron");
const path = require("node:path");

const DEV_URL = "http://127.0.0.1:1212";

app.setAppUserModelId("local.tokenboxes.widget");

// The scan runs inside the main process: spawning process.execPath would just
// launch another app instance once packaged.
ipcMain.handle("widget:week", async () => {
  const { runScan } = await import("../scripts/scan-usage.mjs");
  return runScan();
});

function createWindow() {
  const window = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 760,
    minHeight: 560,
    show: true,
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
    setTimeout(() => {
      if (!window.isDestroyed()) {
        if (window.isMinimized()) window.restore();
        window.show();
        window.moveTop();
        window.focus();
      }
    }, 150);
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

app.on("window-all-closed", () => {
  app.quit();
});
