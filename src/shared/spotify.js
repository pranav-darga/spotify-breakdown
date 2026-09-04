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
async function getRelatedTracks(accessToken, { albumId, artistId, trackId, limit = 4 }) {
  const related = [];

  if (albumId) {
    const album = await getJson(
      `https://api.spotify.com/v1/albums/${albumId}/tracks?limit=50`,
      accessToken
    ).catch(() => null);

    const items = album?.items ?? [];
    const position = items.findIndex(t => t.id === trackId);
    const next = position >= 0 ? items[position + 1] : null;
    if (next) {
      related.push({ title: next.name, meta: 'Next on this album' });
    }
  }

  if (artistId && related.length < limit) {
    // No explicit market: Spotify infers it from the user token, and the
    // old `from_token` value is deprecated and rejected outright.
    const top = await getJson(
      `https://api.spotify.com/v1/artists/${artistId}/top-tracks`,
      accessToken
    ).catch(() => null);

    for (const t of top?.tracks ?? []) {
      if (related.length >= limit) break;
      // Skip the song already playing, and anything already listed.
      if (t.id === trackId) continue;
      if (related.some(r => r.title === t.name)) continue;
      related.push({ title: t.name, meta: t.artists?.[0]?.name ?? 'Same artist' });
    }
  }

  return related.slice(0, limit);
}

module.exports = { getCurrentlyPlaying, getRelatedTracks };
