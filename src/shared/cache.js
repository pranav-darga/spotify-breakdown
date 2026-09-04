const { readFileSync, writeFileSync, existsSync, mkdirSync } = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CACHE_DIR } = require('./config.js');

// Cache key is trackId + a hash of the actual fetched lyrics text, not
// trackId alone — lrclib.net is community-editable, so the synced lyrics
// for a given track can change over time. Hashing what was actually fetched
// guarantees we never serve AI content generated against different lyrics
// than what's currently displayed (at the cost of one harmless cache miss
// if lrclib content changes).
function hashLyrics(rawLrc) {
  return crypto.createHash('sha256').update(rawLrc).digest('hex').slice(0, 12);
}

function cacheFilePath(trackId, lyricsHash) {
  return path.join(CACHE_DIR, `${trackId}__${lyricsHash}.json`);
}

function loadCachedInsights(trackId, lyricsHash) {
  const file = cacheFilePath(trackId, lyricsHash);
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch { return null; }
}

function saveCachedInsights(trackId, lyricsHash, data) {
  if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true });
  const file = cacheFilePath(trackId, lyricsHash);
  writeFileSync(file, JSON.stringify({
    ...data,
    trackId,
    lyricsHash,
    cachedAt: new Date().toISOString(),
  }, null, 2));
}

module.exports = { hashLyrics, loadCachedInsights, saveCachedInsights };
