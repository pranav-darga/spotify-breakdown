const { getAccessToken, loadTokens, refreshAccessToken, saveTokens, authenticate } = require('../shared/auth.js');
const { getCurrentlyPlaying, getRelatedTracks, pickImage } = require('../shared/spotify.js');
const { fetchLyrics, parseLrc, getCurrentLineIndex } = require('../shared/lyrics.js');
const { fetchGeniusLyrics } = require('../shared/genius.js');
const { generateSongInsights, isLlmAvailable } = require('../shared/llm.js');
const { hashLyrics, loadCachedInsights, saveCachedInsights } = require('../shared/cache.js');
const { extractPalette } = require('./artwork.js');

// 'open' is ESM-only, and this file is CommonJS (see the ESM/Electron
// interop note in main.js) — load it lazily via dynamic import().
async function openBrowser(url) {
  const { default: open } = await import('open');
  return open(url);
}

const POLL_INTERVAL_MS = 1000;
const IDLE_POLL_INTERVAL_MS = 3000;
const MAX_CONSECUTIVE_FAILURES = 5;
// A paused track still polls once a second (see tick()) so the UI can
// catch the moment playback resumes. That stops paying off once the
// pause has gone on this long — nothing is going to change on its own,
// so polling halts entirely rather than continuing to call Spotify (and
// therefore Anthropic, on the next track) for no reason. This is a
// deliberate dead stop, not a slower interval: only the user clicking
// "Resume polling" restarts it, matching what was asked for rather than
// guessing at silently resuming the moment Spotify reports play again.
const MAX_PAUSED_MS = 2 * 60 * 1000;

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
    // False when the words came from the Genius fallback, which has no
    // timings — the renderer uses this to drop follow-along entirely
    // rather than pretending to a position it cannot know.
    this.synced = true;
    this.consecutiveFailures = 0;
    this.timer = null;
    this.stopped = false;
    this._authResolvers = [];

    // Wall-clock timestamp of when the current pause began, or null while
    // playing (or before anything has been observed). Date.now() rather
    // than a tick count so a slow or delayed poll can't stretch the
    // window out — the two minutes are real elapsed time paused, however
    // many ticks that took.
    this.pausedSince = null;
    // True once MAX_PAUSED_MS has been reached and the loop has stopped
    // scheduling itself. Distinct from `stopped`, which means the window
    // closed — this halts polling while the app stays open, and only
    // resumePolling() (wired to the renderer's button) restarts it.
    this.halted = false;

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

  // Stops the loop dead — no scheduleNext, so nothing calls Spotify (or,
  // via onTrackChanged, Anthropic) again until the user asks for it.
  haltForInactivity() {
    this.halted = true;
    this.send('polling-halted', { pausedMs: Date.now() - this.pausedSince });
  }

  // Wired to the renderer's "Resume polling" button (see ipc.js). Ticks
  // immediately rather than just rescheduling, so clicking it doesn't
  // sit through another silent second before anything happens.
  resumePolling() {
    if (!this.halted) return false;
    this.halted = false;
    this.pausedSince = null;
    this.tick();
    return true;
  }

  async tick() {
    try {
      // Spotify's progress_ms describes the moment it handled the
      // request, so it is already stale when it reaches us. Half the
      // round trip is the closest estimate of how stale.
      let sentAt = Date.now();
      let data = await getCurrentlyPlaying(this.accessToken);
      let roundTrip = Date.now() - sentAt;

      if (data === 'EXPIRED') {
        sentAt = Date.now();
        data = await this.handleExpiredToken();
        // This path includes a token refresh, so the measurement is not
        // a clean round trip; the cap below keeps it from skewing time.
        roundTrip = Date.now() - sentAt;
      }

      const latencyMs = Math.min(Math.round(roundTrip / 2), 400);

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
        // A new track starts its own pause clock rather than inheriting
        // however long the previous one had been sitting paused.
        this.pausedSince = null;
        await this.onTrackChanged({
          trackId,
          trackName,
          artist,
          album,
          durationMs,
          albumId: track.album?.id || null,
          artistId: track.artists?.[0]?.id || null,
          artistName: track.artists?.[0]?.name || null,
          // 300px covers the header at any sensible DPI without pulling
          // the 640px master for a 40px thumbnail.
          albumImage: pickImage(track.album?.images, 300),
        });
      }

      // currentLineIndex is still sent as a fallback, but the renderer
      // now runs its own clock between polls: recomputing the line only
      // once a second left the highlight up to a full second behind,
      // which is a whole line on a fast track.
      // The latency correction only means anything while the song is
      // moving: it accounts for the position having advanced during the
      // round trip. Paused, the position does not advance, so adding half
      // a round trip is pure noise — and since the round trip varies from
      // poll to poll it was enough noise to flip the current line back and
      // forth across a nearby boundary, scrolling a paused window up and
      // down once a second.
      const correctedProgressMs = data.is_playing
        ? Math.min(progressMs + latencyMs, durationMs)
        : progressMs;
      // Unsynced lines carry no ms at all, so asking for a position in
      // them would just return line 0 forever.
      const currentLineIndex = this.lines && this.synced
        ? getCurrentLineIndex(this.lines, correctedProgressMs)
        : -1;
      this.send('progress-tick', {
        trackId,
        progressMs: correctedProgressMs,
        durationMs,
        isPlaying: data.is_playing,
        currentLineIndex,
        latencyMs,
      });

      if (data.is_playing) {
        this.pausedSince = null;
      } else {
        if (this.pausedSince === null) this.pausedSince = Date.now();
        if (Date.now() - this.pausedSince >= MAX_PAUSED_MS) {
          this.haltForInactivity();
          return;
        }
      }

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

  async onTrackChanged({ trackId, trackName, artist, album, durationMs, albumId, artistId, artistName, albumImage }) {
    // Best-effort listening suggestions, fired alongside lyrics. Failures
    // are swallowed: an empty list simply leaves the panel out.
    extractPalette(albumImage)
      .then(palette => {
        if (!palette || this.currentTrackId !== trackId) return;
        this.send('palette-update', { trackId, palette });
      })
      .catch(() => {});

    getRelatedTracks(this.accessToken, { albumId, artistId, artistName, trackId, albumImage })
      .then(related => {
        if (this.currentTrackId !== trackId) return;
        this.send('related-update', { trackId, related });
      })
      .catch(() => this.send('related-update', { trackId, related: [] }));

    // Synced lyrics first — they are the whole point of the app. Genius
    // is only consulted when lrclib has nothing, and costs the
    // follow-along highlight, so it is never preferred over a real match.
    const rawLrc = await fetchLyrics(artist, trackName, album, durationMs);
    const syncedLines = rawLrc ? parseLrc(rawLrc) : null;

    let lyricsText = rawLrc;
    if (syncedLines && syncedLines.length > 0) {
      this.lines = syncedLines;
      this.synced = true;
    } else {
      // artistName is the primary artist; `artist` is every credited name
      // joined, which matches far worse against Genius's own titles.
      const genius = await fetchGeniusLyrics(artistName || artist, trackName);
      if (this.currentTrackId !== trackId) return; // track moved on mid-fetch
      this.lines = genius ? genius.lines : null;
      this.synced = false;
      lyricsText = genius ? genius.raw : null;
    }
    this.hasLyrics = !!this.lines;
    if (!this.hasLyrics) this.synced = true; // nothing to be unsynced about

    this.send('track-changed', {
      trackId,
      trackName,
      artist,
      album,
      albumImage,
      durationMs,
      hasLyrics: this.hasLyrics,
      synced: this.synced,
      lines: this.lines,
    });

    if (!this.hasLyrics) {
      // Nothing to summarize/annotate — leave both sections in their
      // default hidden 'idle' state rather than showing an error.
      this.send('summary-update', { trackId, status: 'idle', text: null });
      this.send('snippets-update', { trackId, status: 'idle', ranges: [] });
      return;
    }

    // lyricsText is the LRC when synced and the plain Genius text when
    // not — either way it is what the insights were actually generated
    // against, which is what the cache key has to hash.
    this.generateInsights({ trackId, trackName, artist, album, rawLrc: lyricsText, lines: this.lines });
  }

  // Runs async, off the polling tick — lyrics are already showing by the
  // time this resolves, so it never blocks the core lyrics UX.
  async generateInsights({ trackId, trackName, artist, album, rawLrc, lines }) {
    const lyricsHash = hashLyrics(rawLrc);
    const cached = loadCachedInsights(trackId, lyricsHash);
    if (cached) {
      this.send('summary-update', { trackId, status: 'ready', text: cached.summary });
      this.send('snippets-update', { trackId, status: 'ready', ranges: cached.snippets || [] });
      return;
    }

    if (!isLlmAvailable()) {
      this.send('summary-update', { trackId, status: 'unavailable', text: null });
      this.send('snippets-update', { trackId, status: 'unavailable', ranges: [] });
      return;
    }

    this.send('summary-update', { trackId, status: 'pending', text: null });
    this.send('snippets-update', { trackId, status: 'pending', ranges: [] });

    const insights = await generateSongInsights({ trackName, artist, album, lines });

    // The track may have changed again while this call was in flight —
    // don't overwrite a newer track's state with a stale response.
    if (this.currentTrackId !== trackId) return;

    if (!insights) {
      this.send('summary-update', { trackId, status: 'error', text: null, error: 'Could not generate a summary.' });
      this.send('snippets-update', { trackId, status: 'error', ranges: [], error: 'Could not generate context notes.' });
      return;
    }

    saveCachedInsights(trackId, lyricsHash, {
      summary: insights.summary,
      snippets: insights.snippets,
      artist,
      trackName,
      album,
      rawLrc,
    });
    this.send('summary-update', { trackId, status: 'ready', text: insights.summary });
    this.send('snippets-update', { trackId, status: 'ready', ranges: insights.snippets });
  }
}

module.exports = { PollingService };
