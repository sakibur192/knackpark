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
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', true);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.get('/healthz', (req, res) => res.json({ ok: true }));

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'", "'unsafe-inline'", 'https://connect.facebook.net', 'https://www.googletagmanager.com', 'https://analytics.tiktok.com'],
      'img-src': ["'self'", 'data:', 'https:'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
      'connect-src': ["'self'", 'https://www.facebook.com', 'https://www.google-analytics.com', 'https://analytics.tiktok.com', 'https://*.google-analytics.com'],
      'frame-src': ["'self'", 'https://www.youtube.com', 'https://www.google.com'],
      'form-action': ["'self'"],
      'upgrade-insecure-requests': null
    }
  },
  crossOriginEmbedderPolicy: false,
  hsts: { maxAge: 31536000, includeSubDomains: false }
}));
app.use(compression());
app.use('/public', express.static(path.join(__dirname, 'public'), { maxAge: '7d' }));
fs.mkdirSync(config.uploadsDir, { recursive: true });
app.use('/uploads', express.static(config.uploadsDir, { maxAge: '30d', dotfiles: 'deny', index: false }));

// Placeholder product images (SVG), used for sample products and empty images.
app.get('/ph/:seed.svg', (req, res) => {
  const text = String(req.query.t || req.params.seed).slice(0, 40).replace(/[<>&"']/g, '');
  const c1 = /^#?[0-9a-f]{6}$/i.test(req.query.c || '') ? '#' + req.query.c.replace('#', '') : '#6366f1';
  const c2 = /^#?[0-9a-f]{6}$/i.test(req.query.c2 || '') ? '#' + req.query.c2.replace('#', '') : '#a855f7';
  const words = text.split(' ');
  const lines = []; let cur = '';
  words.forEach((w) => { if ((cur + ' ' + w).trim().length > 16) { lines.push(cur.trim()); cur = w; } else cur += ' ' + w; });
  if (cur.trim()) lines.push(cur.trim());
  const tspans = lines.slice(0, 3).map((l, i) => `<tspan x="300" dy="${i === 0 ? 0 : 46}">${l}</tspan>`).join('');
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=604800').send(
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="600" height="600" fill="url(#g)"/><circle cx="480" cy="120" r="140" fill="#fff" opacity=".08"/><circle cx="110" cy="520" r="180" fill="#fff" opacity=".07"/><text x="300" y="${300 - (Math.min(lines.length, 3) - 1) * 23}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="700" fill="#fff">${tspans}</text></svg>`);
});

app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.json({ limit: '1mb' }));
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
  console.error('[error]', req.method, req.originalUrl, err.stack || err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).send(`File too large. Maximum is ${config.maxUploadMb} MB. <a href="javascript:history.back()">Go back</a>`);
  res.status(500).send('<h3 style="font-family:sans-serif">Something went wrong. Please try again.</h3>');
});

async function jobs() {
  try { await domains.recheckPending(); } catch (e) { console.error('[job domains]', e.message); }
  try {
    await db.q(`UPDATE tenants SET status='expired' WHERE status IN ('trial','active') AND expires_at IS NOT NULL AND expires_at < now()`);
  } catch (e) { console.error('[job expiry]', e.message); }
  try { await db.q(`DELETE FROM login_tokens WHERE expires_at < now()`); await db.q(`DELETE FROM otp_codes WHERE expires_at < now()`); } catch (_) {}
  try { await db.q(`DELETE FROM login_attempts WHERE created_at < now() - interval '30 days'`); } catch (_) {}
}

(async () => {
  try {
    await db.migrate();
    await platform.seed(config, bcrypt);
    app.listen(config.port, '0.0.0.0', () => console.log(`[knackpark] listening on :${config.port} (platform: ${config.platformDomain})`));
    setInterval(jobs, Math.max(1, config.domains.autoVerifyMinutes) * 60000);
    setTimeout(jobs, 10000);
  } catch (e) {
    console.error('[knackpark] failed to start:', e.message);
    console.error('Check databaseUrl in config.js');
    process.exit(1);
  }
})();
