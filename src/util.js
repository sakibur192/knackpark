const crypto = require('crypto');
const config = require('../config');
const db = require('./db');

const KEY = crypto.createHash('sha256').update(String(config.encryptionKey)).digest();

function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj || {}), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function decrypt(str) {
  if (!str) return {};
  try {
    const b = Buffer.from(str, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch (e) { return {}; }
}

const token = (n = 24) => crypto.randomBytes(n).toString('hex');

function slugify(s) {
  return String(s || '').toLowerCase().trim()
    .replace(/[^a-z0-9ঀ-৿]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
}

// Bangladeshi mobile number: normalise to 01XXXXXXXXX
function normPhone(p) {
  let s = String(p || '').replace(/[^\d]/g, '');
  if (s.startsWith('880')) s = s.slice(2);
  if (s.length === 10 && s.startsWith('1')) s = '0' + s;
  return s;
}
const validPhone = (p) => /^01[3-9]\d{8}$/.test(normPhone(p));
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || ''));

const money = (n) => '৳' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const int = (v, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };

async function audit(req, { tenantId = null, actorType, actorId = null, actorName = null, action, detail = '' }) {
  try {
    await db.q(`INSERT INTO audit_logs(tenant_id, actor_type, actor_id, actor_name, action, detail, ip)
                VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [tenantId, actorType, actorId, actorName, action, String(detail).slice(0, 1000), req ? req.ip : null]);
  } catch (e) { console.error('[audit]', e.message); }
}

// Brute-force protection: max N failures per identifier+ip in a window
async function tooManyFailures(scope, identifier, ip, max = 5, minutes = 15) {
  const r = await db.q(`SELECT count(*)::int AS c FROM login_attempts
     WHERE scope=$1 AND (identifier=$2 OR ip=$3) AND success=false AND created_at > now() - ($4 || ' minutes')::interval`,
  [scope, identifier, ip, String(minutes)]);
  return r.rows[0].c >= max;
}
const logAttempt = (scope, identifier, ip, success) =>
  db.q('INSERT INTO login_attempts(scope, identifier, ip, success) VALUES ($1,$2,$3,$4)', [scope, identifier, ip, success]).catch(() => {});

function sanitizeHtml(s) {
  // Tenants can format descriptions, but never inject scripts.
  return String(s || '')
    .replace(/<\s*(script|style|iframe|object|embed|link|meta|form|input|button)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|style|iframe|object|embed|link|meta|form|input|button)[^>]*\/?>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1="#"');
}

function paginate(req, perPage = 25) {
  const page = Math.max(1, int(req.query.page, 1));
  return { page, limit: perPage, offset: (page - 1) * perPage };
}

module.exports = { encrypt, decrypt, token, slugify, normPhone, validPhone, validEmail, money, num, int, audit, tooManyFailures, logAttempt, sanitizeHtml, paginate };
