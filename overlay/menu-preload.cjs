const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('menuApi', {
  onInit: (cb) => ipcRenderer.on('menu:init', (_e, data) => cb(data)),
  invoke: (action, payload) => ipcRenderer.send('menu:action', { action, payload }),
  close: () => ipcRenderer.send('menu:close'),
});
