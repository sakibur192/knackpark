const crypto = require('crypto');
const config = require('../config');
const db = require('./db');
const platform = require('./services/platform');
const { THEME_MAP } = require('./themes');
const { money } = require('./util');

// ---------------- CSRF ----------------
function csrfToken(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  return req.session.csrf;
}
function csrfCheck(req, res, next) {
  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token');
  const ok = sent && req.session.csrf && sent.length === req.session.csrf.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(req.session.csrf));
  if (!ok) return res.status(403).send('Security check failed (CSRF). Go back, refresh the page and try again.');
  next();
}
function csrfGlobal(req, res, next) {
  res.locals.csrf = csrfToken(req);
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if ((req.get('content-type') || '').startsWith('multipart/form-data')) return next(); // checked after multer
  return csrfCheck(req, res, next);
}

// ---------------- Tenant context ----------------
const tenantCache = new Map(); // id -> { at, ctx }
function bust(tenantId) { tenantCache.delete(Number(tenantId)); }

async function buildContext(tenant) {
  const cached = tenantCache.get(tenant.id);
  if (cached && Date.now() - cached.at < 15000 && cached.ctx.tenant.status === tenant.status) return cached.ctx;
  const plan = tenant.plan_id ? (await db.q('SELECT * FROM plans WHERE id=$1', [tenant.plan_id])).rows[0] : null;
  const tdb = db.forTenant(tenant.id);
  const st = await tdb.one('SELECT data, theme FROM store_settings WHERE tenant_id=$1', [tenant.id]) || { data: {}, theme: {} };
  const base = THEME_MAP[tenant.theme_key] || THEME_MAP.saree;
  const o = st.theme || {};
  const theme = {
    key: base.key, name: base.name, layout: o.layout || base.layout, category: base.category,
    colors: { ...base.colors, ...(o.colors || {}) },
    fonts: { ...base.fonts, ...(o.fonts || {}) },
    radius: o.radius != null && o.radius !== '' ? Number(o.radius) : base.radius,
    hero: { ...base.hero, title: (st.data || {}).store_name || base.hero.title, title_bn: (st.data || {}).store_name_bn || (st.data || {}).store_name || base.hero.title_bn,
      ...Object.fromEntries(Object.entries(o.hero || {}).filter(([, v]) => v !== undefined && v !== null && v !== '')) },
    sections: { categories: true, flash: true, featured: true, newest: true, promo: true, trust: true, reviews: true, ...(o.sections || {}) },
    heroCustom: !!(o.hero && (o.hero.title || o.hero.title_bn)),
    logo: o.logo || null, favicon: o.favicon || null, custom_css: o.custom_css || ''
  };
  const domains = (await db.q(`SELECT domain FROM tenant_domains WHERE tenant_id=$1 AND status IN ('verified','active') ORDER BY is_primary DESC, id`, [tenant.id])).rows;
  const ctx = {
    tenant, plan, settings: st.data || {}, theme,
    quotas: platform.quotas(tenant, plan), features: platform.features(tenant, plan),
    primaryUrl: domains[0] ? 'https://' + domains[0].domain : `https://${tenant.slug}.${config.platformDomain}`
  };
  tenantCache.set(tenant.id, { at: Date.now(), ctx });
  return ctx;
}

async function attachTenant(req, res, tenant, base) {
  const ctx = await buildContext(tenant);
  req.tenant = tenant;
  req.ctx = ctx;
  req.tdb = db.forTenant(tenant.id);
  res.locals.base = base;
  res.locals.ctx = ctx;
  res.locals.store = ctx.settings;
  res.locals.theme = ctx.theme;
  res.locals.tenant = tenant;
  res.locals.feat = ctx.features;
  res.go = (p) => res.redirect(base + p);
}

function isPlatformHost(host) {
  const pd = config.platformDomain;
  const extra = (config.platformHosts || []).map((h) => String(h).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
  return host === pd || host === 'www.' + pd || host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host === '[::1]' ||
    extra.includes(host) ||
    /\.(sslip\.io|nip\.io|traefik\.me)$/.test(host); // Coolify's auto-generated test links
}

async function resolveHost(req, res, next) {
  try {
    const host = String(req.hostname || '').toLowerCase();
    const pd = config.platformDomain;
    if (isPlatformHost(host)) { req.isPlatform = true; return next(); }
    let tenant = null;
    if (host.endsWith('.' + pd)) {
      const slug = host.slice(0, -(pd.length + 1));
      if (slug === 'admin') { req.isPlatform = true; return next(); }
      if (!slug.includes('.')) tenant = (await db.q('SELECT * FROM tenants WHERE slug=$1', [slug])).rows[0];
    } else {
      const bare = host.replace(/^www\./, '');
      tenant = (await db.q(`SELECT t.* FROM tenant_domains d JOIN tenants t ON t.id=d.tenant_id
         WHERE d.domain IN ($1,$2) AND d.status IN ('verified','active') LIMIT 1`, [host, bare])).rows[0];
    }
    if (!tenant) {
      // Unknown host: still allow the super admin and /s/<store> paths, so any server link works.
      if (req.path.startsWith('/superadmin') || req.path.startsWith('/s/') || req.path.startsWith('/public') || req.path === '/healthz') { req.isPlatform = true; return next(); }
      return res.status(404).render('platform/notfound', { host, platformDomain: pd, platformName: config.platformName });
    }
    await attachTenant(req, res, tenant, '');
    next();
  } catch (e) { next(e); }
}

// /s/:slug path mode, so stores work even before wildcard DNS is set up
async function resolveSlug(req, res, next) {
  try {
    const tenant = (await db.q('SELECT * FROM tenants WHERE slug=$1', [String(req.params.slug).toLowerCase()])).rows[0];
    if (!tenant) return res.status(404).render('platform/notfound', { host: req.params.slug, platformDomain: config.platformDomain, platformName: config.platformName });
    await attachTenant(req, res, tenant, '/s/' + tenant.slug);
    next();
  } catch (e) { next(e); }
}

// ---------------- Auth guards ----------------
async function tenantAuth(req, res, next) {
  const u = req.session.tuser;
  if (!u || u.tenant_id !== req.tenant.id) return res.go('/admin/login');
  const row = await req.tdb.one('SELECT id,name,email,role,permissions,active FROM tenant_users WHERE id=$1 AND tenant_id=$2', [u.id, req.tenant.id]);
  if (!row || !row.active) { delete req.session.tuser; return res.go('/admin/login'); }
  req.user = row;
  req.user.impersonatedBy = u.impersonatedBy || null;
  res.locals.user = req.user;
  res.locals.can = (perm) => row.role === 'owner' || (row.permissions || []).includes('all') || (row.permissions || []).includes(perm);
  next();
}
function perm(p) {
  return (req, res, next) => (res.locals.can(p) ? next() : res.status(403).render('admin/denied', { title: 'No permission', perm: p }));
}
function feature(f) {
  return (req, res, next) => (req.ctx.features[f] ? next() : res.status(403).render('admin/denied', { title: 'Not in your plan', perm: null, feature: platform.FEATURES[f] }));
}

async function superAuth(req, res, next) {
  const s = req.session.sadmin;
  if (!s) return res.redirect('/superadmin/login');
  const row = (await db.q('SELECT id,name,email,role,active FROM super_admins WHERE id=$1', [s.id])).rows[0];
  if (!row || !row.active) { delete req.session.sadmin; return res.redirect('/superadmin/login'); }
  req.sadmin = row;
  res.locals.sadmin = row;
  next();
}
function superRole(...roles) {
  return (req, res, next) => (req.sadmin.role === 'owner' || roles.includes(req.sadmin.role) ? next() : res.status(403).send('Your super-admin role cannot open this page.'));
}

function locals(req, res, next) {
  res.locals.money = money;
  res.locals.config = { platformDomain: config.platformDomain, platformName: config.platformName };
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.path = req.path;
  res.locals.fmtDate = (d) => d ? new Date(d).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  res.locals.fmtDay = (d) => d ? new Date(d).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  req.flash = (type, msg) => { req.session.flash = { type, msg }; };
  next();
}

module.exports = { csrfGlobal, csrfCheck, resolveHost, resolveSlug, tenantAuth, perm, feature, superAuth, superRole, locals, bust, buildContext, attachTenant };
