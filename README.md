# Spotify Lyrics Sync

A single-file Node.js CLI that shows real-time, karaoke-style synced lyrics for whatever is currently playing on your Spotify account — right in your terminal.

## What it does

1. Polls Spotify once per second to find out what track you're playing and your exact playback position.
2. Looks up synced (line-by-line, timestamped) lyrics for that track from the free [lrclib.net](https://lrclib.net) database.
3. Redraws the terminal every second, highlighting the current lyric line in green with a handful of lines of context fading in gray above/below it — like a simple karaoke display.

## Files

| File | Purpose |
|---|---|
| `index.js` | The entire app — auth, polling loop, lyrics fetching/parsing, terminal rendering. |
| `package.json` | Project metadata + dependencies (`open`, `selfsigned`). |
| `.tokens.json` | *(created at runtime, gitignored)* Cached Spotify access/refresh tokens. |
| `.cert.pem` / `.key.pem` | Leftover self-signed cert files from an earlier approach (an HTTPS callback server). **Not used** by the current code — safe to ignore or delete. |
| `.gitignore` | Excludes tokens, certs, and `node_modules`. |

## How authentication works

The app uses Spotify's **OAuth Authorization Code flow**:

1. On first run (or once tokens expire and can't be refreshed), it opens your browser to Spotify's `/authorize` page with your `client_id`, the requested scopes, and a `redirect_uri` of `http://127.0.0.1:8888/callback`.
2. You log in and approve access. Spotify redirects your browser to that URI with an authorization `code` in the query string — but since nothing is actually listening on port 8888, the browser shows a **"This site can't be reached"** page. That's expected.
3. You copy the full URL from the address bar and paste it into the terminal.
4. The script extracts the `code`, exchanges it for an **access token** + **refresh token** via `POST /api/token`, and saves both to `.tokens.json` along with a timestamp.
5. On subsequent runs, it loads the cached tokens and silently refreshes the access token in the background once it's near expiry — no browser interaction needed unless the refresh token itself becomes invalid.

**Scopes requested:** `user-read-currently-playing user-read-playback-state`

## Required setup

You need a free Spotify Developer app to get a Client ID and Client Secret:

1. Go to https://developer.spotify.com/dashboard and log in.
2. Click **Create app**, fill in any name/description.
3. Set the **Redirect URI** to exactly:
   ```
   http://127.0.0.1:8888/callback
   ```
   (Must match exactly — no `localhost`, no trailing slash, no `https`. Spotify does an exact string match and will reject the login with a "redirect_uri: Not matching configuration" error otherwise.)
4. Enable **Web API** under "APIs used" and save.
5. From the app's Settings page, copy the **Client ID** and **Client Secret**.

## Running it

The script reads credentials from environment variables — there's no `.env` file support.

**Git Bash:**
```bash
cd "/c/Vibe Code/spotify"
export SPOTIFY_CLIENT_ID="your_client_id"
export SPOTIFY_CLIENT_SECRET="your_client_secret"
node index.js
```
or inline in one line:
```bash
SPOTIFY_CLIENT_ID="your_id" SPOTIFY_CLIENT_SECRET="your_secret" node index.js
```

**PowerShell:**
```powershell
$env:SPOTIFY_CLIENT_ID = "your_client_id"
$env:SPOTIFY_CLIENT_SECRET = "your_client_secret"
node index.js
```

> Env vars must be set in the **same shell session** that runs `node index.js` — they don't persist across separate terminal windows/commands.

## Behavior while running

- **Nothing playing:** shows a "Nothing is currently playing" message and checks again every 3 seconds.
- **Track changes:** clears the screen, shows a "Loading lyrics..." message, and fetches new synced lyrics from lrclib.net.
- **No synced lyrics found:** shows the track/artist name once with a "No synced lyrics found" note (doesn't spam the message every tick).
- **Lyrics found:** re-renders every second with the current line highlighted, ± 4 lines of context, plus elapsed/total time.
- **Token expiry (401 from Spotify):** automatically refreshes the access token and retries.
- Exit anytime with **Ctrl+C**.

## Dependencies

- [`open`](https://www.npmjs.com/package/open) — opens the Spotify login URL in your default browser.
- [`selfsigned`](https://www.npmjs.com/package/selfsigned) — listed in `package.json` but currently unused in `index.js` (likely a remnant of an earlier HTTPS-server-based redirect approach, alongside `.cert.pem`/`.key.pem`).

## Known rough edges

- No `.env` support — credentials must be exported manually each session (or persisted via shell profile / Windows user env vars).
- `selfsigned`, `.cert.pem`, and `.key.pem` appear to be dead weight from an earlier design and could be removed along with the dependency in `package.json` if not needed going forward.
- No automated tests.
- Not yet a git repository (no `.git` folder present).
