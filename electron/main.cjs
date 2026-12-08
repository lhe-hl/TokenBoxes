const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

const DEV_URL = "http://127.0.0.1:5173";

app.setAppUserModelId("local.tokenboxes.widget");

function createWindow() {
  const window = new BrowserWindow({
    width: 380,
    height: 560,
    minWidth: 320,
    minHeight: 420,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    hasShadow: false,
    resizable: true,
    title: "TokenBoxes",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  window.setAlwaysOnTop(true, "floating");
  window.once("ready-to-show", () => window.show());
  window.loadURL(DEV_URL);
}

app.whenReady().then(() => {
  ipcMain.on("widget:close", () => {
    for (const window of BrowserWindow.getAllWindows()) window.close();
  });
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  app.quit();
});
