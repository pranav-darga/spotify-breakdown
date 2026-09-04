const electron = require('electron');
const path = require('path');

const { BrowserWindow } = electron;

// Phase 1: a normal framed window is fine — frameless/draggable/pin-on-top
// chrome is Phase 5's job, layered on top of this once the app has feature
// parity with the old CLI.
function createMainWindow() {
  const win = new BrowserWindow({
    width: 440,
    height: 680,
    backgroundColor: '#121212',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadFile(path.join(__dirname, '../renderer/index.html'));
  return win;
}

module.exports = { createMainWindow };
