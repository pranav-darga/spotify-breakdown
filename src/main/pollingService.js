const { getAccessToken, loadTokens, refreshAccessToken, saveTokens, authenticate } = require('../shared/auth.js');
const { getCurrentlyPlaying } = require('../shared/spotify.js');
const { fetchLyrics, parseLrc, getCurrentLineIndex } = require('../shared/lyrics.js');

// 'open' is ESM-only, and this file is CommonJS (see the ESM/Electron
// interop note in main.js) — load it lazily via dynamic import().
async function openBrowser(url) {
  const { default: open } = await import('open');
  return open(url);
}

const POLL_INTERVAL_MS = 1000;
const IDLE_POLL_INTERVAL_MS = 3000;
const MAX_CONSECUTIVE_FAILURES = 5;

// Owns the whole "what's playing right now" lifecycle: auth, the poll loop,
// lyrics fetch/parse, and pushing state to the renderer over IPC. The
// renderer never talks to Spotify/lrclib directly — see src/preload/preload.cjs.
class PollingService {
  constructor(webContents) {
    this.webContents = webContents;
    this.accessToken = null;
    // undefined = "haven't heard from Spotify yet" (distinct from null,
    // which means "confirmed nothing is playing") — otherwise the very
    // first idle tick would never fire 'nothing-playing', since
    // currentTrackId would already equal null with nothing to compare against.
    this.currentTrackId = undefined;
    this.lines = null;
    this.hasLyrics = false;
    this.consecutiveFailures = 0;
    this.timer = null;
    this.stopped = false;
    this._authResolvers = [];

    // Bridged into shared/auth.js's authenticate() as promptForRedirectUrl.
    // Shows the in-app auth overlay and waits for the renderer to invoke
    // 'auth:submit-redirect-url' (see ipc.js / resolveAuthPrompt below).
    this.promptForRedirectUrl = (authUrl) => {
      this.send('auth-prompt-show', { authUrl });
      return new Promise((resolve) => {
        this._authResolvers.push(resolve);
      });
    };
  }

  send(channel, payload) {
    if (!this.webContents.isDestroyed()) this.webContents.send(channel, payload);
  }

  // Called from ipc.js when the renderer submits the pasted redirect URL.
  // Returns false if there was no pending prompt to resolve.
  resolveAuthPrompt(pastedUrl) {
    const resolve = this._authResolvers.shift();
    if (!resolve) return false;
    resolve(pastedUrl);
    this.send('auth-prompt-hide', {});
    return true;
  }

  async start() {
    try {
      this.accessToken = await getAccessToken({
        openUrl: openBrowser,
        promptForRedirectUrl: this.promptForRedirectUrl,
      });
    } catch (err) {
      this.send('connection-issue', { message: 'Authentication failed: ' + err.message });
      return;
    }
    this.tick();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  scheduleNext(delay) {
    if (this.stopped) return;
    this.timer = setTimeout(() => this.tick(), delay);
  }

  async tick() {
    try {
      let data = await getCurrentlyPlaying(this.accessToken);

      if (data === 'EXPIRED') {
        data = await this.handleExpiredToken();
      }

      this.consecutiveFailures = 0;

      if (!data || !data.item) {
        if (this.currentTrackId !== null) {
          this.currentTrackId = null;
          this.lines = null;
          this.hasLyrics = false;
          this.send('nothing-playing', {});
        }
        this.scheduleNext(IDLE_POLL_INTERVAL_MS);
        return;
      }

      const track = data.item;
      const progressMs = data.progress_ms;
      const durationMs = track.duration_ms;
      const trackId = track.id;
      const trackName = track.name;
      const artist = track.artists.map(a => a.name).join(', ');
      const album = track.album?.name || '';

      if (trackId !== this.currentTrackId) {
        this.currentTrackId = trackId;
        await this.onTrackChanged({ trackId, trackName, artist, album, durationMs });
      }

      const currentLineIndex = this.lines ? getCurrentLineIndex(this.lines, progressMs) : -1;
      this.send('progress-tick', {
        trackId,
        progressMs,
        durationMs,
        isPlaying: data.is_playing,
        currentLineIndex,
      });

      this.scheduleNext(POLL_INTERVAL_MS);
    } catch (err) {
      this.consecutiveFailures++;
      if (this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        this.send('connection-issue', { message: err.message });
      }
      this.scheduleNext(POLL_INTERVAL_MS);
    }
  }

  // Handles a 401 from Spotify: refresh the access token, and if the
  // refresh token itself is no longer valid, fall back to the full in-app
  // auth flow (same overlay as first run) rather than crashing the loop.
  async handleExpiredToken() {
    const tokens = loadTokens();
    try {
      const refreshed = await refreshAccessToken(tokens.refresh_token);
      saveTokens(refreshed);
      this.accessToken = refreshed.access_token;
    } catch {
      this.accessToken = await authenticate({
        openUrl: openBrowser,
        promptForRedirectUrl: this.promptForRedirectUrl,
      });
    }
    return getCurrentlyPlaying(this.accessToken);
  }

  async onTrackChanged({ trackId, trackName, artist, album, durationMs }) {
    const rawLrc = await fetchLyrics(artist, trackName, album, durationMs);
    const lines = rawLrc ? parseLrc(rawLrc) : null;
    this.lines = lines && lines.length > 0 ? lines : null;
    this.hasLyrics = !!this.lines;

    this.send('track-changed', {
      trackId,
      trackName,
      artist,
      album,
      durationMs,
      hasLyrics: this.hasLyrics,
      lines: this.lines,
    });
  }
}

module.exports = { PollingService };
