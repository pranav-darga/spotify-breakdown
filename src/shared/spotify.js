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

module.exports = { getCurrentlyPlaying };
