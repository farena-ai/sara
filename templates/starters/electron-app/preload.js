// The only bridge between the page and the app: one function, nothing else from Node.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('app', { count: (text) => ipcRenderer.invoke('count', text) });
