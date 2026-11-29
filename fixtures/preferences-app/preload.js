const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('preferences', {
  getName: () => ipcRenderer.invoke('get-name'),
  open: () => ipcRenderer.invoke('open-preferences'),
  close: () => ipcRenderer.invoke('close-preferences'),
  saveName: (name) => ipcRenderer.invoke('save-name', name),
  onNameChanged: (callback) => ipcRenderer.on('name-changed', (event, name) => callback(name))
})
