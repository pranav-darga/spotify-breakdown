const crypto = require('crypto');
const { readFileSync, writeFileSync, existsSync } = require('fs');
const { CLIENT_ID, CLIENT_SECRET, REDIRECT_URI, SCOPES, TOKEN_FILE } = require('./config.js');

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
//
// authenticate() used to block on a readline prompt, which assumes an
// attached terminal. It now takes its I/O as injected callbacks so the
// Electron main process can drive it through the in-app auth overlay
// instead — same logic, no readline/process.stdin dependency.
//
//   openUrl(url)                  -> Promise<void>, opens the auth URL somewhere
//   promptForRedirectUrl(authUrl) -> Promise<string>, resolves with the
//                                     pasted redirect URL

function basicAuth() {
  return 'Basic ' + Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
}

async function authenticate({ openUrl, promptForRedirectUrl }) {
  const state = crypto.randomBytes(8).toString('hex');

  // Step 1 — send the user to Spotify's authorization page
  const authUrl = new URL('https://accounts.spotify.com/authorize');
  authUrl.searchParams.set('client_id', CLIENT_ID);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
  authUrl.searchParams.set('scope', SCOPES);
  authUrl.searchParams.set('state', state);

  await openUrl(authUrl.toString());

  // Step 2 — caller collects the redirect URL containing the auth code
  const pasted = await promptForRedirectUrl(authUrl.toString());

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

async function getAccessToken({ openUrl, promptForRedirectUrl }) {
  let tokens = loadTokens();
  if (!tokens) {
    tokens = await authenticate({ openUrl, promptForRedirectUrl });
  } else {
    const expiresAt = tokens.saved_at + (tokens.expires_in - 60) * 1000;
    if (Date.now() > expiresAt) {
      tokens = await refreshAccessToken(tokens.refresh_token);
      saveTokens(tokens);
    }
  }
  return tokens.access_token;
}

module.exports = {
  saveTokens,
  loadTokens,
  authenticate,
  exchangeCode,
  refreshAccessToken,
  getAccessToken,
};
