// Real stock photos for demo content, from Pexels (free for commercial use, no attribution required
// by the license; the Pexels API asks apps to show a link to Pexels, which stores do while sample photos are used).
// Runs on your server: paste a free API key in Super admin -> Platform settings -> Stock photos.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const config = require('../../config');
const db = require('../db');
const { decrypt } = require('../util');

const API = process.env.KP_PEXELS_API || 'https://api.pexels.com'; // test hooks only (no .env is needed in production)
const IMG_BASE = process.env.KP_PEXELS_IMG || null;
const IMG_HOSTS = process.env.KP_PEXELS_API || IMG_BASE ? null : ['images.pexels.com'];
const STOCK_DIR = path.join(config.uploadsDir, '_stock');

async function apiKey() {
  const r = (await db.q(`SELECT value FROM platform_settings WHERE key='pexels_key'`)).rows[0];
  if (!r || !r.value) return null;
  const v = decrypt(r.value);
  return (v && v.k) || null;
}

const STOP = /\b(premium|original|bd|bangladesh|combo|pack|set|pcs|new|best|sample|imported|authentic|deluxe|ultra|pro|max|mini|\d+\s?(ml|g|kg|gm|pcs|w|mah|gb|inch))\b/gi;
function cleanQuery(q) {
  return String(q || '').replace(/[–—()\[\],/+&|]/g, ' ').replace(STOP, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).toLowerCase();
}

async function search(query, { orientation = 'square', perPage = 8 } = {}) {
  const q = cleanQuery(query);
  if (!q) return [];
  const ck = `${orientation}|${q}`;
  const cached = (await db.q('SELECT results FROM stock_searches WHERE query=$1 AND created_at > now() - interval \'30 days\'', [ck])).rows[0];
  if (cached) return cached.results;
  const key = await apiKey();
  if (!key) return [];
  const url = `${API}/v1/search?query=${encodeURIComponent(q)}&per_page=${perPage}&orientation=${orientation}`;
  const res = await fetch(url, { headers: { Authorization: key }, signal: AbortSignal.timeout(12000) });
  if (res.status === 401 || res.status === 403) throw new Error('Pexels rejected the API key');
  if (!res.ok) throw new Error('Pexels search failed (' + res.status + ')');
  const j = await res.json();
  const out = (j.photos || []).map((p) => ({
    id: p.id, src: (p.src && (orientation === 'landscape' ? p.src.large2x || p.src.original : p.src.large || p.src.medium)) || '',
    by: String(p.photographer || '').slice(0, 80), by_url: String(p.photographer_url || '').slice(0, 200), page: String(p.url || '').slice(0, 200), alt: String(p.alt || '').slice(0, 160)
  })).filter((p) => p.src);
  await db.q(`INSERT INTO stock_searches(query, results) VALUES ($1,$2) ON CONFLICT (query) DO UPDATE SET results=EXCLUDED.results, created_at=now()`, [ck, JSON.stringify(out)]);
  return out;
}

// Download once into a shared cache (uploads/_stock), re-encoded so nothing but pixels is kept.
async function fetchPhoto(p, width) {
  fs.mkdirSync(STOCK_DIR, { recursive: true });
  const file = path.join(STOCK_DIR, `${Number(p.id) || 0}-${width}.png`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const u = new URL(p.src);
  if (u.protocol !== 'https:' && IMG_HOSTS) throw new Error('bad photo url');
  if (IMG_HOSTS && !IMG_HOSTS.includes(u.hostname)) throw new Error('photo host not allowed');
  const res = await fetch(u, { signal: AbortSignal.timeout(20000), redirect: 'follow' });
  if (IMG_HOSTS && !IMG_HOSTS.includes(new URL(res.url).hostname)) throw new Error('photo redirected to another host');
  if (!res.ok) throw new Error('photo download failed (' + res.status + ')');
  if (!/^image\//.test(res.headers.get('content-type') || '')) throw new Error('not an image');
  const len = Number(res.headers.get('content-length') || 0);
  if (len > 12 * 1048576) throw new Error('photo too large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 12 * 1048576) throw new Error('photo too large');
  const png = await sharp(buf, { limitInputPixels: 60e6 }).rotate().resize({ width, withoutEnlargement: true }).png({ compressionLevel: 3 }).toBuffer();
  fs.writeFileSync(file, png);
  return png;
}

// Square product shot: center-crop to 1:1
async function productPhoto(p) { const b = await fetchPhoto(p, 1400); return sharp(b).resize(1200, 1200, { fit: 'cover', position: 'attention' }).png().toBuffer(); }
async function bannerPhoto(p, h = 600) { const b = await fetchPhoto(p, 2000); return sharp(b).resize(1600, h, { fit: 'cover', position: 'attention' }).png().toBuffer(); }
const credit = (p) => JSON.stringify({ src: 'Pexels', by: p.by || '', by_url: p.by_url || '', page: p.page });
// A photo from a theme's own catalog (the same Pexels photos ecom.baybex.com shows). No API key needed.
const catalog = (id) => {
  const n = Number(id);
  return { id: n, src: IMG_BASE ? `${IMG_BASE}/img/${n}.jpg` : require('../themes').remotePhotoUrl(n, 1600), page: `https://www.pexels.com/photo/${n}/`, by: '', by_url: '' };
};

// Check that every catalog photo of the 56 themes can be downloaded from this server (8 at a time)
async function checkCatalog() {
  const { THEMES } = require('../themes');
  const uses = new Map();
  for (const t of THEMES) {
    t.sample.products.forEach((p) => { if (p[3]) uses.set(p[3], (uses.get(p[3]) || []).concat(`${t.name}: ${p[0]}`)); });
    [...t.sample.hero, ...t.sample.middle, ...t.sample.catPhotos].forEach((id) => { if (id && !uses.has(id)) uses.set(id, [`${t.name}: slider/category`]); });
  }
  const ids = [...uses.keys()], broken = [];
  let i = 0;
  const worker = async () => {
    while (i < ids.length) {
      const id = ids[i++];
      const ph = catalog(id);
      try {
        const res = await fetch(ph.src.replace(/w=\d+/, 'w=40'), { signal: AbortSignal.timeout(15000) });
        if (!res.ok || !/^image\//.test(res.headers.get('content-type') || '')) throw new Error(String(res.status));
        await res.arrayBuffer();
      } catch (e) { broken.push({ id, where: uses.get(id), err: e.message }); }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return { total: ids.length, broken };
}

module.exports = { checkCatalog, catalog, apiKey, search, fetchPhoto, productPhoto, bannerPhoto, credit, cleanQuery };
