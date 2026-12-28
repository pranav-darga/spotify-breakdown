const { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync, rmSync } = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CACHE_DIR } = require('./config.js');

const MAX_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CACHE_SIZE_BYTES = 50 * 1024 * 1024;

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

// Called once at startup. Two independent passes:
//  1. Delete any entry whose cachedAt is older than MAX_CACHE_AGE_MS.
//  2. If what's left still exceeds MAX_CACHE_SIZE_BYTES, nuke the whole
//     directory rather than trying to pick winners/losers — the cache is
//     purely derived data, so wiping it just costs a few re-fetches.
function pruneCache() {
  if (!existsSync(CACHE_DIR)) return;

  const now = Date.now();
  let files;
  try { files = readdirSync(CACHE_DIR); }
  catch { return; }

  for (const name of files) {
    const file = path.join(CACHE_DIR, name);
    let entry;
    try { entry = JSON.parse(readFileSync(file, 'utf8')); }
    catch { continue; } // unreadable/corrupt — leave it for the size check

    const cachedAt = entry?.cachedAt ? Date.parse(entry.cachedAt) : NaN;
    if (!Number.isNaN(cachedAt) && now - cachedAt > MAX_CACHE_AGE_MS) {
      try { unlinkSync(file); } catch { /* already gone */ }
    }
  }

  let totalSize = 0;
  let remaining;
  try { remaining = readdirSync(CACHE_DIR); }
  catch { return; }

  for (const name of remaining) {
    try { totalSize += statSync(path.join(CACHE_DIR, name)).size; }
    catch { /* file vanished mid-scan */ }
  }

  if (totalSize > MAX_CACHE_SIZE_BYTES) {
    try { rmSync(CACHE_DIR, { recursive: true, force: true }); }
    catch { /* best-effort */ }
  }
}

module.exports = { hashLyrics, loadCachedInsights, saveCachedInsights, pruneCache };
