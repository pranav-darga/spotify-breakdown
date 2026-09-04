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
 * The wash sits behind white lyrics, so lightness is imposed rather than
 * taken from the artwork: a pale cover would otherwise leave the text
 * unreadable.
 *
 * Saturation is only capped, never floored. Flooring it meant a
 * greyscale sleeve was handed a colour it does not have — a black and
 * white cover should produce a near-neutral window, not a tinted one.
 */
function toWashColour(h, s, targetL) {
  return hslToHex(h, Math.min(0.55, s), targetL);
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
  //
  // Every pixel is kept, including greys. An earlier version dropped
  // anything under 0.15 saturation as "sleeve border or text", which on a
  // black and white cover discarded the entire image, produced no palette
  // at all, and left the window showing its colourful built-in default —
  // the most colourful possible result for the least colourful art.
  const buckets = new Map();
  let totalLightness = 0;
  let totalSaturation = 0;
  let sampled = 0;

  for (let i = 0; i + 3 < bitmap.length; i += 4) {
    const b = bitmap[i];
    const g = bitmap[i + 1];
    const r = bitmap[i + 2];
    const a = bitmap[i + 3];
    if (a < 128) continue;

    const { h, s, l } = rgbToHsl(r, g, b);
    // Only the absolute extremes go: pure black and pure white carry no
    // hue and would drag the average toward a colour the sleeve lacks.
    if (l < 0.04 || l > 0.96) continue;

    totalLightness += l;
    totalSaturation += s;
    sampled++;

    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    const entry = buckets.get(key);
    if (entry) entry.count++;
    else buckets.set(key, { count: 1, h, s, l });
  }

  if (sampled === 0 || buckets.size === 0) return null;

  const meanLightness = totalLightness / sampled;
  const meanSaturation = totalSaturation / sampled;

  // A dark sleeve should give a dark window. Deriving the target from the
  // cover's own lightness, rather than using one fixed value, is what
  // makes a black and white cover read as black rather than mid-grey.
  const depth = Math.min(0.30, Math.max(0.07, meanLightness * 0.55));

  const ranked = [...buckets.values()].sort((a, b) => b.count - a.count);

  // Hue separation only helps when there are hues to separate. On a
  // near-monochrome cover it would hunt for difference that is only
  // sensor noise, so the most common tones are taken as they come.
  const isMonochrome = meanSaturation < 0.12;
  const chosen = [];
  for (const candidate of ranked) {
    if (chosen.length === 3) break;
    if (isMonochrome) { chosen.push(candidate); continue; }
    const tooClose = chosen.some(c => {
      const delta = Math.abs(c.h - candidate.h);
      return Math.min(delta, 1 - delta) < 0.06;
    });
    if (!tooClose) chosen.push(candidate);
  }
  while (chosen.length < 3 && ranked.length) chosen.push(ranked[chosen.length % ranked.length]);

  return {
    wash1: toWashColour(chosen[0].h, chosen[0].s, depth),
    wash2: toWashColour(chosen[1].h, chosen[1].s, depth * 0.88),
    wash3: toWashColour(chosen[2].h, chosen[2].s, depth * 0.94),
    base: toWashColour(chosen[0].h, chosen[0].s * 0.7, depth * 0.35),
  };
}

module.exports = { extractPalette };
