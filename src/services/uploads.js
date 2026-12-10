// Image uploads: type check, quota check, auto-resize, WebP conversion, per-tenant folder.
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const config = require('../../config');
const db = require('../db');
const { token } = require('../util');

let sharp = null;
try { sharp = require('sharp'); } catch (_) { console.warn('[uploads] sharp not available, images stored as-is'); }

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadMb * 1048576, files: 10 },
  fileFilter: (req, file, cb) => cb(null, ALLOWED.includes(file.mimetype))
});

// Product form: images + videos, written to a temp folder (videos can be large).
const os = require('os');
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
const mediaUpload = multer({
  storage: multer.diskStorage({ destination: os.tmpdir(), filename: (req, f, cb) => cb(null, 'kp-' + Date.now() + '-' + token(6)) }),
  limits: { fileSize: (config.maxVideoMbHard || 200) * 1048576, files: 25 },
  fileFilter: (req, file, cb) => cb(null, file.fieldname === 'videos' ? VIDEO_TYPES.includes(file.mimetype) : ALLOWED.includes(file.mimetype))
});
function cleanupTmp(req) {
  const all = [].concat(req.file || [], ...(req.files ? (Array.isArray(req.files) ? [req.files] : Object.values(req.files)) : []));
  all.forEach((f) => { if (f && f.path) fs.unlink(f.path, () => {}); });
}
function videoMagicOk(buf) {
  if (!buf || buf.length < 12) return false;
  return buf.subarray(4, 8).toString() === 'ftyp' || buf.subarray(0, 4).toString('hex') === '1a45dfa3';
}

async function storageLeft(tenant, quotas, bytes) {
  const usedRow = await db.forTenant(tenant.id).one('SELECT COALESCE(sum(bytes),0)::bigint b FROM media_files WHERE tenant_id=$1', [tenant.id]);
  if (Number(usedRow.b) + bytes > quotas.storage_mb * 1048576) {
    throw new Error(`Storage limit reached (${quotas.storage_mb} MB). Delete old images/videos or upgrade your plan.`);
  }
}

async function saveVideo(tenant, quotas, file) {
  const size = file.size;
  const fd = fs.openSync(file.path, 'r'); const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
  if (!videoMagicOk(head)) throw new Error('Only MP4 or WebM videos are allowed.');
  if (size > quotas.video_max_mb * 1048576) throw new Error(`Video is too large. Your plan allows up to ${quotas.video_max_mb} MB per video.`);
  await storageLeft(tenant, quotas, size);
  const dir = path.join(config.uploadsDir, String(tenant.id));
  fs.mkdirSync(dir, { recursive: true });
  const ext = head.subarray(0, 4).toString('hex') === '1a45dfa3' ? '.webm' : '.mp4';
  const name = Date.now().toString(36) + '-' + token(6) + ext;
  fs.copyFileSync(file.path, path.join(dir, name));
  const url = `/uploads/${tenant.id}/${name}`;
  await db.forTenant(tenant.id).q('INSERT INTO media_files(tenant_id,path,bytes) VALUES ($1,$2,$3)', [tenant.id, url, size]);
  return url;
}

function magicOk(buf) {
  if (!buf || buf.length < 12) return false;
  const h = buf.subarray(0, 12).toString('hex');
  return h.startsWith('ffd8ff') || h.startsWith('89504e47') || h.startsWith('47494638') ||
    (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP');
}

// opts: { maxWidth, enhance }
async function saveImage(tenant, quotas, file, opts = {}) {
  if (file && !file.buffer && file.path) file.buffer = fs.readFileSync(file.path);
  if (!file || !magicOk(file.buffer)) throw new Error('Only JPG, PNG, WebP or GIF images are allowed.');
  let out = file.buffer, ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
  if (sharp && file.mimetype !== 'image/gif') {
    let img = sharp(file.buffer, { failOn: 'error' }).rotate().resize({ width: opts.maxWidth || 1200, withoutEnlargement: true });
    if (opts.enhance) img = img.normalise().modulate({ saturation: 1.08 }).sharpen();
    out = await img.webp({ quality: 82 }).toBuffer(); // re-encoding also strips any hidden payload/metadata
    ext = '.webp';
  }
  await storageLeft(tenant, quotas, out.length);
  const dir = path.join(config.uploadsDir, String(tenant.id));
  fs.mkdirSync(dir, { recursive: true });
  const name = Date.now().toString(36) + '-' + token(6) + ext;
  fs.writeFileSync(path.join(dir, name), out);
  const url = `/uploads/${tenant.id}/${name}`;
  await db.forTenant(tenant.id).q('INSERT INTO media_files(tenant_id,path,bytes) VALUES ($1,$2,$3)', [tenant.id, url, out.length]);
  return url;
}

async function deleteImage(tenantId, url) {
  if (!url || !url.startsWith(`/uploads/${tenantId}/`)) return;
  const file = path.join(config.uploadsDir, String(tenantId), path.basename(url));
  try { fs.unlinkSync(file); } catch (_) {}
  await db.forTenant(tenantId).q('DELETE FROM media_files WHERE tenant_id=$1 AND path=$2', [tenantId, url]);
}

module.exports = { upload, mediaUpload, saveImage, saveVideo, deleteImage, cleanupTmp };
