const { contextBridge } = require("electron");
// Signal packaged mode without giving the renderer access to Node or general IPC.
contextBridge.exposeInMainWorld("electronAPI", { platform: process.platform });
