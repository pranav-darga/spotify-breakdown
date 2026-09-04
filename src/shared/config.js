const path = require('path');

// .env is optional — Node's built-in loader silently no-ops if the file
// doesn't exist. Wrapped defensively in case an older bundled Node lacks it.
try {
  process.loadEnvFile();
} catch {
  // no .env file, or loadEnvFile unsupported — fall back to whatever is
  // already in process.env (e.g. set via shell export).
}

const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
const CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

const REDIRECT_URI = 'http://127.0.0.1:8888/callback';
const SCOPES = 'user-read-currently-playing user-read-playback-state';

const TOKEN_FILE = path.join(process.cwd(), '.tokens.json');
const CACHE_DIR = path.join(process.cwd(), '.cache');

module.exports = {
  CLIENT_ID,
  CLIENT_SECRET,
  ANTHROPIC_API_KEY,
  REDIRECT_URI,
  SCOPES,
  TOKEN_FILE,
  CACHE_DIR,
};
