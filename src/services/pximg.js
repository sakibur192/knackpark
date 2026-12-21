// Theme photos (the Pexels catalog the 98 themes use) are served from OUR server at /px/<id>/<w>.webp.
// Loading them straight from images.pexels.com made pictures fail on some phones / networks (data
// savers, operators that block or slow that CDN, desktop vs mobile mode asking for another size).
// First request downloads the photo once, converts it to WebP and keeps it in uploads/_px (the
// persistent volume); every later request is a plain file from disk with a 1-year cache.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const config = require('../../config');

const DIR = path.join(config.uploadsDir, '_px');
const WIDTHS = [200, 300, 400, 500, 600, 800, 900, 1000, 1200, 1400, 1600, 1920];
const snap = (w) => { w = Number(w) || 1200; for (const x of WIDTHS) if (x >= w) return x; return WIDTHS[WIDTHS.length - 1]; };
const IMG_BASE = process.env.KP_PEXELS_IMG || null; // test hook only
const remote = (id, w) => (IMG_BASE ? `${IMG_BASE}/img/${Number(id)}.jpg` : `https://images.pexels.com/photos/${Number(id)}/pexels-photo-${Number(id)}.jpeg?auto=compress&cs=tinysrgb&w=${w}`);
const local = (id, w) => `/px/${Number(id)}/${snap(w)}.webp`;

// only ids the themes / presets actually use are downloaded (anything else is redirected)
let allowed = null;
function isAllowed(id) {
  if (!allowed) {
    allowed = new Set();
    // every photo id written in the theme / preset / block data files and the platform pages
    const walk = (d, re) => { let out = []; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) out = out.concat(walk(f, re)); else if (re.test(e.name)) out.push(f); } } catch (_) {} return out; };
    const files = walk(path.join(__dirname, '..'), /\.(js|json)$/).concat(walk(path.join(__dirname, '../../views/platform'), /\.ejs$/));
    for (const f of files) { try { (fs.readFileSync(f, 'utf8').match(/\b\d{4,10}\b/g) || []).forEach((n) => allowed.add(n)); } catch (_) {} }
  }
  return allowed.has(String(id));
}
function allow(id) { if (allowed) allowed.add(String(id)); else { isAllowed(0); allowed.add(String(id)); } }

const busy = new Map();
async function make(id, w) {
  const file = path.join(DIR, `${id}-${w}.webp`);
  if (fs.existsSync(file)) return file;
  const k = id + '-' + w;
  if (busy.has(k)) return busy.get(k);
  const job = (async () => {
    fs.mkdirSync(DIR, { recursive: true });
    const u = new URL(remote(id, 1920));
    if (!IMG_BASE && u.hostname !== 'images.pexels.com') throw new Error('host');
    const res = await fetch(u, { signal: AbortSignal.timeout(20000), redirect: 'follow' });
    if (!IMG_BASE && new URL(res.url).hostname !== 'images.pexels.com') throw new Error('redirected');
    if (!res.ok || !/^image\//.test(res.headers.get('content-type') || '')) throw new Error('download ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 15 * 1048576) throw new Error('too large');
    const put = async (ww) => {
      const f = path.join(DIR, `${id}-${ww}.webp`); if (fs.existsSync(f)) return;
      const out = await sharp(buf, { limitInputPixels: 60e6 }).rotate().resize({ width: ww, withoutEnlargement: true }).webp({ quality: 80, effort: 4 }).toBuffer();
      const tmp = f + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, out); fs.renameSync(tmp, f); // never serve a half-written file
    };
    await put(w);
    // one download → every size, so phones / tablets / desktop never wait for another download
    setImmediate(() => { (async () => { for (const ww of WIDTHS) if (ww !== w) await put(ww); })().catch(() => {}); });
    return file;
  })();
  busy.set(k, job);
  try { return await job; } finally { busy.delete(k); }
}

function route(app) {
  app.get('/px/:id/:w.webp', async (req, res) => {
    const id = Number(req.params.id), w = snap(req.params.w);
    if (!Number.isInteger(id) || id <= 0 || String(id) !== req.params.id) return res.status(404).end();
    if (String(w) !== req.params.w) return res.redirect(301, local(id, w));
    const file = path.join(DIR, `${id}-${w}.webp`);
    try {
      if (!fs.existsSync(file)) { if (!isAllowed(id)) throw new Error('not a theme photo'); await make(id, w); }
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      res.type('image/webp').sendFile(file);
    } catch (e) {
      // could not fetch now: hand the browser the original link (no long cache, we try again next time)
      if (process.env.KP_PX_DEBUG) console.error('[px]', id, w, e.message);
      res.set('Cache-Control', 'no-store'); res.redirect(302, remote(id, w));
    }
  });
}

// Rewrite any Pexels CDN link left in HTML (stored section values, templates) to our own server.
const RE = /https:\/\/images\.pexels\.com\/photos\/(\d+)\/pexels-photo-\1\.jpe?g(?:\?[^"'\s)<>]*)?/g;
function rewrite(html) {
  if (typeof html !== 'string' || html.indexOf('images.pexels.com/photos/') < 0) return html;
  return html.replace(RE, (m, id) => { const w = (m.match(/[?&;]w=(\d+)/) || [])[1]; return local(id, w || 1200); });
}

// After a deploy: prepare the photos the existing stores' sections use (slowly, 2 at a time), so the
// first customers never wait. Runs once per boot, only for photos not on disk yet.
async function warm(db) {
  try {
    const ids = new Set();
    const rows = (await db.sq(`SELECT theme::text t FROM store_settings`)).rows;
    for (const r of rows) for (const m of (r.t.match(/pexels:(\d{3,10})|images\.pexels\.com\/photos\/(\d{3,10})/g) || [])) ids.add(m.replace(/\D+/g, ''));
    const todo = [...ids].filter((id) => /^\d+$/.test(id) && !fs.existsSync(path.join(DIR, `${id}-800.webp`)));
    let i = 0;
    const worker = async () => { while (i < todo.length) { const id = todo[i++]; allow(id); try { await make(Number(id), 800); } catch (_) {} await new Promise((r) => setTimeout(r, 150)); } };
    await Promise.all([worker(), worker()]);
    if (todo.length) console.log(`[px] prepared ${todo.length} theme photos`);
  } catch (e) { console.error('[px] warm', e.message); }
}

module.exports = { warm, route, rewrite, local, remote, snap, allow, make, DIR };
