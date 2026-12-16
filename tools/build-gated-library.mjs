// Builds the locked picture library for the sds-pro Worker (Cloudflare KV "LIBRARY").
// The full 1:1 pairs are NOT published on GitHub Pages any more: only the free sample
// (library/free.json + its images) and the guide illustrations stay public.
//
// Output (tools/kv-out/, gitignored) — upload with wrangler kv bulk put:
//   img:<id>  full A+B pair, bytes A||B (metadata {la}) — served only with a Pro key or a pack code
//   pv:<id>   640px watermarked A+B preview — for the public answer checker
//   meta:manifest, meta:nums, pack:<sha256(code)>
// Also writes library/free.json (the free sample the site uses without a key).
//
// Run:  SHARP_DIR=<folder with node_modules/sharp> node tools/build-gated-library.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { PACKS, normCode } from './packs-config.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const sharp = createRequire(join(process.env.SHARP_DIR || import.meta.dirname, 'x.js'))('sharp');
const LIB = join(ROOT, 'library');
const OUT = join(import.meta.dirname, 'kv-out');
mkdirSync(OUT, { recursive: true });

const manifest = JSON.parse(readFileSync(join(LIB, 'manifest.json'), 'utf8'));
const nums = JSON.parse(readFileSync(join(LIB, 'pin-numbers.json'), 'utf8'));

// Free sample: 3 per style, never puzzles sold in a paid pack.
const FREE_PER_STYLE = 3;
const packNums = new Set(PACKS.flatMap(p => p.nums));
const free = [];
for (const style of ['photo', 'toon']) {
  free.push(...manifest.filter(e => (e.style || 'photo') === style && !packNums.has(nums[e.id])).slice(0, FREE_PER_STYLE));
}
writeFileSync(join(LIB, 'free.json'), JSON.stringify(free));
console.log('free sample:', free.map(e => nums[e.id]).join(', '));

const PV = 640;
const mark = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PV}" height="${PV}">
  <defs><pattern id="p" width="460" height="170" patternUnits="userSpaceOnUse" patternTransform="rotate(-30)">
    <text x="0" y="80" font-family="Arial, sans-serif" font-size="24" font-weight="700"
      fill="#ffffff" fill-opacity="0.38" stroke="#000000" stroke-opacity="0.22" stroke-width="1">spothuntstudio.com · preview</text>
  </pattern></defs>
  <rect width="100%" height="100%" fill="url(#p)"/>
</svg>`);
const preview = (file) => sharp(file).resize(PV, PV).composite([{ input: mark }]).webp({ quality: 62 }).toBuffer();

const imgItems = [], pvItems = [];
for (const e of manifest) {
  const a = readFileSync(join(LIB, 'img', `${e.id}_a.webp`));
  const b = readFileSync(join(LIB, 'img', `${e.id}_b.webp`));
  imgItems.push({ key: `img:${e.id}`, value: Buffer.concat([a, b]).toString('base64'), base64: true, metadata: { la: a.length } });
  const pa = await preview(join(LIB, 'img', `${e.id}_a.webp`));
  const pb = await preview(join(LIB, 'img', `${e.id}_b.webp`));
  pvItems.push({ key: `pv:${e.id}`, value: Buffer.concat([pa, pb]).toString('base64'), base64: true, metadata: { la: pa.length } });
}

const CHUNK = 100; // keep each bulk upload well under the 100 MB request limit
const writeChunks = (name, items) => {
  for (let i = 0; i < items.length; i += CHUNK) {
    writeFileSync(join(OUT, `${name}-${String(i / CHUNK).padStart(2, '0')}.json`), JSON.stringify(items.slice(i, i + CHUNK)));
  }
};
writeChunks('img', imgItems);
writeChunks('pv', pvItems);

const meta = [
  { key: 'meta:manifest', value: JSON.stringify(manifest.map(e => ({ ...e, n: nums[e.id] }))) },
  ...PACKS.map(p => ({
    key: 'pack:' + createHash('sha256').update(normCode(p.code)).digest('hex'),
    value: JSON.stringify(p.nums.map(n => manifest.find(e => nums[e.id] === n)?.id).filter(Boolean)),
  })),
];
writeFileSync(join(OUT, 'meta.json'), JSON.stringify(meta));
console.log(`img ${imgItems.length}, pv ${pvItems.length}, meta ${meta.length} → ${OUT}`);
