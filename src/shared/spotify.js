// ─── Spotify Web API ────────────────────────────────────────────────────────

async function getCurrentlyPlaying(accessToken) {
  const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 204 || res.status === 404) return null;
  if (res.status === 401) return 'EXPIRED';
  if (!res.ok) return null;
  return res.json();
}

/**
 * Smallest artwork that still covers the size it will be drawn at.
 * Spotify offers roughly 640/300/64px per album; a 30px chip has no use
 * for the 640, and the header would look soft with the 64 on a HiDPI
 * display, so the choice is made per call site.
 */
function pickImage(images, minWidth) {
  if (!Array.isArray(images) || images.length === 0) return null;
  const ascending = [...images].sort((a, b) => (a.width || 0) - (b.width || 0));
  const fit = ascending.find(img => (img.width || 0) >= minWidth);
  return (fit || ascending[ascending.length - 1]).url || null;
}

async function getJson(url, accessToken) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) return null;
  return res.json();
}

/**
 * Listening suggestions for the track being played: the next track on its
 * album, then the artist's best-known songs. Both are public catalogue
 * endpoints, so they need no scopes beyond the ones already granted.
 *
 * Entirely best-effort — a failure here must never disturb playback or
 * lyrics, so every step degrades to an empty list.
 */
async function getRelatedTracks(accessToken, { albumId, artistId, artistName, trackId, albumImage, limit = 4 }) {
  const related = [];
  const seenIds = new Set([trackId]);
  const seenTitles = new Set();

  const add = (track, meta, image) => {
    const key = track.name.toLowerCase();
    if (seenIds.has(track.id) || seenTitles.has(key)) return;
    seenIds.add(track.id);
    seenTitles.add(key);
    related.push({ title: track.name, meta, image: image || null });
  };

  // The next track on the album, when the song is on one and isn't last.
  if (albumId) {
    const album = await getJson(
      `https://api.spotify.com/v1/albums/${albumId}/tracks?limit=50`,
      accessToken
    ).catch(() => null);

    const items = album?.items ?? [];
    const position = items.findIndex(t => t.id === trackId);
    const next = position >= 0 ? items[position + 1] : null;
    if (next) add(next, 'Next on this album', albumImage);
  }

  // More by the same artist. Deliberately search rather than
  // /artists/{id}/top-tracks: that endpoint answers 403 for this app, as
  // Spotify restricts a set of catalogue endpoints to apps with extended
  // quota. Search is not restricted, so results are filtered back down to
  // the artist by id rather than trusting the query to do it.
  if (artistName && related.length < limit) {
    // limit stays at 10: this app's quota rejects anything higher with
    // "Invalid limit", which fails the whole request rather than clamping.
    const found = await getJson(
      `https://api.spotify.com/v1/search?q=${encodeURIComponent(artistName)}&type=track&limit=10`,
      accessToken
    ).catch(() => null);

    for (const t of found?.tracks?.items ?? []) {
      if (related.length >= limit) break;
      if (!t.artists?.some(a => a.id === artistId)) continue;
      add(t, t.album?.name || 'More from this artist', pickImage(t.album?.images, 64));
    }
  }

  return related.slice(0, limit);
}

module.exports = { getCurrentlyPlaying, getRelatedTracks, pickImage };
