const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("widget", {
  close: () => ipcRenderer.send("widget:close")
});
