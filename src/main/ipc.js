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

  // Pin-icon toggle in the header — always-on-top defaults off (see
  // window.js) and is entirely user-controlled from here.
  ipcMain.handle('window:toggle-always-on-top', () => {
    const next = !window.isAlwaysOnTop();
    window.setAlwaysOnTop(next);
    return { pinned: next };
  });
}

module.exports = { registerIpcHandlers };
