// Illustrated puzzle library — 1:1 AI-illustrated pairs (photo-realistic scenes mirrored
// from the Spot Hunt production DB + cartoon pairs from the generation pipeline).
// Free visitors get a fixed sample (library/free.json, images in library/img/).
// The full library is locked in the sds-pro Worker and handed out only with a Pro license key.

let manifest = null;
let byStyle = {};
let full = false;
let access = { key: null, api: '' };

const STYLE_LABELS = { photo: 'Photo', toon: 'Cartoon' };

// Call when Pro turns on/off; the next loadLibrary() fetches the matching library.
export function setLibraryAccess(key, api) {
  if ((key || null) === access.key) return;
  access = { key: key || null, api };
  manifest = null;
}

export function isFullLibrary() { return full; }

async function fetchManifest() {
  if (access.key) {
    try {
      const res = await fetch(`${access.api}/lib/manifest?k=${encodeURIComponent(access.key)}`);
      if (res.ok) {
        const k = encodeURIComponent(access.key);
        full = true;
        return (await res.json()).map(e => ({ ...e,
          aUrl: `${access.api}/img/${e.id}_a.webp?k=${k}`, bUrl: `${access.api}/img/${e.id}_b.webp?k=${k}` }));
      }
    } catch (e) { /* offline or server down — fall back to the free sample */ }
  }
  const res = await fetch('library/free.json');
  if (!res.ok) throw new Error('library sample missing');
  full = false;
  return (await res.json()).map(e => ({ ...e, aUrl: `library/img/${e.id}_a.webp`, bUrl: `library/img/${e.id}_b.webp` }));
}

export async function loadLibrary() {
  if (manifest) return manifest;
  manifest = await fetchManifest();
  byStyle = {};
  for (const e of manifest) {
    const s = e.style || 'photo';
    (byStyle[s] = byStyle[s] || []).push(e);
  }
  return manifest;
}

export function librarySize(style) { return (byStyle[style] || []).length; }

// num is 1-based within the style; omit for random.
export function getLibraryPuzzle(style, num) {
  const pool = byStyle[style] || [];
  if (!pool.length) throw new Error('no puzzles for style ' + style);
  const idx = (num >= 1 && num <= pool.length) ? num - 1 : Math.floor(Math.random() * pool.length);
  const e = pool[idx];
  return {
    photo: true, // library puzzle (raster pair) — as opposed to procedural SVG
    style,
    styleLabel: STYLE_LABELS[style] || 'Photo',
    num: idx + 1,
    id: e.id,
    count: e.count,
    regions: e.regions,
    aUrl: e.aUrl,
    bUrl: e.bUrl,
  };
}

export function sampleLibraryPuzzles(style, n) {
  const pool = byStyle[style] || [];
  const order = pool.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order.slice(0, Math.min(n, order.length)).map(i => getLibraryPuzzle(style, i + 1));
}

// Inline-SVG wrapper so the same .frame styling works for photos, with optional answer circles.
export function photoSvg(url, regions) {
  const circles = (regions || []).map(r => `
    <circle cx="${r.x}" cy="${r.y}" r="${r.radius}" fill="none" stroke="#e8262d"
      stroke-width="1.1" stroke-dasharray="2.4 1.5" opacity="0.95"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <image href="${url}" x="0" y="0" width="100" height="100"/>
    ${circles}
  </svg>`;
}
