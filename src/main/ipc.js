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

  // Pin-icon toggle in the header — always-on-top defaults on (see
  // window.js) and is entirely user-controlled from here.
  ipcMain.handle('window:toggle-always-on-top', () => {
    const next = !window.isAlwaysOnTop();
    window.setAlwaysOnTop(next);
    return { pinned: next };
  });

  // Lets the renderer paint the pin button correctly on first load,
  // rather than assuming a state that has to be kept in sync by hand in
  // two places.
  ipcMain.handle('window:get-always-on-top', () => {
    return { pinned: window.isAlwaysOnTop() };
  });

  // "Resume polling" button, shown only after a long pause halts the
  // loop entirely (see pollingService.js's MAX_PAUSED_MS).
  ipcMain.handle('polling:resume', () => {
    const resumed = pollingService.resumePolling();
    return { resumed };
  });
}

module.exports = { registerIpcHandlers };
