const electron = require('electron');

const { nativeImage } = electron;

/* Derives a background palette from album artwork.
 *
 * Done in the main process on purpose. The obvious alternative is a
 * canvas in the renderer, but reading pixels back from a remote image
 * taints the canvas unless the host sends CORS headers, and that is not
 * something to depend on. nativeImage decodes the bytes here instead, so
 * no cross-origin question arises and no dependency is added.
 */

const SAMPLE_SIZE = 32;

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h, s, l };
}

function hslToHex(h, s, l) {
  const f = n => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const v = l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(255 * v).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * The wash sits behind white text, so brightness is capped rather than
 * taken from the artwork directly: a pale cover would otherwise produce
 * a background the lyrics cannot be read against. Saturation is lifted a
 * little so muted covers still tint the window instead of turning it grey.
 */
function toWashColour(h, s, l, targetL) {
  const saturation = Math.min(0.62, Math.max(0.28, s));
  return hslToHex(h, saturation, targetL);
}

async function extractPalette(url) {
  if (!url) return null;

  let image;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    image = nativeImage.createFromBuffer(Buffer.from(await res.arrayBuffer()));
  } catch {
    return null;
  }
  if (!image || image.isEmpty()) return null;

  const small = image.resize({ width: SAMPLE_SIZE, height: SAMPLE_SIZE, quality: 'good' });
  const bitmap = small.toBitmap(); // BGRA, 4 bytes per pixel
  if (!bitmap || bitmap.length < 4) return null;

  // Coarse histogram: 5 bits per channel is enough to group shades of the
  // same colour together without merging genuinely different ones.
  const buckets = new Map();
  for (let i = 0; i + 3 < bitmap.length; i += 4) {
    const b = bitmap[i];
    const g = bitmap[i + 1];
    const r = bitmap[i + 2];
    const a = bitmap[i + 3];
    if (a < 128) continue;

    const { h, s, l } = rgbToHsl(r, g, b);
    // Near-black, near-white and grey pixels make muddy backgrounds and
    // are usually sleeve borders or text rather than the cover's colour.
    if (l < 0.1 || l > 0.9 || s < 0.15) continue;

    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    const entry = buckets.get(key);
    if (entry) entry.count++;
    else buckets.set(key, { count: 1, h, s, l });
  }

  if (buckets.size === 0) return null;

  const ranked = [...buckets.values()].sort((a, b) => b.count - a.count);

  // Prefer hues that differ, so the three stops read as a gradient rather
  // than three shades of one colour.
  const chosen = [];
  for (const candidate of ranked) {
    if (chosen.length === 3) break;
    const tooClose = chosen.some(c => {
      const delta = Math.abs(c.h - candidate.h);
      return Math.min(delta, 1 - delta) < 0.06;
    });
    if (!tooClose) chosen.push(candidate);
  }
  while (chosen.length < 3 && ranked.length) chosen.push(ranked[chosen.length % ranked.length]);

  return {
    wash1: toWashColour(chosen[0].h, chosen[0].s, chosen[0].l, 0.3),
    wash2: toWashColour(chosen[1].h, chosen[1].s, chosen[1].l, 0.26),
    wash3: toWashColour(chosen[2].h, chosen[2].s, chosen[2].l, 0.28),
    base: toWashColour(chosen[0].h, Math.min(chosen[0].s, 0.4), chosen[0].l, 0.09),
  };
}

module.exports = { extractPalette };
