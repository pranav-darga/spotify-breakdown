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

// Returns lines as { index, ms, text }, sorted by timestamp. `index` is the
// stable line number the rest of the app (IPC payloads, LLM prompts, cached
// snippet ranges) addresses lines by.
function parseLrc(lrc) {
  const lines = [];
  for (const line of lrc.split('\n')) {
    const match = line.match(/^\[(\d+):(\d+\.\d+)\]\s*(.*)/);
    if (match) {
      const ms = (parseInt(match[1]) * 60 + parseFloat(match[2])) * 1000;
      lines.push({ ms, text: match[3] });
    }
  }
  return lines
    .sort((a, b) => a.ms - b.ms)
    .map((line, index) => ({ index, ...line }));
}

function getCurrentLineIndex(lines, progressMs) {
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].ms <= progressMs) idx = i;
    else break;
  }
  return idx;
}

module.exports = { fetchLyrics, parseLrc, getCurrentLineIndex };
