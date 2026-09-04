const electron = require('electron');
const path = require('path');

const { BrowserWindow, Menu } = electron;

// This is a lyrics popup, not a document-editing app — no File/Edit/View
// menu bar. Must run before any window is created.
Menu.setApplicationMenu(null);

function createMainWindow() {
  const win = new BrowserWindow({
    // Wide enough for the note column to sit beside the lyrics, as on the
    // site. Narrower than ~720px and the notes stack under their line
    // instead, so shrinking it stays usable rather than dropping them.
    width: 940,
    height: 660,
    minWidth: 360,
    minHeight: 420,
    frame: false,
    resizable: true,
    backgroundColor: '#121212',
    // alwaysOnTop starts off — the header has a pin toggle so this is the
    // user's choice, not a hardcoded guess either way.
    alwaysOnTop: false,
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
