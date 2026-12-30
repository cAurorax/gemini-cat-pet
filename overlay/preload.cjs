const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petApi', {
  getBootstrap: () => ipcRenderer.invoke('pet:bootstrap'),
  reportHitBox: (box) => ipcRenderer.send('pet:hitbox', box),
  setDragging: (dragging) => ipcRenderer.send('pet:dragging', Boolean(dragging)),
  updatePrefs: (patch) => ipcRenderer.send('pet:update-prefs', patch),
  calibrationDone: (surface) => ipcRenderer.send('pet:calibration-done', surface),
  notifyDoneAck: () => ipcRenderer.send('pet:done-ack'),
  openContextMenu: () => ipcRenderer.send('pet:context-menu'),
  onState: (cb) => ipcRenderer.on('pet:state', (_e, data) => cb(data)),
  onPrefs: (cb) => ipcRenderer.on('pet:prefs', (_e, data) => cb(data)),
  onCursor: (cb) => ipcRenderer.on('pet:cursor', (_e, data) => cb(data)),
  onDragMove: (cb) => ipcRenderer.on('pet:drag-move', (_e, data) => cb(data)),
  onForceEndDrag: (cb) => ipcRenderer.on('pet:force-end-drag', () => cb()),
  onVisibility: (cb) => ipcRenderer.on('pet:visibility', (_e, vis) => cb(Boolean(vis))),
  onMenuState: (cb) => ipcRenderer.on('pet:menu-state', (_e, open) => cb(Boolean(open))),
  onSurface: (cb) => ipcRenderer.on('pet:surface', (_e, data) => cb(data)),
  onCalibrate: (cb) => ipcRenderer.on('pet:calibrate', (_e, on) => cb(Boolean(on))),
  onPose: (cb) => ipcRenderer.on('pet:pose', (_e, data) => cb(data)),
  onPlay: (cb) => ipcRenderer.on('pet:play', (_e, data) => cb(data)),
});
