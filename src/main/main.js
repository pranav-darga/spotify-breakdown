const electron = require('electron');
const { createMainWindow } = require('./window.js');
const { registerIpcHandlers } = require('./ipc.js');
const { PollingService } = require('./pollingService.js');
const { pruneCache } = require('../shared/cache.js');

const { app, BrowserWindow } = electron;

let mainWindow = null;
let pollingService = null;

function launch() {
  mainWindow = createMainWindow();
  pollingService = new PollingService(mainWindow.webContents);
  registerIpcHandlers({ pollingService, window: mainWindow });

  mainWindow.webContents.once('did-finish-load', () => {
    pollingService.start();
  });

  mainWindow.on('closed', () => {
    pollingService?.stop();
    pollingService = null;
    mainWindow = null;
  });
}

// Windows groups taskbar buttons by Application User Model ID. Without an
// explicit one the app inherits Electron's, so the window lands in a
// generic Electron group and the icon does not follow it to a pinned
// entry. Must be set before any window exists.
if (process.platform === 'win32') {
  app.setAppUserModelId('com.spotify-breakdown.desktop');
}

app.whenReady().then(() => {
  pruneCache();
  launch();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) launch();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
