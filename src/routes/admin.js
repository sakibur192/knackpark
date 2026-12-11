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
const { upload, mediaUpload, saveImage, saveVideo, deleteImage, cleanupTmp, writeWebpSet, editImage, readUpload } = require('../services/uploads');
const sharpLib = (() => { try { return require('sharp'); } catch (_) { return null; } })();
const { bookCourier, steadfastStatus, trackingUrl, sendSms } = require('../services/integrations');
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
      res.go('/admin' + (req.query.welcome ? '?welcome=1' : ''));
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
    res.locals.pendingOrders = (await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND status='pending'`, [T(req)])).n;
    next();
  } catch (e) { next(e); }
});

// ---------------- dashboard ----------------
r.get('/', async (req, res, next) => {
  try {
    const tid = T(req);
    const sum = (where) => req.tdb.one(`SELECT COALESCE(sum(total),0)::float total, count(*)::int n, COALESCE(sum(total - delivery_charge - cost_total),0)::float profit
      FROM orders WHERE tenant_id=$1 AND status NOT IN ('cancelled','returned') AND ${where}`, [tid]);
    const [today, month, year, byStatus, recent, low, best, abandoned, daily, usage] = await Promise.all([
      sum(`created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka'`),
      sum(`created_at >= date_trunc('month', now())`),
      sum(`created_at >= date_trunc('year', now())`),
      req.tdb.q('SELECT status, count(*)::int n FROM orders WHERE tenant_id=$1 GROUP BY status', [tid]),
      req.tdb.q('SELECT * FROM orders WHERE tenant_id=$1 ORDER BY id DESC LIMIT 8', [tid]),
      req.tdb.q(`SELECT id,name,stock,low_stock_at FROM products WHERE tenant_id=$1 AND track_stock AND stock <= low_stock_at AND status='active' ORDER BY stock LIMIT 8`, [tid]),
      req.tdb.q(`SELECT i.name, sum(i.qty)::int qty, sum(i.qty*i.price)::float amount FROM order_items i JOIN orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND o.status NOT IN ('cancelled','returned') AND o.created_at > now() - interval '30 days' GROUP BY i.name ORDER BY qty DESC LIMIT 5`, [tid]),
      req.tdb.one(`SELECT count(*)::int n FROM abandoned_carts WHERE tenant_id=$1 AND NOT recovered AND updated_at > now() - interval '7 days'`, [tid]),
      req.tdb.q(`SELECT to_char(d, 'DD Mon') AS day, COALESCE(sum(o.total),0)::float total FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d
        LEFT JOIN orders o ON o.tenant_id=$1 AND date_trunc('day', o.created_at)=d AND o.status NOT IN ('cancelled','returned') GROUP BY d ORDER BY d`, [tid]),
      platform.usage(req.tenant)
    ]);
    res.render('admin/dashboard', { title: 'Dashboard', today, month, year, byStatus: Object.fromEntries(byStatus.rows.map((x) => [x.status, x.n])), recent: recent.rows, low: low.rows, best: best.rows, abandoned: abandoned.n, daily: daily.rows, usage, welcome: !!req.query.welcome });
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
  res.render('admin/product-form', { title: p && p.id ? 'Edit product' : 'Add product', p: p || { status: 'active', track_stock: true, low_stock_at: 5, images: [] }, cats, variants, error });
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
    featured: !!b.featured, status: b.status === 'hidden' ? 'hidden' : 'active', flash_ends_at: b.flash_ends_at ? new Date(b.flash_ends_at + '+06:00') : null
  };
  const existing = id ? await req.tdb.one('SELECT * FROM products WHERE tenant_id=$1 AND id=$2', [tid, id]) : null;
  if (id && !existing) return res.go('/admin/products');
  const back = (err) => productForm(req, res, { ...(existing || {}), ...f, images: existing ? existing.images : [] }, err);
  if (f.name.length < 2) return back('Product name is required.');
  if (f.price <= 0) return back('Price must be more than 0.');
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
      name_bn=COALESCE($21,name_bn),short_desc_bn=COALESCE($22,short_desc_bn),description_bn=COALESCE($23,description_bn) WHERE tenant_id=$18 AND id=$19`,
    [f.name, slug, f.category_id, f.sku, f.short_desc, f.description, f.price, f.sale_price, f.cost_price, f.stock, f.track_stock, f.low_stock_at, f.allow_preorder, f.featured, f.status, f.flash_ends_at, JSON.stringify(images), tid, id, JSON.stringify(videos), f.name_bn, f.short_desc_bn, f.description_bn]);
    if (b.bn_present) await req.tdb.q('UPDATE products SET name_bn=$1, short_desc_bn=$2, description_bn=$3 WHERE tenant_id=$4 AND id=$5', [f.name_bn, f.short_desc_bn, f.description_bn, tid, id]);
    if (existing.stock !== f.stock) await req.tdb.q('INSERT INTO inventory_movements(tenant_id,product_id,change,reason,ref) VALUES ($1,$2,$3,$4,$5)', [tid, id, f.stock - existing.stock, 'manual edit', req.user.name]);
  } else {
    pid = (await req.tdb.one(`INSERT INTO products(tenant_id,name,slug,category_id,sku,short_desc,description,price,sale_price,cost_price,stock,track_stock,low_stock_at,allow_preorder,featured,status,flash_ends_at,images,videos,name_bn,short_desc_bn,description_bn)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
    [tid, f.name, slug, f.category_id, f.sku, f.short_desc, f.description, f.price, f.sale_price, f.cost_price, f.stock, f.track_stock, f.low_stock_at, f.allow_preorder, f.featured, f.status, f.flash_ends_at, JSON.stringify(images), JSON.stringify(videos), f.name_bn, f.short_desc_bn, f.description_bn])).id;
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
  await log(req, id ? 'product.update' : 'product.create', f.name);
  req.flash('ok', 'Product saved.');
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
    if (p) { for (const u of (p.images || []).concat((p.videos || []).map((v) => v.url))) await deleteImage(T(req), u); await log(req, 'product.delete', p.name); }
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
        const del = await req.tdb.q('DELETE FROM products WHERE tenant_id=$1 AND id = ANY($2) RETURNING images', [T(req), ids]);
        for (const p of del.rows) for (const u of p.images || []) await deleteImage(T(req), u);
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
    const used = new Set();
    (await req.tdb.q('SELECT images, videos FROM products WHERE tenant_id=$1', [T(req)])).rows.forEach((p) => { (p.images || []).forEach((u) => used.add(u)); (p.videos || []).forEach((v) => used.add(v.url)); });
    (await req.tdb.q('SELECT image FROM banners WHERE tenant_id=$1 UNION ALL SELECT image FROM categories WHERE tenant_id=$1 UNION ALL SELECT image FROM reviews WHERE tenant_id=$1', [T(req)])).rows.forEach((x) => x.image && used.add(x.image));
    const th = req.ctx.theme; [th.logo, th.favicon, th.hero && th.hero.image].forEach((u) => u && used.add(u));
    const total = rows.reduce((a, b) => a + Number(b.bytes), 0);
    res.render('admin/media', { title: 'Media library', rows: rows.map((m) => ({ ...m, used: used.has(m.path) })), total });
  } catch (e) { next(e); }
});
r.post('/media/cleanup', mw.perm('products'), async (req, res, next) => {
  try {
    const ids = [].concat(req.body.paths || []).map(String);
    for (const pth of ids) await deleteImage(T(req), pth);
    await log(req, 'media.delete', ids.length + ' files');
    req.flash('ok', `${ids.length} file(s) deleted.`);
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
r.get('/orders', mw.perm('orders'), async (req, res, next) => {
  try {
    const tid = T(req); const { page, limit, offset } = U.paginate(req, 30);
    const params = [tid]; const where = ['tenant_id=$1'];
    if (req.query.status) { params.push(req.query.status); where.push(`status=$${params.length}`); }
    if (req.query.q) { params.push('%' + req.query.q + '%'); where.push(`(order_no ILIKE $${params.length} OR phone ILIKE $${params.length} OR name ILIKE $${params.length})`); }
    if (req.query.from) { params.push(req.query.from); where.push(`created_at >= $${params.length}::date`); }
    if (req.query.to) { params.push(req.query.to); where.push(`created_at < $${params.length}::date + 1`); }
    if (req.query.risk) where.push('risk_score >= 40');
    const total = (await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE ${where.join(' AND ')}`, params)).n;
    if (req.query.export) {
      const rows = (await req.tdb.q(`SELECT order_no,created_at,name,phone,address,zone,subtotal,discount,delivery_charge,total,payment_method,payment_status,status,courier,tracking_code FROM orders WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 10000`, params)).rows;
      return res.type('text/csv').attachment('orders.csv').send(toCsv(Object.keys(rows[0] || { order_no: 1 }), rows));
    }
    params.push(limit, offset);
    const rows = (await req.tdb.q(`SELECT * FROM orders WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    const counts = (await req.tdb.q('SELECT status, count(*)::int n FROM orders WHERE tenant_id=$1 GROUP BY status', [tid])).rows;
    res.render('admin/orders', { title: 'Orders', rows, total, page, pages: Math.ceil(total / limit), query: req.query, statuses: ORDER_STATUSES, counts: Object.fromEntries(counts.map((x) => [x.status, x.n])) });
  } catch (e) { next(e); }
});

r.get('/orders/new', mw.perm('orders'), async (req, res, next) => {
  try {
    const products = (await req.tdb.q(`SELECT id,name,price,sale_price,stock FROM products WHERE tenant_id=$1 AND status='active' ORDER BY name LIMIT 1000`, [T(req)])).rows;
    res.render('admin/order-new', { title: 'New manual order', products, error: null });
  } catch (e) { next(e); }
});
r.post('/orders/new', mw.perm('orders'), async (req, res, next) => {
  try {
    const tid = T(req), b = req.body, S = req.ctx.settings;
    const phone = U.normPhone(b.phone);
    const pids = [].concat(b.pid || []), qtys = [].concat(b.qty || []);
    const lines = pids.map((p, i) => ({ pid: U.int(p), qty: Math.max(0, U.int(qtys[i])) })).filter((x) => x.pid && x.qty);
    const products = (await req.tdb.q(`SELECT id,name,price,sale_price,stock FROM products WHERE tenant_id=$1 AND status='active' ORDER BY name LIMIT 1000`, [tid])).rows;
    const fail = (error) => res.render('admin/order-new', { title: 'New manual order', products, error });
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
      const o = (await c.query(`INSERT INTO orders(tenant_id,order_no,customer_id,name,phone,address,zone,note,subtotal,discount,delivery_charge,total,cost_total,payment_method,status,handled_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'confirmed',$15) RETURNING *`,
      [tid, String(100001 + n), cust.id, String(b.name).slice(0, 80), phone, String(b.address).slice(0, 400), zone, b.note || 'Manual order (phone/inbox)', subtotal, discount, delivery, total, cost, b.payment || 'cod', req.user.id])).rows[0];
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

r.get('/orders/:id(\\d+)', mw.perm('orders'), async (req, res, next) => {
  try {
    const tid = T(req);
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [tid, req.params.id]);
    if (!o) return res.go('/admin/orders');
    const [items, events, history] = await Promise.all([
      req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2', [tid, o.id]),
      req.tdb.q('SELECT * FROM order_events WHERE tenant_id=$1 AND order_id=$2 ORDER BY id', [tid, o.id]),
      req.tdb.one(`SELECT count(*)::int total, count(*) FILTER (WHERE status='delivered')::int delivered, count(*) FILTER (WHERE status IN ('returned','cancelled'))::int bad
        FROM orders WHERE tenant_id=$1 AND phone=$2 AND id <> $3`, [tid, o.phone, o.id])
    ]);
    const cust = await req.tdb.one('SELECT id, blacklisted FROM customers WHERE tenant_id=$1 AND phone=$2', [tid, o.phone]);
    const secrets = U.decrypt((await req.tdb.one('SELECT secrets FROM store_settings WHERE tenant_id=$1', [tid])).secrets);
    const couriers = [];
    if (secrets.steadfast_api_key) couriers.push('steadfast');
    if (secrets.pathao_client_id) couriers.push('pathao');
    if (secrets.redx_token) couriers.push('redx');
    res.render('admin/order', { title: 'Order #' + o.order_no, o, items: items.rows, events: events.rows, history, cust, statuses: ORDER_STATUSES, couriers, trackUrl: trackingUrl(o.courier, o.tracking_code) });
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
    await c.query(`UPDATE orders SET status=$1, handled_by=$2, updated_at=now()${extra} WHERE tenant_id=$3 AND id=$4`, [status, req.user.id, tid, o.id]);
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
    if (msgs[status]) sendSms(tid, o.phone, msgs[status]).catch(() => {});
  }
  await log(req, 'order.status', `#${o.order_no} ${o.status} -> ${status}`);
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
r.post('/orders/:id(\\d+)/courier', mw.perm('orders'), mw.feature('courier'), async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!o) return res.go('/admin/orders');
    if (req.body.manual) {
      await req.tdb.q('UPDATE orders SET courier=$1, tracking_code=$2, updated_at=now() WHERE tenant_id=$3 AND id=$4', [String(req.body.courier || '').slice(0, 30), String(req.body.tracking_code || '').slice(0, 60), T(req), o.id]);
      return res.go('/admin/orders/' + o.id);
    }
    const secrets = U.decrypt((await req.tdb.one('SELECT secrets FROM store_settings WHERE tenant_id=$1', [T(req)])).secrets);
    try {
      const b = await bookCourier(req.body.courier, secrets, o);
      await req.tdb.q('UPDATE orders SET courier=$1, consignment_id=$2, tracking_code=$3, updated_at=now() WHERE tenant_id=$4 AND id=$5', [req.body.courier, b.consignment_id, b.tracking_code, T(req), o.id]);
      await changeStatus(req, { ...o, tracking_code: b.tracking_code }, 'shipped', `Booked with ${req.body.courier} (${b.tracking_code})`);
      req.flash('ok', `Booked with ${req.body.courier}. Tracking: ${b.tracking_code}`);
    } catch (e) { req.flash('err', 'Courier booking failed: ' + e.message); }
    res.go('/admin/orders/' + o.id);
  } catch (e) { next(e); }
});
r.post('/orders/:id(\\d+)/courier-sync', mw.perm('orders'), async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (o && o.courier === 'steadfast' && o.consignment_id) {
      const secrets = U.decrypt((await req.tdb.one('SELECT secrets FROM store_settings WHERE tenant_id=$1', [T(req)])).secrets);
      const st = await steadfastStatus(secrets, o.consignment_id).catch(() => null);
      if (st) {
        req.flash('ok', 'Courier status: ' + st);
        if (/delivered/i.test(st) && !/partial/i.test(st)) await changeStatus(req, o, 'delivered', 'Courier: ' + st);
        else if (/cancel|return/i.test(st)) await changeStatus(req, o, 'returned', 'Courier: ' + st);
      } else req.flash('err', 'Could not read status from courier.');
    }
    res.go('/admin/orders/' + req.params.id);
  } catch (e) { next(e); }
});
r.get('/orders/:id(\\d+)/invoice', mw.perm('orders'), async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!o) return res.go('/admin/orders');
    const items = (await req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2', [T(req), o.id])).rows;
    res.render('admin/invoice', { title: 'Invoice #' + o.order_no, o, items, slip: req.query.slip === '1' });
  } catch (e) { next(e); }
});

// ---------------- customers ----------------
r.get('/customers', mw.perm('customers'), async (req, res, next) => {
  try {
    const { page, limit, offset } = U.paginate(req, 40);
    const params = [T(req)]; let where = 'tenant_id=$1';
    if (req.query.q) { params.push('%' + req.query.q + '%'); where += ` AND (name ILIKE $2 OR phone ILIKE $2)`; }
    if (req.query.bl) where += ' AND blacklisted';
    const sort = req.query.sort === 'spent' ? 'total_spent DESC' : req.query.sort === 'orders' ? 'order_count DESC' : 'id DESC';
    const total = (await req.tdb.one(`SELECT count(*)::int n FROM customers WHERE ${where}`, params)).n;
    params.push(limit, offset);
    const rows = (await req.tdb.q(`SELECT * FROM customers WHERE ${where} ORDER BY ${sort} LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    if (req.query.export) return res.type('text/csv').attachment('customers.csv').send(toCsv(['name', 'phone', 'email', 'address', 'order_count', 'total_spent', 'points'], rows));
    res.render('admin/customers', { title: 'Customers', rows, total, page, pages: Math.ceil(total / limit), query: req.query });
  } catch (e) { next(e); }
});
r.get('/customers/:id(\\d+)', mw.perm('customers'), async (req, res, next) => {
  try {
    const c = await req.tdb.one('SELECT * FROM customers WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    if (!c) return res.go('/admin/customers');
    const orders = (await req.tdb.q('SELECT * FROM orders WHERE tenant_id=$1 AND phone=$2 ORDER BY id DESC', [T(req), c.phone])).rows;
    res.render('admin/customer', { title: c.name || c.phone, c, orders });
  } catch (e) { next(e); }
});
r.post('/customers/:id(\\d+)', mw.perm('customers'), async (req, res, next) => {
  try {
    const bl = req.body.blacklisted === '1';
    await req.tdb.q('UPDATE customers SET blacklisted=$1, blacklist_reason=$2, points=$3, name=COALESCE(NULLIF($4,\'\'),name) WHERE tenant_id=$5 AND id=$6',
      [bl, bl ? String(req.body.reason || '').slice(0, 200) : null, U.int(req.body.points), String(req.body.name || ''), T(req), req.params.id]);
    await log(req, bl ? 'customer.blacklist' : 'customer.update', '#' + req.params.id);
    res.go('/admin/customers/' + req.params.id);
  } catch (e) { next(e); }
});
r.post('/blacklist/add', mw.perm('customers'), async (req, res, next) => {
  try {
    const phone = U.normPhone(req.body.phone);
    if (U.validPhone(phone)) {
      await req.tdb.q(`INSERT INTO customers(tenant_id,phone,blacklisted,blacklist_reason) VALUES ($1,$2,true,$3)
        ON CONFLICT (tenant_id,phone) DO UPDATE SET blacklisted=true, blacklist_reason=EXCLUDED.blacklist_reason`, [T(req), phone, String(req.body.reason || '').slice(0, 200)]);
      await log(req, 'customer.blacklist', phone);
    }
    res.go('/admin/customers?bl=1');
  } catch (e) { next(e); }
});

// ---------------- abandoned carts ----------------
r.get('/abandoned', mw.perm('orders'), mw.feature('abandoned_cart'), async (req, res, next) => {
  try {
    const rows = (await req.tdb.q(`SELECT * FROM abandoned_carts WHERE tenant_id=$1 AND NOT recovered ORDER BY updated_at DESC LIMIT 200`, [T(req)])).rows;
    const stats = await req.tdb.one(`SELECT count(*) FILTER (WHERE recovered)::int rec, count(*)::int total, COALESCE(sum(total) FILTER (WHERE NOT recovered),0)::float lost FROM abandoned_carts WHERE tenant_id=$1`, [T(req)]);
    res.render('admin/abandoned', { title: 'Abandoned carts', rows, stats });
  } catch (e) { next(e); }
});
r.post('/abandoned/:id(\\d+)', mw.perm('orders'), async (req, res, next) => {
  try {
    if (req.body.action === 'delete') await req.tdb.q('DELETE FROM abandoned_carts WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    else await req.tdb.q('UPDATE abandoned_carts SET contacted=NOT contacted WHERE tenant_id=$1 AND id=$2', [T(req), req.params.id]);
    res.go('/admin/abandoned');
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

// ---------------- appearance (themes + customize) ----------------
r.get('/appearance', mw.perm('settings'), async (req, res, next) => {
  try {
    const enabled = new Set((await db.q('SELECT key FROM themes WHERE enabled')).rows.map((x) => x.key));
    const st = await req.tdb.one('SELECT theme FROM store_settings WHERE tenant_id=$1', [T(req)]);
    res.render('admin/appearance', { title: 'Appearance', themes: THEMES.filter((t) => enabled.has(t.key) || t.key === req.tenant.theme_key), categories: CATEGORIES, fonts: FONTS, overrides: st.theme || {}, cat: req.query.c || '' });
  } catch (e) { next(e); }
});
r.post('/appearance/theme', mw.perm('settings'), async (req, res, next) => {
  try {
    const key = req.body.theme;
    if (THEME_MAP[key]) {
      await db.q('UPDATE tenants SET theme_key=$1 WHERE id=$2', [key, T(req)]);
      if (req.body.reset) await req.tdb.q(`UPDATE store_settings SET theme = theme - 'colors' - 'fonts' - 'layout' - 'radius' - 'hero' WHERE tenant_id=$1`, [T(req)]);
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
    const o = st.theme || {};
    const hex = (v) => (/^#[0-9a-fA-F]{6}$/.test(v || '') ? v : undefined);
    o.colors = { primary: hex(b.c_primary), accent: hex(b.c_accent), bg: hex(b.c_bg), text: hex(b.c_text) };
    Object.keys(o.colors).forEach((k) => o.colors[k] === undefined && delete o.colors[k]);
    const fontNames = [...new Set(Object.values(FONTS).flatMap((f) => [f.heading, f.body]).concat(['Hind Siliguri', 'Roboto', 'Raleway', 'Merriweather', 'DM Sans']))];
    o.fonts = {};
    if (fontNames.includes(b.f_heading)) o.fonts.heading = b.f_heading;
    if (fontNames.includes(b.f_body)) o.fonts.body = b.f_body;
    if (['classic', 'boutique', 'tech', 'fresh'].includes(b.layout)) o.layout = b.layout; else delete o.layout;
    o.radius = b.radius === '' ? undefined : Math.min(30, Math.max(0, U.int(b.radius)));
    o.hero = { title: String(b.hero_title || '').slice(0, 120) || undefined, subtitle: String(b.hero_subtitle || '').slice(0, 240) || undefined, cta: String(b.hero_cta || '').slice(0, 30) || undefined,
      title_bn: String(b.hero_title_bn || '').slice(0, 120) || undefined, subtitle_bn: String(b.hero_subtitle_bn || '').slice(0, 240) || undefined, cta_bn: String(b.hero_cta_bn || '').slice(0, 30) || undefined, image: (o.hero || {}).image };
    o.sections = {};
    ['categories', 'flash', 'featured', 'middle', 'catrows', 'newest', 'promo', 'trust', 'reviews'].forEach((s) => { o.sections[s] = !!b['s_' + s]; });
    const pick = (v, list, d) => (list.includes(v) ? v : d);
    const order = String(b.order || '').split(',').map((x) => x.trim()).filter((k) => mw.OPT_DEFAULTS.order.includes(k));
    o.opts = {
      landing: mw.LANDING_DESIGNS[b.o_landing] ? b.o_landing : 'classic', hero_mode: pick(b.o_hero_mode, ['auto', 'slider', 'static'], 'auto'), header: pick(b.o_header, ['left', 'center'], 'left'), sticky: !!b.o_sticky, quick_add: !!b.o_quick_add, cat_rows: !!b.s_catrows,
      cat_row_count: Math.min(8, Math.max(1, U.int(b.o_cat_row_count) || 4)), cols: Math.min(6, Math.max(2, U.int(b.o_cols) || 4)),
      ratio: pick(b.o_ratio, ['square', 'portrait', 'landscape'], 'square'), slider_speed: Math.min(15, Math.max(2, U.int(b.o_slider_speed) || 5)),
      ann_bg: hex(b.o_ann_bg) || '', ann_fg: hex(b.o_ann_fg) || '', order: order.length ? [...new Set(order)] : mw.OPT_DEFAULTS.order
    };
    o.custom_css = String(b.custom_css || '').replace(/[<>]/g, '').replace(/@import/gi, '').replace(/expression\s*\(/gi, '').slice(0, 8000);
    try {
      if (req.files && req.files.logo) { if (o.logo) await deleteImage(T(req), o.logo); o.logo = await saveImage(req.tenant, req.ctx.quotas, req.files.logo[0], { maxWidth: 500 }); }
      if (req.files && req.files.favicon) { if (o.favicon) await deleteImage(T(req), o.favicon); o.favicon = await saveImage(req.tenant, req.ctx.quotas, req.files.favicon[0], { maxWidth: 192 }); }
      if (req.files && req.files.hero_image) { if (o.hero.image) await deleteImage(T(req), o.hero.image); o.hero.image = await saveImage(req.tenant, req.ctx.quotas, req.files.hero_image[0], { maxWidth: 1900 }); }
    } catch (e) { req.flash('err', e.message); }
    if (b.remove_logo) { await deleteImage(T(req), o.logo); o.logo = null; }
    if (b.remove_hero) { await deleteImage(T(req), o.hero.image); o.hero.image = null; }
    await req.tdb.q('UPDATE store_settings SET theme=$1 WHERE tenant_id=$2', [JSON.stringify(o), T(req)]);
    mw.bust(T(req));
    await log(req, 'theme.customize');
    if (!req.session.flash) req.flash('ok', 'Design saved. Open your store to see it.');
    res.go('/admin/appearance#customize');
  } catch (e) { next(e); }
});

// ---------------- settings ----------------
const SECRET_KEYS = ['capi_token', 'steadfast_api_key', 'steadfast_secret_key', 'pathao_client_id', 'pathao_client_secret', 'pathao_username', 'pathao_password', 'pathao_store_id', 'redx_token', 'redx_area_id'];
r.get('/settings', mw.perm('settings'), async (req, res, next) => {
  try {
    const st = await req.tdb.one('SELECT data, secrets FROM store_settings WHERE tenant_id=$1', [T(req)]);
    const sec = U.decrypt(st.secrets);
    const has = Object.fromEntries(SECRET_KEYS.map((k) => [k, !!sec[k]]));
    res.render('admin/settings', { title: 'Settings', s: st.data, has, tab: req.query.tab || 'store' });
  } catch (e) { next(e); }
});
r.post('/settings/:tab', mw.perm('settings'), async (req, res, next) => {
  try {
    const b = req.body, tab = req.params.tab;
    const st = await req.tdb.one('SELECT data, secrets FROM store_settings WHERE tenant_id=$1', [T(req)]);
    const s = st.data || {};
    const sec = U.decrypt(st.secrets);
    const str = (k, n = 200) => { s[k] = String(b[k] || '').trim().slice(0, n); };
    if (tab === 'store') { ['store_name', 'tagline', 'phone', 'whatsapp', 'email', 'address', 'facebook', 'instagram', 'youtube', 'tiktok', 'messenger', 'announcement', 'footer_text', 'showroom', 'emi_info'].forEach((k) => str(k, 400)); if (s.store_name) await db.q('UPDATE tenants SET name=$1 WHERE id=$2', [s.store_name, T(req)]); }
    if (tab === 'store' || tab === 'language') ['store_name_bn', 'tagline_bn', 'address_bn', 'announcement_bn', 'footer_text_bn', 'showroom_bn', 'emi_info_bn'].forEach((k) => { if (b[k] !== undefined) str(k, 400); });
    if (tab === 'language') { s.lang_mode = ['en', 'bn', 'both'].includes(b.lang_mode) ? b.lang_mode : 'en'; s.default_lang = b.default_lang === 'bn' ? 'bn' : 'en'; delete s.lang; }
    if (tab === 'delivery') { s.delivery_inside = U.num(b.delivery_inside); s.delivery_outside = U.num(b.delivery_outside); s.free_delivery_above = U.num(b.free_delivery_above); str('inside_city', 40); str('delivery_note', 300); if (b.inside_city_bn !== undefined) str('inside_city_bn', 40); if (b.delivery_note_bn !== undefined) str('delivery_note_bn', 300); }
    if (tab === 'payments') { s.cod = !!b.cod; s.bkash = !!b.bkash; s.nagad = !!b.nagad; s.advance_delivery = !!b.advance_delivery; str('bkash_number', 20); str('nagad_number', 20); str('bkash_type', 20); str('payment_note', 300); if (b.payment_note_bn !== undefined) str('payment_note_bn', 300); }
    if (tab === 'checkout') { s.otp_checkout = !!b.otp_checkout; s.block_high_risk = !!b.block_high_risk; s.max_orders_per_phone_day = U.int(b.max_orders_per_phone_day, 3); s.order_sms = !!b.order_sms; s.loyalty_rate = U.num(b.loyalty_rate); s.referral_bonus = U.int(b.referral_bonus); s.guest_checkout = true; }
    if (tab === 'marketing') { ['pixel_id', 'tiktok_pixel', 'ga_id', 'capi_test_code', 'gtm_id'].forEach((k) => { s[k] = String(b[k] || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40); }); if (b.capi_token) sec.capi_token = String(b.capi_token).trim(); if (b.clear_capi) delete sec.capi_token; }
    if (tab === 'seo') { str('meta_title', 120); str('meta_description', 300); str('meta_keywords', 300); if (b.meta_title_bn !== undefined) { str('meta_title_bn', 120); str('meta_description_bn', 300); } }
    if (tab === 'courier') {
      ['steadfast_api_key', 'steadfast_secret_key', 'pathao_client_id', 'pathao_client_secret', 'pathao_username', 'pathao_password', 'pathao_store_id', 'redx_token', 'redx_area_id'].forEach((k) => { if (b[k]) sec[k] = String(b[k]).trim().slice(0, 300); });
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
r.get('/billing', ownerOnly, async (req, res, next) => {
  try {
    const plans = (await db.q('SELECT * FROM plans WHERE is_public ORDER BY sort, price')).rows;
    const payments = (await db.q('SELECT p.*, pl.name AS plan_name FROM platform_payments p LEFT JOIN plans pl ON pl.id=p.plan_id WHERE tenant_id=$1 ORDER BY id DESC', [T(req)])).rows;
    res.render('admin/billing', { title: 'Plan & billing', plans: plans.map((p) => ({ ...p, periods: platform.planPeriods(p) })), payments, usage: await platform.usage(req.tenant), ps: await platform.settings(), QUOTA_KEYS: platform.QUOTA_KEYS });
  } catch (e) { next(e); }
});
r.post('/billing/pay', ownerOnly, async (req, res, next) => {
  try {
    const plan = (await db.q('SELECT * FROM plans WHERE id=$1 AND is_public', [U.int(req.body.plan_id)])).rows[0];
    const trx = String(req.body.trx_id || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);
    const qty = Math.min(12, Math.max(1, U.int(req.body.qty, 1)));
    const per = plan && platform.planPeriods(plan).find((x) => x.key === req.body.period);
    if (!plan || !per || trx.length < 6) { req.flash('err', 'Choose a plan, a billing period and enter a valid transaction ID.'); return res.go('/admin/billing'); }
    try {
      await db.q('INSERT INTO platform_payments(tenant_id,plan_id,amount,method,sender,trx_id,note,period) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [T(req), plan.id, per.price * qty, ['bkash', 'nagad', 'rocket', 'bank'].includes(req.body.method) ? req.body.method : 'bkash', U.normPhone(req.body.sender), trx, `${qty}x ${per.key}`, per.key]);
    } catch (e) { req.flash('err', 'This transaction ID was already submitted.'); return res.go('/admin/billing'); }
    await log(req, 'billing.payment_submitted', `${plan.code} ${qty}x ${per.key} ${trx}`);
    req.flash('ok', `Payment of ${U.money(per.price * qty)} submitted. Your plan will be activated as soon as we verify it (usually within a few hours).`);
    res.go('/admin/billing');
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
    const to = req.query.to || new Date().toISOString().slice(0, 10);
    const from = req.query.from || new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
    const p = [tid, from, to];
    const base = `FROM orders WHERE tenant_id=$1 AND created_at >= $2::date AND created_at < $3::date + 1`;
    const [sum, byDay, byStatus, byPay, byZone, top, topCust, cats] = await Promise.all([
      req.tdb.one(`SELECT count(*)::int orders, COALESCE(sum(total) FILTER (WHERE status NOT IN ('cancelled','returned')),0)::float sales,
        COALESCE(sum(total - delivery_charge - cost_total) FILTER (WHERE status NOT IN ('cancelled','returned')),0)::float gross_profit,
        COALESCE(sum(discount) FILTER (WHERE status NOT IN ('cancelled','returned')),0)::float discounts,
        COALESCE(sum(delivery_charge) FILTER (WHERE status NOT IN ('cancelled','returned')),0)::float delivery,
        COALESCE(sum(total) FILTER (WHERE status='delivered'),0)::float delivered_sales,
        count(*) FILTER (WHERE status='returned')::int returned, count(*) FILTER (WHERE status='cancelled')::int cancelled,
        COALESCE(avg(total),0)::float aov ${base}`, p),
      req.tdb.q(`SELECT to_char(created_at AT TIME ZONE 'Asia/Dhaka','YYYY-MM-DD') AS day, count(*)::int n, COALESCE(sum(total),0)::float total ${base} AND status NOT IN ('cancelled','returned') GROUP BY 1 ORDER BY 1`, p),
      req.tdb.q(`SELECT status, count(*)::int n, COALESCE(sum(total),0)::float total ${base} GROUP BY 1 ORDER BY 2 DESC`, p),
      req.tdb.q(`SELECT payment_method m, count(*)::int n, COALESCE(sum(total),0)::float total ${base} GROUP BY 1`, p),
      req.tdb.q(`SELECT zone, count(*)::int n, COALESCE(sum(total),0)::float total ${base} GROUP BY 1`, p),
      req.tdb.q(`SELECT i.name, sum(i.qty)::int qty, sum(i.qty*i.price)::float revenue, sum(i.qty*(i.price-i.cost))::float profit FROM order_items i JOIN orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND o.created_at >= $2::date AND o.created_at < $3::date + 1 AND o.status NOT IN ('cancelled','returned') GROUP BY i.name ORDER BY qty DESC LIMIT 15`, p),
      req.tdb.q(`SELECT name, phone, count(*)::int n, sum(total)::float total ${base} AND status NOT IN ('cancelled','returned') GROUP BY name, phone ORDER BY total DESC LIMIT 10`, p),
      req.tdb.q(`SELECT COALESCE(c.name,'Uncategorised') cat, sum(i.qty)::int qty, sum(i.qty*i.price)::float revenue FROM order_items i JOIN orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id
        LEFT JOIN products pr ON pr.id=i.product_id AND pr.tenant_id=i.tenant_id LEFT JOIN categories c ON c.id=pr.category_id AND c.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND o.created_at >= $2::date AND o.created_at < $3::date + 1 AND o.status NOT IN ('cancelled','returned') GROUP BY 1 ORDER BY 3 DESC`, p)
    ]);
    res.render('admin/reports', { title: 'Reports', from, to, sum, byDay: byDay.rows, byStatus: byStatus.rows, byPay: byPay.rows, byZone: byZone.rows, top: top.rows, topCust: topCust.rows, cats: cats.rows });
  } catch (e) { next(e); }
});

// ---------------- analytics (date-wise) ----------------
r.get('/analytics', mw.perm('reports'), async (req, res, next) => {
  try {
    const tid = T(req);
    const today = new Date(Date.now() + 6 * 3600000).toISOString().slice(0, 10);
    const shift = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
    const presets = { today: [today, today], yesterday: [shift(today, -1), shift(today, -1)], '7d': [shift(today, -6), today], '30d': [shift(today, -29), today], '90d': [shift(today, -89), today],
      month: [today.slice(0, 8) + '01', today] };
    let [from, to] = presets[req.query.range] || [req.query.from || shift(today, -29), req.query.to || today];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) [from, to] = presets['30d'];
    if (from > to) [from, to] = [to, from];
    const days = (await req.tdb.q(`SELECT to_char(d,'YYYY-MM-DD') AS day, COALESCE(a.views,0) views, COALESCE(a.visitors,0) visitors, COALESCE(a.product_views,0) product_views,
        COALESCE(a.add_to_cart,0) add_to_cart, COALESCE(a.checkouts,0) checkouts, COALESCE(a.orders,0) orders, COALESCE(a.revenue,0)::float revenue
      FROM generate_series($2::date, $3::date, interval '1 day') d LEFT JOIN analytics_daily a ON a.tenant_id=$1 AND a.day=d::date ORDER BY d DESC`, [tid, from, to])).rows;
    const tot = days.reduce((a, d) => { for (const k of ['views', 'visitors', 'product_views', 'add_to_cart', 'checkouts', 'orders', 'revenue']) a[k] = (a[k] || 0) + Number(d[k]); return a; }, {});
    const top = async (kind, lim = 10) => (await req.tdb.q(`SELECT key, sum(count)::int n FROM analytics_keys WHERE tenant_id=$1 AND kind=$2 AND day BETWEEN $3 AND $4 GROUP BY key ORDER BY n DESC LIMIT ${lim}`, [tid, kind, from, to])).rows;
    const [sources, devices, pages, prodViews, carts, sold] = await Promise.all([top('source'), top('device', 5), top('page', 12), top('product'), top('cart'), top('sold')]);
    const ids = [...new Set([...prodViews, ...carts, ...sold].map((x) => U.int(x.key)).filter(Boolean))];
    const names = ids.length ? Object.fromEntries((await req.tdb.q('SELECT id, name FROM products WHERE tenant_id=$1 AND id = ANY($2)', [tid, ids])).rows.map((p) => [String(p.id), p.name])) : {};
    if (req.query.export) {
      const head = 'date,visitors,page_views,product_views,add_to_cart,checkouts,orders,revenue,conversion_%';
      const lines = days.slice().reverse().map((d) => [d.day, d.visitors, d.views, d.product_views, d.add_to_cart, d.checkouts, d.orders, d.revenue, d.visitors ? (d.orders / d.visitors * 100).toFixed(2) : 0].join(','));
      return res.type('text/csv').attachment(`analytics-${from}-to-${to}.csv`).send('\ufeff' + [head, ...lines].join('\n'));
    }
    res.render('admin/analytics', { title: 'Analytics', from, to, range: req.query.range || (req.query.from ? '' : '30d'), days, tot, sources, devices, pages, prodViews, carts, sold, names });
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
