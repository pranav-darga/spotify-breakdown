// Kept as CommonJS (.cjs) deliberately: the rest of the project is ESM
// ("type": "module" in package.json), but preload-script ESM support has
// been inconsistent across Electron versions, especially combined with
// sandbox: true. A .cjs extension forces CommonJS regardless of the
// package.json "type" field, which is the reliable choice here.
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('lyricsApi', {
  onTrackChanged: (cb) => subscribe('track-changed', cb),
  onProgressTick: (cb) => subscribe('progress-tick', cb),
  onNothingPlaying: (cb) => subscribe('nothing-playing', cb),
  onSummaryUpdate: (cb) => subscribe('summary-update', cb),
  onSnippetsUpdate: (cb) => subscribe('snippets-update', cb),
  onRelatedUpdate: (cb) => subscribe('related-update', cb),
  onPaletteUpdate: (cb) => subscribe('palette-update', cb),
  onAuthPromptShow: (cb) => subscribe('auth-prompt-show', cb),
  onAuthPromptHide: (cb) => subscribe('auth-prompt-hide', cb),
  onConnectionIssue: (cb) => subscribe('connection-issue', cb),
  onPollingHalted: (cb) => subscribe('polling-halted', cb),

  submitAuthRedirectUrl: (url) => ipcRenderer.invoke('auth:submit-redirect-url', url),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('window:toggle-always-on-top'),
  getAlwaysOnTop: () => ipcRenderer.invoke('window:get-always-on-top'),
  resumePolling: () => ipcRenderer.invoke('polling:resume'),
});
