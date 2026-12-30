const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("widget", {
  minimize: () => ipcRenderer.send("widget:minimize"),
  close: () => ipcRenderer.send("widget:close"),
  setTheme: (theme) => ipcRenderer.send("widget:set-theme", theme),
  setLanguage: (lang) => ipcRenderer.send("widget:set-language", lang),
  getWeek: (options) => ipcRenderer.invoke("widget:week", options),
  getQuota: (options) => ipcRenderer.invoke("widget:quota", options)
});
