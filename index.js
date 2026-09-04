import crypto from 'crypto';
import readline from 'readline';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import openBrowser from 'open';

const CLIENT_ID     = process.env.SPOTIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const REDIRECT_URI  = 'http://127.0.0.1:8888/callback';
const SCOPES        = 'user-read-currently-playing user-read-playback-state';
const TOKEN_FILE    = '.tokens.json';

// ─── Token storage ───────────────────────────────────────────────────────────

function saveTokens(tokens) {
  writeFileSync(TOKEN_FILE, JSON.stringify({ ...tokens, saved_at: Date.now() }));
}

function loadTokens() {
  if (!existsSync(TOKEN_FILE)) return null;
  try { return JSON.parse(readFileSync(TOKEN_FILE, 'utf8')); }
  catch { return null; }
}

// ─── Auth flow ────────────────────────────────────────────────────────────────

function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, ans => { rl.close(); resolve(ans.trim()); }));
}

function basicAuth() {
  return 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
}

async function authenticate() {
  const state = crypto.randomBytes(8).toString('hex');

  // Step 1 — redirect user to Spotify authorization page
  const authUrl = new URL('https://accounts.spotify.com/authorize');
  authUrl.searchParams.set('client_id', CLIENT_ID);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
  authUrl.searchParams.set('scope', SCOPES);
  authUrl.searchParams.set('state', state);

  console.log('\nOpening Spotify login in your browser...');
  console.log('If it does not open automatically, visit:\n' + authUrl.toString());
  await openBrowser(authUrl.toString());

  console.log(`
After logging in, your browser will redirect to a page that says
"This site can't be reached" — that is expected.

Copy the full URL from your browser's address bar and paste it below.
`);

  // Step 2 — user pastes the redirect URL containing the auth code
  const pasted = await prompt('Paste the redirect URL here: ');

  let url;
  try { url = new URL(pasted); }
  catch { throw new Error('Invalid URL pasted.'); }

  const code = url.searchParams.get('code');
  const returnedState = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  if (error) throw new Error('Spotify auth error: ' + error);
  if (returnedState !== state) throw new Error('State mismatch — please try again.');
  if (!code) throw new Error('No code found in the URL.');

  // Step 3 — exchange auth code for access + refresh tokens
  const tokens = await exchangeCode(code);
  saveTokens(tokens);
  return tokens;
}

async function exchangeCode(code) {
  // Per Spotify docs: Authorization header = Basic base64(client_id:client_secret)
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Authorization': basicAuth(),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
    }),
  });
  if (!res.ok) throw new Error('Token exchange failed: ' + await res.text());
  return res.json();
}

async function refreshAccessToken(refreshToken) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Authorization': basicAuth(),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });
  if (!res.ok) throw new Error('Token refresh failed: ' + await res.text());
  const data = await res.json();
  return { ...data, refresh_token: data.refresh_token || refreshToken };
}

async function getAccessToken() {
  let tokens = loadTokens();
  if (!tokens) {
    tokens = await authenticate();
  } else {
    const expiresAt = tokens.saved_at + (tokens.expires_in - 60) * 1000;
    if (Date.now() > expiresAt) {
      tokens = await refreshAccessToken(tokens.refresh_token);
      saveTokens(tokens);
    }
  }
  return tokens.access_token;
}

// ─── Spotify API ──────────────────────────────────────────────────────────────

async function getCurrentlyPlaying(accessToken) {
  const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 204 || res.status === 404) return null;
  if (res.status === 401) return 'EXPIRED';
  if (!res.ok) return null;
  return res.json();
}

// ─── Lyrics (lrclib.net) ──────────────────────────────────────────────────────

async function fetchLyrics(artist, title, album, durationMs) {
  const params = new URLSearchParams({
    artist_name: artist,
    track_name: title,
    album_name: album,
    duration: Math.round(durationMs / 1000),
  });
  try {
    const res = await fetch(`https://lrclib.net/api/get?${params}`, {
      headers: { 'Lrclib-Client': 'spotify-lyrics-sync/1.0' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.syncedLyrics || null;
  } catch {
    return null;
  }
}

function parseLrc(lrc) {
  const lines = [];
  for (const line of lrc.split('\n')) {
    const match = line.match(/^\[(\d+):(\d+\.\d+)\]\s*(.*)/);
    if (match) {
      const ms = (parseInt(match[1]) * 60 + parseFloat(match[2])) * 1000;
      lines.push({ ms, text: match[3] });
    }
  }
  return lines.sort((a, b) => a.ms - b.ms);
}

function getCurrentLineIndex(lines, progressMs) {
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].ms <= progressMs) idx = i;
    else break;
  }
  return idx;
}

// ─── Terminal rendering ───────────────────────────────────────────────────────

const RESET = '\x1B[0m';
const BOLD  = '\x1B[1m';
const GREEN = '\x1B[1;32m';

function rgb(r, g, b) { return `\x1B[38;2;${r};${g};${b}m`; }
function clearScreen() { process.stdout.write('\x1B[2J\x1B[H'); }

function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function renderLyrics(lines, currentIdx, trackName, artist, progressMs, durationMs) {
  clearScreen();
  console.log(`\n  ${BOLD}${trackName}${RESET}  —  ${artist}`);
  console.log(`  ${fmtTime(progressMs)} / ${fmtTime(durationMs)}\n`);

  const CONTEXT = 4;
  const start = Math.max(0, currentIdx - CONTEXT);
  const end   = Math.min(lines.length - 1, currentIdx + CONTEXT);

  for (let i = start; i <= end; i++) {
    const text = lines[i].text || '♪';
    const dist = i - currentIdx;
    if (dist === 0) {
      console.log(`  ${GREEN}▶  ${text}${RESET}`);
    } else {
      const v = Math.round(Math.max(60, 200 - Math.abs(dist) * 40));
      console.log(`     ${rgb(v, v, v)}${text}${RESET}`);
    }
  }
}

// ─── Main loop ────────────────────────────────────────────────────────────────

async function main() {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    console.error('\n\x1B[31mError: SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET must both be set.\x1B[0m');
    console.log(`
Setup (free, takes ~2 minutes):

  1. Go to  https://developer.spotify.com/dashboard
  2. Log in and click "Create app"
  3. Fill in any App name and description
  4. Set Redirect URI to:  http://127.0.0.1:8888/callback
     (Spotify requires the IP address — "localhost" is not allowed)
  5. Check "Web API" under APIs used, then Save
  6. From your app's Settings page, copy the Client ID and Client Secret

Then run:
  SPOTIFY_CLIENT_ID="..." SPOTIFY_CLIENT_SECRET="..." node index.js
`);
    process.exit(1);
  }

  console.log(`${BOLD}Spotify Lyrics Sync${RESET}  —  Press Ctrl+C to exit\n`);

  let accessToken = await getAccessToken();
  let currentTrackId = null;
  let lrcLines = null;
  let noLyricsShown = false;

  while (true) {
    let data = await getCurrentlyPlaying(accessToken);

    if (data === 'EXPIRED') {
      const tokens = loadTokens();
      const refreshed = await refreshAccessToken(tokens.refresh_token);
      saveTokens(refreshed);
      accessToken = refreshed.access_token;
      data = await getCurrentlyPlaying(accessToken);
    }

    if (!data || !data.item) {
      clearScreen();
      console.log('\n  Nothing is currently playing on Spotify.\n  Start a song and this will update automatically.');
      await sleep(3000);
      continue;
    }

    const track      = data.item;
    const progressMs = data.progress_ms;
    const durationMs = track.duration_ms;
    const trackId    = track.id;
    const trackName  = track.name;
    const artist     = track.artists.map(a => a.name).join(', ');
    const album      = track.album?.name || '';

    if (trackId !== currentTrackId) {
      currentTrackId = trackId;
      lrcLines = null;
      noLyricsShown = false;
      clearScreen();
      console.log(`\n  Loading lyrics for "${trackName}" by ${artist}...`);
      const lrc = await fetchLyrics(artist, trackName, album, durationMs);
      lrcLines = lrc ? parseLrc(lrc) : null;
    }

    if (lrcLines && lrcLines.length > 0) {
      const idx = getCurrentLineIndex(lrcLines, progressMs);
      renderLyrics(lrcLines, idx, trackName, artist, progressMs, durationMs);
    } else if (!noLyricsShown) {
      clearScreen();
      console.log(`\n  ${BOLD}${trackName}${RESET}  —  ${artist}`);
      console.log('\n  No synced lyrics found for this track.\n');
      noLyricsShown = true;
    }

    await sleep(1000);
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

main().catch(err => {
  console.error('\nFatal error:', err.message);
  process.exit(1);
});
