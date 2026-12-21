// Tenant admin dashboard: <store>/admin
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const config = require('../../config');
const db = require('../db');
const mw = require('../middleware');
const platform = require('../services/platform');
const provision = require('../services/provision');
const domains = require('../services/domains');
const { savePlatformImage, deletePlatformImage, upload, mediaUpload, saveImage, saveVideo, deleteImage, deleteImages, usedUploads, cleanupTmp, writeWebpSet, editImage, readUpload } = require('../services/uploads');
const sharpLib = (() => { try { return require('sharp'); } catch (_) { return null; } })();
const { sendSms } = require('../services/integrations');
const couriersSvc = require('../services/couriers');
const { trackingUrl } = couriersSvc;
const { THEMES, THEME_MAP, CATEGORIES, FONTS } = require('../themes');
const U = require('../util');

const r = express.Router();
const loginLimiter = rateLimit({ windowMs: 15 * 60000, max: 20, standardHeaders: true, legacyHeaders: false });
// Upload errors (too big, wrong field, too many files) become a friendly message instead of an error page
const up = (spec) => [(req, res, next) => spec(req, res, (err) => {
  if (!err) return next();
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'That file is too big.' : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Too many files, or a file was sent in the wrong field.' : (err.message || 'Upload failed.');
  if (req.files) cleanupTmp(req);
  req.flash('err', msg);
  return res.go(String(req.originalUrl || '').replace(/^.*?\/admin/, '/admin').split('?')[0].replace(/\/(new|import)$/, '').replace(/\/(\d+)\/[a-z-]+$/, '/$1') || '/admin');
}), mw.csrfCheck];
const T = (req) => req.tenant.id;
const log = (req, action, detail) => U.audit(req, { tenantId: T(req), actorType: 'tenant', actorId: req.user && req.user.id, actorName: req.user && (req.user.name + (req.user.impersonatedBy ? ' (via super admin)' : '')), action, detail });
const ORDER_STATUSES = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'];

// ---------------- auth ----------------
r.get('/login', (req, res) => {
  if (req.session.tuser && req.session.tuser.tenant_id === T(req)) return res.go('/admin');
  res.render('admin/login', { title: 'Admin login', error: null, expired: !!req.query.expired, demoFill: !!req.query.demo });
});
r.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const id = T(req) + ':' + email;
    if (await U.tooManyFailures('store', id, req.ip)) return res.status(429).render('admin/login', { title: 'Admin login', error: 'Too many failed attempts. Try again in 15 minutes.' });
    const u = await req.tdb.one('SELECT * FROM tenant_users WHERE tenant_id=$1 AND lower(email)=$2 AND active', [T(req), email]);
    const ok = u && await bcrypt.compare(String(req.body.password || ''), u.password_hash);
    await U.logAttempt('store', id, req.ip, !!ok);
    if (!ok) return res.status(401).render('admin/login', { title: 'Admin login', error: 'Wrong email or password.' });
    if (u.totp_secret) return start2fa(req, res, next, u.id);
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.tuser = { id: u.id, tenant_id: T(req), last: Date.now() };
      req.tdb.q('UPDATE tenant_users SET last_login=now() WHERE id=$1 AND tenant_id=$2', [u.id, T(req)]);
      U.audit(req, { tenantId: T(req), actorType: 'tenant', actorId: u.id, actorName: u.name, action: 'login' });
      res.go('/admin');
    });
  } catch (e) { next(e); }
});
r.get('/sso', async (req, res, next) => {
  try {
    const t = (await db.q('DELETE FROM login_tokens WHERE token=$1 AND expires_at > now() RETURNING *', [String(req.query.token || '')])).rows[0];
    if (!t || t.tenant_id !== T(req)) return res.go('/admin/login');
    if (!t.impersonated_by) {
      const u2 = await req.tdb.one('SELECT totp_secret FROM tenant_users WHERE tenant_id=$1 AND id=$2', [T(req), t.user_id]);
      if (u2 && u2.totp_secret) return start2fa(req, res, next, t.user_id);
    }
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.tuser = { id: t.user_id, tenant_id: t.tenant_id, impersonatedBy: t.impersonated_by };
      U.audit(req, { tenantId: T(req), actorType: t.impersonated_by ? 'super' : 'tenant', actorId: t.impersonated_by || t.user_id, action: t.impersonated_by ? 'super.login_as' : 'login.sso' });
      const nx = String(req.query.next || '');
      res.go(/^\/admin(\/[a-z0-9/-]*)?(\?[a-z0-9=&_-]*)?$/i.test(nx) ? nx : '/admin' + (req.query.welcome ? '?welcome=1' : ''));
    });
  } catch (e) { next(e); }
});
r.post('/logout', (req, res) => { delete req.session.tuser; res.go('/admin/login'); });

// two-factor step
function start2fa(req, res, next, uid) {
  req.session.regenerate((err) => {
    if (err) return next(err);
    req.session.pending2fa = { uid, tid: T(req), at: Date.now(), tries: 0 };
    res.go('/admin/2fa');
  });
}
r.get('/2fa', (req, res) => (req.session.pending2fa ? res.render('admin/twofa', { title: 'Two-factor login', error: null }) : res.go('/admin/login')));
r.post('/2fa', loginLimiter, async (req, res, next) => {
  try {
    const p = req.session.pending2fa;
    if (!p || p.tid !== T(req) || Date.now() - p.at > 5 * 60000 || p.tries >= 5) { delete req.session.pending2fa; return res.go('/admin/login'); }
    const u = await req.tdb.one('SELECT id, name, totp_secret FROM tenant_users WHERE tenant_id=$1 AND id=$2 AND active', [T(req), p.uid]);
    if (!u || !U.totp.verify(req.body.code, u.totp_secret)) { p.tries++; return res.status(401).render('admin/twofa', { title: 'Two-factor login', error: 'Wrong code. Use the 6-digit code from your authenticator app.' }); }
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.tuser = { id: u.id, tenant_id: T(req), last: Date.now() };
      U.audit(req, { tenantId: T(req), actorType: 'tenant', actorId: u.id, actorName: u.name, action: 'login.2fa' });
      res.go('/admin');
    });
  } catch (e) { next(e); }
});

function ownerOnlyFn(req, res, next) { return req.user.role === 'owner' ? next() : res.status(403).render('admin/denied', { title: 'Owner only', perm: 'owner' }); }
// ---------------- everything below needs login ----------------
r.use(mw.tenantAuth);
// Demo stores: everything can be looked at, nothing can be changed
r.use((req, res, next) => {
  if (!req.tenant.is_demo || req.method !== 'POST' || /^\/(login|logout|2fa)$/.test(req.path) || req.user.impersonatedBy) return next();
  req.flash('err', 'This is a demo dashboard: saving is switched off. Create your own free store to try everything.');
  const back = String(req.get('referer') || '');
  let to = '/admin';
  try { const u = new URL(back); if (u.host === req.get('host')) to = u.pathname.replace(/^.*?\/admin/, '/admin') + u.search; } catch (_) {}
  res.go(to);
});
r.get('/export', (req, res, next) => (req.tenant.is_demo && !req.user.impersonatedBy ? res.status(403).send('Not available in the demo.') : next()));
// any change in the dashboard refreshes the storefront caches right away
r.use((req, res, next) => { if (req.method === 'POST' && req.tenant) res.on('finish', () => mw.bust(req.tenant.id)); next(); });
r.use(async (req, res, next) => {
  try {
    res.locals.nav = req.path;
    res.locals.announcements = (await db.q('SELECT * FROM announcements WHERE active ORDER BY id DESC LIMIT 3')).rows;
    res.locals.storeUrl = req.ctx.primaryUrl;
    res.locals.langMode = req.ctx.settings.lang_mode || (req.ctx.settings.lang === 'bn' ? 'bn' : 'en');
    res.locals.BN = res.locals.langMode === 'both';
    res.locals.localStoreUrl = res.locals.base || '/';
    res.locals.daysLeft = req.tenant.expires_at ? Math.ceil((new Date(req.tenant.expires_at) - Date.now()) / 86400000) : null;
    const pc = await req.tdb.one(`SELECT count(*) FILTER (WHERE kind<>'booking')::int o, count(*) FILTER (WHERE kind='booking')::int b FROM orders WHERE tenant_id=$1 AND status='pending'`, [T(req)]);
    res.locals.pendingOrders = pc.o; res.locals.pendingBookings = pc.b;
    res.locals.newMessages = (await req.tdb.one(`SELECT count(*)::int n FROM contact_messages WHERE tenant_id=$1 AND status='new'`, [T(req)])).n;
    res.locals.biz = req.ctx.biz;
    res.locals.bimgA = (u) => require('../services/pagebuilder').bimg(u, 400);
    next();
  } catch (e) { next(e); }
});

// ---------------- dashboard ----------------
const GOOD = "status NOT IN ('cancelled','returned')";
async function periodStats(req, R) {
  const tid = T(req);
  const one = async (from, to) => {
    const p = [tid]; const w = U.rangeSql('created_at', { from, to }, p);
    return req.tdb.one(`SELECT count(*)::int orders, count(*) FILTER (WHERE ${GOOD})::int good, COALESCE(sum(total) FILTER (WHERE ${GOOD}),0)::float sales,
        COALESCE(sum(total - delivery_charge - cost_total) FILTER (WHERE ${GOOD}),0)::float profit, COALESCE(avg(total) FILTER (WHERE ${GOOD}),0)::float aov,
        count(*) FILTER (WHERE status='delivered')::int delivered, count(*) FILTER (WHERE status IN ('returned','cancelled'))::int bad, count(*) FILTER (WHERE status='pending')::int pending,
        count(DISTINCT phone)::int customers FROM orders WHERE tenant_id=$1 AND ${w}`, p);
  };
  const [cur, prev] = await Promise.all([one(R.from, R.to), one(R.prev[0], R.prev[1])]);
  const exp = req.ctx.features.expenses ? (await req.tdb.one(`SELECT COALESCE(sum(amount),0)::float v FROM expenses WHERE tenant_id=$1 AND day BETWEEN $2::date AND $3::date`, [tid, R.from, R.to])).v : 0;
  const vis = await req.tdb.one('SELECT COALESCE(sum(visitors),0)::int v FROM analytics_daily WHERE tenant_id=$1 AND day BETWEEN $2 AND $3', [tid, R.from, R.to]);
  return { cur, prev, expenses: exp, visitors: vis.v };
}
r.get('/', async (req, res, next) => {
  try {
    const tid = T(req);
    const R = U.dateRange(req, 'today');
    const rp = [tid]; const rw = U.rangeSql('o.created_at', R, rp);
    const [st, series, byStatus, bySource, recent, low, best, abandoned, usage, pendingNow] = await Promise.all([
      periodStats(req, R),
      U.series(req.tdb, { table: 'orders', where: 'tenant_id=$1', params: [tid], values: { sales: `sum(total) FILTER (WHERE ${GOOD})`, n: 'count(*)' }, r: R }),
      req.tdb.q(`SELECT status, count(*)::int n FROM orders o WHERE tenant_id=$1 AND ${rw} GROUP BY status`, rp),
      req.tdb.q(`SELECT COALESCE(source,'website') s, count(*)::int n, COALESCE(sum(total),0)::float total FROM orders o WHERE tenant_id=$1 AND ${rw} GROUP BY 1 ORDER BY 2 DESC`, rp),
      req.tdb.q('SELECT * FROM orders WHERE tenant_id=$1 ORDER BY id DESC LIMIT 8', [tid]),
      req.tdb.q(`SELECT id,name,stock,low_stock_at FROM products WHERE tenant_id=$1 AND track_stock AND stock <= low_stock_at AND status='active' ORDER BY stock LIMIT 8`, [tid]),
      req.tdb.q(`SELECT i.name, sum(i.qty)::int qty, sum(i.qty*i.price)::float amount FROM order_items i JOIN orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND o.${GOOD} AND ${rw} GROUP BY i.name ORDER BY qty DESC LIMIT 6`, rp),
      req.tdb.one(`SELECT count(*)::int n, COALESCE(sum(total),0)::float v FROM abandoned_carts o WHERE tenant_id=$1 AND NOT recovered AND ${rw.replace(/o\.created_at/g, 'o.updated_at')}`, rp),
      platform.usage(req.tenant),
      req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND status='pending'`, [tid])
    ]);
    res.render('admin/dashboard', { title: 'Dashboard', R, st, series, byStatus: Object.fromEntries(byStatus.rows.map((x) => [x.status, x.n])), bySource: bySource.rows, recent: recent.rows, low: low.rows, best: best.rows,
      abandoned, usage, pendingNow: pendingNow.n, welcome: !!req.query.welcome, query: req.query });
  } catch (e) { next(e); }
});

// ---------------- products ----------------
r.get('/products', mw.perm('products'), async (req, res, next) => {
  try {
    const tid = T(req); const { page, limit, offset } = U.paginate(req, 30);
    const params = [tid]; const where = ['p.tenant_id=$1'];
    if (req.query.q) { params.push('%' + req.query.q + '%'); where.push(`(p.name ILIKE $${params.length} OR p.sku ILIKE $${params.length})`); }
    if (req.query.cat) { params.push(U.int(req.query.cat)); where.push(`p.category_id=$${params.length}`); }
    if (req.query.status) { params.push(req.query.status); where.push(`p.status=$${params.length}`); }
    if (req.query.stock === 'low') where.push('p.track_stock AND p.stock <= p.low_stock_at');
    const total = (await req.tdb.one(`SELECT count(*)::int n FROM products p WHERE ${where.join(' AND ')}`, params)).n;
    params.push(limit, offset);
    const rows = (await req.tdb.q(`SELECT p.*, c.name AS cat FROM products p LEFT JOIN categories c ON c.id=p.category_id AND c.tenant_id=p.tenant_id
      WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    const cats = (await req.tdb.q('SELECT id,name FROM categories WHERE tenant_id=$1 ORDER BY name', [tid])).rows;
    const samples = (await req.tdb.one('SELECT count(*)::int n FROM products WHERE tenant_id=$1 AND is_sample', [tid])).n;
    res.render('admin/products', { title: 'Products', rows, cats, total, page, pages: Math.ceil(total / limit), query: req.query, samples });
  } catch (e) { next(e); }
});

async function productForm(req, res, p, error) {
  const tid = T(req);
  const cats = (await req.tdb.q('SELECT id,name FROM categories WHERE tenant_id=$1 ORDER BY name', [tid])).rows;
  const variants = p && p.id ? (await req.tdb.q('SELECT * FROM product_variants WHERE tenant_id=$1 AND product_id=$2 ORDER BY id', [tid, p.id])).rows : [];
  const svcDefault = req.ctx.biz.type === 'service';
  const bs = require('../services/booking');
  const isSvc = p ? p.item_type === 'service' : svcDefault;
  res.render('admin/product-form', { title: p && p.id ? (isSvc ? 'Edit service' : 'Edit product') : (isSvc ? 'Add service' : 'Add product'),
    p: p || { status: 'active', track_stock: !svcDefault, low_stock_at: 5, images: [], item_type: svcDefault ? 'service' : 'product', booking: {} }, cats, variants, error, UNITS: bs.UNITS, MODES: bs.MODES });
}
r.get('/products/new', mw.perm('products'), (req, res, next) => productForm(req, res, null, null).catch(next));
r.get('/products/:id(\\d+)', mw.perm('products'), async (req, res, next) => {
  try {
    const p = await req.tdb.one('SELECT * FROM products WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!p) return res.go('/admin/products');
    productForm(req, res, p, null);
  } catch (e) { next(e); }
});

async function saveProduct(req, res, id) {
  const tid = T(req), b = req.body;
  const f = {
    name: String(b.name || '').trim().slice(0, 200), name_bn: String(b.name_bn || '').trim().slice(0, 200) || null,
    short_desc_bn: String(b.short_desc_bn || '').slice(0, 400) || null, description_bn: U.sanitizeHtml(b.description_bn || '').slice(0, 20000) || null, category_id: U.int(b.category_id) || null, sku: String(b.sku || '').trim().slice(0, 60) || null,
    short_desc: String(b.short_desc || '').slice(0, 400), description: U.sanitizeHtml(b.description || '').slice(0, 20000),
    price: U.num(b.price), sale_price: b.sale_price === '' || b.sale_price == null ? null : U.num(b.sale_price), cost_price: b.cost_price === '' ? null : U.num(b.cost_price),
    stock: U.int(b.stock), track_stock: !!b.track_stock, low_stock_at: U.int(b.low_stock_at, 5), allow_preorder: !!b.allow_preorder,
    featured: !!b.featured, status: b.status === 'hidden' ? 'hidden' : 'active', flash_ends_at: b.flash_ends_at ? new Date(b.flash_ends_at + '+06:00') : null,
    item_type: b.item_type === 'service' ? 'service' : 'product'
  };
  const lines = (v, n = 20) => String(v || '').split(/\r?\n/).map((x) => x.trim().slice(0, 160)).filter(Boolean).slice(0, n);
  const bsvc = require('../services/booking');
  f.booking = f.item_type === 'service' ? {
    mode: bsvc.MODES[b.bk_mode] ? b.bk_mode : undefined, unit: bsvc.UNITS[b.bk_unit] ? b.bk_unit : '', unit_label: String(b.bk_unit_label || '').trim().slice(0, 40) || undefined, unit_bn: String(b.bk_unit_bn || '').trim().slice(0, 40) || undefined,
    minutes: Math.max(0, Math.min(1440, U.int(b.bk_minutes, 0))), includes: lines(b.bk_includes), includes_bn: lines(b.bk_includes_bn), batches: lines(b.bk_batches, 30),
    capacity: Math.max(0, U.int(b.bk_capacity, 0)) || undefined, qty: !!b.bk_qty || undefined, min_qty: Math.max(1, U.int(b.bk_min_qty, 1)), por: !!b.bk_por || undefined, at_home: !!b.bk_at_home || undefined,
    series: String(b.bk_series || '').trim().slice(0, 60) || undefined, series_bn: String(b.bk_series_bn || '').trim().slice(0, 60) || undefined,
    // v2.5 several days: off for this service / fewest & most days / discount from N days
    multi: b.bk_multi_off ? false : undefined,
    multi_min: Math.max(1, Math.min(31, U.int(b.bk_multi_min, 1))) > 1 ? Math.max(1, Math.min(31, U.int(b.bk_multi_min, 1))) : undefined,
    multi_max: U.int(b.bk_multi_max, 0) > 0 ? Math.max(1, Math.min(31, U.int(b.bk_multi_max, 7))) : undefined,
    disc_days: U.int(b.bk_disc_days, 0) > 1 ? Math.min(31, U.int(b.bk_disc_days, 0)) : undefined,
    disc_pct: U.num(b.bk_disc_pct) > 0 ? Math.min(90, U.num(b.bk_disc_pct)) : undefined
  } : {};
  if (f.booking.multi_min && f.booking.multi_max && f.booking.multi_min > f.booking.multi_max) f.booking.multi_min = f.booking.multi_max;
  if (f.item_type === 'service') { f.track_stock = false; f.allow_preorder = false; }
  const existing = id ? await req.tdb.one('SELECT * FROM products WHERE tenant_id=$1 AND id=$2', [tid, id]) : null;
  if (id && !existing) return res.go('/admin/products');
  const back = (err) => productForm(req, res, { ...(existing || {}), ...f, images: existing ? existing.images : [] }, err);
  if (f.name.length < 2) return back('Product name is required.');
  if (f.price <= 0 && f.item_type !== 'service') return back('Price must be more than 0.');
  if (f.price < 0) return back('Price cannot be negative.');
  if (f.sale_price != null && f.sale_price >= f.price) return back('Sale price must be lower than the regular price.');
  if (!id) {
    const n = (await req.tdb.one('SELECT count(*)::int n FROM products WHERE tenant_id=$1', [tid])).n;
    if (n >= req.ctx.quotas.max_products) return back(`Your plan allows ${req.ctx.quotas.max_products} product(s). Upgrade your plan to add more.`);
  }
  if (f.flash_ends_at && !req.ctx.features.flash_sale) f.flash_ends_at = null;
  const Q = req.ctx.quotas;
  const files = req.files || {};
  const newImgs = files.images || [], newVids = files.videos || [];
  let images = existing ? existing.images || [] : [];
  let videos = existing ? existing.videos || [] : [];
  // YouTube links (one per line)
  const yt = String(b.youtube || '').split(/\s+/).map((u) => u.trim()).filter(Boolean).map((u) => {
    const m = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    return m ? { type: 'youtube', id: m[1], url: 'https://www.youtube.com/embed/' + m[1] } : null;
  }).filter(Boolean).filter((v) => !videos.some((x) => x.id === v.id));
  if (images.length + newImgs.length > Q.max_images_per_product) return back(`Your plan allows ${Q.max_images_per_product} images per product. This product would have ${images.length + newImgs.length}.`);
  const vidCount = videos.length + newVids.length + yt.length;
  if (vidCount > Q.max_videos_per_product) return back(`Your plan allows ${Q.max_videos_per_product} video(s) per product.`);
  if (newVids.length + yt.length) {
    const others = (await req.tdb.one('SELECT COALESCE(sum(jsonb_array_length(videos)),0)::int n FROM products WHERE tenant_id=$1 AND id <> $2', [tid, id || 0])).n;
    if (others + vidCount > Q.max_videos_total) return back(`Your plan allows ${Q.max_videos_total} video(s) in the whole store (${others} used by other products).`);
  }
  for (const file of newImgs) {
    try { images.push(await saveImage(req.tenant, Q, file, { maxWidth: 1200, enhance: !!b.enhance })); } catch (e) { return back(e.message); }
  }
  for (const file of newVids) {
    try { const v = await saveVideo(req.tenant, Q, file); videos.push({ type: 'file', url: v.url, poster: v.poster }); } catch (e) { return back(e.message); }
  }
  videos = videos.concat(yt);
  let slug = U.slugify(b.slug || f.name);
  const clash = await req.tdb.one('SELECT id FROM products WHERE tenant_id=$1 AND slug=$2 AND id <> $3', [tid, slug, id || 0]);
  if (clash) slug = slug + '-' + U.token(2);
  let pid = id;
  if (id) {
    await req.tdb.q(`UPDATE products SET name=$1,slug=$2,category_id=$3,sku=$4,short_desc=$5,description=$6,price=$7,sale_price=$8,cost_price=$9,stock=$10,track_stock=$11,
      low_stock_at=$12,allow_preorder=$13,featured=$14,status=$15,flash_ends_at=$16,images=$17,videos=$20,is_sample=false,updated_at=now(),
      name_bn=COALESCE($21,name_bn),short_desc_bn=COALESCE($22,short_desc_bn),description_bn=COALESCE($23,description_bn),item_type=$24,booking=$25 WHERE tenant_id=$18 AND id=$19`,
    [f.name, slug, f.category_id, f.sku, f.short_desc, f.description, f.price, f.sale_price, f.cost_price, f.stock, f.track_stock, f.low_stock_at, f.allow_preorder, f.featured, f.status, f.flash_ends_at, JSON.stringify(images), tid, id, JSON.stringify(videos), f.name_bn, f.short_desc_bn, f.description_bn, f.item_type, JSON.stringify(f.booking)]);
    if (b.bn_present) await req.tdb.q('UPDATE products SET name_bn=$1, short_desc_bn=$2, description_bn=$3 WHERE tenant_id=$4 AND id=$5', [f.name_bn, f.short_desc_bn, f.description_bn, tid, id]);
    if (existing.stock !== f.stock) await req.tdb.q('INSERT INTO inventory_movements(tenant_id,product_id,change,reason,ref) VALUES ($1,$2,$3,$4,$5)', [tid, id, f.stock - existing.stock, 'manual edit', req.user.name]);
  } else {
    pid = (await req.tdb.one(`INSERT INTO products(tenant_id,name,slug,category_id,sku,short_desc,description,price,sale_price,cost_price,stock,track_stock,low_stock_at,allow_preorder,featured,status,flash_ends_at,images,videos,name_bn,short_desc_bn,description_bn,item_type,booking)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING id`,
    [tid, f.name, slug, f.category_id, f.sku, f.short_desc, f.description, f.price, f.sale_price, f.cost_price, f.stock, f.track_stock, f.low_stock_at, f.allow_preorder, f.featured, f.status, f.flash_ends_at, JSON.stringify(images), JSON.stringify(videos), f.name_bn, f.short_desc_bn, f.description_bn, f.item_type, JSON.stringify(f.booking)])).id;
    if (f.stock) await req.tdb.q('INSERT INTO inventory_movements(tenant_id,product_id,change,reason,ref) VALUES ($1,$2,$3,$4,$5)', [tid, pid, f.stock, 'opening stock', req.user.name]);
  }
  // variants (size/color) with their own price and stock
  const vIds = [].concat(b.v_id || []), vNames = [].concat(b.v_name || []), vPrices = [].concat(b.v_price || []), vStocks = [].concat(b.v_stock || []);
  const keep = [];
  for (let i = 0; i < vNames.length; i++) {
    const name = String(vNames[i] || '').trim().slice(0, 80);
    if (!name) continue;
    const price = vPrices[i] === '' ? null : U.num(vPrices[i]);
    const vid = U.int(vIds[i]);
    if (vid) {
      await req.tdb.q('UPDATE product_variants SET name=$1, price=$2, stock=$3 WHERE tenant_id=$4 AND id=$5 AND product_id=$6', [name, price, U.int(vStocks[i]), tid, vid, pid]);
      keep.push(vid);
    } else {
      keep.push((await req.tdb.one('INSERT INTO product_variants(tenant_id,product_id,name,price,stock) VALUES ($1,$2,$3,$4,$5) RETURNING id', [tid, pid, name, price, U.int(vStocks[i])])).id);
    }
  }
  await req.tdb.q('DELETE FROM product_variants WHERE tenant_id=$1 AND product_id=$2 AND NOT (id = ANY($3))', [tid, pid, keep]);
  if (keep.length) {
    await req.tdb.q('UPDATE products SET stock=(SELECT COALESCE(sum(stock),0) FROM product_variants WHERE tenant_id=$1 AND product_id=$2) WHERE tenant_id=$1 AND id=$2', [tid, pid]);
  }
  await req.tdb.q('UPDATE products SET meta_title=$1, meta_description=$2 WHERE tenant_id=$3 AND id=$4', [String(b.meta_title || '').trim().slice(0, 70) || null, String(b.meta_description || '').trim().slice(0, 170) || null, tid, pid]);
  await log(req, id ? 'product.update' : 'product.create', f.name);
  req.flash('ok', f.item_type === 'service' ? 'Service saved.' : 'Product saved.');
  res.go('/admin/products/' + pid);
}
const productMedia = mediaUpload.fields([{ name: 'images', maxCount: 20 }, { name: 'videos', maxCount: 5 }]);
const withCleanup = (fn) => (req, res, next) => fn(req, res).catch(next).finally(() => cleanupTmp(req));
r.post('/products/new', mw.perm('products'), ...up(productMedia), withCleanup((req, res) => saveProduct(req, res, null)));
r.post('/products/:id(\\d+)', mw.perm('products'), ...up(productMedia), withCleanup((req, res) => saveProduct(req, res, U.int(req.params.id))));
r.post('/products/:id(\\d+)/video-delete', mw.perm('products'), async (req, res, next) => {
  try {
    const p = await req.tdb.one('SELECT videos FROM products WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    const url = String(req.body.url || '');
    if (p) {
      await req.tdb.q('UPDATE products SET videos=$1 WHERE tenant_id=$2 AND id=$3', [JSON.stringify((p.videos || []).filter((v) => v.url !== url)), T(req), req.params.id]);
      if (url.startsWith('/uploads/')) await deleteImage(T(req), url);
    }
    res.go('/admin/products/' + req.params.id);
  } catch (e) { next(e); }
});

r.post('/products/:id(\\d+)/image-delete', mw.perm('products'), async (req, res, next) => {
  try {
    const p = await req.tdb.one('SELECT images FROM products WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (p) {
      const url = String(req.body.url || '');
      await req.tdb.q('UPDATE products SET images=$1 WHERE tenant_id=$2 AND id=$3', [JSON.stringify((p.images || []).filter((x) => x !== url)), T(req), req.params.id]);
      await deleteImage(T(req), url);
    }
    res.go('/admin/products/' + req.params.id);
  } catch (e) { next(e); }
});
r.post('/products/:id(\\d+)/image-first', mw.perm('products'), async (req, res, next) => {
  try {
    const p = await req.tdb.one('SELECT images FROM products WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    const url = String(req.body.url || '');
    if (p && p.images.includes(url)) await req.tdb.q('UPDATE products SET images=$1 WHERE tenant_id=$2 AND id=$3', [JSON.stringify([url, ...p.images.filter((x) => x !== url)]), T(req), req.params.id]);
    res.go('/admin/products/' + req.params.id);
  } catch (e) { next(e); }
});
r.post('/products/:id(\\d+)/delete', mw.perm('products'), async (req, res, next) => {
  try {
    const p = await req.tdb.one('DELETE FROM products WHERE tenant_id=$1 AND id=$2 RETURNING name, images, videos', [T(req), req.params.id]);
    if (p) { await deleteImages(T(req), (p.images || []).concat((p.videos || []).map((v) => v.url))); await log(req, 'product.delete', p.name); }
    req.flash('ok', 'Product deleted.');
    res.go('/admin/products');
  } catch (e) { next(e); }
});
r.post('/products/:id(\\d+)/duplicate', mw.perm('products'), async (req, res, next) => {
  try {
    const n = (await req.tdb.one('SELECT count(*)::int n FROM products WHERE tenant_id=$1', [T(req)])).n;
    if (n >= req.ctx.quotas.max_products) { req.flash('err', 'Product limit of your plan reached.'); return res.go('/admin/products'); }
    const p = await req.tdb.one(`INSERT INTO products(tenant_id,category_id,name,slug,sku,short_desc,description,price,sale_price,cost_price,stock,track_stock,low_stock_at,allow_preorder,featured,status,images)
      SELECT tenant_id,category_id,name || ' (copy)', slug || '-copy-' || substr(md5(random()::text),1,4), NULL, short_desc,description,price,sale_price,cost_price,0,track_stock,low_stock_at,allow_preorder,false,'hidden','[]'::jsonb
      FROM products WHERE tenant_id=$1 AND id=$2 RETURNING id`, [T(req), req.params.id]);
    res.go('/admin/products/' + (p ? p.id : ''));
  } catch (e) { next(e); }
});
r.post('/products/bulk', mw.perm('products'), async (req, res, next) => {
  try {
    const ids = [].concat(req.body.ids || []).map((x) => U.int(x)).filter(Boolean);
    const act = req.body.action;
    if (ids.length) {
      if (act === 'hide') await req.tdb.q(`UPDATE products SET status='hidden' WHERE tenant_id=$1 AND id = ANY($2)`, [T(req), ids]);
      if (act === 'show') await req.tdb.q(`UPDATE products SET status='active' WHERE tenant_id=$1 AND id = ANY($2)`, [T(req), ids]);
      if (act === 'feature') await req.tdb.q(`UPDATE products SET featured=NOT featured WHERE tenant_id=$1 AND id = ANY($2)`, [T(req), ids]);
      if (act === 'delete') {
        const del = await req.tdb.q('DELETE FROM products WHERE tenant_id=$1 AND id = ANY($2) RETURNING images, videos', [T(req), ids]);
        await deleteImages(T(req), del.rows.flatMap((p) => (p.images || []).concat((p.videos || []).map((v) => v.url))));
      }
      if (act === 'discount') {
        const pct = Math.min(90, Math.max(0, U.num(req.body.pct)));
        await req.tdb.q(`UPDATE products SET sale_price = CASE WHEN $3 = 0 THEN NULL ELSE round(price * (100 - $3) / 100) END WHERE tenant_id=$1 AND id = ANY($2)`, [T(req), ids, pct]);
      }
      await log(req, 'product.bulk_' + act, ids.length + ' products');
    }
    res.go('/admin/products');
  } catch (e) { next(e); }
});
// One-click site-wide discount
r.post('/products/sitewide-discount', mw.perm('products'), async (req, res, next) => {
  try {
    const pct = Math.min(90, Math.max(0, U.num(req.body.pct)));
    await req.tdb.q(`UPDATE products SET sale_price = CASE WHEN $2 = 0 THEN NULL ELSE round(price * (100 - $2) / 100) END WHERE tenant_id=$1`, [T(req), pct]);
    await log(req, 'product.sitewide_discount', pct + '%');
    req.flash('ok', pct ? `${pct}% discount applied to all products.` : 'Site-wide discount removed.');
    res.go('/admin/discounts');
  } catch (e) { next(e); }
});
r.post('/products/clear-samples', mw.perm('products'), async (req, res, next) => {
  try { await provision.clearSample(T(req)); await log(req, 'product.clear_samples'); req.flash('ok', 'Sample products removed.'); res.go('/admin/products'); } catch (e) { next(e); }
});
r.get('/products/export.csv', mw.perm('products'), async (req, res, next) => {
  try {
    const rows = (await req.tdb.q(`SELECT p.name, p.sku, c.name AS category, p.price, p.sale_price, p.cost_price, p.stock, p.status, p.short_desc
      FROM products p LEFT JOIN categories c ON c.id=p.category_id AND c.tenant_id=p.tenant_id WHERE p.tenant_id=$1 ORDER BY p.id`, [T(req)])).rows;
    res.type('text/csv').attachment('products.csv').send(toCsv(['name', 'sku', 'category', 'price', 'sale_price', 'cost_price', 'stock', 'status', 'short_desc'], rows));
  } catch (e) { next(e); }
});
const csvUpload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 5 * 1048576, files: 1 } });
r.post('/products/import', mw.perm('products'), mw.feature('csv_import'), ...up(csvUpload.single('csv')), async (req, res, next) => {
  try {
    // CSV columns: name,sku,category,price,sale_price,cost_price,stock,status,short_desc
    const text = req.file ? req.file.buffer.toString('utf8') : String(req.body.csvtext || '');
    const lines = parseCsv(text);
    const head = (lines.shift() || []).map((h) => h.trim().toLowerCase());
    let added = 0, skipped = 0;
    let count = (await req.tdb.one('SELECT count(*)::int n FROM products WHERE tenant_id=$1', [T(req)])).n;
    for (const l of lines) {
      const o = Object.fromEntries(head.map((h, i) => [h, (l[i] || '').trim()]));
      if (!o.name || !(U.num(o.price) > 0) || count >= req.ctx.quotas.max_products) { skipped++; continue; }
      let catId = null;
      if (o.category) {
        catId = (await req.tdb.one(`INSERT INTO categories(tenant_id,name,slug) VALUES ($1,$2,$3) ON CONFLICT (tenant_id,slug) DO UPDATE SET name=categories.name RETURNING id`, [T(req), o.category, U.slugify(o.category)])).id;
      }
      await req.tdb.q(`INSERT INTO products(tenant_id,name,slug,sku,category_id,price,sale_price,cost_price,stock,status,short_desc) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (tenant_id, slug) DO NOTHING`,
      [T(req), o.name.slice(0, 200), U.slugify(o.name) + '-' + U.token(2), o.sku || null, catId, U.num(o.price), o.sale_price ? U.num(o.sale_price) : null, o.cost_price ? U.num(o.cost_price) : null, U.int(o.stock), o.status === 'hidden' ? 'hidden' : 'active', (o.short_desc || '').slice(0, 400)]);
      added++; count++;
    }
    await log(req, 'product.import', `${added} added, ${skipped} skipped`);
    req.flash('ok', `${added} products imported, ${skipped} skipped.`);
    res.go('/admin/products');
  } catch (e) { next(e); }
});

function toCsv(cols, rows) {
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '﻿' + [cols.join(',')].concat(rows.map((r) => cols.map((c) => esc(r[c])).join(','))).join('\n');
}
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

// ---------------- media library & image editor ----------------
function parseOp(raw) {
  let o = {}; try { o = typeof raw === 'string' ? JSON.parse(raw) : (raw || {}); } catch (_) {}
  const n = (v, d, lo, hi) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
  const crop = o.crop && typeof o.crop === 'object' ? { x: n(o.crop.x, 0, 0, 1), y: n(o.crop.y, 0, 0, 1), w: n(o.crop.w, 1, 0, 1), h: n(o.crop.h, 1, 0, 1) } : null;
  return { rotate: [0, 90, 180, 270].includes(Number(o.rotate)) ? Number(o.rotate) : 0, flipH: !!o.flipH, flipV: !!o.flipV,
    brightness: n(o.brightness, 1, 0.3, 2), contrast: n(o.contrast, 1, 0.3, 2.5), saturation: n(o.saturation, 1, 0, 2.5), sharpen: !!o.sharpen,
    removeBg: !!o.removeBg, tolerance: n(o.tolerance, 28, 5, 120), square: !!o.square, padding: n(o.padding, 6, 0, 30),
    bg: typeof o.bg === 'string' && /^#[0-9a-f]{6}$/i.test(o.bg) ? o.bg : null, width: n(o.width, 1600, 200, 2400), crop };
}
r.get('/media', mw.perm('products'), async (req, res, next) => {
  try {
    const rows = (await req.tdb.q('SELECT * FROM media_files WHERE tenant_id=$1 ORDER BY id DESC LIMIT 500', [T(req)])).rows;
    const used = await usedUploads(T(req)); // everything the website still shows (products, banners, sections, menu, blog, portfolio…)
    const total = rows.reduce((a, b) => a + Number(b.bytes), 0);
    res.render('admin/media', { title: 'Media library', rows: rows.map((m) => ({ ...m, used: used.has(m.path) || used.has(m.path.replace(/-(400|800)\.webp$/, '.webp')) })), total });
  } catch (e) { next(e); }
});
r.post('/media/cleanup', mw.perm('products'), async (req, res, next) => {
  try {
    const ids = [].concat(req.body.paths || []).map(String);
    const r2 = await deleteImages(T(req), ids);
    await log(req, 'media.delete', r2.deleted + ' files');
    if (r2.kept) req.flash('err', `${r2.deleted} file(s) deleted. ${r2.kept} file(s) were kept because your website still shows them — remove them from the website first.`);
    else req.flash('ok', `${r2.deleted} file(s) deleted.`);
    res.go('/admin/media');
  } catch (e) { next(e); }
});
r.get('/media/editor', mw.perm('products'), async (req, res, next) => {
  try {
    const src = String(req.query.src || '');
    if (!src.startsWith(`/uploads/${T(req)}/`) || /\.(mp4|gif)$/.test(src)) return res.go('/admin/media');
    const pid = U.int(req.query.pid) || null, bid = U.int(req.query.bid) || null;
    res.render('admin/editor', { title: 'Image editor', src, pid, bid, back: base(req, pid ? '/admin/products/' + pid : bid ? '/admin/banners' : '/admin/media') });
  } catch (e) { next(e); }
});
const base = (req, p) => (req.res.locals.base || '') + p;
r.post('/media/preview', mw.perm('products'), async (req, res) => {
  try {
    if (!sharpLib) return res.status(400).send('Image tools not available');
    const src = String(req.body.src || '');
    const op = parseOp(req.body.op);
    let buf = readUpload(T(req), src);
    buf = await sharpLib(buf).resize({ width: 900, withoutEnlargement: true }).toBuffer(); // fast preview
    if (Number(req.body.stage) === 1) { op.crop = null; op.removeBg = false; op.square = false; op.bg = null; }
    op.width = 900;
    const out = await editImage(buf, op);
    res.type('image/png').set('Cache-Control', 'no-store').send(out);
  } catch (e) { res.status(400).send('Preview failed'); }
});
r.post('/media/save', mw.perm('products'), async (req, res, next) => {
  try {
    const src = String(req.body.src || '');
    const op = parseOp(req.body.op);
    let srcBuf; try { srcBuf = readUpload(T(req), src); } catch (e) { req.flash('err', 'That picture is not in your store.'); return res.go('/admin/media'); }
    const out = await editImage(srcBuf, op);
    let url;
    try { url = await writeWebpSet(req.tenant, req.ctx.quotas, out, op.width, 82); } catch (e) { req.flash('err', e.message); return res.redirect('back'); }
    const pid = U.int(req.body.pid), bid = U.int(req.body.bid);
    if (pid) {
      const p = await req.tdb.one('SELECT images FROM products WHERE tenant_id=$1 AND id=$2', [T(req), pid]);
      if (p) await req.tdb.q('UPDATE products SET images=$1, updated_at=now() WHERE tenant_id=$2 AND id=$3', [JSON.stringify((p.images || []).map((u) => (u === src ? url : u))), T(req), pid]);
      await deleteImage(T(req), src);
    } else if (bid) {
      await req.tdb.q('UPDATE banners SET image=$1 WHERE tenant_id=$2 AND id=$3 AND image=$4', [url, T(req), bid, src]);
      await deleteImage(T(req), src);
    }
    mw.bust(T(req));
    await log(req, 'media.edit', src + ' -> ' + url);
    req.flash('ok', 'Image saved.');
    res.go(pid ? '/admin/products/' + pid : bid ? '/admin/banners' : '/admin/media');
  } catch (e) { next(e); }
});

// ---------------- categories ----------------
r.get('/categories', mw.perm('products'), async (req, res, next) => {
  try {
    const rows = (await req.tdb.q(`SELECT c.*, (SELECT count(*) FROM products p WHERE p.tenant_id=c.tenant_id AND p.category_id=c.id)::int AS n
      FROM categories c WHERE c.tenant_id=$1 ORDER BY c.sort, c.name`, [T(req)])).rows;
    res.render('admin/categories', { title: 'Categories', rows, edit: rows.find((x) => String(x.id) === req.query.edit) || null });
  } catch (e) { next(e); }
});
r.post('/categories', mw.perm('products'), ...up(upload.single('image')), async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim().slice(0, 80);
    if (!name) return res.go('/admin/categories');
    const id = U.int(req.body.id);
    let image = null;
    if (req.file) { try { image = await saveImage(req.tenant, req.ctx.quotas, req.file, { maxWidth: 600 }); } catch (e) { req.flash('err', e.message); return res.go('/admin/categories'); } }
    const parent = U.int(req.body.parent_id) || null;
    const slug = U.slugify(req.body.slug || name);
    if (id) {
      await req.tdb.q(`UPDATE categories SET name=$1, slug=$2, parent_id=$3, sort=$4, active=$5, image=COALESCE($6,image), name_bn=COALESCE($9,name_bn) WHERE tenant_id=$7 AND id=$8`,
        [name, slug, parent === id ? null : parent, U.int(req.body.sort), req.body.active !== '0', image, T(req), id, String(req.body.name_bn || '').trim().slice(0, 80) || null]);
    } else {
      await req.tdb.q('INSERT INTO categories(tenant_id,name,slug,parent_id,sort,image,name_bn) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tenant_id,slug) DO NOTHING', [T(req), name, slug, parent, U.int(req.body.sort), image, String(req.body.name_bn || '').trim().slice(0, 80) || null]);
    }
    req.flash('ok', 'Category saved.');
    res.go('/admin/categories');
  } catch (e) { next(e); }
});
r.post('/categories/:id(\\d+)/delete', mw.perm('products'), async (req, res, next) => {
  try {
    await req.tdb.q('UPDATE products SET category_id=NULL WHERE tenant_id=$1 AND category_id=$2', [T(req), req.params.id]);
    await req.tdb.q('DELETE FROM categories WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    res.go('/admin/categories');
  } catch (e) { next(e); }
});

// ---------------- inventory ----------------
r.get('/inventory', mw.perm('products'), async (req, res, next) => {
  try {
    const rows = (await req.tdb.q(`SELECT id,name,sku,stock,low_stock_at,track_stock,allow_preorder,status FROM products WHERE tenant_id=$1 ORDER BY (track_stock AND stock<=low_stock_at) DESC, stock ASC, name LIMIT 500`, [T(req)])).rows;
    const vars = (await req.tdb.q('SELECT v.*, p.name AS pname FROM product_variants v JOIN products p ON p.id=v.product_id AND p.tenant_id=v.tenant_id WHERE v.tenant_id=$1 ORDER BY v.stock', [T(req)])).rows;
    const moves = (await req.tdb.q(`SELECT m.*, p.name FROM inventory_movements m LEFT JOIN products p ON p.id=m.product_id AND p.tenant_id=m.tenant_id WHERE m.tenant_id=$1 ORDER BY m.id DESC LIMIT 40`, [T(req)])).rows;
    const value = await req.tdb.one(`SELECT COALESCE(sum(stock * COALESCE(cost_price,0)),0)::float cost, COALESCE(sum(stock * COALESCE(NULLIF(sale_price,0),price)),0)::float retail FROM products WHERE tenant_id=$1 AND track_stock`, [T(req)]);
    res.render('admin/inventory', { title: 'Inventory', rows, vars, moves, value });
  } catch (e) { next(e); }
});
r.post('/inventory/adjust', mw.perm('products'), async (req, res, next) => {
  try {
    const pid = U.int(req.body.pid), vid = U.int(req.body.vid) || null, change = U.int(req.body.change);
    const reason = String(req.body.reason || 'adjustment').slice(0, 80);
    if (pid && change) {
      await req.tdb.tx(async (c) => {
        if (vid) {
          await c.query('UPDATE product_variants SET stock=GREATEST(0, stock+$1) WHERE tenant_id=$2 AND id=$3 AND product_id=$4', [change, T(req), vid, pid]);
          await c.query('UPDATE products SET stock=(SELECT COALESCE(sum(stock),0) FROM product_variants WHERE tenant_id=$1 AND product_id=$2) WHERE tenant_id=$1 AND id=$2', [T(req), pid]);
        } else {
          await c.query('UPDATE products SET stock=GREATEST(0, stock+$1), updated_at=now() WHERE tenant_id=$2 AND id=$3', [change, T(req), pid]);
        }
        await c.query('INSERT INTO inventory_movements(tenant_id,product_id,variant_id,change,reason,ref) VALUES ($1,$2,$3,$4,$5,$6)', [T(req), pid, vid, change, reason, req.user.name]);
      });
    }
    res.go('/admin/inventory');
  } catch (e) { next(e); }
});

// ---------------- orders ----------------
const SOURCES = ['website', 'facebook', 'messenger', 'whatsapp', 'instagram', 'tiktok', 'google', 'youtube', 'phone', 'shop', 'other'];
const CALL_STATUSES = { '': '—', called_ok: 'Called — confirmed', no_answer: 'No answer', busy: 'Busy / call later', switched_off: 'Phone off', wrong_number: 'Wrong number', not_interested: 'Not interested', fake: 'Fake order' };
const secretsOf = async (req) => U.decrypt((await req.tdb.one('SELECT secrets FROM store_settings WHERE tenant_id=$1', [T(req)])).secrets);
function orderFilters(req) {
  const R = U.dateRange(req, 'all');
  const params = [T(req)]; const where = ['tenant_id=$1', "kind<>'booking'"];
  const q = req.query;
  if (q.status) { params.push(q.status); where.push(`status=$${params.length}`); }
  if (q.q) { params.push('%' + q.q + '%'); where.push(`(order_no ILIKE $${params.length} OR phone ILIKE $${params.length} OR name ILIKE $${params.length} OR tracking_code ILIKE $${params.length} OR address ILIKE $${params.length})`); }
  if (q.courier === 'none') where.push('courier IS NULL'); else if (q.courier) { params.push(q.courier); where.push(`courier=$${params.length}`); }
  if (q.pay) { params.push(q.pay); where.push(`payment_method=$${params.length}`); }
  if (q.pstatus) { params.push(q.pstatus); where.push(`payment_status=$${params.length}`); }
  if (q.source) { params.push(q.source); where.push(`source=$${params.length}`); }
  if (q.district) { params.push(q.district); where.push(`district=$${params.length}`); }
  if (q.call) { params.push(q.call); where.push(`call_status=$${params.length}`); }
  if (q.risk) where.push('risk_score >= 40');
  if (q.cod === 'pending') where.push(`status='delivered' AND payment_method='cod' AND NOT cod_received`);
  if (q.mine) { params.push(req.user.id); where.push(`assigned_to=$${params.length}`); }
  if (R.key !== 'all') where.push(U.rangeSql('created_at', R, params));
  return { R, params, where: where.join(' AND ') };
}
r.get('/orders', mw.perm('orders'), async (req, res, next) => {
  try {
    const tid = T(req); const { page, limit, offset } = U.paginate(req, Math.min(200, Math.max(20, U.int(req.query.per, 30))));
    const { R, params, where } = orderFilters(req);
    const agg = await req.tdb.one(`SELECT count(*)::int n, COALESCE(sum(total),0)::float total, COALESCE(sum(total) FILTER (WHERE ${GOOD}),0)::float good FROM orders WHERE ${where}`, params);
    if (req.query.export) {
      const rows = (await req.tdb.q(`SELECT order_no,created_at,name,phone,address,district,thana,zone,source,subtotal,discount,delivery_charge,total,advance_paid,payment_method,payment_status,status,courier,tracking_code,risk_score,call_status,admin_note FROM orders WHERE ${where} ORDER BY id DESC LIMIT 20000`, params)).rows;
      return res.type('text/csv').attachment('orders.csv').send('\ufeff' + toCsv(Object.keys(rows[0] || { order_no: 1 }), rows));
    }
    const p2 = params.concat([limit, offset]);
    const rows = (await req.tdb.q(`SELECT o.*, (SELECT count(*) FROM orders x WHERE x.tenant_id=o.tenant_id AND x.phone=o.phone)::int phone_orders,
        (SELECT string_agg(i.name || ' ×' || i.qty, ', ') FROM order_items i WHERE i.tenant_id=o.tenant_id AND i.order_id=o.id) AS items_text
      FROM orders o WHERE ${where.replace(/\btenant_id=\$1/, 'o.tenant_id=$1')} ORDER BY o.id DESC LIMIT $${p2.length - 1} OFFSET $${p2.length}`, p2)).rows;
    const cp = [tid]; const cw = R.key !== 'all' ? ' AND ' + U.rangeSql('created_at', R, cp) : '';
    const counts = (await req.tdb.q(`SELECT status, count(*)::int n FROM orders WHERE tenant_id=$1 AND kind<>'booking'${cw} GROUP BY status`, cp)).rows;
    const secrets = await secretsOf(req);
    const districts = (await req.tdb.q(`SELECT DISTINCT district FROM orders WHERE tenant_id=$1 AND district IS NOT NULL ORDER BY 1 LIMIT 100`, [tid])).rows.map((x) => x.district);
    const staff = (await req.tdb.q('SELECT id, name FROM tenant_users WHERE tenant_id=$1 AND active ORDER BY name', [tid])).rows;
    res.render('admin/orders', { title: 'Orders', rows, total: agg.n, agg, page, pages: Math.ceil(agg.n / limit), query: req.query, R, statuses: ORDER_STATUSES,
      counts: Object.fromEntries(counts.map((x) => [x.status, x.n])), COURIERS: couriersSvc.COURIERS, connected: couriersSvc.connected(secrets), SOURCES, CALL_STATUSES, districts, staff, waTemplates: waTemplates(req) });
  } catch (e) { next(e); }
});
// Print many invoices / packing slips / parcel stickers at once
r.get('/orders/print', mw.perm('orders'), async (req, res, next) => {
  try {
    const ids = String(req.query.ids || '').split(',').map((x) => U.int(x)).filter(Boolean).slice(0, 300);
    const orders = ids.length ? (await req.tdb.q('SELECT * FROM orders WHERE tenant_id=$1 AND id = ANY($2) ORDER BY id', [T(req), ids])).rows : [];
    const items = orders.length ? (await req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id = ANY($2) ORDER BY id', [T(req), orders.map((o) => o.id)])).rows : [];
    const type = ['invoice', 'receipt', 'slip', 'sticker'].includes(req.query.type) ? req.query.type : 'invoice';
    if (type === 'invoice' || type === 'receipt') {
      // invoices / money receipts in the store's chosen design and paper size
      const S = req.ctx.settings || {}, opt = docsSvc.settingsOf(S), q = req.query;
      const design = docsSvc.DESIGNS[q.design] ? q.design : (docsSvc.DESIGNS[opt.design] ? opt.design : 'classic');
      const paper = docsSvc.PAPERS[q.paper] ? q.paper : (docsSvc.PAPERS[opt.paper] ? opt.paper : 'a4');
      const lang = ['en', 'bn'].includes(q.lang) ? q.lang : (['en', 'bn'].includes(opt.lang) ? opt.lang : (S.lang_mode === 'bn' || (S.lang_mode === 'both' && S.default_lang === 'bn') ? 'bn' : 'en'));
      const storeUrl = req.protocol + '://' + req.get('host') + (res.locals.base || '');
      const docs = [];
      for (const o of orders) {
        const link = storeUrl + '/receipt/' + docsSvc.code(T(req), o.id) + (type === 'receipt' ? '?type=receipt' : '');
        const d = docsSvc.build({ o, items: items.filter((i) => i.order_id === o.id), store: S, theme: req.ctx.theme, tenant: req.tenant, type, lang, opt, link });
        docs.push({ d, qr: opt.show_qr !== false ? await require('qrcode').toDataURL(link, { margin: 0, width: 160 }) : null });
      }
      return res.render('shared/docs', { docs, type, design, paper, lang, ids: ids.join(','), DESIGNS: docsSvc.DESIGNS, PAPERS: docsSvc.PAPERS, autoprint: q.print !== '0', back: (res.locals.base || '') + '/admin/orders' });
    }
    res.render('admin/print', { title: 'Print', orders, items, type, COURIERS: couriersSvc.COURIERS });
  } catch (e) { next(e); }
});
// Courier area lists for the booking form (live from the courier, cached)
r.get('/courier/locations', mw.perm('orders'), async (req, res) => {
  try {
    const c = String(req.query.c || ''); const level = String(req.query.level || ''); const parent = String(req.query.parent || '').slice(0, 80);
    const list = await couriersSvc.locations(c, await secretsOf(req), level, parent);
    res.json({ ok: true, list });
  } catch (e) { res.json({ ok: false, error: String(e.message || e).slice(0, 300) }); }
});
// Same phone across ALL stores on the platform: only counts, never names
async function networkCheck(phone) {
  if (!U.validPhone(phone)) return null;
  const x = (await db.sq(`SELECT count(*)::int total, count(*) FILTER (WHERE status='delivered')::int delivered, count(*) FILTER (WHERE status='returned')::int returned,
      count(*) FILTER (WHERE status='cancelled')::int cancelled, count(DISTINCT tenant_id)::int stores FROM orders WHERE phone=$1`, [phone])).rows[0];
  const done = x.delivered + x.returned;
  x.ratio = done ? Math.round(x.delivered / done * 100) : null;
  return x;
}
r.get('/orders/network-check', mw.perm('orders'), async (req, res) => {
  const ps = await platform.settings();
  if (ps.network_check !== '1' || !req.ctx.features.network_check) return res.json({ ok: false, error: 'Not available in your plan.' });
  res.json({ ok: true, data: await networkCheck(U.normPhone(req.query.phone)) });
});

r.get('/orders/new', mw.perm('orders'), async (req, res, next) => {
  try {
    const products = (await req.tdb.q(`SELECT id,name,price,sale_price,stock FROM products WHERE tenant_id=$1 AND status='active' ORDER BY name LIMIT 1000`, [T(req)])).rows;
    let prefill = null;
    if (req.query.cart) {
      const a = await req.tdb.one('SELECT * FROM abandoned_carts WHERE tenant_id=$1 AND id=$2', [T(req), U.int(req.query.cart)]);
      if (a) {
        const lines = (a.items || []).map((i) => ({ pid: (products.find((p) => p.name === i.name) || {}).id, qty: i.qty })).filter((x) => x.pid);
        prefill = { cart: a.id, name: a.name || '', phone: a.phone || '', address: a.address || '', lines };
      }
    }
    res.render('admin/order-new', { title: 'New manual order', products, error: null, prefill, SOURCES });
  } catch (e) { next(e); }
});
r.post('/orders/new', mw.perm('orders'), async (req, res, next) => {
  try {
    const tid = T(req), b = req.body, S = req.ctx.settings;
    const phone = U.normPhone(b.phone);
    const pids = [].concat(b.pid || []), qtys = [].concat(b.qty || []);
    const lines = pids.map((p, i) => ({ pid: U.int(p), qty: Math.max(0, U.int(qtys[i])) })).filter((x) => x.pid && x.qty);
    const products = (await req.tdb.q(`SELECT id,name,price,sale_price,stock FROM products WHERE tenant_id=$1 AND status='active' ORDER BY name LIMIT 1000`, [tid])).rows;
    const fail = (error) => res.render('admin/order-new', { title: 'New manual order', products, error, prefill: null, SOURCES });
    if (!b.name || !U.validPhone(phone) || !b.address) return fail('Name, valid phone and address are required.');
    if (!lines.length) return fail('Add at least one product.');
    const order = await req.tdb.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock($1)', [tid]);
      let subtotal = 0, cost = 0; const items = [];
      for (const l of lines) {
        const p = (await c.query('SELECT * FROM products WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tid, l.pid])).rows[0];
        if (!p) continue;
        const price = p.sale_price && Number(p.sale_price) < Number(p.price) ? Number(p.sale_price) : Number(p.price);
        subtotal += price * l.qty; cost += Number(p.cost_price || 0) * l.qty;
        items.push({ p, price, qty: l.qty });
        if (p.track_stock) await c.query('UPDATE products SET stock=stock-$1, sold_count=sold_count+$1 WHERE tenant_id=$2 AND id=$3', [l.qty, tid, p.id]);
      }
      const zone = b.zone === 'outside' ? 'outside' : 'inside';
      const delivery = b.delivery !== '' && b.delivery != null ? U.num(b.delivery) : (zone === 'outside' ? U.num(S.delivery_outside, 130) : U.num(S.delivery_inside, 70));
      const discount = Math.min(subtotal, U.num(b.discount));
      const total = subtotal - discount + delivery;
      const n = (await c.query('SELECT count(*)::int n FROM orders WHERE tenant_id=$1', [tid])).rows[0].n;
      let cust = (await c.query('SELECT id FROM customers WHERE tenant_id=$1 AND phone=$2', [tid, phone])).rows[0];
      if (!cust) cust = (await c.query('INSERT INTO customers(tenant_id,name,phone,address,referral_code) VALUES ($1,$2,$3,$4,$5) RETURNING id', [tid, b.name, phone, b.address, U.token(3).toUpperCase()])).rows[0];
      await c.query('UPDATE customers SET order_count=order_count+1, total_spent=total_spent+$1 WHERE id=$2 AND tenant_id=$3', [total, cust.id, tid]);
      const o = (await c.query(`INSERT INTO orders(tenant_id,order_no,customer_id,name,phone,address,zone,note,subtotal,discount,delivery_charge,total,cost_total,payment_method,status,handled_by,source,district,thana)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'confirmed',$15,$16,$17,$18) RETURNING *`,
      [tid, String(100001 + n), cust.id, String(b.name).slice(0, 80), phone, String(b.address).slice(0, 400), zone, b.note || 'Manual order (phone/inbox)', subtotal, discount, delivery, total, cost, b.payment || 'cod', req.user.id,
        SOURCES.includes(b.source) ? b.source : 'phone', String(b.district || '').slice(0, 60) || null, String(b.thana || '').slice(0, 60) || null])).rows[0];
      if (U.int(b.cart)) await c.query(`UPDATE abandoned_carts SET status='converted', recovered=true, order_id=$1 WHERE tenant_id=$2 AND id=$3`, [o.id, tid, U.int(b.cart)]);
      for (const it of items) {
        await c.query('INSERT INTO order_items(tenant_id,order_id,product_id,name,price,cost,qty) VALUES ($1,$2,$3,$4,$5,$6,$7)', [tid, o.id, it.p.id, it.p.name, it.price, it.p.cost_price || 0, it.qty]);
        await c.query('INSERT INTO inventory_movements(tenant_id,product_id,change,reason,ref) VALUES ($1,$2,$3,$4,$5)', [tid, it.p.id, -it.qty, 'manual order', o.order_no]);
      }
      await c.query('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [tid, o.id, 'confirmed', 'Manual order created', req.user.name]);
      return o;
    });
    await log(req, 'order.manual', '#' + order.order_no);
    res.go('/admin/orders/' + order.id);
  } catch (e) { next(e); }
});

const WA_DEFAULTS = [
  { name: 'Confirm order', text: 'আসসালামু আলাইকুম {name}, {store} থেকে বলছি। আপনার অর্ডার #{order} ({total}) কনফার্ম করতে চাই। ঠিকানা: {address}। কনফার্ম করলে "Yes" লিখুন।' },
  { name: 'Shipped', text: 'Hello {name}, your order #{order} from {store} has been shipped with {courier}. Tracking: {tracking}. Please keep {cod} ready. Thank you!' },
  { name: 'Could not reach you', text: 'Hello {name}, we tried to call you about order #{order} from {store}. Please call us back at {store_phone}.' },
  { name: 'Thank you', text: 'Thank you {name} for shopping with {store}! We hope you love it. Please share your feedback.' }
];
function waTemplates(req) {
  const t = req.ctx.settings.wa_templates;
  return Array.isArray(t) && t.length ? t : WA_DEFAULTS;
}
r.get('/orders/:id(\\d+)', mw.perm('orders'), async (req, res, next) => {
  try {
    const tid = T(req);
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [tid, req.params.id]);
    if (!o) return res.go('/admin/orders');
    if (o.kind === 'booking') return res.go('/admin/bookings/' + o.id);
    const [items, events, history, blocks, staff] = await Promise.all([
      req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2', [tid, o.id]),
      req.tdb.q('SELECT * FROM order_events WHERE tenant_id=$1 AND order_id=$2 ORDER BY id', [tid, o.id]),
      req.tdb.one(`SELECT count(*)::int total, count(*) FILTER (WHERE status='delivered')::int delivered, count(*) FILTER (WHERE status IN ('returned','cancelled'))::int bad
        FROM orders WHERE tenant_id=$1 AND phone=$2 AND id <> $3`, [tid, o.phone, o.id]),
      req.tdb.q(`SELECT kind, value FROM blocklist WHERE tenant_id=$1 AND ((kind='phone' AND value=$2) OR (kind='ip' AND value=$3) OR (kind='device' AND value=$4))`, [tid, o.phone, o.ip || '-', o.device_id || '-']),
      req.tdb.q('SELECT id, name FROM tenant_users WHERE tenant_id=$1 AND active ORDER BY name', [tid])
    ]);
    const dup = (await req.tdb.q(`SELECT id, order_no, status, created_at FROM orders WHERE tenant_id=$1 AND phone=$2 AND id<>$3 AND created_at > $4::timestamptz - interval '3 days' AND created_at < $4::timestamptz + interval '3 days' ORDER BY id DESC LIMIT 5`, [tid, o.phone, o.id, o.created_at])).rows;
    const cust = await req.tdb.one('SELECT id, blacklisted FROM customers WHERE tenant_id=$1 AND phone=$2', [tid, o.phone]);
    const secrets = await secretsOf(req);
    const ps = await platform.settings();
    const net = ps.network_check === '1' && req.ctx.features.network_check ? await networkCheck(o.phone) : null;
    res.render('admin/order', { title: 'Order #' + o.order_no, o, items: items.rows, events: events.rows, history, cust, statuses: ORDER_STATUSES, dup, net, staff: staff.rows,
      blocked: Object.fromEntries(blocks.rows.map((b) => [b.kind, true])), connected: couriersSvc.connected(secrets), COURIERS: couriersSvc.COURIERS, LEVELS: couriersSvc.LEVELS,
      trackUrl: trackingUrl(o.courier, o.tracking_code), SOURCES, CALL_STATUSES, waTemplates: waTemplates(req) });
  } catch (e) { next(e); }
});

async function changeStatus(req, o, status, note) {
  const tid = T(req), S = req.ctx.settings;
  if (!ORDER_STATUSES.includes(status) || status === o.status) return;
  await req.tdb.tx(async (c) => {
    const restock = ['cancelled', 'returned'].includes(status) && !['cancelled', 'returned'].includes(o.status);
    const unrestock = !['cancelled', 'returned'].includes(status) && ['cancelled', 'returned'].includes(o.status);
    if (restock || unrestock) {
      const sign = restock ? 1 : -1;
      const items = (await c.query('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2', [tid, o.id])).rows;
      for (const it of items) {
        if (it.variant_id) await c.query('UPDATE product_variants SET stock=stock+$1 WHERE tenant_id=$2 AND id=$3', [sign * it.qty, tid, it.variant_id]);
        await c.query('UPDATE products SET stock=stock+$1, sold_count=GREATEST(0, sold_count-$1) WHERE tenant_id=$2 AND id=$3 AND track_stock', [sign * it.qty, tid, it.product_id]);
        await c.query('INSERT INTO inventory_movements(tenant_id,product_id,variant_id,change,reason,ref) VALUES ($1,$2,$3,$4,$5,$6)', [tid, it.product_id, it.variant_id, sign * it.qty, restock ? 'order ' + status : 'order reopened', o.order_no]);
      }
    }
    const extra = status === 'delivered' && o.payment_method === 'cod' ? ", payment_status='paid'" : '';
    await c.query(`UPDATE orders SET status=$1, handled_by=$2, updated_at=now(), delivered_at=CASE WHEN $1='delivered' THEN now() ELSE delivered_at END,
      shipped_at=CASE WHEN $1='shipped' THEN COALESCE(shipped_at, now()) ELSE shipped_at END${extra} WHERE tenant_id=$3 AND id=$4`, [status, req.user.id, tid, o.id]);
    await c.query('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [tid, o.id, status, note || null, req.user.name]);
    if (status === 'delivered' && req.ctx.features.loyalty && o.customer_id) {
      const pts = Math.floor(Number(o.total) / 100 * U.num(S.loyalty_rate, 0)) + Math.floor(Number(o.cashback || 0));
      if (pts > 0) await c.query('UPDATE customers SET points=points+$1 WHERE tenant_id=$2 AND id=$3', [pts, tid, o.customer_id]);
      const cu = (await c.query('SELECT referred_by, order_count FROM customers WHERE tenant_id=$1 AND id=$2', [tid, o.customer_id])).rows[0];
      if (cu && cu.referred_by && cu.order_count <= 1 && U.num(S.referral_bonus) > 0) await c.query('UPDATE customers SET points=points+$1 WHERE tenant_id=$2 AND id=$3', [U.int(S.referral_bonus), tid, cu.referred_by]);
    }
  });
  if (S.order_sms && req.ctx.features.sms && (req.tenant.sms_used || 0) < req.ctx.quotas.sms_credits) {
    const msgs = {
      confirmed: `${S.store_name}: your order #${o.order_no} is confirmed. Total ${U.money(o.total)}.`,
      shipped: `${S.store_name}: order #${o.order_no} has been shipped${o.tracking_code ? ' (tracking ' + o.tracking_code + ')' : ''}.`,
      delivered: `${S.store_name}: order #${o.order_no} delivered. Thank you for shopping with us!`
    };
    if (o.kind === 'booking') {
      const B = o.booking || {}, ymd0 = require('../services/booking').ymd;
      const ds = Array.isArray(o.booking_days) && o.booking_days.length > 1 ? o.booking_days.map(ymd0) : null;
      const d = ds ? ds[0] + ' … ' + ds[ds.length - 1] + ' (' + ds.length + ' days)' : ymd0(o.booking_date);
      Object.assign(msgs, {
        confirmed: `${S.store_name}: your booking #${o.order_no}${d ? ' for ' + d : ''}${B.time_label ? ' ' + B.time_label : ''} is confirmed. Thank you!`,
        delivered: `${S.store_name}: thank you for choosing us! We hope to see you again.`,
        cancelled: `${S.store_name}: booking #${o.order_no} has been cancelled. Call us if you need help.`
      });
      delete msgs.shipped;
    }
    if (msgs[status]) sendSms(tid, o.phone, msgs[status]).catch(() => {});
  }
  await log(req, 'order.status', `#${o.order_no} ${o.status} -> ${status}`);
  // auto-block a number after too many returns (Settings → Fake orders)
  const nAuto = U.int(S.auto_block_returns, 0);
  if (status === 'returned' && nAuto > 0) {
    const r2 = await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND phone=$2 AND status='returned'`, [tid, o.phone]);
    if (r2.n >= nAuto) await addBlock(req, 'phone', o.phone, `Auto: ${r2.n} returned orders`);
  }
}
r.post('/orders/:id(\\d+)/status', mw.perm('orders'), async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (o) await changeStatus(req, o, req.body.status, String(req.body.note || '').slice(0, 300));
    res.go('/admin/orders/' + req.params.id);
  } catch (e) { next(e); }
});
r.post('/orders/bulk', mw.perm('orders'), async (req, res, next) => {
  try {
    const ids = [].concat(req.body.ids || []).map((x) => U.int(x)).filter(Boolean);
    for (const id of ids) {
      const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), id]);
      if (o) await changeStatus(req, o, req.body.status, 'Bulk update');
    }
    res.go('/admin/orders');
  } catch (e) { next(e); }
});
r.post('/orders/:id(\\d+)/payment', mw.perm('orders'), async (req, res, next) => {
  try {
    const st = ['unpaid', 'partial', 'paid'].includes(req.body.payment_status) ? req.body.payment_status : 'unpaid';
    await req.tdb.q('UPDATE orders SET payment_status=$1, advance_paid=$2, payment_trx=COALESCE(NULLIF($3,\'\'),payment_trx), updated_at=now() WHERE tenant_id=$4 AND id=$5',
      [st, U.num(req.body.advance_paid), String(req.body.payment_trx || '').slice(0, 40), T(req), req.params.id]);
    await log(req, 'order.payment', `#${req.params.id} ${st}`);
    res.go('/admin/orders/' + req.params.id);
  } catch (e) { next(e); }
});
r.post('/orders/:id(\\d+)/edit', mw.perm('orders'), async (req, res, next) => {
  try {
    const b = req.body;
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!o) return res.go('/admin/orders');
    const delivery = U.num(b.delivery_charge, Number(o.delivery_charge)), discount = U.num(b.discount, Number(o.discount));
    await req.tdb.q(`UPDATE orders SET name=$1, phone=$2, address=$3, note=$4, delivery_charge=$5, discount=$6, total=subtotal-$6+$5, updated_at=now() WHERE tenant_id=$7 AND id=$8`,
      [String(b.name || o.name).slice(0, 80), U.normPhone(b.phone) || o.phone, String(b.address || o.address).slice(0, 400), String(b.note || '').slice(0, 500), delivery, discount, T(req), o.id]);
    await log(req, 'order.edit', '#' + o.order_no);
    res.go('/admin/orders/' + o.id);
  } catch (e) { next(e); }
});
async function bookOne(req, o, courier, meta, secrets) {
  const C = couriersSvc.COURIERS[courier];
  if (!C) throw new Error('Choose a courier.');
  if (o.consignment_id && C.api) throw new Error(`Already booked with ${o.courier} (${o.tracking_code}).`);
  const items = (await req.tdb.q('SELECT name, variant_name, qty FROM order_items WHERE tenant_id=$1 AND order_id=$2', [T(req), o.id])).rows;
  const full = { ...o, items_text: items.map((i) => `${i.name}${i.variant_name ? ' (' + i.variant_name + ')' : ''} x${i.qty}`).join(', ') };
  meta.qty = meta.qty || items.reduce((a, i) => a + i.qty, 0);
  const bk = await couriersSvc.book(courier, secrets, full, meta);
  const keep = { ...meta }; delete keep.tracking_code;
  await req.tdb.q(`UPDATE orders SET courier=$1, consignment_id=$2, tracking_code=$3, courier_meta=$4, courier_status=$5, courier_charge=$6, shipped_at=COALESCE(shipped_at, now()),
      district=COALESCE(NULLIF($7,''),district), thana=COALESCE(NULLIF($8,''),thana), area=COALESCE(NULLIF($9,''),area), updated_at=now() WHERE tenant_id=$10 AND id=$11`,
  [courier, bk.consignment_id, bk.tracking_code, JSON.stringify(keep), C.api ? 'booked' : 'manual', Number(bk.charge || meta.charge || 0), meta.district || '', meta.thana || '', meta.area || '', T(req), o.id]);
  if (!['shipped', 'delivered'].includes(o.status)) await changeStatus(req, { ...o, tracking_code: bk.tracking_code, courier }, 'shipped', `Sent to ${C.name}${bk.tracking_code ? ' (' + bk.tracking_code + ')' : ''}`);
  else await req.tdb.q('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [T(req), o.id, o.status, `Courier: ${C.name} ${bk.tracking_code || ''}`, req.user.name]);
  return bk;
}
function metaFromBody(b) {
  const m = {};
  ['city_id', 'zone_id', 'area_id', 'district', 'thana', 'area', 'area_name', 'city_name', 'zone_name', 'note', 'item', 'tracking_code'].forEach((k) => { if (b[k] != null && b[k] !== '') m[k] = String(b[k]).slice(0, 200); });
  if (b.weight) m.weight = Math.max(0.1, Math.min(50, U.num(b.weight, 0.5)));
  if (b.cod !== undefined && b.cod !== '') m.cod = Math.max(0, U.num(b.cod));
  if (b.charge) m.charge = Math.max(0, U.num(b.charge));
  if (b.express) m.express = true;
  return m;
}
r.post('/orders/:id(\\d+)/courier', mw.perm('orders'), mw.feature('courier'), async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!o) return res.go('/admin/orders');
    if (req.body.manual) { // old form: just save courier name + tracking
      const c = couriersSvc.COURIERS[req.body.courier] ? req.body.courier : String(req.body.courier || '').slice(0, 30);
      await req.tdb.q('UPDATE orders SET courier=$1, tracking_code=$2, courier_status=$3, updated_at=now() WHERE tenant_id=$4 AND id=$5', [c, String(req.body.tracking_code || '').slice(0, 60), 'manual', T(req), o.id]);
      await log(req, 'order.courier_manual', `#${o.order_no} ${c}`);
      return res.go('/admin/orders/' + o.id);
    }
    try {
      const bk = await bookOne(req, o, req.body.courier, metaFromBody(req.body), await secretsOf(req));
      await log(req, 'order.courier', `#${o.order_no} ${req.body.courier} ${bk.tracking_code || ''}`);
      req.flash('ok', `Sent to ${couriersSvc.COURIERS[req.body.courier].name}.${bk.tracking_code ? ' Tracking: ' + bk.tracking_code : ''}`);
    } catch (e) { req.flash('err', 'Courier booking failed: ' + e.message); }
    res.go('/admin/orders/' + o.id);
  } catch (e) { next(e); }
});
r.post('/orders/:id(\\d+)/courier-cancel', mw.perm('orders'), async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (o) {
      await req.tdb.q(`UPDATE orders SET courier=NULL, consignment_id=NULL, tracking_code=NULL, courier_status=NULL, updated_at=now() WHERE tenant_id=$1 AND id=$2`, [T(req), o.id]);
      await req.tdb.q('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [T(req), o.id, o.status, `Courier removed (${o.courier || ''} ${o.tracking_code || ''}). Cancel it in the courier panel too if it was booked.`, req.user.name]);
      req.flash('ok', 'Courier removed from this order. If it was booked by API, cancel it in the courier\'s own panel too.');
    }
    res.go('/admin/orders/' + req.params.id);
  } catch (e) { next(e); }
});
async function syncOne(req, o, secrets) {
  const st = await couriersSvc.status(o.courier, secrets, o).catch(() => null);
  if (!st) return null;
  await req.tdb.q('UPDATE orders SET courier_status=$1, updated_at=now() WHERE tenant_id=$2 AND id=$3', [String(st).slice(0, 60), T(req), o.id]);
  const to = couriersSvc.mapStatus(st);
  if (to && to !== o.status && !(to === 'shipped' && ['delivered', 'returned'].includes(o.status))) await changeStatus(req, o, to, 'Courier: ' + st);
  return st;
}
r.post('/orders/:id(\\d+)/courier-sync', mw.perm('orders'), async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (o && o.consignment_id) {
      const st = await syncOne(req, o, await secretsOf(req));
      if (st) req.flash('ok', 'Courier status: ' + st); else req.flash('err', 'Could not read the status from the courier.');
    }
    res.go('/admin/orders/' + req.params.id);
  } catch (e) { next(e); }
});
r.post('/orders/sync-couriers', mw.perm('orders'), async (req, res, next) => {
  try {
    const secrets = await secretsOf(req);
    const rows = (await req.tdb.q(`SELECT * FROM orders WHERE tenant_id=$1 AND consignment_id IS NOT NULL AND status='shipped' ORDER BY id DESC LIMIT 60`, [T(req)])).rows;
    let n = 0;
    for (const o of rows) { if (await syncOne(req, o, secrets)) n++; }
    req.flash('ok', `Checked ${rows.length} shipped parcel(s); ${n} status update(s) read from the couriers.`);
    res.go('/admin/orders?status=shipped');
  } catch (e) { next(e); }
});
r.post('/orders/bulk-courier', mw.perm('orders'), mw.feature('courier'), async (req, res, next) => {
  try {
    const ids = [].concat(req.body.ids || []).map((x) => U.int(x)).filter(Boolean).slice(0, 100);
    const courier = req.body.courier; const C = couriersSvc.COURIERS[courier];
    if (!C || !ids.length) { req.flash('err', 'Select orders and a courier.'); return res.go('/admin/orders'); }
    const secrets = await secretsOf(req);
    let okN = 0; const errs = [];
    for (const id of ids) {
      const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), id]);
      if (!o || o.consignment_id || ['cancelled', 'returned', 'delivered'].includes(o.status)) continue;
      const meta = { ...(o.courier_meta || {}), district: o.district, thana: o.thana, area: o.area };
      if (['pathao', 'carrybee', 'redx'].includes(courier) && !(meta.zone_id || meta.area_id)) { errs.push(`#${o.order_no}: open the order and choose the ${C.name} area`); continue; }
      try { await bookOne(req, o, courier, meta, secrets); okN++; } catch (e) { errs.push(`#${o.order_no}: ${e.message}`); }
    }
    await log(req, 'order.bulk_courier', `${courier} ${okN}/${ids.length}`);
    req.flash(errs.length ? 'err' : 'ok', `${okN} order(s) sent to ${C.name}.` + (errs.length ? ' Not sent: ' + errs.slice(0, 6).join(' · ') : ''));
    res.go('/admin/orders');
  } catch (e) { next(e); }
});
r.post('/orders/:id(\\d+)/meta', mw.perm('orders'), async (req, res, next) => {
  try {
    const b = req.body;
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!o) return res.go('/admin/orders');
    const call = Object.prototype.hasOwnProperty.call(CALL_STATUSES, b.call_status || '') ? (b.call_status || null) : o.call_status;
    await req.tdb.q(`UPDATE orders SET call_status=$1, admin_note=$2, tags=$3, source=$4, assigned_to=$5, updated_at=now() WHERE tenant_id=$6 AND id=$7`,
      [call, String(b.admin_note || '').slice(0, 1000) || null, String(b.tags || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8).join(',') || null,
        SOURCES.includes(b.source) ? b.source : o.source, U.int(b.assigned_to) || null, T(req), o.id]);
    if (call && call !== o.call_status) await req.tdb.q('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [T(req), o.id, o.status, 'Call: ' + CALL_STATUSES[call], req.user.name]);
    if (call === 'fake' && req.body.block_fake) await addBlock(req, 'phone', o.phone, 'Fake order #' + o.order_no);
    req.flash('ok', 'Saved.');
    res.go('/admin/orders/' + o.id);
  } catch (e) { next(e); }
});
r.post('/orders/:id(\\d+)/cod', mw.perm('orders'), async (req, res, next) => {
  try {
    await req.tdb.q('UPDATE orders SET cod_received=NOT cod_received, updated_at=now() WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    res.go(req.body.back === 'list' ? '/admin/orders?cod=pending' : '/admin/orders/' + req.params.id);
  } catch (e) { next(e); }
});
// ---------------- invoices & money receipts (orders and bookings) ----------------
const docsSvc = require('../services/docs');
async function renderDoc(req, res, o, items, { mode, opt, back }) {
  const S = req.ctx.settings || {};
  const q = req.query;
  const type = q.type === 'receipt' ? 'receipt' : 'invoice';
  const design = docsSvc.DESIGNS[q.design] ? q.design : (docsSvc.DESIGNS[opt.design] ? opt.design : 'classic');
  const paper = docsSvc.PAPERS[q.paper] ? q.paper : (docsSvc.PAPERS[opt.paper] ? opt.paper : 'a4');
  const autoLang = S.lang_mode === 'bn' || (S.lang_mode === 'both' && S.default_lang === 'bn') ? 'bn' : 'en';
  const lang = ['en', 'bn'].includes(q.lang) ? q.lang : (['en', 'bn'].includes(opt.lang) ? opt.lang : autoLang);
  const storeUrl = req.protocol + '://' + req.get('host') + (res.locals.base || '');
  const link = o.id ? storeUrl + '/receipt/' + docsSvc.code(T(req), o.id) + (type === 'receipt' ? '?type=receipt' : '') : storeUrl;
  const d = docsSvc.build({ o, items, store: S, theme: req.ctx.theme, tenant: req.tenant, type, lang, opt, link });
  const qr = opt.show_qr !== false && o.id ? await require('qrcode').toDataURL(link, { margin: 0, width: 180 }) : (opt.show_qr !== false ? await require('qrcode').toDataURL(storeUrl, { margin: 0, width: 180 }) : null);
  res.render('shared/doc', { d, design, paper, mode, qr, link, back: back || (res.locals.base || '') + '/admin/orders', settingsUrl: (res.locals.base || '') + '/admin/settings?tab=invoice',
    waNum: o.phone || '', msg: docsSvc.message(d, opt), DESIGNS: docsSvc.DESIGNS, PAPERS: docsSvc.PAPERS, autoprint: q.print === '1' });
}
r.get('/orders/:id(\\d+)/doc', mw.perm('orders'), async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!o) return res.go('/admin/orders');
    const items = (await req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2 ORDER BY id', [T(req), o.id])).rows;
    const back = (res.locals.base || '') + (o.kind === 'booking' ? '/admin/bookings/' + o.id : '/admin/orders/' + o.id);
    await renderDoc(req, res, o, items, { mode: 'admin', opt: docsSvc.settingsOf(req.ctx.settings), back });
  } catch (e) { next(e); }
});
// live preview for Settings → Invoices & receipts (made-up order, unsaved settings from the form)
r.get('/docs/sample', mw.perm('settings'), async (req, res, next) => {
  try {
    const q = req.query, opt = { ...docsSvc.settingsOf(req.ctx.settings) };
    const bool = (k) => { if (q[k] !== undefined) opt[k] = q[k] === '1'; };
    ['show_logo', 'show_address', 'show_qr', 'show_payment', 'show_words', 'show_signature', 'show_note'].forEach(bool);
    ['title', 'title_bn', 'receipt_title', 'receipt_title_bn', 'note', 'note_bn', 'terms', 'terms_bn', 'signature_label', 'signature_label_bn', 'prefix'].forEach((k) => { if (q[k] !== undefined) opt[k] = String(q[k]).slice(0, 600); });
    if (q.color !== undefined) opt.color = /^#[0-9a-f]{6}$/i.test(q.color) ? q.color : '';
    const { o, items } = docsSvc.sample();
    await renderDoc(req, res, o, items, { mode: 'bare', opt });
  } catch (e) { next(e); }
});
r.get('/orders/:id(\\d+)/invoice', mw.perm('orders'), async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!o) return res.go('/admin/orders');
    if (req.query.slip !== '1') return res.go('/admin/orders/' + o.id + '/doc?type=invoice');
    const items = (await req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2', [T(req), o.id])).rows;
    res.render('admin/invoice', { title: 'Invoice #' + o.order_no, o, items, slip: req.query.slip === '1' });
  } catch (e) { next(e); }
});

// ---------------- blocking (phone, IP, device) ----------------
async function addBlock(req, kind, value, reason) {
  kind = ['phone', 'ip', 'device'].includes(kind) ? kind : 'phone';
  value = kind === 'phone' ? U.normPhone(value) : String(value || '').trim().slice(0, 100);
  if (!value || (kind === 'phone' && !U.validPhone(value))) return false;
  await req.tdb.q(`INSERT INTO blocklist(tenant_id,kind,value,reason,created_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id,kind,value) DO UPDATE SET reason=EXCLUDED.reason`,
    [T(req), kind, value, String(reason || '').slice(0, 200) || null, req.user ? req.user.name : 'system']);
  if (kind === 'phone') await req.tdb.q(`INSERT INTO customers(tenant_id,phone,blacklisted,blacklist_reason) VALUES ($1,$2,true,$3) ON CONFLICT (tenant_id,phone) DO UPDATE SET blacklisted=true, blacklist_reason=EXCLUDED.blacklist_reason`, [T(req), value, String(reason || '').slice(0, 200) || null]);
  await log(req, 'block.add', `${kind} ${value}`);
  return true;
}
r.get('/blocked', mw.perm('customers'), async (req, res, next) => {
  try {
    const rows = (await req.tdb.q('SELECT * FROM blocklist WHERE tenant_id=$1 ORDER BY id DESC LIMIT 1000', [T(req)])).rows;
    res.render('admin/blocked', { title: 'Blocked customers', rows });
  } catch (e) { next(e); }
});
r.post('/blocked', mw.perm('customers'), async (req, res, next) => {
  try {
    const b = req.body;
    if (b.action === 'remove') {
      const row = await req.tdb.one('DELETE FROM blocklist WHERE tenant_id=$1 AND id=$2 RETURNING *', [T(req), U.int(b.id)]);
      if (row && row.kind === 'phone') await req.tdb.q('UPDATE customers SET blacklisted=false, blacklist_reason=NULL WHERE tenant_id=$1 AND phone=$2', [T(req), row.value]);
      if (row) await log(req, 'block.remove', `${row.kind} ${row.value}`);
      req.flash('ok', 'Unblocked.');
    } else {
      const okb = await addBlock(req, b.kind, b.value, b.reason);
      req.flash(okb ? 'ok' : 'err', okb ? 'Blocked. They cannot place orders on your store any more.' : 'Enter a valid phone number, IP address or device ID.');
    }
    const back = U.safePath(String(b.back || ''), '');
    res.go(back.startsWith('/admin/') ? back : '/admin/blocked');
  } catch (e) { next(e); }
});

// ---------------- customers ----------------
r.get('/customers', mw.perm('customers'), async (req, res, next) => {
  try {
    const { page, limit, offset } = U.paginate(req, 40);
    const R = U.dateRange(req, 'all');
    const params = [T(req)]; const where = ['c.tenant_id=$1'];
    if (req.query.q) { params.push('%' + req.query.q + '%'); where.push(`(c.name ILIKE $${params.length} OR c.phone ILIKE $${params.length} OR c.address ILIKE $${params.length})`); }
    if (req.query.bl) where.push('c.blacklisted');
    const seg = req.query.seg;
    if (seg === 'repeat') where.push('c.order_count >= 2');
    if (seg === 'new') where.push('c.order_count <= 1');
    if (seg === 'vip') where.push('c.total_spent >= 10000');
    if (seg === 'risky') where.push(`EXISTS (SELECT 1 FROM orders o WHERE o.tenant_id=c.tenant_id AND o.phone=c.phone AND o.status IN ('returned','cancelled'))`);
    if (seg === 'sleeping') where.push(`NOT EXISTS (SELECT 1 FROM orders o WHERE o.tenant_id=c.tenant_id AND o.phone=c.phone AND o.created_at > now() - interval '90 days') AND c.order_count > 0`);
    if (R.key !== 'all') where.push(U.rangeSql('c.created_at', R, params));
    const W = where.join(' AND ');
    const sort = req.query.sort === 'spent' ? 'c.total_spent DESC' : req.query.sort === 'orders' ? 'c.order_count DESC' : req.query.sort === 'last' ? 'last_order DESC NULLS LAST' : 'c.id DESC';
    const total = (await req.tdb.one(`SELECT count(*)::int n FROM customers c WHERE ${W}`, params)).n;
    const sel = `SELECT c.*, (SELECT max(created_at) FROM orders o WHERE o.tenant_id=c.tenant_id AND o.phone=c.phone) AS last_order,
      (SELECT count(*) FROM orders o WHERE o.tenant_id=c.tenant_id AND o.phone=c.phone AND o.status IN ('returned','cancelled'))::int bad,
      (SELECT count(*) FROM orders o WHERE o.tenant_id=c.tenant_id AND o.phone=c.phone AND o.status='delivered')::int good FROM customers c WHERE ${W}`;
    if (req.query.export) {
      const rows = (await req.tdb.q(`${sel} ORDER BY ${sort} LIMIT 50000`, params)).rows;
      return res.type('text/csv').attachment('customers.csv').send('﻿' + toCsv(['name', 'phone', 'email', 'address', 'district', 'order_count', 'good', 'bad', 'total_spent', 'points', 'last_order', 'tags', 'note'], rows));
    }
    params.push(limit, offset);
    const rows = (await req.tdb.q(`${sel} ORDER BY ${sort} LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    res.render('admin/customers', { title: 'Customers', rows, total, page, pages: Math.ceil(total / limit), query: req.query, R, waTemplates: waTemplates(req) });
  } catch (e) { next(e); }
});
r.get('/customers/:id(\\d+)', mw.perm('customers'), async (req, res, next) => {
  try {
    const c = await req.tdb.one('SELECT * FROM customers WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!c) return res.go('/admin/customers');
    const orders = (await req.tdb.q('SELECT * FROM orders WHERE tenant_id=$1 AND phone=$2 ORDER BY id DESC', [T(req), c.phone])).rows;
    const ips = [...new Set(orders.map((o) => o.ip).filter(Boolean))].slice(0, 5);
    const devices = [...new Set(orders.map((o) => o.device_id).filter(Boolean))].slice(0, 5);
    const blocks = (await req.tdb.q('SELECT * FROM blocklist WHERE tenant_id=$1 AND ((kind=\'phone\' AND value=$2) OR (kind=\'ip\' AND value = ANY($3)) OR (kind=\'device\' AND value = ANY($4)))', [T(req), c.phone, ips, devices])).rows;
    const ps = await platform.settings();
    const net = ps.network_check === '1' && req.ctx.features.network_check ? await networkCheck(c.phone) : null;
    res.render('admin/customer', { title: c.name || c.phone, c, orders, ips, devices, blocks, net, waTemplates: waTemplates(req) });
  } catch (e) { next(e); }
});
r.post('/customers/:id(\\d+)', mw.perm('customers'), async (req, res, next) => {
  try {
    const c = await req.tdb.one('SELECT * FROM customers WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!c) return res.go('/admin/customers');
    const bl = req.body.blacklisted === '1';
    await req.tdb.q('UPDATE customers SET points=$1, name=COALESCE(NULLIF($2,\'\'),name), note=$3, tags=$4, address=COALESCE(NULLIF($5,\'\'),address), email=NULLIF($6,\'\') WHERE tenant_id=$7 AND id=$8',
      [U.int(req.body.points, c.points), String(req.body.name || ''), String(req.body.note || '').slice(0, 1000) || null, String(req.body.tags || '').slice(0, 200) || null,
        String(req.body.address || '').slice(0, 400), String(req.body.email || '').slice(0, 120), T(req), c.id]);
    if (bl && !c.blacklisted) await addBlock(req, 'phone', c.phone, req.body.reason || 'Blocked from customer page');
    if (!bl && c.blacklisted) {
      await req.tdb.q('UPDATE customers SET blacklisted=false, blacklist_reason=NULL WHERE tenant_id=$1 AND id=$2', [T(req), c.id]);
      await req.tdb.q(`DELETE FROM blocklist WHERE tenant_id=$1 AND kind='phone' AND value=$2`, [T(req), c.phone]);
      await log(req, 'block.remove', 'phone ' + c.phone);
    }
    if (bl && c.blacklisted) await req.tdb.q('UPDATE customers SET blacklist_reason=$1 WHERE tenant_id=$2 AND id=$3', [String(req.body.reason || '').slice(0, 200), T(req), c.id]);
    req.flash('ok', 'Customer saved.');
    res.go('/admin/customers/' + c.id);
  } catch (e) { next(e); }
});
r.post('/blacklist/add', mw.perm('customers'), async (req, res, next) => {
  try {
    const okb = await addBlock(req, 'phone', req.body.phone, req.body.reason);
    req.flash(okb ? 'ok' : 'err', okb ? 'Number blocked.' : 'Enter a valid mobile number.');
    res.go('/admin/customers?bl=1');
  } catch (e) { next(e); }
});

// ---------------- abandoned carts ----------------
const CART_STATUSES = { new: 'New', called: 'Called', no_answer: 'No answer', will_order: 'Will order', not_interested: 'Not interested', converted: 'Ordered' };
r.get('/abandoned', mw.perm('orders'), mw.feature('abandoned_cart'), async (req, res, next) => {
  try {
    const R = U.dateRange(req, '30d');
    const params = [T(req)]; const where = ['tenant_id=$1', U.rangeSql('updated_at', R, params)];
    const st = req.query.st || 'open';
    if (st === 'open') where.push(`NOT recovered AND status NOT IN ('not_interested','converted')`);
    else if (st === 'recovered') where.push(`(recovered OR status='converted')`);
    else if (CART_STATUSES[st]) { params.push(st); where.push(`status=$${params.length}`); }
    if (req.query.q) { params.push('%' + req.query.q + '%'); where.push(`(phone ILIKE $${params.length} OR name ILIKE $${params.length})`); }
    const rows = (await req.tdb.q(`SELECT a.*, (SELECT count(*) FROM orders o WHERE o.tenant_id=a.tenant_id AND o.phone=a.phone)::int orders FROM abandoned_carts a WHERE ${where.join(' AND ')} ORDER BY updated_at DESC LIMIT 300`, params)).rows;
    const sp = [T(req)]; const sw = U.rangeSql('updated_at', R, sp);
    const stats = await req.tdb.one(`SELECT count(*)::int total, count(*) FILTER (WHERE recovered OR status='converted')::int rec,
        COALESCE(sum(total) FILTER (WHERE NOT recovered AND status<>'converted'),0)::float lost, COALESCE(sum(total) FILTER (WHERE recovered OR status='converted'),0)::float won,
        count(*) FILTER (WHERE contacted OR status<>'new')::int contacted FROM abandoned_carts WHERE tenant_id=$1 AND ${sw}`, sp);
    res.render('admin/abandoned', { title: 'Abandoned carts', rows, stats, R, query: req.query, st, CART_STATUSES, waTemplates: waTemplates(req) });
  } catch (e) { next(e); }
});
r.post('/abandoned/:id(\\d+)', mw.perm('orders'), async (req, res, next) => {
  try {
    const id = U.int(req.params.id), b = req.body;
    if (b.action === 'delete') await req.tdb.q('DELETE FROM abandoned_carts WHERE tenant_id=$1 AND id=$2', [T(req), id]);
    else if (b.action === 'status' && CART_STATUSES[b.status]) {
      await req.tdb.q(`UPDATE abandoned_carts SET status=$1, contacted=true, contacted_at=now(), attempts=attempts+CASE WHEN $1 IN ('called','no_answer') THEN 1 ELSE 0 END, note=COALESCE(NULLIF($2,''),note) WHERE tenant_id=$3 AND id=$4`,
        [b.status, String(b.note || '').slice(0, 500), T(req), id]);
    } else if (b.action === 'block') {
      const a = await req.tdb.one('SELECT phone FROM abandoned_carts WHERE tenant_id=$1 AND id=$2', [T(req), id]);
      if (a) { await addBlock(req, 'phone', a.phone, 'Blocked from abandoned carts'); await req.tdb.q(`UPDATE abandoned_carts SET status='not_interested' WHERE tenant_id=$1 AND id=$2`, [T(req), id]); }
    } else await req.tdb.q('UPDATE abandoned_carts SET contacted=NOT contacted, contacted_at=now() WHERE tenant_id=$1 AND id=$2', [T(req), id]);
    const back = U.safePath(String(b.back || ''), '');
    res.go(back.startsWith('/admin/abandoned') ? back : '/admin/abandoned');
  } catch (e) { next(e); }
});

// ---------------- discounts / coupons ----------------
r.get('/discounts', mw.perm('marketing'), async (req, res, next) => {
  try {
    const rows = (await req.tdb.q('SELECT * FROM coupons WHERE tenant_id=$1 ORDER BY id DESC', [T(req)])).rows;
    const flash = (await req.tdb.q(`SELECT id,name,flash_ends_at,price,sale_price FROM products WHERE tenant_id=$1 AND flash_ends_at > now() ORDER BY flash_ends_at`, [T(req)])).rows;
    res.render('admin/discounts', { title: 'Discounts & coupons', rows, flashProducts: flash, edit: rows.find((x) => String(x.id) === req.query.edit) || null });
  } catch (e) { next(e); }
});
r.post('/coupons', mw.perm('marketing'), mw.feature('coupons'), async (req, res, next) => {
  try {
    const b = req.body; const id = U.int(b.id);
    const code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30);
    if (!code || !(U.num(b.value) > 0)) { req.flash('err', 'Code and value are required.'); return res.go('/admin/discounts'); }
    const type = ['percent', 'fixed', 'cashback'].includes(b.type) ? b.type : 'percent';
    const vals = [code, type, U.num(b.value), U.num(b.min_order), b.max_discount ? U.num(b.max_discount) : null, b.max_uses ? U.int(b.max_uses) : null, U.int(b.per_customer, 1),
      b.starts_at ? new Date(b.starts_at + '+06:00') : null, b.expires_at ? new Date(b.expires_at + '+06:00') : null, b.active !== '0'];
    if (id) await req.tdb.q('UPDATE coupons SET code=$1,type=$2,value=$3,min_order=$4,max_discount=$5,max_uses=$6,per_customer=$7,starts_at=$8,expires_at=$9,active=$10 WHERE tenant_id=$11 AND id=$12', [...vals, T(req), id]);
    else await req.tdb.q('INSERT INTO coupons(code,type,value,min_order,max_discount,max_uses,per_customer,starts_at,expires_at,active,tenant_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (tenant_id,code) DO NOTHING', [...vals, T(req)]);
    await log(req, 'coupon.save', code);
    req.flash('ok', 'Coupon saved.');
    res.go('/admin/discounts');
  } catch (e) { next(e); }
});
r.post('/coupons/:id(\\d+)/delete', mw.perm('marketing'), async (req, res, next) => {
  try { await req.tdb.q('DELETE FROM coupons WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]); res.go('/admin/discounts'); } catch (e) { next(e); }
});

// ---------------- banners, pages, reviews ----------------
r.get('/banners', mw.perm('marketing'), async (req, res, next) => {
  try {
    const edit = req.query.edit ? await req.tdb.one('SELECT * FROM banners WHERE tenant_id=$1 AND id=$2', [T(req), U.int(req.query.edit)]) : null;
    res.render('admin/banners', { title: 'Banners & sliders', edit, cats: (await req.tdb.q('SELECT id, name FROM categories WHERE tenant_id=$1 ORDER BY sort, id', [T(req)])).rows,
      rows: (await req.tdb.q(`SELECT b.*, c.name AS cat_name FROM banners b LEFT JOIN categories c ON c.id=b.category_id WHERE b.tenant_id=$1 ORDER BY array_position(ARRAY['hero','middle','category','product','promo'], b.position), b.sort, b.id`, [T(req)])).rows });
  } catch (e) { next(e); }
});
r.post('/banners', mw.perm('marketing'), ...up(upload.single('image')), async (req, res, next) => {
  try {
    const b = req.body; const id = U.int(b.id);
    let image = null;
    if (req.file) { try { image = await saveImage(req.tenant, req.ctx.quotas, req.file, { maxWidth: 1800 }); } catch (e) { req.flash('err', e.message); return res.go('/admin/banners'); } }
    const link = String(b.link || '').trim();
    const safeLink = /^(\/|https?:\/\/)/.test(link) ? link.slice(0, 300) : '/shop';
    const pos = ['hero', 'middle', 'promo', 'category', 'product'].includes(b.position) ? b.position : 'hero';
    let catId = U.int(b.category_id) || null;
    if (catId && !(await req.tdb.one('SELECT id FROM categories WHERE tenant_id=$1 AND id=$2', [T(req), catId]))) catId = null;
    const tb = String(b.title_bn || '').slice(0, 120) || null, sb = String(b.subtitle_bn || '').slice(0, 240) || null;
    if (id) await req.tdb.q('UPDATE banners SET title=$1, subtitle=$2, link=$3, position=$4, sort=$5, active=$6, image=COALESCE($7,image), title_bn=$10, subtitle_bn=$11, category_id=$12 WHERE tenant_id=$8 AND id=$9',
      [String(b.title || '').slice(0, 120), String(b.subtitle || '').slice(0, 240), safeLink, pos, U.int(b.sort), b.active !== '0', image, T(req), id, tb, sb, catId]);
    else await req.tdb.q('INSERT INTO banners(tenant_id,title,subtitle,link,position,sort,image,title_bn,subtitle_bn,category_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [T(req), String(b.title || '').slice(0, 120), String(b.subtitle || '').slice(0, 240), safeLink, pos, U.int(b.sort), image, tb, sb, catId]);
    mw.bust(T(req));
    res.go('/admin/banners');
  } catch (e) { next(e); }
});
r.post('/banners/:id(\\d+)/delete', mw.perm('marketing'), async (req, res, next) => {
  try { const b = await req.tdb.one('DELETE FROM banners WHERE tenant_id=$1 AND id=$2 RETURNING image', [T(req), req.params.id]); if (b && b.image) await deleteImage(T(req), b.image); res.go('/admin/banners'); } catch (e) { next(e); }
});
r.get('/pages', mw.perm('settings'), async (req, res, next) => {
  try {
    const rows = (await req.tdb.q('SELECT * FROM pages WHERE tenant_id=$1 ORDER BY id', [T(req)])).rows;
    res.render('admin/pages', { title: 'Pages', rows, edit: rows.find((x) => String(x.id) === req.query.edit) || (req.query.new ? {} : null) });
  } catch (e) { next(e); }
});
r.post('/pages', mw.perm('settings'), async (req, res, next) => {
  try {
    const b = req.body; const id = U.int(b.id);
    const title = String(b.title || '').trim().slice(0, 120);
    if (!title) return res.go('/admin/pages');
    if (b.action === 'delete' && id) await req.tdb.q('DELETE FROM pages WHERE tenant_id=$1 AND id=$2', [T(req), id]);
    else if (id) await req.tdb.q('UPDATE pages SET title=$1, slug=$2, body=$3, active=$4, title_bn=COALESCE($7,title_bn), body_bn=COALESCE($8,body_bn) WHERE tenant_id=$5 AND id=$6', [title, U.slugify(b.slug || title), U.sanitizeHtml(b.body), b.active !== '0', T(req), id, String(b.title_bn || '').trim() || null, b.body_bn ? U.sanitizeHtml(b.body_bn) : null]);
    else await req.tdb.q('INSERT INTO pages(tenant_id,title,slug,body,title_bn,body_bn) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [T(req), title, U.slugify(b.slug || title), U.sanitizeHtml(b.body), String(b.title_bn || '').trim() || null, b.body_bn ? U.sanitizeHtml(b.body_bn) : null]);
    res.go('/admin/pages');
  } catch (e) { next(e); }
});
r.get('/reviews', mw.perm('products'), mw.feature('reviews'), async (req, res, next) => {
  try {
    const rows = (await req.tdb.q('SELECT r.*, p.name AS product FROM reviews r JOIN products p ON p.id=r.product_id AND p.tenant_id=r.tenant_id WHERE r.tenant_id=$1 ORDER BY r.approved, r.id DESC LIMIT 300', [T(req)])).rows;
    res.render('admin/reviews', { title: 'Reviews', rows });
  } catch (e) { next(e); }
});
r.post('/reviews/:id(\\d+)', mw.perm('products'), async (req, res, next) => {
  try {
    if (req.body.action === 'delete') await req.tdb.q('DELETE FROM reviews WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    else await req.tdb.q('UPDATE reviews SET approved=NOT approved WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    res.go('/admin/reviews');
  } catch (e) { next(e); }
});
r.post('/reviews/add', mw.perm('products'), ...up(upload.single('image')), async (req, res, next) => {
  try {
    // owner can add a review collected by phone / Facebook, with a photo
    let image = null;
    if (req.file) { try { image = await saveImage(req.tenant, req.ctx.quotas, req.file, { maxWidth: 800 }); } catch (e) { req.flash('err', e.message); } }
    const p = await req.tdb.one('SELECT id FROM products WHERE tenant_id=$1 AND id=$2', [T(req), U.int(req.body.product_id)]);
    if (p) await req.tdb.q('INSERT INTO reviews(tenant_id,product_id,name,rating,body,image,approved) VALUES ($1,$2,$3,$4,$5,$6,true)', [T(req), p.id, String(req.body.name || 'Customer').slice(0, 60), Math.min(5, Math.max(1, U.int(req.body.rating, 5))), String(req.body.body || '').slice(0, 1500), image]);
    res.go('/admin/reviews');
  } catch (e) { next(e); }
});

// ---------------- bookings (service businesses) ----------------
require('./bookings')(r, { T, log, changeStatus, U, db });
require('./content')(r, { T, log, U });
require('./customize')(r, { T, log });

// ---------------- appearance (themes + customize) ----------------
r.get('/appearance', mw.perm('settings'), async (req, res, next) => {
  try {
    const enabled = new Set((await db.q('SELECT key FROM themes WHERE enabled')).rows.map((x) => x.key));
    const st = await req.tdb.one('SELECT theme FROM store_settings WHERE tenant_id=$1', [T(req)]);
    const T2 = require('../themes');
    const cur = THEME_MAP[req.tenant.theme_key];
    const kind = ['shop', 'service'].includes(req.query.k) ? req.query.k : ((cur && cur.kind) || 'shop');
    res.render('admin/appearance', { title: 'Appearance', themes: THEMES.filter((t) => enabled.has(t.key) || t.key === req.tenant.theme_key), categories: CATEGORIES, fonts: FONTS, enFonts: T2.EN_FONTS, bnFonts: T2.BN_FONTS, kind, overrides: st.theme || {}, cat: req.query.c || '' });
  } catch (e) { next(e); }
});
r.post('/appearance/theme', mw.perm('settings'), async (req, res, next) => {
  try {
    const key = req.body.theme;
    if (THEME_MAP[key]) {
      await provision.switchTheme(T(req), key, { resetDesign: !!req.body.reset, replaceSample: !!req.body.samples });
      mw.bust(T(req));
      await log(req, 'theme.switch', key);
      req.flash('ok', `Theme changed to ${THEME_MAP[key].name}. Your products and settings are kept.`);
    }
    res.go('/admin/appearance');
  } catch (e) { next(e); }
});
r.post('/appearance', mw.perm('settings'), ...up(upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'favicon', maxCount: 1 }, { name: 'hero_image', maxCount: 1 }])), async (req, res, next) => {
  try {
    const b = req.body;
    const st = await req.tdb.one('SELECT theme FROM store_settings WHERE tenant_id=$1', [T(req)]);
    const o = st.theme || {}, drop = [];
    const hex = (v) => (/^#[0-9a-fA-F]{6}$/.test(v || '') ? v : undefined);
    o.colors = { primary: hex(b.c_primary), accent: hex(b.c_accent), bg: hex(b.c_bg), text: hex(b.c_text) };
    Object.keys(o.colors).forEach((k) => o.colors[k] === undefined && delete o.colors[k]);
    const T2 = require('../themes');
    o.fonts = {};
    if (T2.EN_FONTS.includes(b.f_heading)) o.fonts.heading = b.f_heading;
    if (T2.EN_FONTS.includes(b.f_body)) o.fonts.body = b.f_body;
    if (T2.BN_FONTS.includes(b.f_bn)) o.fonts.bn = b.f_bn;
    if (['classic', 'boutique', 'tech', 'fresh'].includes(b.layout)) o.layout = b.layout; else delete o.layout;
    o.radius = b.radius === '' ? undefined : Math.min(30, Math.max(0, U.int(b.radius)));
    o.hero = { title: String(b.hero_title || '').slice(0, 120) || undefined, subtitle: String(b.hero_subtitle || '').slice(0, 240) || undefined, cta: String(b.hero_cta || '').slice(0, 30) || undefined,
      title_bn: String(b.hero_title_bn || '').slice(0, 120) || undefined, subtitle_bn: String(b.hero_subtitle_bn || '').slice(0, 240) || undefined, cta_bn: String(b.hero_cta_bn || '').slice(0, 30) || undefined, image: (o.hero || {}).image };
    o.sections = {};
    ['categories', 'flash', 'featured', 'middle', 'catrows', 'newest', 'promo', 'trust', 'reviews', 'steps', 'gallery'].forEach((s) => { o.sections[s] = !!b['s_' + s]; });
    const pick = (v, list, d) => (list.includes(v) ? v : d);
    const order = String(b.order || '').split(',').map((x) => x.trim()).filter((k) => mw.OPT_DEFAULTS.order.includes(k));
    o.opts = {
      landing: mw.LANDING_DESIGNS[b.o_landing] ? b.o_landing : 'classic', hero_mode: pick(b.o_hero_mode, ['auto', 'slider', 'static'], 'auto'), header: pick(b.o_header, ['left', 'center'], 'left'), sticky: !!b.o_sticky, search: !!b.o_search, menu_pos: pick(b.o_menu_pos, ['below', 'header'], 'below'), quick_add: !!b.o_quick_add, cat_rows: !!b.s_catrows,
      cat_row_count: Math.min(8, Math.max(1, U.int(b.o_cat_row_count) || 4)), cols: Math.min(6, Math.max(2, U.int(b.o_cols) || 4)),
      ratio: pick(b.o_ratio, ['square', 'portrait', 'landscape'], 'square'), slider_speed: Math.min(15, Math.max(2, U.int(b.o_slider_speed) || 5)),
      ann_bg: hex(b.o_ann_bg) || '', ann_fg: hex(b.o_ann_fg) || '', order: order.length ? [...new Set(order)] : mw.OPT_DEFAULTS.order
    };
    o.custom_css = String(b.custom_css || '').replace(/[<>]/g, '').replace(/@import/gi, '').replace(/expression\s*\(/gi, '').slice(0, 8000);
    try {
      if (req.files && req.files.logo) { if (o.logo) drop.push(o.logo); o.logo = await saveImage(req.tenant, req.ctx.quotas, req.files.logo[0], { maxWidth: 500 }); }
      if (req.files && req.files.favicon) { if (o.favicon) drop.push(o.favicon); o.favicon = await saveImage(req.tenant, req.ctx.quotas, req.files.favicon[0], { maxWidth: 192 }); }
      if (req.files && req.files.hero_image) { if (o.hero.image) drop.push(o.hero.image); o.hero.image = await saveImage(req.tenant, req.ctx.quotas, req.files.hero_image[0], { maxWidth: 1900 }); }
    } catch (e) { req.flash('err', e.message); }
    if (b.remove_logo) { drop.push(o.logo); o.logo = null; }
    if (b.remove_hero) { drop.push(o.hero.image); o.hero.image = null; }
    await req.tdb.q('UPDATE store_settings SET theme=$1 WHERE tenant_id=$2', [JSON.stringify(o), T(req)]);
    await deleteImages(T(req), drop); // only files nothing else uses
    mw.bust(T(req));
    await log(req, 'theme.customize');
    if (!req.session.flash) req.flash('ok', 'Design saved. Open your store to see it.');
    res.go('/admin/appearance#customize');
  } catch (e) { next(e); }
});

// ---------------- settings ----------------
const SECRET_KEYS = ['capi_token', 'redx_area_id', ...couriersSvc.SECRET_FIELDS];
r.get('/settings', mw.perm('settings'), async (req, res, next) => {
  try {
    const st = await req.tdb.one('SELECT data, secrets FROM store_settings WHERE tenant_id=$1', [T(req)]);
    const sec = U.decrypt(st.secrets);
    const has = Object.fromEntries(SECRET_KEYS.map((k) => [k, !!sec[k]]));
    res.render('admin/settings', { title: 'Settings', s: st.data, has, tab: req.query.tab || (req.ctx.biz.type === 'service' ? 'business' : 'store'), MODES: require('../services/booking').MODES, COURIERS: couriersSvc.COURIERS, connected: couriersSvc.connected(sec), waTemplates: waTemplates(req),
      invDefaults: docsSvc.DEFAULTS, invDesigns: docsSvc.DESIGNS, invPapers: docsSvc.PAPERS, otpOn: await platform.customerOtp(req.tenant) });
  } catch (e) { next(e); }
});
r.post('/settings/:tab', mw.perm('settings'), async (req, res, next) => {
  try {
    const b = req.body, tab = req.params.tab;
    const st = await req.tdb.one('SELECT data, secrets FROM store_settings WHERE tenant_id=$1', [T(req)]);
    const s = st.data || {};
    const sec = U.decrypt(st.secrets);
    const str = (k, n = 200) => { s[k] = String(b[k] || '').trim().slice(0, n); };
    if (tab === 'store') {
      s.wa_float = !!b.wa_float; s.float_call = !!b.float_call; s.float_messenger = !!b.float_messenger; s.float_position = b.float_position === 'left' ? 'left' : 'right';
      ['wa_message', 'wa_message_bn', 'wa_label', 'wa_label_bn'].forEach((k) => str(k, 300));
    }
    if (tab === 'store') { ['store_name', 'tagline', 'phone', 'whatsapp', 'email', 'address', 'facebook', 'instagram', 'youtube', 'tiktok', 'messenger', 'announcement', 'footer_text', 'showroom', 'emi_info'].forEach((k) => str(k, 400)); if (s.store_name) await db.q('UPDATE tenants SET name=$1 WHERE id=$2', [s.store_name, T(req)]); }
    if (tab === 'store' || tab === 'language') ['store_name_bn', 'tagline_bn', 'address_bn', 'announcement_bn', 'footer_text_bn', 'showroom_bn', 'emi_info_bn'].forEach((k) => { if (b[k] !== undefined) str(k, 400); });
    if (tab === 'business') {
      const BS = require('../services/booking');
      s.biz_type = ['shop', 'service', 'both'].includes(b.biz_type) ? b.biz_type : 'shop';
      s.courier_enabled = s.biz_type === 'service' ? false : !!b.courier_enabled;
      const lines = (v, n = 12) => String(v || '').split(/\r?\n/).map((x) => x.trim().slice(0, 80)).filter(Boolean).slice(0, n);
      const hhmm = (v, d) => (/^\d{2}:\d{2}$/.test(String(v || '')) ? v : d);
      const labels = [].concat(b.fl_label || []), lbn = [].concat(b.fl_label_bn || []), types = [].concat(b.fl_type || []), opts = [].concat(b.fl_options || []), reqs = [].concat(b.fl_req || []);
      s.booking = {
        mode: BS.MODES[b.bk_mode] ? b.bk_mode : 'package',
        days: [].concat(b.bk_days || []).map((x) => U.int(x, -1)).filter((x) => x >= 0 && x <= 6),
        open: hhmm(b.bk_open, '10:00'), close: hhmm(b.bk_close, '20:00'),
        slot_minutes: Math.min(480, Math.max(10, U.int(b.bk_slot_minutes, 30))), per_slot: Math.min(100, Math.max(1, U.int(b.bk_per_slot, 1))), per_day: Math.min(500, Math.max(1, U.int(b.bk_per_day, 3))),
        min_notice_hours: Math.min(720, Math.max(0, U.int(b.bk_min_notice_hours, 2))), max_days: Math.min(730, Math.max(1, U.int(b.bk_max_days, 180))),
        closed_dates: String(b.bk_closed_dates || '').split(/[\s,]+/).filter((x) => BS.validDate(x)).slice(0, 100),
        time_options: lines(b.bk_time_options), time_options_bn: lines(b.bk_time_options_bn), time_required: !!b.bk_time_required,
        checkin: String(b.bk_checkin || '').slice(0, 30), checkout: String(b.bk_checkout || '').slice(0, 30),
        advance_type: b.bk_advance_type === 'fixed' ? 'fixed' : 'percent', advance_value: Math.max(0, U.num(b.bk_advance_value)), pay_later: !!b.bk_pay_later,
        ask_address: !!b.bk_ask_address, at_home: !!b.bk_at_home, ask_email: !!b.bk_ask_email,
        date_label: String(b.bk_date_label || '').slice(0, 40), date_label_bn: String(b.bk_date_label_bn || '').slice(0, 40),
        qty_label: String(b.bk_qty_label || '').slice(0, 40), qty_label_bn: String(b.bk_qty_label_bn || '').slice(0, 40),
        fields: labels.map((l, i) => ({ label: String(l || '').trim().slice(0, 80), label_bn: String(lbn[i] || '').trim().slice(0, 80), type: ['text', 'textarea', 'number', 'date', 'select'].includes(types[i]) ? types[i] : 'text', options: String(opts[i] || '').slice(0, 300), required: reqs[i] === '1' })).filter((f) => f.label).slice(0, 10),
        confirm_msg: String(b.bk_confirm_msg || '').slice(0, 600), confirm_msg_bn: String(b.bk_confirm_msg_bn || '').slice(0, 600),
        terms: String(b.bk_terms || '').slice(0, 800), terms_bn: String(b.bk_terms_bn || '').slice(0, 800),
        auto_confirm: !!b.bk_auto_confirm, sms_on_booking: !!b.bk_sms,
        multi_days: !!b.bk_multi_days, book_list: !!b.bk_book_list
      };
      if (!s.booking.days.length) s.booking.days = [0, 1, 2, 3, 4, 5, 6];
      // home page sections follow the business type the first time it changes
      const th = await req.tdb.one('SELECT theme FROM store_settings WHERE tenant_id=$1', [T(req)]);
      const o = th.theme || {};
      if (!o.sections) { o.sections = { ...mw.SECTION_DEFAULTS[s.biz_type === 'service' ? 'service' : 'shop'] }; await req.tdb.q('UPDATE store_settings SET theme=$1 WHERE tenant_id=$2', [JSON.stringify(o), T(req)]); }
    }
    if (tab === 'language') { s.lang_mode = ['en', 'bn', 'both'].includes(b.lang_mode) ? b.lang_mode : 'en'; s.default_lang = b.default_lang === 'bn' ? 'bn' : 'en'; delete s.lang; }
    if (tab === 'delivery') { s.delivery_inside = U.num(b.delivery_inside); s.delivery_outside = U.num(b.delivery_outside); s.free_delivery_above = U.num(b.free_delivery_above); str('inside_city', 40); str('delivery_note', 300); if (b.inside_city_bn !== undefined) str('inside_city_bn', 40); if (b.delivery_note_bn !== undefined) str('delivery_note_bn', 300); }
    if (tab === 'payments') { s.cod = !!b.cod; s.bkash = !!b.bkash; s.nagad = !!b.nagad; s.advance_delivery = !!b.advance_delivery; str('bkash_number', 20); str('nagad_number', 20); str('bkash_type', 20); str('payment_note', 300); if (b.payment_note_bn !== undefined) str('payment_note_bn', 300); }
    if (tab === 'checkout') {
      s.ask_district = !!b.ask_district; s.require_district = !!b.require_district; s.block_duplicates = !!b.block_duplicates;
      s.dup_minutes = Math.max(0, Math.min(1440, U.int(b.dup_minutes, 30))); s.max_orders_per_ip_day = Math.max(0, U.int(b.max_orders_per_ip_day, 0));
      s.auto_block_returns = Math.max(0, Math.min(20, U.int(b.auto_block_returns, 0))); s.risk_block_at = Math.max(20, Math.min(100, U.int(b.risk_block_at, 60)));
      s.otp_checkout = !!b.otp_checkout; s.block_high_risk = !!b.block_high_risk; s.max_orders_per_phone_day = U.int(b.max_orders_per_phone_day, 3); s.order_sms = !!b.order_sms; s.loyalty_rate = U.num(b.loyalty_rate); s.referral_bonus = U.int(b.referral_bonus); s.guest_checkout = true; }
    if (tab === 'marketing') { ['pixel_id', 'tiktok_pixel', 'ga_id', 'capi_test_code', 'gtm_id'].forEach((k) => { s[k] = String(b[k] || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40); }); if (b.capi_token) sec.capi_token = String(b.capi_token).trim(); if (b.clear_capi) delete sec.capi_token; }
    if (tab === 'invoice') {
      const D = docsSvc.DEFAULTS, t = (k, n) => String(b[k] == null ? '' : b[k]).trim().slice(0, n);
      s.inv = {
        design: docsSvc.DESIGNS[b.design] ? b.design : 'classic', paper: docsSvc.PAPERS[b.paper] ? b.paper : 'a4',
        color: b.color_theme ? '' : (/^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : ''), lang: ['auto', 'en', 'bn'].includes(b.lang) ? b.lang : 'auto',
        prefix: t('prefix', 12).replace(/[^A-Za-z0-9/_-]/g, ''),
        show_logo: !!b.show_logo, show_address: !!b.show_address, show_qr: !!b.show_qr, show_payment: !!b.show_payment, show_words: !!b.show_words, show_signature: !!b.show_signature, show_note: !!b.show_note,
        title: t('title', 40), title_bn: t('title_bn', 40), receipt_title: t('receipt_title', 40), receipt_title_bn: t('receipt_title_bn', 40),
        signature_label: t('signature_label', 40) || D.signature_label, signature_label_bn: t('signature_label_bn', 40) || D.signature_label_bn,
        note: t('note', 300), note_bn: t('note_bn', 300), terms: t('terms', 800), terms_bn: t('terms_bn', 800),
        wa_msg: t('wa_msg', 1000) || D.wa_msg, wa_msg_bn: t('wa_msg_bn', 1000) || D.wa_msg_bn
      };
    }
    if (tab === 'seo') { str('meta_title', 120); str('meta_description', 300); str('meta_keywords', 300); if (b.meta_title_bn !== undefined) { str('meta_title_bn', 120); str('meta_description_bn', 300); } }
    if (tab === 'messages') {
      const names = [].concat(b.tpl_name || []), texts = [].concat(b.tpl_text || []);
      s.wa_templates = names.map((n, i) => ({ name: String(n || '').trim().slice(0, 60), text: String(texts[i] || '').trim().slice(0, 1000) })).filter((x) => x.name && x.text).slice(0, 20);
      if (b.reset) delete s.wa_templates;
    }
    if (tab === 'courier') {
      couriersSvc.SECRET_FIELDS.forEach((k) => { if (b[k]) sec[k] = String(b[k]).trim().slice(0, 300); });
      if (b.clear) [].concat(b.clear).forEach((p) => SECRET_KEYS.filter((k) => k.startsWith(p)).forEach((k) => delete sec[k]));
    }
    await req.tdb.q('UPDATE store_settings SET data=$1, secrets=$2 WHERE tenant_id=$3', [JSON.stringify(s), U.encrypt(sec), T(req)]);
    mw.bust(T(req));
    await log(req, 'settings.' + tab);
    req.flash('ok', 'Settings saved.');
    res.go('/admin/settings?tab=' + tab);
  } catch (e) { next(e); }
});

// ---------------- domain ----------------
r.get('/domain', mw.perm('settings'), async (req, res, next) => {
  try {
    const rows = (await db.q('SELECT * FROM tenant_domains WHERE tenant_id=$1 ORDER BY id', [T(req)])).rows;
    res.render('admin/domain', { title: 'Domain', rows, serverIp: config.domains.serverIp, cnameTarget: config.domains.cnameTarget, sub: `${req.tenant.slug}.${config.platformDomain}`, mode: config.domains.mode, check: req.session.domainCheck || null });
    delete req.session.domainCheck;
  } catch (e) { next(e); }
});
r.post('/domain', mw.perm('settings'), mw.feature('custom_domain'), async (req, res, next) => {
  try {
    const d = domains.cleanDomain(req.body.domain);
    if (!domains.validDomain(d)) { req.flash('err', 'Enter a domain like myshop.com (without https://).'); return res.go('/admin/domain'); }
    const count = (await db.q('SELECT count(*)::int n FROM tenant_domains WHERE tenant_id=$1 AND domain NOT LIKE \'www.%\'', [T(req)])).rows[0].n;
    if (count >= req.ctx.quotas.max_domains) { req.flash('err', `Your plan allows ${req.ctx.quotas.max_domains} custom domain(s).`); return res.go('/admin/domain'); }
    const taken = (await db.q('SELECT tenant_id FROM tenant_domains WHERE domain=$1', [d])).rows[0];
    if (taken) { req.flash('err', 'This domain is already connected to a store.'); return res.go('/admin/domain'); }
    const tok = 'kp-' + U.token(10);
    await db.q('INSERT INTO tenant_domains(tenant_id,domain,verify_token,is_primary) VALUES ($1,$2,$3,true)', [T(req), d, tok]);
    if (d.split('.').length === 2) await db.q('INSERT INTO tenant_domains(tenant_id,domain,verify_token) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [T(req), 'www.' + d, tok]);
    await log(req, 'domain.add', d);
    req.flash('ok', 'Domain added. Now add the DNS records shown below, then press "Check now".');
    res.go('/admin/domain');
  } catch (e) { next(e); }
});
r.post('/domain/:id(\\d+)/verify', mw.perm('settings'), async (req, res, next) => {
  try {
    const rows = (await db.q('SELECT * FROM tenant_domains WHERE tenant_id=$1 AND (id=$2 OR verify_token=(SELECT verify_token FROM tenant_domains WHERE id=$2 AND tenant_id=$1))', [T(req), req.params.id])).rows;
    const results = [];
    for (const row of rows) results.push({ domain: row.domain, ...(await domains.verify(row)) });
    req.session.domainCheck = results;
    mw.bust(T(req));
    res.go('/admin/domain');
  } catch (e) { next(e); }
});
r.post('/domain/:id(\\d+)/delete', mw.perm('settings'), async (req, res, next) => {
  try {
    const row = (await db.q('SELECT * FROM tenant_domains WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id])).rows[0];
    if (row) {
      await db.q('DELETE FROM tenant_domains WHERE tenant_id=$1 AND verify_token=$2', [T(req), row.verify_token]);
      await log(req, 'domain.remove', row.domain);
      if (config.domains.mode === 'coolify') domains.scheduleSync();
    }
    mw.bust(T(req));
    res.go('/admin/domain');
  } catch (e) { next(e); }
});

// ---------------- staff ----------------
const PERMS = { orders: 'Orders & abandoned carts', products: 'Products, categories, stock, reviews', customers: 'Customers & blacklist', marketing: 'Discounts, coupons, banners', reports: 'Reports & profit', settings: 'Settings, design, domain' };
const ownerOnly = (req, res, next) => (req.user.role === 'owner' ? next() : res.status(403).render('admin/denied', { title: 'Owner only', perm: 'owner' }));
r.get('/staff', ownerOnly, async (req, res, next) => {
  try {
    const rows = (await req.tdb.q('SELECT id,name,email,phone,role,permissions,active,last_login FROM tenant_users WHERE tenant_id=$1 ORDER BY role DESC, id', [T(req)])).rows;
    res.render('admin/staff', { title: 'Staff', rows, PERMS, error: null });
  } catch (e) { next(e); }
});
r.post('/staff', ownerOnly, mw.feature('staff'), async (req, res, next) => {
  try {
    const b = req.body; const id = U.int(b.id);
    const perms = [].concat(b.perms || []).filter((p) => PERMS[p]);
    if (id) {
      await req.tdb.q(`UPDATE tenant_users SET permissions=$1, active=$2 WHERE tenant_id=$3 AND id=$4 AND role <> 'owner'`, [JSON.stringify(perms), b.active !== '0', T(req), id]);
      if (b.password && b.password.length >= 8) await req.tdb.q(`UPDATE tenant_users SET password_hash=$1 WHERE tenant_id=$2 AND id=$3 AND role <> 'owner'`, [await bcrypt.hash(b.password, 12), T(req), id]);
    } else {
      const n = (await req.tdb.one(`SELECT count(*)::int n FROM tenant_users WHERE tenant_id=$1 AND role <> 'owner'`, [T(req)])).n;
      if (n >= req.ctx.quotas.max_staff) { req.flash('err', `Your plan allows ${req.ctx.quotas.max_staff} staff account(s).`); return res.go('/admin/staff'); }
      const email = String(b.email || '').trim().toLowerCase();
      if (!U.validEmail(email) || String(b.password || '').length < 8 || !b.name) { req.flash('err', 'Name, valid email and an 8+ character password are required.'); return res.go('/admin/staff'); }
      await req.tdb.q(`INSERT INTO tenant_users(tenant_id,name,email,phone,password_hash,role,permissions) VALUES ($1,$2,$3,$4,$5,'staff',$6) ON CONFLICT (tenant_id,email) DO NOTHING`,
        [T(req), String(b.name).slice(0, 80), email, U.normPhone(b.phone) || null, await bcrypt.hash(b.password, 12), JSON.stringify(perms)]);
    }
    await log(req, 'staff.save', b.email || '#' + id);
    res.go('/admin/staff');
  } catch (e) { next(e); }
});
r.post('/staff/:id(\\d+)/delete', ownerOnly, async (req, res, next) => {
  try { await req.tdb.q(`DELETE FROM tenant_users WHERE tenant_id=$1 AND id=$2 AND role <> 'owner'`, [T(req), req.params.id]); await log(req, 'staff.delete', '#' + req.params.id); res.go('/admin/staff'); } catch (e) { next(e); }
});

r.get('/account', async (req, res, next) => {
  try {
    const u = await req.tdb.one('SELECT totp_secret FROM tenant_users WHERE tenant_id=$1 AND id=$2', [T(req), req.user.id]);
    let setup = null;
    if (!u.totp_secret) {
      req.session.totpSetup = req.session.totpSetup || U.totp.secret();
      const url = U.totp.url(req.user.email, req.ctx.settings.store_name || config.platformName, req.session.totpSetup);
      setup = { secret: req.session.totpSetup, qr: await require('qrcode').toDataURL(url, { margin: 1, width: 200 }) };
    }
    res.render('admin/account', { title: 'My account', error: null, has2fa: !!u.totp_secret, setup });
  } catch (e) { next(e); }
});
r.post('/account/2fa', async (req, res, next) => {
  try {
    if (req.body.action === 'enable') {
      if (!req.session.totpSetup || !U.totp.verify(req.body.code, req.session.totpSetup)) { req.flash('err', 'Wrong code. Scan the QR code again and enter the current 6-digit code.'); return res.go('/admin/account'); }
      await req.tdb.q('UPDATE tenant_users SET totp_secret=$1 WHERE tenant_id=$2 AND id=$3', [req.session.totpSetup, T(req), req.user.id]);
      delete req.session.totpSetup;
      await log(req, 'account.2fa_on');
      req.flash('ok', 'Two-factor authentication is on. You will need your app code at every login.');
    } else {
      const u = await req.tdb.one('SELECT password_hash FROM tenant_users WHERE tenant_id=$1 AND id=$2', [T(req), req.user.id]);
      if (!(await bcrypt.compare(String(req.body.password || ''), u.password_hash))) { req.flash('err', 'Password is wrong.'); return res.go('/admin/account'); }
      await req.tdb.q('UPDATE tenant_users SET totp_secret=NULL WHERE tenant_id=$1 AND id=$2', [T(req), req.user.id]);
      await log(req, 'account.2fa_off');
      req.flash('ok', 'Two-factor authentication turned off.');
    }
    res.go('/admin/account');
  } catch (e) { next(e); }
});
// Data export: everything the store owns, as one JSON file
r.get('/export', ownerOnlyFn, async (req, res, next) => {
  try {
    const tid = T(req), out = { exported_at: new Date().toISOString(), store: req.ctx.settings.store_name };
    for (const t of ['categories', 'products', 'product_variants', 'customers', 'orders', 'order_items', 'order_events', 'coupons', 'reviews', 'banners', 'pages', 'inventory_movements', 'abandoned_carts', 'analytics_daily']) {
      out[t] = (await req.tdb.q(`SELECT * FROM ${t} WHERE tenant_id=$1 ORDER BY 1`, [tid])).rows;
    }
    out.customers.forEach((c) => delete c.password_hash);
    await log(req, 'store.export');
    res.attachment(`${req.tenant.slug}-export-${new Date().toISOString().slice(0, 10)}.json`).type('application/json').send(JSON.stringify(out, null, 1));
  } catch (e) { next(e); }
});
r.post('/account', async (req, res, next) => {
  try {
    const u = await req.tdb.one('SELECT * FROM tenant_users WHERE tenant_id=$1 AND id=$2', [T(req), req.user.id]);
    if (!(await bcrypt.compare(String(req.body.current || ''), u.password_hash))) return res.render('admin/account', { title: 'My account', error: 'Current password is wrong.' });
    const pw = String(req.body.password || '');
    if (pw.length < 8 || !/\d/.test(pw) || !/[a-zA-Z]/.test(pw)) return res.render('admin/account', { title: 'My account', error: 'New password needs 8+ characters with letters and numbers.' });
    await req.tdb.q('UPDATE tenant_users SET password_hash=$1, name=COALESCE(NULLIF($2,\'\'),name) WHERE tenant_id=$3 AND id=$4', [await bcrypt.hash(pw, 12), String(req.body.name || ''), T(req), u.id]);
    await log(req, 'account.password');
    req.flash('ok', 'Password changed.');
    res.go('/admin/account');
  } catch (e) { next(e); }
});

// ---------------- billing & usage ----------------
// Plans a store may move to: service websites can't use the one-product landing plan; shops don't see the service plan
function planFits(req, p) {
  const svc = !!(req.ctx.biz && req.ctx.biz.service && !req.ctx.biz.shop);
  const fk = p.for_kind || 'shop';
  if (svc) return !p.single_product;
  return fk !== 'service';
}
r.get('/billing', ownerOnly, async (req, res, next) => {
  try {
    const plans = (await db.q('SELECT * FROM plans WHERE is_public ORDER BY sort, price')).rows.filter((p) => planFits(req, p) || (req.ctx.plan && p.id === req.ctx.plan.id));
    const payments = (await db.q(`SELECT p.*, pl.name AS plan_name, m.name AS method_name FROM platform_payments p LEFT JOIN plans pl ON pl.id=p.plan_id
      LEFT JOIN platform_pay_methods m ON m.id=p.method_id WHERE tenant_id=$1 ORDER BY id DESC`, [T(req)])).rows;
    const methods = await platform.payMethods();
    res.render('admin/billing', { title: 'Plan & billing', plans: plans.map((p) => ({ ...p, periods: platform.planPeriods(p) })), payments, methods,
      pending: payments.find((p) => p.status === 'pending') || null, first: !!req.query.first, ACTIONS: platform.PAY_ACTIONS,
      usage: await platform.usage(req.tenant), ps: await platform.settings(), QUOTA_KEYS: platform.QUOTA_KEYS });
  } catch (e) { next(e); }
});
// live price: plan x period x qty, coupon, method fee
r.get('/billing/quote', ownerOnly, async (req, res) => {
  try {
    const plan = (await db.q('SELECT * FROM plans WHERE id=$1 AND is_public', [U.int(req.query.plan_id)])).rows[0];
    if (!plan || !(planFits(req, plan) || (req.ctx.plan && plan.id === req.ctx.plan.id))) return res.json({ ok: false, error: 'Choose a plan.' });
    const method = req.query.method_id ? (await db.q('SELECT * FROM platform_pay_methods WHERE id=$1 AND enabled', [U.int(req.query.method_id)])).rows[0] : null;
    const qv = await platform.quote({ tenantId: T(req), plan, period: String(req.query.period || ''), qty: Math.min(12, Math.max(1, U.int(req.query.qty, 1))), couponCode: req.query.coupon, method });
    if (qv.error) return res.json({ ok: false, error: qv.error });
    res.json({ ok: true, base: qv.base, discount: qv.discount, fee: qv.fee, total: qv.total, bonusDays: qv.bonusDays, days: qv.days, couponError: qv.couponError, couponNote: qv.coupon ? (qv.coupon.note || '') : '' });
  } catch (e) { res.json({ ok: false, error: 'Could not calculate the price.' }); }
});
r.post('/billing/pay', ownerOnly, ...up(upload.single('screenshot')), async (req, res, next) => {
  try {
    const b = req.body;
    const plan = (await db.q('SELECT * FROM plans WHERE id=$1 AND is_public', [U.int(b.plan_id)])).rows[0];
    const method = b.method_id ? (await db.q('SELECT * FROM platform_pay_methods WHERE id=$1 AND enabled', [U.int(b.method_id)])).rows[0]
      : (await db.q('SELECT * FROM platform_pay_methods WHERE code=$1 ORDER BY enabled DESC, id LIMIT 1', [String(b.method || '')])).rows[0];
    const trx = String(b.trx_id || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 40);
    const qty = Math.min(12, Math.max(1, U.int(b.qty, 1)));
    const back = (msg) => { req.flash('err', msg); return res.go('/admin/billing' + (req.tenant.status === 'unpaid' ? '?first=1' : '')); };
    if (!plan || !(planFits(req, plan) || (req.ctx.plan && plan.id === req.ctx.plan.id))) return back('Choose a plan.');
    if (!method) return back('Choose how you paid (bKash, Nagad, bank ...).');
    const qv = await platform.quote({ tenantId: T(req), plan, period: b.period, qty, couponCode: b.coupon, method });
    if (qv.error) return back(qv.error);
    if (qv.couponError) return back(qv.couponError);
    if (trx.length < 6) return back('Enter the transaction ID (TrxID) from your payment SMS.');
    const sender = U.normPhone(b.sender);
    if (method.kind === 'mobile' && method.require_sender && !U.validPhone(sender)) return back('Enter the mobile number you sent the money from.');
    if (method.require_screenshot && !req.file) return back('Please upload a screenshot or photo of the payment.');
    const pend = await db.q(`SELECT 1 FROM platform_payments WHERE tenant_id=$1 AND status='pending'`, [T(req)]);
    if (pend.rowCount >= 3) return back('You already have payments waiting for verification. Please wait or contact support.');
    let shot = null;
    if (req.file) { try { shot = await savePlatformImage(req.file, 'payments', { maxWidth: 1400 }); } catch (e) { return back(e.message); } }
    try {
      await db.q(`INSERT INTO platform_payments(tenant_id,plan_id,amount,method,method_id,sender,trx_id,note,period,qty,screenshot,coupon_code,discount,fee,bonus_days,ip)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [T(req), plan.id, qv.total, method.code, method.id, sender || null, trx, `${qty}x ${qv.per.key}`, qv.per.key, qty, shot, qv.coupon ? qv.coupon.code : null, qv.discount, qv.fee, qv.bonusDays, req.ip]);
    } catch (e) { if (shot) deletePlatformImage(shot); return back('This transaction ID was already submitted.'); }
    const tt = (await db.q('SELECT owner_phone, owner_email, attribution FROM tenants WHERE id=$1', [T(req)])).rows[0] || {};
    require('../services/marketing').track(null, 'InitiateCheckout', { value: qv.total, phone: tt.owner_phone, email: tt.owner_email, externalId: 't' + T(req), tenantId: T(req), att: tt.attribution || {} }).catch(() => {});
    await log(req, 'billing.payment_submitted', `${plan.code} ${qty}x ${qv.per.key} ${method.code} ${trx} ${U.money(qv.total)}`);
    req.flash('ok', `Payment of ${U.money(qv.total)} submitted. We will verify it and activate your plan, usually within a few hours. You will get an SMS.`);
    res.go('/admin/billing');
  } catch (e) { next(e); }
});
r.get('/billing/invoice/:id(\\d+)', ownerOnly, async (req, res, next) => {
  try {
    const p = (await db.q(`SELECT p.*, pl.name AS plan_name, m.name AS method_name FROM platform_payments p LEFT JOIN plans pl ON pl.id=p.plan_id LEFT JOIN platform_pay_methods m ON m.id=p.method_id
      WHERE p.id=$1 AND p.tenant_id=$2`, [U.int(req.params.id), T(req)])).rows[0];
    if (!p) return res.go('/admin/billing');
    res.render('shared/invoice', { p, t: req.tenant, ps: await platform.settings(), brand: config.platformName });
  } catch (e) { next(e); }
});

// ---------------- support ----------------
r.get('/support', async (req, res, next) => {
  try {
    const rows = (await req.tdb.q('SELECT * FROM support_tickets WHERE tenant_id=$1 ORDER BY updated_at DESC', [T(req)])).rows;
    let open = null, msgs = [];
    if (req.query.t) {
      open = rows.find((x) => String(x.id) === req.query.t) || null;
      if (open) msgs = (await req.tdb.q('SELECT * FROM ticket_messages WHERE tenant_id=$1 AND ticket_id=$2 ORDER BY id', [T(req), open.id])).rows;
    }
    res.render('admin/support', { title: 'Support', rows, open, msgs, ps: await platform.settings() });
  } catch (e) { next(e); }
});
r.post('/support', async (req, res, next) => {
  try {
    const body = String(req.body.body || '').trim().slice(0, 5000);
    if (!body) return res.go('/admin/support');
    let tid = U.int(req.body.ticket_id);
    if (!tid) {
      tid = (await req.tdb.one('INSERT INTO support_tickets(tenant_id,subject) VALUES ($1,$2) RETURNING id', [T(req), String(req.body.subject || 'Help needed').slice(0, 150)])).id;
    } else {
      await req.tdb.q(`UPDATE support_tickets SET status='open', updated_at=now() WHERE tenant_id=$1 AND id=$2`, [T(req), tid]);
    }
    await req.tdb.q('INSERT INTO ticket_messages(tenant_id,ticket_id,author,body) VALUES ($1,$2,$3,$4)', [T(req), tid, req.user.name, body]);
    res.go('/admin/support?t=' + tid);
  } catch (e) { next(e); }
});

// ---------------- reports ----------------
r.get('/reports', mw.perm('reports'), mw.feature('reports'), async (req, res, next) => {
  try {
    const tid = T(req);
    const R = U.dateRange(req, '30d');
    const p = [tid]; const rw = U.rangeSql('created_at', R, p);
    const base = `FROM orders WHERE tenant_id=$1 AND ${rw}`;
    const ow = rw.replace(/created_at/g, 'o.created_at');
    const [sum, series, byStatus, byPay, byZone, top, topCust, cats, byCourier, bySource, byDistrict, exp, purch, expCats] = await Promise.all([
      req.tdb.one(`SELECT count(*)::int orders, COALESCE(sum(total) FILTER (WHERE ${GOOD}),0)::float sales,
        COALESCE(sum(total - delivery_charge - cost_total) FILTER (WHERE ${GOOD}),0)::float gross_profit,
        COALESCE(sum(cost_total) FILTER (WHERE ${GOOD}),0)::float cost,
        COALESCE(sum(discount) FILTER (WHERE ${GOOD}),0)::float discounts,
        COALESCE(sum(delivery_charge) FILTER (WHERE ${GOOD}),0)::float delivery,
        COALESCE(sum(courier_charge),0)::float courier_cost,
        COALESCE(sum(total) FILTER (WHERE status='delivered'),0)::float delivered_sales,
        COALESCE(sum(total - advance_paid) FILTER (WHERE status='delivered' AND payment_method='cod' AND NOT cod_received),0)::float cod_pending,
        COALESCE(sum(total - advance_paid) FILTER (WHERE status='shipped'),0)::float in_transit,
        count(*) FILTER (WHERE status='returned')::int returned, count(*) FILTER (WHERE status='cancelled')::int cancelled, count(*) FILTER (WHERE status='delivered')::int delivered,
        COALESCE(avg(total) FILTER (WHERE ${GOOD}),0)::float aov, count(DISTINCT phone)::int customers ${base}`, p),
      U.series(req.tdb, { table: 'orders', where: 'tenant_id=$1', params: [tid], values: { total: `sum(total) FILTER (WHERE ${GOOD})`, profit: `sum(total - delivery_charge - cost_total) FILTER (WHERE ${GOOD})`, n: 'count(*)' }, r: R }),
      req.tdb.q(`SELECT status, count(*)::int n, COALESCE(sum(total),0)::float total ${base} GROUP BY 1 ORDER BY 2 DESC`, p),
      req.tdb.q(`SELECT payment_method m, count(*)::int n, COALESCE(sum(total),0)::float total ${base} GROUP BY 1`, p),
      req.tdb.q(`SELECT zone, count(*)::int n, COALESCE(sum(total),0)::float total ${base} GROUP BY 1`, p),
      req.tdb.q(`SELECT i.name, sum(i.qty)::int qty, sum(i.qty*i.price)::float revenue, sum(i.qty*(i.price-i.cost))::float profit FROM order_items i JOIN orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND ${ow} AND o.${GOOD} GROUP BY i.name ORDER BY qty DESC LIMIT 15`, p),
      req.tdb.q(`SELECT name, phone, count(*)::int n, sum(total)::float total ${base} AND ${GOOD} GROUP BY name, phone ORDER BY total DESC LIMIT 10`, p),
      req.tdb.q(`SELECT COALESCE(c.name,'Uncategorised') cat, sum(i.qty)::int qty, sum(i.qty*i.price)::float revenue FROM order_items i JOIN orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id
        LEFT JOIN products pr ON pr.id=i.product_id AND pr.tenant_id=i.tenant_id LEFT JOIN categories c ON c.id=pr.category_id AND c.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND ${ow} AND o.${GOOD} GROUP BY 1 ORDER BY 3 DESC`, p),
      req.tdb.q(`SELECT COALESCE(courier,'(not sent)') c, count(*)::int n, count(*) FILTER (WHERE status='delivered')::int delivered, count(*) FILTER (WHERE status='returned')::int returned,
        count(*) FILTER (WHERE status='shipped')::int transit, COALESCE(sum(courier_charge),0)::float charge,
        COALESCE(avg(EXTRACT(EPOCH FROM (delivered_at - shipped_at))/86400) FILTER (WHERE delivered_at IS NOT NULL AND shipped_at IS NOT NULL),0)::float days ${base} GROUP BY 1 ORDER BY 2 DESC`, p),
      req.tdb.q(`SELECT COALESCE(source,'website') s, count(*)::int n, count(*) FILTER (WHERE status='delivered')::int delivered, COALESCE(sum(total) FILTER (WHERE ${GOOD}),0)::float total ${base} GROUP BY 1 ORDER BY 2 DESC`, p),
      req.tdb.q(`SELECT COALESCE(district,'(unknown)') d, count(*)::int n, count(*) FILTER (WHERE status='returned')::int returned, COALESCE(sum(total) FILTER (WHERE ${GOOD}),0)::float total ${base} GROUP BY 1 ORDER BY 2 DESC LIMIT 15`, p),
      req.tdb.one(`SELECT COALESCE(sum(amount),0)::float v FROM expenses WHERE tenant_id=$1 AND day BETWEEN $2::date AND $3::date`, [tid, R.from, R.to]),
      req.tdb.one(`SELECT COALESCE(sum(total),0)::float v, COALESCE(sum(paid),0)::float paid FROM purchases WHERE tenant_id=$1 AND day BETWEEN $2::date AND $3::date`, [tid, R.from, R.to]),
      req.tdb.q(`SELECT category, sum(amount)::float v FROM expenses WHERE tenant_id=$1 AND day BETWEEN $2::date AND $3::date GROUP BY 1 ORDER BY 2 DESC`, [tid, R.from, R.to])
    ]);
    if (req.query.export) {
      const head = 'period,orders,sales,gross_profit';
      const lines = series.map((d) => [d.at, d.n, d.total, d.profit].join(','));
      return res.type('text/csv').attachment(`report-${R.from}-to-${R.to}.csv`).send('﻿' + [head, ...lines].join('\n'));
    }
    res.render('admin/reports', { title: 'Reports', R, query: req.query, sum, series, byStatus: byStatus.rows, byPay: byPay.rows, byZone: byZone.rows, top: top.rows, topCust: topCust.rows, cats: cats.rows,
      byCourier: byCourier.rows, bySource: bySource.rows, byDistrict: byDistrict.rows, expenses: exp.v, purchases: purch, expCats: expCats.rows, COURIERS: couriersSvc.COURIERS });
  } catch (e) { next(e); }
});

// ---------------- expenses ----------------
const EXPENSE_CATS = ['Facebook ads', 'Courier charges', 'Packaging', 'Salary', 'Rent', 'Electricity & internet', 'Mobile & SMS', 'Transport', 'Product returns loss', 'Tea & snacks', 'Others'];
r.get('/expenses', mw.perm('reports'), mw.feature('expenses'), async (req, res, next) => {
  try {
    const R = U.dateRange(req, 'month');
    const params = [T(req), R.from, R.to]; let w = 'tenant_id=$1 AND day BETWEEN $2::date AND $3::date';
    if (req.query.cat) { params.push(req.query.cat); w += ` AND category=$${params.length}`; }
    const rows = (await req.tdb.q(`SELECT * FROM expenses WHERE ${w} ORDER BY day DESC, id DESC LIMIT 1000`, params)).rows;
    const byCat = (await req.tdb.q(`SELECT category, sum(amount)::float v, count(*)::int n FROM expenses WHERE tenant_id=$1 AND day BETWEEN $2::date AND $3::date GROUP BY 1 ORDER BY 2 DESC`, [T(req), R.from, R.to])).rows;
    const cats = [...new Set([...EXPENSE_CATS, ...(await req.tdb.q('SELECT DISTINCT category FROM expenses WHERE tenant_id=$1', [T(req)])).rows.map((x) => x.category)])];
    if (req.query.export) return res.type('text/csv').attachment('expenses.csv').send('﻿' + toCsv(['day', 'category', 'amount', 'method', 'note', 'created_by'], rows.map((x) => ({ ...x, day: new Date(x.day).toISOString().slice(0, 10) }))));
    res.render('admin/expenses', { title: 'Expenses', R, query: req.query, rows, byCat, cats, total: rows.reduce((a, x) => a + Number(x.amount), 0), edit: rows.find((x) => String(x.id) === req.query.edit) || null });
  } catch (e) { next(e); }
});
r.post('/expenses', mw.perm('reports'), mw.feature('expenses'), async (req, res, next) => {
  try {
    const b = req.body, id = U.int(b.id);
    if (b.action === 'delete' && id) { await req.tdb.q('DELETE FROM expenses WHERE tenant_id=$1 AND id=$2', [T(req), id]); await log(req, 'expense.delete', '#' + id); return res.go('/admin/expenses'); }
    const amount = U.num(b.amount), cat = String(b.category_new || b.category || '').trim().slice(0, 60);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(b.day || '') ? b.day : U.dhakaToday();
    if (!(amount > 0) || !cat) { req.flash('err', 'Enter an amount and a category.'); return res.go('/admin/expenses'); }
    if (id) await req.tdb.q('UPDATE expenses SET day=$1, category=$2, amount=$3, method=$4, note=$5 WHERE tenant_id=$6 AND id=$7', [day, cat, amount, String(b.method || '').slice(0, 30), String(b.note || '').slice(0, 300), T(req), id]);
    else await req.tdb.q('INSERT INTO expenses(tenant_id,day,category,amount,method,note,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [T(req), day, cat, amount, String(b.method || '').slice(0, 30), String(b.note || '').slice(0, 300), req.user.name]);
    await log(req, 'expense.save', `${cat} ${amount}`);
    req.flash('ok', 'Expense saved.');
    res.go('/admin/expenses');
  } catch (e) { next(e); }
});

// ---------------- suppliers & purchases (stock in) ----------------
r.get('/purchases', mw.perm('products'), mw.feature('expenses'), async (req, res, next) => {
  try {
    const tid = T(req);
    const R = U.dateRange(req, 'all');
    const params = [tid]; let w = 'p.tenant_id=$1';
    if (R.key !== 'all') { params.push(R.from, R.to); w += ` AND p.day BETWEEN $2::date AND $3::date`; }
    const [rows, suppliers, products] = await Promise.all([
      req.tdb.q(`SELECT p.*, s.name AS supplier FROM purchases p LEFT JOIN suppliers s ON s.id=p.supplier_id AND s.tenant_id=p.tenant_id WHERE ${w} ORDER BY p.day DESC, p.id DESC LIMIT 500`, params),
      req.tdb.q(`SELECT s.*, COALESCE((SELECT sum(total-paid) FROM purchases p WHERE p.tenant_id=s.tenant_id AND p.supplier_id=s.id),0)::float
          - COALESCE((SELECT sum(amount) FROM supplier_payments x WHERE x.tenant_id=s.tenant_id AND x.supplier_id=s.id),0)::float AS due,
          COALESCE((SELECT sum(total) FROM purchases p WHERE p.tenant_id=s.tenant_id AND p.supplier_id=s.id),0)::float AS bought
        FROM suppliers s WHERE s.tenant_id=$1 ORDER BY s.name`, [tid]),
      req.tdb.q(`SELECT id, name, stock, cost_price FROM products WHERE tenant_id=$1 ORDER BY name LIMIT 2000`, [tid])
    ]);
    res.render('admin/purchases', { title: 'Suppliers & purchases', R, query: req.query, rows: rows.rows, suppliers: suppliers.rows, products: products.rows });
  } catch (e) { next(e); }
});
r.post('/suppliers', mw.perm('products'), mw.feature('expenses'), async (req, res, next) => {
  try {
    const b = req.body;
    if (b.action === 'pay') {
      const amt = U.num(b.amount);
      if (amt > 0) { await req.tdb.q('INSERT INTO supplier_payments(tenant_id,supplier_id,amount,note) VALUES ($1,$2,$3,$4)', [T(req), U.int(b.supplier_id), amt, String(b.note || '').slice(0, 200)]); req.flash('ok', 'Payment to supplier saved.'); }
    } else if (b.action === 'delete') {
      await req.tdb.q('DELETE FROM suppliers WHERE tenant_id=$1 AND id=$2', [T(req), U.int(b.supplier_id)]);
    } else if (String(b.name || '').trim()) {
      await req.tdb.q('INSERT INTO suppliers(tenant_id,name,phone,address,note) VALUES ($1,$2,$3,$4,$5)', [T(req), String(b.name).trim().slice(0, 100), U.normPhone(b.phone) || null, String(b.address || '').slice(0, 300), String(b.note || '').slice(0, 300)]);
      req.flash('ok', 'Supplier added.');
    }
    res.go('/admin/purchases');
  } catch (e) { next(e); }
});
r.post('/purchases', mw.perm('products'), mw.feature('expenses'), async (req, res, next) => {
  try {
    const b = req.body, tid = T(req);
    const pids = [].concat(b.pid || []), qtys = [].concat(b.qty || []), costs = [].concat(b.cost || []);
    const lines = pids.map((p, i) => ({ pid: U.int(p), qty: Math.max(0, U.int(qtys[i])), cost: Math.max(0, U.num(costs[i])) })).filter((x) => x.pid && x.qty);
    if (!lines.length) { req.flash('err', 'Add at least one product with quantity.'); return res.go('/admin/purchases'); }
    const day = /^\d{4}-\d{2}-\d{2}$/.test(b.day || '') ? b.day : U.dhakaToday();
    await req.tdb.tx(async (c) => {
      const items = [];
      for (const l of lines) {
        const p = (await c.query('SELECT id, name FROM products WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tid, l.pid])).rows[0];
        if (!p) continue;
        items.push({ pid: p.id, name: p.name, qty: l.qty, cost: l.cost });
        await c.query(`UPDATE products SET stock=stock+$1, cost_price=CASE WHEN $2::boolean AND $3 > 0 THEN $3 ELSE cost_price END, updated_at=now() WHERE tenant_id=$4 AND id=$5`, [l.qty, !!b.update_cost, l.cost, tid, p.id]);
        await c.query('INSERT INTO inventory_movements(tenant_id,product_id,change,reason,ref) VALUES ($1,$2,$3,$4,$5)', [tid, p.id, l.qty, 'purchase', String(b.ref || '').slice(0, 40) || req.user.name]);
      }
      const total = items.reduce((a, x) => a + x.qty * x.cost, 0);
      await c.query('INSERT INTO purchases(tenant_id,supplier_id,ref,day,items,total,paid,note,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [tid, U.int(b.supplier_id) || null, String(b.ref || '').slice(0, 60) || null, day, JSON.stringify(items), total, Math.min(total, U.num(b.paid)), String(b.note || '').slice(0, 300) || null, req.user.name]);
    });
    await log(req, 'purchase.add', `${lines.length} line(s)`);
    req.flash('ok', 'Purchase saved and stock increased.');
    res.go('/admin/purchases');
  } catch (e) { next(e); }
});

// ---------------- analytics (date-wise) ----------------
r.get('/analytics', mw.perm('reports'), async (req, res, next) => {
  try {
    const tid = T(req);
    const R = U.dateRange(req, '30d');
    const { from, to } = R;
    const days = (await req.tdb.q(`SELECT to_char(d,'YYYY-MM-DD') AS day, COALESCE(a.views,0) views, COALESCE(a.visitors,0) visitors, COALESCE(a.product_views,0) product_views,
        COALESCE(a.add_to_cart,0) add_to_cart, COALESCE(a.checkouts,0) checkouts, COALESCE(a.orders,0) orders, COALESCE(a.revenue,0)::float revenue,
        COALESCE(a.bookings,0) bookings, COALESCE(a.booking_starts,0) booking_starts, COALESCE(a.leads,0) leads, COALESCE(a.whatsapp_clicks,0) whatsapp_clicks, COALESCE(a.call_clicks,0) call_clicks, COALESCE(a.messages,0) messages
      FROM generate_series($2::date, $3::date, interval '1 day') d LEFT JOIN analytics_daily a ON a.tenant_id=$1 AND a.day=d::date ORDER BY d DESC`, [tid, from, to])).rows;
    const tot = days.reduce((a, d) => { for (const k of ['views', 'visitors', 'product_views', 'add_to_cart', 'checkouts', 'orders', 'revenue', 'bookings', 'booking_starts', 'leads', 'whatsapp_clicks', 'call_clicks', 'messages']) a[k] = (a[k] || 0) + Number(d[k]); return a; }, {});
    const top = async (kind, lim = 10) => (await req.tdb.q(`SELECT key, sum(count)::int n FROM analytics_keys WHERE tenant_id=$1 AND kind=$2 AND day BETWEEN $3 AND $4 GROUP BY key ORDER BY n DESC LIMIT ${lim}`, [tid, kind, from, to])).rows;
    const [sources, devices, pages, prodViews, carts, sold, campaigns] = await Promise.all([top('source'), top('device', 5), top('page', 12), top('product'), top('cart'), top('sold'), top('campaign')]);
    const ids = [...new Set([...prodViews, ...carts, ...sold].map((x) => U.int(x.key)).filter(Boolean))];
    const names = ids.length ? Object.fromEntries((await req.tdb.q('SELECT id, name FROM products WHERE tenant_id=$1 AND id = ANY($2)', [tid, ids])).rows.map((p) => [String(p.id), p.name])) : {};
    if (req.query.export) {
      const head = 'date,visitors,page_views,product_views,add_to_cart,checkouts,orders,bookings_started,bookings,leads,whatsapp_clicks,call_clicks,messages,revenue,conversion_%';
      const lines = days.slice().reverse().map((d) => [d.day, d.visitors, d.views, d.product_views, d.add_to_cart, d.checkouts, d.orders, d.booking_starts, d.bookings, d.leads, d.whatsapp_clicks, d.call_clicks, d.messages, d.revenue, d.visitors ? ((Number(d.orders) + Number(d.bookings) + Number(d.leads)) / d.visitors * 100).toFixed(2) : 0].join(','));
      return res.type('text/csv').attachment(`analytics-${from}-to-${to}.csv`).send('\ufeff' + [head, ...lines].join('\n'));
    }
    res.render('admin/analytics', { title: 'Analytics', R, query: req.query, from, to, range: R.key, days, tot, sources, devices, pages, prodViews, carts, sold, names, campaigns });
  } catch (e) { next(e); }
});

// ---------------- store health (security + data checks) ----------------
r.get('/health', mw.perm('settings'), async (req, res, next) => {
  try {
    const tid = T(req), S = req.ctx.settings;
    const sec = U.decrypt((await req.tdb.one('SELECT secrets FROM store_settings WHERE tenant_id=$1', [tid])).secrets);
    const one = (sql) => req.tdb.one(sql, [tid]);
    const [noImg, noCat, noDesc, lowStock, negStock, noCost, samples, pendingOld, riskOpen, reviewsPending, owner2, domainsRows] = await Promise.all([
      one(`SELECT count(*)::int n FROM products WHERE tenant_id=$1 AND status='active' AND jsonb_array_length(images)=0`),
      one(`SELECT count(*)::int n FROM products WHERE tenant_id=$1 AND category_id IS NULL`),
      one(`SELECT count(*)::int n FROM products WHERE tenant_id=$1 AND COALESCE(length(description),0) < 30`),
      one(`SELECT count(*)::int n FROM products WHERE tenant_id=$1 AND track_stock AND stock <= low_stock_at AND status='active'`),
      one(`SELECT count(*)::int n FROM products WHERE tenant_id=$1 AND stock < 0`),
      one(`SELECT count(*)::int n FROM products WHERE tenant_id=$1 AND cost_price IS NULL`),
      one(`SELECT count(*)::int n FROM products WHERE tenant_id=$1 AND is_sample`),
      one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND status='pending' AND created_at < now() - interval '24 hours'`),
      one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND status='pending' AND risk_score >= 40`),
      one(`SELECT count(*)::int n FROM reviews WHERE tenant_id=$1 AND NOT approved`),
      one(`SELECT count(*)::int n FROM tenant_users WHERE tenant_id=$1 AND active AND last_login IS NULL AND role <> 'owner'`),
      db.q(`SELECT domain, status FROM tenant_domains WHERE tenant_id=$1`, [tid])
    ]);
    const checks = [];
    const add = (group, ok, label, fix, level = 'warn') => checks.push({ group, ok, label, fix, level: ok ? 'ok' : level });
    // Security (platform-managed)
    add('Security', true, 'HTTPS with automatic SSL certificate', '');
    add('Security', true, 'Security headers (HSTS, CSP, X-Frame-Options, nosniff, Referrer-Policy)', '');
    add('Security', true, 'Passwords hashed with bcrypt; login lockout after 5 failed attempts', '');
    add('Security', true, 'Your data is isolated from every other store (tenant isolation)', '');
    add('Security', true, 'Uploaded images re-encoded and type-checked; scripts in descriptions removed', '');
    add('Security', true, 'Courier and Conversion API keys stored encrypted (AES-256)', '');
    add('Security', owner2.n === 0, 'All staff accounts have been used', 'Remove staff accounts that are not used.', 'info');
    add('Security', !(domainsRows.rows.some((d) => d.status === 'pending')), 'Custom domain verified', 'Finish the DNS setup in Domain.', 'info');
    // Store setup
    add('Setup', !!S.phone, 'Contact phone set', 'Settings → Store info.');
    add('Setup', !!S.address, 'Business address set', 'Settings → Store info.', 'info');
    add('Setup', !!req.ctx.theme.logo, 'Logo uploaded', 'Appearance → Logo.');
    add('Setup', samples.n === 0, 'Sample products removed', 'Products → Remove sample products.');
    add('Setup', !!(S.cod || S.bkash || S.nagad), 'At least one payment method on', 'Settings → Payments.', 'fail');
    add('Setup', !S.bkash || !!S.bkash_number, 'bKash number set (bKash is on)', 'Settings → Payments.', 'fail');
    add('Setup', !S.nagad || !!S.nagad_number, 'Nagad number set (Nagad is on)', 'Settings → Payments.', 'fail');
    // Marketing & SEO
    add('Marketing & SEO', !!S.pixel_id, 'Meta Pixel connected', 'Settings → Marketing.');
    add('Marketing & SEO', !S.pixel_id || !!sec.capi_token, 'Conversion API token added (better tracking on iPhone)', 'Settings → Marketing.');
    add('Marketing & SEO', !!S.meta_description, 'Store meta description for Google', 'Settings → SEO.');
    add('Marketing & SEO', true, 'sitemap.xml and robots.txt generated automatically', '');
    add('Courier', !!(sec.steadfast_api_key || sec.pathao_client_id || sec.redx_token), 'Courier account connected', 'Settings → Courier.', 'info');
    // Data checks
    add('Data', noImg.n === 0, `${noImg.n} active product(s) without a photo`, 'Add real photos — products with photos sell much more.');
    add('Data', noCat.n === 0, `${noCat.n} product(s) without a category`, 'Edit them and choose a category.', 'info');
    add('Data', noDesc.n === 0, `${noDesc.n} product(s) with a very short description`, 'Write size, material, and use.', 'info');
    add('Data', lowStock.n === 0, `${lowStock.n} product(s) low on stock`, 'Open Inventory and restock.');
    add('Data', negStock.n === 0, `${negStock.n} product(s) with negative stock`, 'Inventory → adjust stock.', 'fail');
    add('Data', noCost.n === 0, `${noCost.n} product(s) without cost price (profit report incomplete)`, 'Add cost price in each product.', 'info');
    add('Orders', pendingOld.n === 0, `${pendingOld.n} order(s) pending for more than 24 hours`, 'Confirm or cancel them.', 'fail');
    add('Orders', riskOpen.n === 0, `${riskOpen.n} pending high-risk order(s)`, 'Call the customer before shipping.');
    add('Orders', reviewsPending.n === 0, `${reviewsPending.n} review(s) waiting for approval`, 'Reviews → approve.', 'info');
    const score = Math.round(checks.filter((c) => c.ok).length / checks.length * 100);
    res.render('admin/health', { title: 'Store health', checks, score });
  } catch (e) { next(e); }
});

r.get('/activity', ownerOnly, async (req, res, next) => {
  try {
    const rows = (await db.q('SELECT * FROM audit_logs WHERE tenant_id=$1 ORDER BY id DESC LIMIT 300', [T(req)])).rows;
    res.render('admin/activity', { title: 'Activity log', rows });
  } catch (e) { next(e); }
});

r.get('/help', (req, res) => res.render('admin/help', { title: 'Help' }));

module.exports = r;
