# Spotify Lyrics Sync

A desktop popup that follows along with whatever you're listening to on Spotify — synced lyrics, an AI-generated summary of the song's meaning, and hover/click context notes on individual lines.

**Site:** [pranav-darga.github.io/spotify-breakdown](https://pranav-darga.github.io/spotify-breakdown/) — an interactive in-page demo plus a step-by-step guide to running it locally.

## Status

All 5 build phases are done:

- **Phase 1.** Electron popup window with real-time synced lyrics, replacing the original terminal CLI.
- **Phase 2.** AI-generated song summary (Claude), shown at both the top and bottom of the window, cached per track.
- **Phase 3.** Per-line context snippets — lines with a note get a dotted underline; hover or click to see it.
- **Phase 4.** Auto-scroll keeps the current line centered; manually scrolling breaks it and shows a "Jump to live" button.
- **Phase 5.** Frameless, draggable popup window with a header pin (always-on-top toggle), minimize, and close.

Live end-to-end behavior (actual Spotify playback + actual Claude output) hasn't been verified in this environment — it was built and tested with a simulated data harness since no live Spotify/Anthropic session was available. See "Verifying it yourself" below.

## Architecture

```
src/
  shared/       Pure Node logic — no Electron/DOM imports. Auth, Spotify API, lyrics parsing.
  main/         Electron main process. Owns all network/auth/polling logic, pushes state to the UI over IPC.
  preload/      contextBridge script — the only thing the renderer can use to talk to main.
  renderer/     The UI itself (HTML/CSS/JS). No Node access — sandboxed, contextIsolation on.
```

**Data flow:** `main/pollingService.js` polls Spotify once a second, fetches synced lyrics from [lrclib.net](https://lrclib.net) when the track changes (falling back to unsynced lyrics scraped from [Genius](https://genius.com) when lrclib has no timed version — the words and their AI context still work, follow-along does not), and pushes state (`track-changed`, `progress-tick`, `nothing-playing`, etc.) to the renderer via `webContents.send`. The renderer (`src/renderer/renderer.js`) only renders what it's told — it never calls Spotify, lrclib, or (later) Claude directly.

**Auth:** Same Spotify OAuth Authorization Code flow as the original CLI, but the "paste the redirect URL" step now happens in an in-app overlay instead of a terminal prompt (`src/shared/auth.js#authenticate` takes `openUrl`/`promptForRedirectUrl` as injected callbacks so it isn't tied to a terminal). Tokens are cached in `.tokens.json` (gitignored) exactly as before.

**Module system note:** everything under `src/shared/` and `src/main/` is CommonJS (`require`/`module.exports`), not ESM. Electron's main process has known fragility with `"type": "module"` + named imports from the built-in `electron` module (crashes with `Cannot read properties of undefined (reading 'exports')` on some Windows/Electron combos) — CommonJS avoids the whole class of bug. The `open` package is ESM-only, so it's loaded via a lazy `await import('open')` inside `pollingService.js`.

## Setup

You need a free Spotify Developer app — see the original setup steps (unchanged):

1. https://developer.spotify.com/dashboard → **Create app**.
2. Redirect URI must be exactly `http://127.0.0.1:8888/callback` (not `localhost`, no trailing slash, no `https`).
3. Enable **Web API**, save, then copy the **Client ID** and **Client Secret** from Settings.

Set credentials as environment variables before running (or in a `.env` file — loaded automatically via Node's built-in `process.loadEnvFile()`):

```bash
# Git Bash
export SPOTIFY_CLIENT_ID="your_id"
export SPOTIFY_CLIENT_SECRET="your_secret"
```
```powershell
# PowerShell
$env:SPOTIFY_CLIENT_ID = "your_id"
$env:SPOTIFY_CLIENT_SECRET = "your_secret"
```

Once Phase 2 lands, `ANTHROPIC_API_KEY` will also be needed for AI summaries/snippets — the app works fine without it, those sections just stay hidden.

## Running

```bash
npm install
npm start
```

First run shows an in-app overlay to complete Spotify login (same copy-paste-the-redirect-URL flow as before, just inside the window instead of a terminal). After that, the window follows whatever's currently playing automatically.

## Verifying it yourself

I don't have Spotify or Anthropic credentials in this environment, so the AI summary/snippets and real-playback lyric sync haven't been checked against the real APIs — everything was verified either through the app's own error handling (e.g. the connection banner correctly reporting an auth failure) or through standalone browser test harnesses that load the real `renderer.js`/`styles.css`/`scrollController.js` with simulated track/summary/snippet events. Worth double-checking on your end:

1. `npm start` with real `SPOTIFY_CLIENT_ID`/`SPOTIFY_CLIENT_SECRET` set, play a track with known lyrics on lrclib.net — confirm lyrics scroll in sync.
2. With `ANTHROPIC_API_KEY` set — confirm the summary appears top and bottom within a few seconds, and hovering/clicking a marked line shows a context note.
3. Replay the same track — summary/snippets should load instantly from `.cache/` (no new Claude call).
4. Scroll the lyrics pane manually mid-song — auto-follow should stop and "Jump to live" should appear; clicking it should resume auto-follow.
5. Try the pin/minimize/close buttons in the header, and drag the window by its header.

## Known rough edges

- No packaging/installer — dev-mode only (`npm start` / `electron .`) by design for now.
