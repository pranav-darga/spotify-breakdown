const electron = require('electron');
const { createMainWindow } = require('./window.js');
const { registerIpcHandlers } = require('./ipc.js');
const { PollingService } = require('./pollingService.js');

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

app.whenReady().then(() => {
  launch();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) launch();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
