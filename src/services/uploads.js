// Media pipeline: type check, quota check, WebP in 3 sizes, video compression (ffmpeg),
// image editing (crop, rotate, flip, colors, background removal, square canvas).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const multer = require('multer');
const config = require('../../config');
const db = require('../db');
const { token } = require('../util');

let sharp = null;
try { sharp = require('sharp'); } catch (_) { console.warn('[uploads] sharp not available, images stored as-is'); }

// ffmpeg: bundled binary (ffmpeg-static) or the system one
let FFMPEG = null;
try { FFMPEG = require('ffmpeg-static'); if (FFMPEG && !fs.existsSync(FFMPEG)) FFMPEG = null; } catch (_) {}
if (!FFMPEG) FFMPEG = 'ffmpeg';

const SIZES = [400, 800]; // plus the main file (max 1600px)
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif'];
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska', 'video/3gpp'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadMb * 1048576, files: 10 },
  fileFilter: (req, file, cb) => cb(null, ALLOWED.includes(file.mimetype))
});
const mediaUpload = multer({
  storage: multer.diskStorage({ destination: os.tmpdir(), filename: (req, f, cb) => cb(null, 'kp-' + Date.now() + '-' + token(6)) }),
  limits: { fileSize: (config.maxVideoMbHard || 200) * 1048576, files: 25 },
  fileFilter: (req, file, cb) => cb(null, file.fieldname === 'videos' ? VIDEO_TYPES.includes(file.mimetype) : ALLOWED.includes(file.mimetype))
});
function cleanupTmp(req) {
  const all = [].concat(req.file || [], ...(req.files ? (Array.isArray(req.files) ? [req.files] : Object.values(req.files)) : []));
  all.forEach((f) => { if (f && f.path) fs.unlink(f.path, () => {}); });
}

function magicOk(buf) {
  if (!buf || buf.length < 12) return false;
  const h = buf.subarray(0, 12).toString('hex');
  const s4 = buf.subarray(4, 12).toString();
  return h.startsWith('ffd8ff') || h.startsWith('89504e47') || h.startsWith('47494638') ||
    (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') ||
    /^ftyp(avif|avis|heic|heix|mif1|msf1)/.test(s4);
}
function videoMagicOk(buf) {
  if (!buf || buf.length < 12) return false;
  return buf.subarray(4, 8).toString() === 'ftyp' || buf.subarray(0, 4).toString('hex') === '1a45dfa3';
}

async function usedBytes(tenantId) {
  const r = await db.forTenant(tenantId).one('SELECT COALESCE(sum(bytes),0)::bigint b FROM media_files WHERE tenant_id=$1', [tenantId]);
  return Number(r.b);
}
async function storageLeft(tenant, quotas, bytes) {
  if ((await usedBytes(tenant.id)) + bytes > quotas.storage_mb * 1048576) {
    throw new Error(`Storage limit reached (${quotas.storage_mb} MB). Delete old images/videos or upgrade your plan.`);
  }
}
function tenantDir(tenantId) {
  const dir = path.join(config.uploadsDir, String(tenantId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
async function record(tenantId, url, bytes, credit = null) {
  await db.forTenant(tenantId).q('INSERT INTO media_files(tenant_id,path,bytes,credit) VALUES ($1,$2,$3,$4)', [tenantId, url, bytes, credit]);
}

// Write a processed image buffer as WebP: main (max width) + 400/800 px versions.
async function writeWebpSet(tenant, quotas, input, maxWidth = 1600, quality = 80, credit = null) {
  const base = Date.now().toString(36) + '-' + token(6);
  const dir = tenantDir(tenant.id);
  const outputs = [];
  const main = await sharp(input, { failOn: 'none' }).rotate().resize({ width: maxWidth, withoutEnlargement: true }).webp({ quality, effort: 4, smartSubsample: true }).toBuffer();
  outputs.push({ name: base + '.webp', buf: main });
  const meta = await sharp(main).metadata();
  for (const w of SIZES) {
    if (meta.width > w) outputs.push({ name: `${base}-${w}.webp`, buf: await sharp(main).resize({ width: w }).webp({ quality: quality - 2, effort: 4 }).toBuffer() });
  }
  const total = outputs.reduce((a, o) => a + o.buf.length, 0);
  if (quotas) await storageLeft(tenant, quotas, total);
  for (const o of outputs) fs.writeFileSync(path.join(dir, o.name), o.buf);
  const url = `/uploads/${tenant.id}/${base}.webp`;
  await record(tenant.id, url, total, credit);
  return url;
}

// opts: { maxWidth, enhance }
async function saveImage(tenant, quotas, file, opts = {}) {
  if (file && !file.buffer && file.path) file.buffer = fs.readFileSync(file.path);
  if (!file || !magicOk(file.buffer)) throw new Error('Only JPG, PNG, WebP, GIF, AVIF or HEIC images are allowed.');
  if (!sharp || file.mimetype === 'image/gif') { // animated GIF kept as-is
    const dir = tenantDir(tenant.id);
    const name = Date.now().toString(36) + '-' + token(6) + '.gif';
    await storageLeft(tenant, quotas, file.buffer.length);
    fs.writeFileSync(path.join(dir, name), file.buffer);
    const url = `/uploads/${tenant.id}/${name}`;
    await record(tenant.id, url, file.buffer.length);
    return url;
  }
  const buf = await decodable(file.buffer);
  // auto-orient from EXIF (then EXIF is dropped) and shrink first: a 12 MP phone photo is handled in a fraction of the time
  let img = sharp(buf, { failOn: 'none', limitInputPixels: 120e6 }).rotate().resize({ width: opts.maxWidth || 1600, withoutEnlargement: true });
  if (opts.enhance) img = img.normalise({ lower: 1, upper: 99 }).modulate({ saturation: 1.08 }).sharpen({ sigma: 0.6 });
  let out;
  try { out = await img.png({ compressionLevel: 1 }).toBuffer(); } catch (e) { throw new Error('This photo could not be read. Please open it on your phone, take a screenshot or save it again as JPG, and upload that.'); }
  return writeWebpSet(tenant, quotas, out, opts.maxWidth || 1600);
}

// iPhone photos (HEIC/HEIF) cannot be read by the built-in image library: convert them to JPEG first.
// Slightly damaged phone / WhatsApp JPEGs are accepted (failOn: 'none') instead of being refused.
const isHeif = (b) => b && b.length > 12 && /^ftyp(heic|heix|hevc|hevx|heim|heis|mif1|msf1)/.test(b.slice(4, 12).toString('latin1'));
async function decodable(b) {
  if (!isHeif(b)) return b;
  try { await sharp(b).metadata(); await sharp(b).resize(8).toBuffer(); return b; } catch (_) {}
  try { return Buffer.from(await require('heic-convert')({ buffer: b, format: 'JPEG', quality: 0.92 })); }
  catch (e) { throw new Error('This iPhone photo (HEIC) could not be converted. On the iPhone: Settings → Camera → Formats → Most Compatible, or send the photo to yourself as JPG, then upload again.'); }
}

// Compress any phone video to a web-ready H.264 MP4 (max 1280px, fast start) + WebP poster.
function run(args, timeout = 300000) {
  return new Promise((resolve, reject) => execFile(FFMPEG, args, { timeout }, (err, so, se) => (err ? reject(new Error((se || err.message).toString().slice(-300))) : resolve())));
}
async function saveVideo(tenant, quotas, file) {
  const fd = fs.openSync(file.path, 'r'); const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
  if (!videoMagicOk(head)) throw new Error('Unsupported video. Use MP4, MOV or WebM.');
  if (file.size > quotas.video_max_mb * 1048576) throw new Error(`Video is too large. Your plan allows up to ${quotas.video_max_mb} MB per video.`);
  const dir = tenantDir(tenant.id);
  const base = Date.now().toString(36) + '-' + token(6);
  const out = path.join(dir, base + '.mp4');
  const posterJpg = path.join(os.tmpdir(), base + '.jpg');
  let compressed = true;
  try {
    await run(['-hide_banner', '-loglevel', 'error', '-i', file.path, '-vf', "scale='min(1280,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28',
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-y', out]);
    await run(['-hide_banner', '-loglevel', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-y', posterJpg]).catch(() => {});
  } catch (e) {
    console.warn('[video] ffmpeg failed, storing original:', e.message);
    compressed = false;
    fs.copyFileSync(file.path, out);
  }
  // keep whichever is smaller
  if (compressed && fs.statSync(out).size > file.size && head.subarray(4, 8).toString() === 'ftyp') fs.copyFileSync(file.path, out);
  let posterUrl = null, posterBytes = 0;
  if (sharp && fs.existsSync(posterJpg)) {
    const pb = await sharp(posterJpg).resize({ width: 960, withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
    fs.writeFileSync(path.join(dir, base + '-poster.webp'), pb);
    posterUrl = `/uploads/${tenant.id}/${base}-poster.webp`; posterBytes = pb.length;
    fs.unlink(posterJpg, () => {});
  }
  const size = fs.statSync(out).size + posterBytes;
  try { await storageLeft(tenant, quotas, size); } catch (e) { fs.unlinkSync(out); if (posterUrl) fs.unlinkSync(path.join(dir, base + '-poster.webp')); throw e; }
  const url = `/uploads/${tenant.id}/${base}.mp4`;
  await record(tenant.id, url, size);
  return { url, poster: posterUrl, originalBytes: file.size, bytes: size };
}

// Short product video made from product photos (slow zoom + crossfade). Used for the demo landing page.
async function slideshowVideo(tenant, imageUrls) {
  const dir = tenantDir(tenant.id), tmp = [];
  const list = imageUrls.slice(0, 3);
  for (const [i, u] of list.entries()) {
    const f = path.join(os.tmpdir(), `kp-ss-${tenant.id}-${Date.now()}-${i}.png`);
    await sharp(readUpload(tenant.id, u)).resize(1080, 1080, { fit: 'cover' }).png().toFile(f); tmp.push(f);
  }
  if (!tmp.length) throw new Error('no images');
  const base = Date.now().toString(36) + '-' + token(6), out = path.join(dir, base + '.mp4');
  const n = tmp.length, seg = 2.6, fade = 0.5;
  let fc = tmp.map((_, i) => `[${i}:v]zoompan=z='min(zoom+0.0011,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${Math.round(seg * 30)}:s=720x720:fps=30,setsar=1[v${i}]`).join(';');
  let last = 'v0';
  for (let i = 1; i < n; i++) { fc += `;[${last}][v${i}]xfade=transition=fade:duration=${fade}:offset=${(seg * i - fade * i).toFixed(2)}[x${i}]`; last = 'x' + i; }
  try {
    await run(['-hide_banner', '-loglevel', 'error', ...tmp.flatMap((f) => ['-i', f]), '-filter_complex', fc, '-map', `[${last}]`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', '-y', out], 120000);
  } finally { tmp.forEach((f) => { try { fs.unlinkSync(f); } catch (_) {} }); }
  const posterBuf = await sharp(readUpload(tenant.id, list[0])).resize(720, 720, { fit: 'cover' }).webp({ quality: 78 }).toBuffer();
  fs.writeFileSync(path.join(dir, base + '-poster.webp'), posterBuf);
  const bytes = fs.statSync(out).size + posterBuf.length;
  await record(tenant.id, `/uploads/${tenant.id}/${base}.mp4`, bytes);
  return { type: 'file', url: `/uploads/${tenant.id}/${base}.mp4`, poster: `/uploads/${tenant.id}/${base}-poster.webp` };
}

function variants(url) {
  const m = String(url).match(/^(\/uploads\/\d+\/[^/]+?)(\.webp)$/);
  if (!m) return [url];
  return [url, `${m[1]}-400.webp`, `${m[1]}-800.webp`];
}
// Every place a store can show one of its own files. A file is only deleted when none of these
// still points to it (a product photo can also sit in a website section, a banner photo in the
// menu, a blog cover in the editor library, etc.).
const REF_TABLES = ['products', 'product_variants', 'categories', 'banners', 'reviews', 'pages', 'posts', 'albums', 'store_settings'];
const baseOf = (u) => String(u).replace(/-(400|800)\.webp$/, '.webp');
async function usedUploads(tenantId) {
  const tdb = db.forTenant(tenantId), set = new Set();
  const re = new RegExp('/uploads/' + Number(tenantId) + '/[A-Za-z0-9._-]+', 'g');
  for (const t of REF_TABLES) {
    let rows;
    try { rows = (await tdb.q(`SELECT row_to_json(x)::text j FROM ${t} x WHERE tenant_id=$1`, [tenantId])).rows; } catch (e) { continue; } // table missing on an old database
    for (const r of rows) for (const u of (r.j.match(re) || [])) { set.add(baseOf(u)); if (/-poster\.webp$/.test(u)) set.add(u.replace(/-poster\.webp$/, '.mp4')); }
  }
  return set;
}
// returns true when the file was removed, false when it is still used somewhere (kept)
async function deleteImage(tenantId, url, used) {
  if (!url || !String(url).startsWith(`/uploads/${tenantId}/`)) return false;
  const inUse = used || await usedUploads(tenantId);
  if (inUse.has(baseOf(url))) return false;
  const files = variants(url);
  if (/\.mp4$/.test(url)) files.push(url.replace(/\.mp4$/, '-poster.webp'));
  for (const u of files) { try { fs.unlinkSync(path.join(config.uploadsDir, String(tenantId), path.basename(u))); } catch (_) {} }
  await db.forTenant(tenantId).q('DELETE FROM media_files WHERE tenant_id=$1 AND path=$2', [tenantId, url]);
  return true;
}
async function deleteImages(tenantId, urls) {
  const list = [].concat(urls || []).filter(Boolean); if (!list.length) return { deleted: 0, kept: 0 };
  const used = await usedUploads(tenantId); let deleted = 0;
  for (const u of list) if (await deleteImage(tenantId, u, used)) deleted++;
  return { deleted, kept: list.length - deleted };
}

// srcset for responsive images (only for our WebP sets)
function srcset(url) {
  const m = String(url || '').match(/^(\/uploads\/\d+\/[^/]+?)\.webp$/);
  if (!m) return '';
  const dir = path.join(config.uploadsDir, url.split('/')[2]);
  const parts = [];
  for (const w of SIZES) if (fs.existsSync(path.join(dir, path.basename(`${m[1]}-${w}.webp`)))) parts.push(`${m[1]}-${w}.webp ${w}w`);
  if (!parts.length) return '';
  parts.push(`${url} 1600w`);
  return parts.join(', ');
}
const srcCache = new Map();
function srcsetCached(url) {
  if (srcCache.has(url)) return srcCache.get(url);
  const v = srcset(url); if (srcCache.size > 5000) srcCache.clear(); srcCache.set(url, v); return v;
}

// ---------- background removal (plain / studio backgrounds) ----------
function colorDist(d, i, c) { const dr = d[i] - c[0], dg = d[i + 1] - c[1], db = d[i + 2] - c[2]; return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11); }
async function removeBackground(buf, tolerance = 28) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, N = w * h;
  // background colour = median of the border pixels
  const border = [];
  for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 200))) { border.push((x) * 4, ((h - 1) * w + x) * 4); }
  for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 200))) { border.push((y * w) * 4, (y * w + w - 1) * 4); }
  const med = [0, 1, 2].map((k) => { const v = border.map((i) => data[i + k]).sort((a, b) => a - b); return v[v.length >> 1]; });
  const tol = Math.max(5, Math.min(120, tolerance));
  const bg = new Uint8Array(N);
  const stack = new Int32Array(N); let sp = 0;
  const push = (p) => { if (!bg[p] && colorDist(data, p * 4, med) <= tol) { bg[p] = 1; stack[sp++] = p; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (sp) {
    const p = stack[--sp]; const x = p % w, y = (p / w) | 0;
    if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w);
  }
  // soft edge: pixels next to the background get partial transparency by colour distance
  for (let p = 0; p < N; p++) {
    if (bg[p]) { data[p * 4 + 3] = 0; continue; }
    const x = p % w, y = (p / w) | 0;
    const nearBg = (x > 0 && bg[p - 1]) || (x < w - 1 && bg[p + 1]) || (y > 0 && bg[p - w]) || (y < h - 1 && bg[p + w]);
    if (nearBg) { const d = colorDist(data, p * 4, med); data[p * 4 + 3] = Math.max(0, Math.min(255, Math.round((d - tol) / tol * 255 + 128))); }
  }
  return sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

// Apply editor operations to a source image and return a PNG buffer (keeps transparency).
async function editImage(srcBuf, op) {
  let img = sharp(srcBuf).rotate();
  const rot = [0, 90, 180, 270].includes(Number(op.rotate)) ? Number(op.rotate) : 0;
  if (rot) img = img.rotate(rot);
  if (op.flipH) img = img.flop();
  if (op.flipV) img = img.flip();
  let buf = await img.png().toBuffer();
  let meta = await sharp(buf).metadata();
  if (op.crop && op.crop.w > 0 && op.crop.h > 0) {
    const c = op.crop;
    const left = Math.max(0, Math.round(c.x * meta.width)), top = Math.max(0, Math.round(c.y * meta.height));
    const width = Math.min(meta.width - left, Math.round(c.w * meta.width)), height = Math.min(meta.height - top, Math.round(c.h * meta.height));
    if (width > 10 && height > 10) buf = await sharp(buf).extract({ left, top, width, height }).png().toBuffer();
  }
  const b = Number(op.brightness || 1), s = Number(op.saturation || 1), ct = Number(op.contrast || 1);
  if (b !== 1 || s !== 1) buf = await sharp(buf).modulate({ brightness: Math.max(0.3, Math.min(2, b)), saturation: Math.max(0, Math.min(2.5, s)) }).png().toBuffer();
  if (ct !== 1) { const a = Math.max(0.3, Math.min(2.5, ct)); buf = await sharp(buf).linear(a, -(128 * a) + 128).png().toBuffer(); }
  if (op.sharpen) buf = await sharp(buf).sharpen({ sigma: 0.8 }).png().toBuffer();
  if (op.removeBg) buf = await removeBackground(buf, Number(op.tolerance || 28));
  meta = await sharp(buf).metadata();
  if (op.square) {
    const side = Math.max(meta.width, meta.height);
    const pad = Math.round(side * (Number(op.padding || 0) / 100));
    const S = side + pad * 2;
    buf = await sharp(buf).resize({ width: S - pad * 2, height: S - pad * 2, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  }
  if (op.bg && /^#[0-9a-f]{6}$/i.test(op.bg)) {
    const n = parseInt(op.bg.slice(1), 16);
    buf = await sharp(buf).flatten({ background: { r: n >> 16, g: (n >> 8) & 255, b: n & 255 } }).png().toBuffer();
  }
  const width = Math.min(2400, Math.max(200, Number(op.width) || 1600));
  return sharp(buf).resize({ width, withoutEnlargement: true }).png().toBuffer();
}

// Platform-level pictures (payment screenshots, platform logo, QR codes, payment method logos).
// Always re-encoded, so a file can never carry a script.
async function savePlatformImage(file, dir, { maxWidth = 1400, format = 'webp', square = 0 } = {}) {
  if (!file || !file.buffer || !magicOk(file.buffer)) throw Object.assign(new Error('Please upload a JPG, PNG or WebP picture.'), { user: true });
  const safeDir = String(dir).replace(/[^a-z0-9-]/gi, '');
  const folder = path.join(config.uploadsDir, 'platform', safeDir);
  fs.mkdirSync(folder, { recursive: true });
  const name = token(10) + '.' + (format === 'png' ? 'png' : 'webp');
  if (!sharp) { fs.writeFileSync(path.join(folder, name), file.buffer); return `/uploads/platform/${safeDir}/${name}`; }
  let img = sharp(await decodable(file.buffer), { failOn: 'none' }).rotate();
  img = square ? img.resize(square, square, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }) : img.resize({ width: maxWidth, withoutEnlargement: true });
  await (format === 'png' ? img.png() : img.webp({ quality: 85 })).toFile(path.join(folder, name));
  return `/uploads/platform/${safeDir}/${name}`;
}
function deletePlatformImage(url) {
  const m = String(url || '').match(/^\/uploads\/platform\/([a-z0-9-]+)\/([a-z0-9]+\.(webp|png))$/i);
  if (m) fs.unlink(path.join(config.uploadsDir, 'platform', m[1], m[2]), () => {});
}
function readUpload(tenantId, url) {
  if (!String(url).startsWith(`/uploads/${tenantId}/`)) throw new Error('Not your image');
  return fs.readFileSync(path.join(config.uploadsDir, String(tenantId), path.basename(url)));
}

module.exports = { savePlatformImage, deletePlatformImage, slideshowVideo, upload, mediaUpload, saveImage, saveVideo, deleteImage, deleteImages, usedUploads, cleanupTmp, writeWebpSet, editImage, removeBackground, readUpload, srcset: srcsetCached, variants, FFMPEG };
