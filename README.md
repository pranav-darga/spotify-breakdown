# Spotify Lyrics Sync

A desktop popup that follows along with whatever you're listening to on Spotify — synced lyrics, an AI-generated summary of the song's meaning, and hover/click context notes on individual lines.

## Status

This is being built in phases (see the project's plan). Currently implemented:

- **Phase 1 — done.** Electron popup window with real-time synced lyrics, replacing the original terminal CLI.
- **Phase 2 — AI song summary.** Not yet built.
- **Phase 3 — per-line context snippets.** Not yet built.
- **Phase 4 — auto-scroll manual-override UX.** Not yet built (current scrolling is a naive follow).
- **Phase 5 — frameless/draggable popup chrome, theming polish.** Not yet built (currently a normal framed window).

## Architecture

```
src/
  shared/       Pure Node logic — no Electron/DOM imports. Auth, Spotify API, lyrics parsing.
  main/         Electron main process. Owns all network/auth/polling logic, pushes state to the UI over IPC.
  preload/      contextBridge script — the only thing the renderer can use to talk to main.
  renderer/     The UI itself (HTML/CSS/JS). No Node access — sandboxed, contextIsolation on.
```

**Data flow:** `main/pollingService.js` polls Spotify once a second, fetches synced lyrics from [lrclib.net](https://lrclib.net) when the track changes, and pushes state (`track-changed`, `progress-tick`, `nothing-playing`, etc.) to the renderer via `webContents.send`. The renderer (`src/renderer/renderer.js`) only renders what it's told — it never calls Spotify, lrclib, or (later) Claude directly.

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

## Known rough edges

- No packaging/installer — dev-mode only (`npm start` / `electron .`) by design for now.
- Window is a normal framed window until Phase 5 adds the frameless/draggable "popup" chrome.
- Auto-scroll is a naive follow-the-current-line until Phase 4 adds manual-scroll-override + "jump to live".
