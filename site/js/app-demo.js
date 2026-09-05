/* Drives js/app-renderer.js — the real desktop renderer, copied verbatim
 * — with a scripted stand-in for Spotify and the main process, instead of
 * a second reimplementation of the lyric-sync mechanic. The renderer
 * cannot tell the difference: everything it does here is exactly what it
 * does in the app, driven by fake data instead of a real IPC feed.
 *
 * The track is fictional and the lyrics are original — using real song
 * lyrics on a public page is a copyright problem, and a made-up track
 * also avoids implying any artist or label endorses this project.
 *
 * Load order matters and is fixed in demo.html:
 *   1. this file        — defines window.lyricsApi before anyone reads it
 *   2. app-renderer.js  — the real renderer, registers its handlers
 *   3. an inline call to window.__appwinDemo.start(el)
 */
(function () {
  'use strict';

  const DEMO_TRACK = {
    trackId: 'demo-neon-arterial',
    trackName: 'Neon Arterial',
    artist: 'Sable Vane',
    album: 'Small Hours',
    durationMs: 62000,
    albumImage: null, // no real artwork — the app's own gradient fallback shows instead
    lines: [
      { ms: 0, text: '♪' },
      { ms: 2600, text: 'Four a.m. and the city still hums' },
      { ms: 7200, text: "every window a story I won't get to read" },
      { ms: 12400, text: 'I take the long way home' },
      { ms: 15800, text: 'past the laundromat glow' },
      { ms: 20600, text: '♪' },
      { ms: 23400, text: 'Neon arterial, running red into blue' },
      { ms: 28900, text: 'carrying nobody, carrying you' },
      { ms: 34200, text: 'The signal turns for no one but me' },
      { ms: 39600, text: 'and I let it' },
      { ms: 43000, text: '♪' },
      { ms: 45800, text: "I don't need the morning" },
      { ms: 50400, text: "I've got the small hours" },
      { ms: 55200, text: 'and the small hours have me' },
    ].map((line, index) => ({ ...line, index })),
    snippets: [
      {
        startLine: 4,
        endLine: 4,
        note: 'The laundromat is the only thing still lit at this hour — a mundane, specific light source standing in for the familiarity of insomnia.',
      },
      {
        startLine: 6,
        endLine: 7,
        note: 'The title phrase. The city is imagined as a body and its streets as arteries, carrying light instead of blood. "Red into blue" is both traffic signals and a cooling, emptying pulse.',
      },
      {
        startLine: 8,
        endLine: 9,
        note: 'A green light with no one waiting for it. The narrator takes the permission anyway, which is the whole posture of the song.',
      },
      {
        startLine: 12,
        endLine: 13,
        note: 'The closing couplet inverts itself. Having claimed the small hours as a possession, the narrator immediately admits the possession runs the other way.',
      },
    ],
    // No `image`: the app's own per-position gradient fallback (app.css,
    // ported from styles.css) covers a related track with no artwork.
    related: [
      { title: 'Hold the Signal', meta: 'Next on this album' },
      { title: 'Quarter to Nothing', meta: 'Sable Vane' },
      { title: 'Amber Hour', meta: 'Sable Vane' },
      { title: 'Cassette Sunday', meta: 'Sable Vane' },
    ],
    summary:
      'A song about the particular clarity of being awake when no one else is. It moves through an empty city at four in the morning, treating solitude as something chosen and comforting, then quietly reverses that in the final line — the narrator is not keeping the small hours so much as being kept by them.',
    // An original palette, not sampled from any real cover — demonstrates
    // the artwork-driven wash transition the same way real album art
    // would, by simply arriving a moment after the track does.
    palette: { wash1: '#3a6b52', wash2: '#7a4a2e', wash3: '#4a3a6b', base: '#171522' },
  };

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── The stub main process ────────────────────────────────────────────
  // Captures every handler app-renderer.js registers, and implements
  // every method it calls back out to — the same two-sided contract
  // src/preload/preload.cjs provides for real, just resolved in-page.

  const h = {};
  let pinned = true; // matches the app's real default (src/main/window.js)

  window.lyricsApi = {
    onTrackChanged: cb => { h.track = cb; },
    onProgressTick: cb => { h.tick = cb; },
    onNothingPlaying: cb => { h.nothing = cb; },
    onSummaryUpdate: cb => { h.summary = cb; },
    onSnippetsUpdate: cb => { h.snippets = cb; },
    onRelatedUpdate: cb => { h.related = cb; },
    onPaletteUpdate: cb => { h.palette = cb; },
    onAuthPromptShow: cb => { h.authShow = cb; },
    onAuthPromptHide: cb => { h.authHide = cb; },
    onConnectionIssue: cb => { h.conn = cb; },
    // The scripted timeline never pauses, so pollingService's real
    // "halted after 2 minutes paused" condition never arises here —
    // registered anyway because app-renderer.js calls this
    // unconditionally at load, same as every onX above.
    onPollingHalted: cb => { h.pollingHalted = cb; },

    // Never exercised by the scripted timeline below, but still real
    // implementations rather than no-ops: app-renderer.js awaits these.
    submitAuthRedirectUrl: async () => ({ ok: true }),
    minimizeWindow: async () => {},
    closeWindow: async () => {},
    toggleAlwaysOnTop: async () => { pinned = !pinned; return { pinned }; },
    getAlwaysOnTop: async () => ({ pinned }),
    resumePolling: async () => ({ resumed: false }),
  };

  // ── The stub Spotify + polling loop ──────────────────────────────────

  function start(el) {
    const track = DEMO_TRACK;

    function announceTrack() {
      h.track({
        trackId: track.trackId,
        trackName: track.trackName,
        artist: track.artist,
        album: track.album,
        albumImage: track.albumImage,
        durationMs: track.durationMs,
        hasLyrics: true,
        // The fixture carries timings, so this is the synced path — the
        // Genius fallback's unsynced mode is an app-only state.
        synced: true,
        lines: track.lines,
      });
      h.related({ trackId: track.trackId, related: track.related });
      h.palette({ trackId: track.trackId, palette: track.palette });

      // Mirrors the real timing: lyrics and related tracks are on screen
      // immediately, then the Claude call resolves a moment later — never
      // the other way around.
      h.summary({ trackId: track.trackId, status: 'pending', text: null });
      h.snippets({ trackId: track.trackId, status: 'pending', ranges: [] });
      setTimeout(() => {
        h.summary({ trackId: track.trackId, status: 'ready', text: track.summary });
        h.snippets({ trackId: track.trackId, status: 'ready', ranges: track.snippets });
      }, 1500);
    }

    // ?t=25 (seconds) deep-links a moment in the demo.
    const seek = Number(new URLSearchParams(window.location.search).get('t'));
    let elapsed = Number.isFinite(seek) && seek > 0 ? (seek * 1000) % track.durationMs : 0;
    let last = null;
    let playing = true;
    let rafId = null;

    function frame(now) {
      if (last === null) last = now;
      const delta = now - last;
      last = now;

      const previous = elapsed;
      elapsed = (elapsed + delta) % track.durationMs;
      if (elapsed < previous) announceTrack(); // looped — a fresh play-through

      h.tick({
        trackId: track.trackId,
        progressMs: elapsed,
        durationMs: track.durationMs,
        isPlaying: true,
      });
      rafId = requestAnimationFrame(frame);
    }

    function setPlaying(next) {
      if (playing === next) return;
      playing = next;
      last = null;
      if (playing && rafId === null) rafId = requestAnimationFrame(frame);
      if (!playing && rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    }

    // Pause off-screen — no point burning frames no one can see.
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(
        entries => entries.forEach(entry => setPlaying(entry.isIntersecting)),
        { threshold: 0.15 }
      ).observe(el);
    }

    announceTrack();
    rafId = requestAnimationFrame(frame);
  }

  window.__appwinDemo = { start };
})();
