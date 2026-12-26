const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("widget", {
  minimize: () => ipcRenderer.send("widget:minimize"),
  close: () => ipcRenderer.send("widget:close"),
  setTheme: (theme) => ipcRenderer.send("widget:set-theme", theme),
  getWeek: () => ipcRenderer.invoke("widget:week"),
  getQuota: (options) => ipcRenderer.invoke("widget:quota", options)
});
