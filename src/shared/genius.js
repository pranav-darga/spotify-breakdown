// ─── Lyrics fallback (genius.com) ─────────────────────────────────────────────
//
// lrclib.net only carries *synced* lyrics, and its coverage thins out fast
// outside well-known catalogue. Genius has far broader coverage but no
// timings at all, so this is strictly a fallback: when it is used the app
// shows the words without follow-along highlighting, and says so.
//
// Two things about this module are worth knowing before changing it:
//
//   1. Genius's public API deliberately does not serve lyrics — only
//      metadata — so the words are read out of the song page's HTML. That
//      makes this the most fragile part of the app: a markup change on
//      their side breaks it. Every step degrades to null rather than
//      throwing, so a break costs the fallback and nothing else.
//   2. Both endpoints 403 without a browser User-Agent. The search
//      endpoint below is the same unauthenticated one genius.com's own
//      search box uses, which is why no API token is needed.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const TIMEOUT_MS = 8000;

async function getWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      headers: { 'User-Agent': UA, Accept: '*/*' },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

// Spotify and Genius rarely spell a title the same way: Spotify carries
// "(feat. X)", "- Remastered 2011", "(Deluxe)" and similar that Genius
// does not. Comparing on letters and digits alone avoids losing a real
// match to punctuation or casing.
function normalise(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function cleanTitle(title) {
  return String(title || '')
    .replace(/\([^)]*\)/g, ' ')      // (feat. …), (Deluxe), (Live)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s-\s.*$/, ' ')        // - Remastered, - Radio Edit
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Is this hit actually the song we asked for? Genius's search is fuzzy
 * enough to return a cover, a remix, or an entirely different song by
 * another artist, and showing the wrong lyrics is worse than showing
 * none — so a hit has to match on both artist and title to be accepted.
 */
function isPlausibleMatch(hit, artist, title) {
  const hitArtist = normalise(hit.artist);
  const hitTitle = normalise(hit.title);
  const wantArtist = normalise(artist);
  const wantTitle = normalise(cleanTitle(title));
  if (!hitArtist || !hitTitle || !wantArtist || !wantTitle) return false;

  const artistOk =
    hitArtist === wantArtist ||
    hitArtist.includes(wantArtist) ||
    wantArtist.includes(hitArtist);
  const titleOk =
    hitTitle === wantTitle ||
    hitTitle.includes(wantTitle) ||
    wantTitle.includes(hitTitle);

  return artistOk && titleOk;
}

async function searchSong(artist, title) {
  const q = `${artist} ${cleanTitle(title)}`.trim();
  const res = await getWithTimeout(
    'https://genius.com/api/search/song?q=' + encodeURIComponent(q)
  );
  if (!res.ok) return null;

  const json = await res.json();
  const hits = (json.response?.sections || [])
    .flatMap(section => section.hits || [])
    .filter(hit => hit.type === 'song' && hit.result?.url)
    .map(hit => ({
      title: hit.result.title,
      artist: hit.result.primary_artist?.name,
      url: hit.result.url,
    }));

  return hits.find(hit => isPlausibleMatch(hit, artist, title)) || null;
}

/**
 * Drops every <div data-exclude-from-selection="true"> subtree.
 *
 * Genius puts the contributor count, the translations dropdown and the
 * song's prose description *inside* the lyrics container, and tags all of
 * it with this attribute — it is their own marker for "not the lyrics",
 * which makes it a far steadier boundary than pattern-matching the
 * header text. Nested <div>s mean depth has to be counted rather than
 * matched with a regex.
 */
function stripExcludedBlocks(html) {
  const opener = /<div[^>]*data-exclude-from-selection="true"[^>]*>/i;
  let out = html;

  // Bounded rather than while(true): a malformed page that never closes a
  // div would otherwise spin here forever.
  for (let guard = 0; guard < 200; guard++) {
    const match = out.match(opener);
    if (!match) break;

    const start = match.index;
    let end = start + match[0].length;
    let depth = 1;

    const tag = /<\/?div\b[^>]*>/gi;
    tag.lastIndex = end;
    let found;
    while (depth > 0 && (found = tag.exec(out))) {
      depth += found[0][1] === '/' ? -1 : 1;
      end = tag.lastIndex;
    }

    out = out.slice(0, start) + out.slice(end);
  }

  return out;
}

function decodeEntities(str) {
  return str
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&'); // last, so "&amp;lt;" doesn't become "<"
}

function extractLyrics(html) {
  const cleaned = stripExcludedBlocks(html);
  const containers = [
    ...cleaned.matchAll(
      /<div[^>]*data-lyrics-container="true"[^>]*>([\s\S]*?)<\/div>\s*(?=<div[^>]*data-lyrics-container|<div[^>]*class="[^"]*LyricsFooter|$)/g
    ),
  ];
  if (containers.length === 0) return [];

  const text = decodeEntities(
    containers
      .map(match => match[1])
      .join('\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  );

  return text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
}

/**
 * Unsynced lyrics for a track, or null if none could be confidently found.
 *
 * Returns the same `{ index, text }` line shape the synced path produces,
 * minus `ms` — the absence of a timestamp is what the rest of the app
 * keys off to know it cannot follow along. `raw` is the joined text, used
 * for the insights cache key.
 */
async function fetchGeniusLyrics(artist, title) {
  try {
    const hit = await searchSong(artist, title);
    if (!hit) return null;

    const res = await getWithTimeout(hit.url);
    if (!res.ok) return null;

    const texts = extractLyrics(await res.text());
    // A handful of lines usually means the page rendered but the markup
    // moved and only fragments came through — better to report nothing
    // than to show a broken half-song.
    if (texts.length < 4) return null;

    return {
      lines: texts.map((text, index) => ({ index, text })),
      raw: texts.join('\n'),
      url: hit.url,
      matched: `${hit.artist} — ${hit.title}`,
    };
  } catch {
    return null;
  }
}

module.exports = { fetchGeniusLyrics, extractLyrics, isPlausibleMatch, cleanTitle };
