const electron = require('electron');

const { ipcMain } = electron;

function registerIpcHandlers({ pollingService, window }) {
  ipcMain.handle('auth:submit-redirect-url', (_event, pastedUrl) => {
    const ok = pollingService.resolveAuthPrompt(pastedUrl);
    return { ok };
  });

  ipcMain.handle('window:minimize', () => {
    window.minimize();
  });

  ipcMain.handle('window:close', () => {
    window.close();
  });
}

module.exports = { registerIpcHandlers };
