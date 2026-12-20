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
  if (req.is && req.is('multipart/form-data')) require('./util').sanitizeInput(req.body, false);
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
const busters = [];
function bust(tenantId) { tenantCache.delete(Number(tenantId)); busters.forEach((f) => f(Number(tenantId))); }
bust.on = (f) => busters.push(f);
const LANDING_DESIGNS = { classic: 'Classic — picture beside the offer', bold: 'Bold offer — big headline, order form on the first screen', story: 'Story — full-screen photo, then picture-by-picture benefits', minimal: 'Minimal — one clean column, form right under the price', video: 'Video first — your product video on top' };
const OPT_DEFAULTS = { landing: 'classic', hero_mode: 'auto', header: 'left', sticky: true, search: true, menu_pos: 'below', ann_bg: '', ann_fg: '', ratio: 'square', cols: 4, quick_add: true, cat_rows: true, cat_row_count: 4, slider_speed: 5,
  order: ['hero', 'categories', 'flash', 'featured', 'steps', 'middle', 'catrows', 'promo', 'newest', 'gallery', 'reviews', 'trust'] };
// Home sections a new store starts with: shops show products, service businesses show packages, "how to book" and a gallery
const SECTION_DEFAULTS = {
  shop: { categories: true, flash: true, featured: true, middle: true, catrows: true, newest: true, promo: true, trust: true, reviews: true, steps: false, gallery: false },
  service: { categories: true, flash: false, featured: true, middle: true, catrows: false, newest: false, promo: false, trust: true, reviews: true, steps: true, gallery: true }
};

async function buildContext(tenant) {
  const cached = tenantCache.get(tenant.id);
  if (cached && Date.now() - cached.at < 15000 && cached.ctx.tenant.status === tenant.status) return cached.ctx;
  const plan = tenant.plan_id ? (await db.q('SELECT * FROM plans WHERE id=$1', [tenant.plan_id])).rows[0] : null;
  const tdb = db.forTenant(tenant.id);
  const st = await tdb.one('SELECT data, theme FROM store_settings WHERE tenant_id=$1', [tenant.id]) || { data: {}, theme: {} };
  const base = THEME_MAP[tenant.theme_key] || THEME_MAP.saree;
  const o = st.theme || {};
  const theme = {
    key: base.key, name: base.name, layout: o.layout || base.layout, category: base.category, kind: base.kind || 'shop', mode: base.mode, booking: base.booking || {},
    colors: { ...base.colors, ...(o.colors || {}) },
    fonts: { ...base.fonts, ...(o.fonts || {}) },
    radius: o.radius != null && o.radius !== '' ? Number(o.radius) : base.radius,
    hero: { ...base.hero, title: (st.data || {}).store_name || base.hero.title, title_bn: (st.data || {}).store_name_bn || (st.data || {}).store_name || base.hero.title_bn,
      ...Object.fromEntries(Object.entries(o.hero || {}).filter(([, v]) => v !== undefined && v !== null && v !== '')) },
    sections: { ...SECTION_DEFAULTS[(st.data || {}).biz_type === 'service' || (!(st.data || {}).biz_type && base.kind === 'service') ? 'service' : 'shop'], ...(o.sections || {}) },
    heroCustom: !!(o.hero && (o.hero.title || o.hero.title_bn)),
    opts: (() => { const x = { ...OPT_DEFAULTS, ...(o.opts || {}) }; const known = OPT_DEFAULTS.order; x.order = [...(x.order || []).filter((k) => known.includes(k)), ...known.filter((k) => !(x.order || []).includes(k))]; return x; })(),
    logo: o.logo || null, favicon: o.favicon || null, custom_css: o.custom_css || '',
    blocks: Array.isArray(o.blocks) ? o.blocks : null, draft: o.draft || null, nav: Array.isArray(o.nav) ? o.nav : null, menu: o.menu && Array.isArray(o.menu.items) ? o.menu : null,
    legacySections: o.sections || null, heroCustom: !!(o.hero && (o.hero.title || o.hero.title_bn))
  };
  const stockCredit = !!(await db.forTenant(tenant.id).q(`SELECT 1 FROM media_files m WHERE m.tenant_id=$1 AND m.credit IS NOT NULL AND (EXISTS (SELECT 1 FROM products p WHERE p.tenant_id=$1 AND p.images ? m.path) OR EXISTS (SELECT 1 FROM banners b WHERE b.tenant_id=$1 AND b.image=m.path) OR EXISTS (SELECT 1 FROM categories c WHERE c.tenant_id=$1 AND c.image=m.path)) LIMIT 1`, [tenant.id])).rowCount;
  const domains = (await db.q(`SELECT domain FROM tenant_domains WHERE tenant_id=$1 AND status IN ('verified','active') ORDER BY is_primary DESC, id`, [tenant.id])).rows;
  const ctx = {
    tenant, plan, settings: st.data || {}, theme, stockCredit, biz: require('./services/booking').biz(st.data || {}, theme),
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
  res.locals.biz = ctx.biz;
  res.locals.stockCredit = ctx.stockCredit;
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
  // log out after 8 hours without activity
  if (u.last && Date.now() - u.last > 8 * 3600000) { delete req.session.tuser; return res.go('/admin/login?expired=1'); }
  u.last = Date.now();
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
  if (s.last && Date.now() - s.last > 2 * 3600000) { delete req.session.sadmin; return res.redirect('/superadmin/login'); }
  s.last = Date.now();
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
  res.locals.pctChange = require('./util').pctChange;
  res.locals.config = { platformDomain: config.platformDomain, platformName: config.platformName };
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.path = req.path;
  res.locals.maxUploadMb = config.maxUploadMb || 8;
  res.locals.js = (v) => JSON.stringify(v === undefined ? null : v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  res.locals.stars = (n) => { const r = Math.round(Number(n) || 0); let h = '<span class="stars" aria-label="' + r + ' of 5">'; for (let i = 1; i <= 5; i++) h += '<i class="ico i-star-fill' + (i <= r ? '' : ' off') + '"></i>'; return h + '</span>'; };
  res.locals.ico = (n, cls = '') => '<i class="ico i-' + String(n).replace(/[^a-z0-9-]/g, '') + (cls ? ' ' + cls : '') + '"></i>';
  res.locals.fmtDate = (d) => d ? new Date(d).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  res.locals.fmtDay = (d) => d ? new Date(d).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  req.flash = (type, msg) => { req.session.flash = { type, msg }; };
  next();
}

module.exports = { LANDING_DESIGNS, OPT_DEFAULTS, SECTION_DEFAULTS, csrfGlobal, csrfCheck, resolveHost, resolveSlug, tenantAuth, perm, feature, superAuth, superRole, locals, bust, buildContext, attachTenant };
