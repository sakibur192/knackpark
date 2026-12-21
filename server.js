const path = require('path');
const fs = require('fs');
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const compression = require('compression');
const bcrypt = require('bcryptjs');
const config = require('./config');
const db = require('./src/db');
const platform = require('./src/services/platform');
const domains = require('./src/services/domains');
const mw = require('./src/middleware');

const app = express();
app.locals.menuSvc = require('./src/services/menu');
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', true);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.get('/healthz', (req, res) => res.json({ ok: true }));

// ---------- Security headers with a per-request nonce (no inline scripts without it) ----------
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const ASSET_V = require('./package.json').version + '-' + Date.now().toString(36);
app.use((req, res, next) => { res.locals.nonce = crypto.randomBytes(16).toString('base64'); res.locals.assetV = ASSET_V; next(); });
const pd = config.platformDomain;
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'", (req, res) => `'nonce-${res.locals.nonce}'`, 'https://connect.facebook.net', 'https://www.googletagmanager.com', 'https://analytics.tiktok.com', 'https://www.google-analytics.com', 'https://s.pinimg.com', 'https://www.clarity.ms', 'https://*.clarity.ms', 'https://www.googleadservices.com', 'https://googleads.g.doubleclick.net'],
      'script-src-attr': ["'none'"],
      'img-src': ["'self'", 'data:', 'blob:', 'https:'],
      'media-src': ["'self'", 'blob:'],
      'style-src': ["'self'", "'unsafe-inline'"],
      'font-src': ["'self'", 'data:'],
      'connect-src': ["'self'", 'https://www.facebook.com', 'https://connect.facebook.net', 'https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com', 'https://analytics.tiktok.com', 'https://*.tiktok.com', 'https://ct.pinterest.com', 'https://*.clarity.ms', 'https://www.google.com', 'https://googleads.g.doubleclick.net', 'https://*.doubleclick.net'],
      'frame-src': ["'self'", 'https://www.googletagmanager.com', 'https://td.doubleclick.net', 'https://www.youtube.com', 'https://www.youtube-nocookie.com', 'https://www.google.com', 'https://www.facebook.com'],
      'frame-ancestors': ["'self'"],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'", `https://${pd}`, `https://*.${pd}`],
      'upgrade-insecure-requests': null
    }
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'same-site' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  hsts: { maxAge: 31536000, includeSubDomains: false }
}));
app.use((req, res, next) => { res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'); next(); });
app.use(compression({ level: 6, threshold: 512 }));
app.use('/public', express.static(path.join(__dirname, 'public'), { maxAge: '30d', immutable: false, etag: true }));
fs.mkdirSync(config.uploadsDir, { recursive: true });
// uploaded file names are unique, so they can be cached for a year
app.use('/uploads', express.static(config.uploadsDir, { maxAge: '365d', immutable: true, dotfiles: 'deny', index: false, fallthrough: true }));
// A file that is not on disk: never cache the miss (a phone would otherwise keep a broken picture for a year).
// A missing small size (-400/-800) falls back to the full photo; a missing photo shows a neutral placeholder.
const MISSING_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#f1f3f5"/><g fill="none" stroke="#c4c9cf" stroke-width="10" stroke-linejoin="round"><rect x="110" y="125" width="180" height="150" rx="16"/><path d="M125 255l50-55 40 40 25-25 45 40"/><circle cx="245" cy="170" r="15"/></g></svg>';
app.use('/uploads', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const m = req.path.match(/^\/(\d+|platform\/[a-z0-9-]+)\/([A-Za-z0-9._-]+?)-(400|800)\.webp$/);
  if (m && fs.existsSync(path.join(config.uploadsDir, m[1], m[2] + '.webp'))) return res.redirect(302, `/uploads/${m[1]}/${m[2]}.webp`);
  if (/\.(webp|jpe?g|png|gif|avif)$/i.test(req.path)) { res.set('X-KP-Missing', '1'); return res.status(200).type('image/svg+xml').send(MISSING_SVG); }
  res.status(404).type('text/plain').send('Not found');
});
// Theme photos from our own server (never straight from the Pexels CDN) + rewrite any left-over CDN link in HTML
const pximg = require('./src/services/pximg');
pximg.route(app);
app.use((req, res, next) => {
  const send = res.send;
  res.send = function (body) {
    if (typeof body === 'string' && !/json|javascript|xml/.test(String(this.get('Content-Type') || ''))) body = pximg.rewrite(body);
    return send.call(this, body);
  };
  next();
});
// Basic flood protection for everything that is not a static file
app.use(rateLimit({ windowMs: 60000, max: 600, standardHeaders: true, legacyHeaders: false, skip: (req) => req.path.startsWith('/ph/') || req.path.startsWith('/px/') || req.path === '/healthz',
  message: 'Too many requests. Please slow down.' }));

// Product illustrations (SVG) for sample products, categories and products without photos.
const art = require('./src/art');
const hex = (v, d) => (/^#?[0-9a-f]{6}$/i.test(v || '') ? '#' + String(v).replace('#', '') : d);
app.get(['/favicon.ico', '/s/:slug/favicon.ico'], (req, res) => res.set('Cache-Control', 'public, max-age=86400').status(204).end());
app.get('/ph/banner/:seed.svg', (req, res) => {
  const items = String(req.query.items || '').split(',').map((x) => x.replace(/[^a-z0-9 -]/gi, '').slice(0, 40)).filter(Boolean).slice(0, 3);
  const h = req.query.h === 'mid' ? 450 : req.query.h === 'strip' ? 350 : 600;
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=604800');
  res.send(art.banner({ w: 1600, h, c1: hex(req.query.c, '#6366f1'), c2: hex(req.query.c2, '#a855f7'), items, variant: Number(req.query.v) || 0 }));
});
app.get('/ph/:seed.svg', (req, res) => {
  const text = String(req.query.t || req.params.seed).slice(0, 60);
  const c1 = hex(req.query.c, '#6366f1'), c2 = hex(req.query.c2, '#a855f7');
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=604800');
  if (req.query.m === 'letter' || text.length <= 2) {
    const l = text.slice(0, 2).replace(/[<>&"']/g, '');
    return res.send(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="512" height="512" rx="110" fill="url(#g)"/><text x="256" y="335" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="250" font-weight="800" fill="#fff">${l}</text></svg>`);
  }
  res.send(art.svg({ text, c1, c2, icon: req.query.i, label: req.query.l ? text : null }));
});

app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '1mb' }));
// Parameter-pollution and tampering guard: fields that must be single values cannot be sent as arrays/objects,
// every value is a string with a sane length. Only known list fields may repeat.
const { sanitizeInput } = require('./src/util');
app.use((req, res, next) => { sanitizeInput(req.query, true); if (!req.is('multipart/form-data')) sanitizeInput(req.body, false); next(); });
// Honeypot: bots fill the hidden "website_url" field; real people never see it.
app.use((req, res, next) => (req.method === 'POST' && req.body && req.body.website_url ? res.status(400).send('Bad request') : next()));
// The admin uploads files with XMLHttpRequest so it can show a progress bar. The browser follows the
// redirect after the save by itself; answer that follow-up request with nothing, so the "Saved" message
// is not used up here and shows on the real page load that comes next.
app.use((req, res, next) => (req.method === 'GET' && req.get('X-KP-Upload') === '1' ? res.status(200).set('X-KP-Followed', '1').type('text').send('ok') : next()));
app.use(session({
  store: new PgSession({ pool: db.pool, tableName: 'session', createTableIfMissing: false, pruneSessionInterval: 3600 }),
  name: 'kp.sid',
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 7 * 86400000 }
}));
// Save the session BEFORE sending a redirect. Browsers follow a redirect as soon as
// the headers arrive, so without this the next page can load the old session
// (lost flash messages, lost "my order" access, empty cart).
app.use((req, res, next) => {
  const redirect = res.redirect.bind(res);
  res.redirect = (...args) => {
    if (req.session && typeof req.session.save === 'function') req.session.save(() => redirect(...args));
    else redirect(...args);
  };
  next();
});
app.use(mw.locals);
app.use(mw.csrfGlobal);

app.use(async (req, res, next) => {
  try {
    const s = await platform.settings();
    if (s.maintenance === '1' && !req.path.startsWith('/superadmin') && !req.path.startsWith('/public')) {
      return res.status(503).send('<h2 style="font-family:sans-serif;text-align:center;margin-top:20vh">We are upgrading. Back in a few minutes.</h2>');
    }
    next();
  } catch (e) { next(e); }
});

app.use(mw.resolveHost);

const platformRouter = require('./src/routes/platform');
const superRouter = require('./src/routes/super');
const tenantRouter = require('./src/routes/tenant');

app.use((req, res, next) => (req.isPlatform ? platformRouter(req, res, next) : next()));
app.use((req, res, next) => (req.isPlatform && req.path.startsWith('/superadmin') ? superRouter(req, res, next) : next()));
// Store by path on the platform domain: knackpark.com/s/<store>
const slugApp = express.Router({ mergeParams: true });
slugApp.use(mw.resolveSlug, tenantRouter);
app.use('/s/:slug', (req, res, next) => (req.isPlatform ? slugApp(req, res, next) : next()));
app.use((req, res, next) => (!req.isPlatform && req.tenant ? tenantRouter(req, res, next) : next()));

app.use((req, res) => res.status(404).render('platform/notfound', { host: req.hostname, platformDomain: config.platformDomain, platformName: config.platformName }));
app.use((err, req, res, next) => {
  if (err.status === 404 || err.statusCode === 404) return res.status(404).type('text').send('Not found');
  if (err.status === 403 || err.statusCode === 403) return res.status(403).type('text').send('Forbidden');
  if (err.type === 'entity.too.large') return res.status(413).send('Request too large.');
  if (err.type === 'entity.parse.failed') return res.status(400).send('Bad request.');
  console.error('[error]', req.method, req.originalUrl, err.stack || err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).send(`File too large. Maximum is ${config.maxUploadMb} MB. Go back and choose a smaller file.`);
  res.status(500).send('<h3 style="font-family:sans-serif">Something went wrong. Please try again.</h3>');
});

// Renewal reminders by SMS, N days before a plan or trial ends (set in Super admin → Website → Trial, payment & reminders)
async function reminders() {
  const s = await platform.settings();
  if (s.reminder_sms !== '1') return;
  const days = String(s.reminder_days || '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0);
  const { sendSms } = require('./src/services/integrations');
  for (const d of days) {
    const rows = (await db.q(`SELECT id, name, owner_phone, status, expires_at FROM tenants WHERE status IN ('trial','active') AND NOT is_demo
      AND expires_at > now() + ($1::int - 1) * interval '1 day' AND expires_at <= now() + $1::int * interval '1 day'
      AND (reminded_at IS NULL OR reminded_at < now() - interval '20 hours')`, [d])).rows;
    for (const t of rows) {
      await db.q('UPDATE tenants SET reminded_at=now() WHERE id=$1', [t.id]);
      if (t.owner_phone) sendSms(null, t.owner_phone, `${s.brand_name || config.platformName}: your ${t.status === 'trial' ? 'free trial' : 'plan'} for ${t.name} ends in ${d} day(s). Renew from your dashboard → Plan & billing to keep your store online.`).catch(() => {});
    }
  }
}

async function jobs() {
  try { await domains.recheckPending(); } catch (e) { console.error('[job domains]', e.message); }
  try {
    await db.q(`UPDATE tenants SET status='expired' WHERE status IN ('trial','active') AND expires_at IS NOT NULL AND expires_at < now()`);
  } catch (e) { console.error('[job expiry]', e.message); }
  try { await reminders(); } catch (e) { console.error('[job reminders]', e.message); }
  try {
    const keep = Math.max(30, parseInt((await platform.settings()).mk_retention_days || '400', 10) || 400);
    await db.q(`DELETE FROM pa_hits WHERE at < now() - ($1::int * interval '1 day')`, [keep]);
    await db.q(`DELETE FROM pa_event_log WHERE at < now() - interval '60 days'`);
  } catch (e) { console.error('[job marketing]', e.message); }
  try { await db.q(`DELETE FROM login_tokens WHERE expires_at < now()`); await db.q(`DELETE FROM otp_codes WHERE expires_at < now()`); } catch (_) {}
  try { await db.q(`DELETE FROM login_attempts WHERE created_at < now() - interval '30 days'`); } catch (_) {}
  try { await require('./src/services/analytics').prune(); } catch (_) {}
}

(async () => {
  try {
    await db.migrate();
    await platform.seed(config, bcrypt);
    setTimeout(() => pximg.warm(db), 20000).unref(); // theme photos of existing stores, in the background
    app.listen(config.port, '0.0.0.0', () => {
      console.log(`[knackpark] listening on :${config.port} (platform: ${config.platformDomain})`);
      if (config.demoStores !== false) require('./src/services/provision').ensureDemos().catch((e) => console.error('[demo]', e.message));
    });
    setInterval(jobs, Math.max(1, config.domains.autoVerifyMinutes) * 60000);
    setTimeout(jobs, 10000);
  } catch (e) {
    console.error('[knackpark] failed to start:', e.message);
    console.error('Check databaseUrl in config.js');
    process.exit(1);
  }
})();
