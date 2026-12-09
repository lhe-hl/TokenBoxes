const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

const DEV_URL = "http://127.0.0.1:5173";

app.setAppUserModelId("local.tokenboxes.widget");

function createWindow() {
  const window = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 760,
    minHeight: 560,
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: "#eef1f6",
    alwaysOnTop: false,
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

  window.once("ready-to-show", () => window.show());
  window.loadURL(DEV_URL);
}

app.whenReady().then(() => {
  ipcMain.on("widget:minimize", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });
  ipcMain.on("widget:close", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  app.quit();
});
