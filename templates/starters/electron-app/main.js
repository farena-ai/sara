// The app's main process: one window, the page has no Node access (context isolation, sandbox).
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const { wordCount } = require('./lib.js');

function createWindow() {
  const win = new BrowserWindow({
    width: 900,
    height: 640,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile('index.html');
}

ipcMain.handle('count', (_e, text) => wordCount(String(text ?? '')));

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
