// Public storefront of each tenant: home, shop, product, cart, checkout, tracking, account.
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const config = require('../../config');
const db = require('../db');
const platform = require('../services/platform');
const { sendSms, capiEvent, trackingUrl } = require('../services/integrations');
const { decrypt, normPhone, validPhone, int, num, token, money, slugify, sanitizeHtml } = require('../util');
const { THEME_MAP } = require('../themes');
const i18n = require('../i18n');
const analytics = require('../services/analytics');
const { srcset } = require('../services/uploads');

const mw = require('../middleware');
const r = express.Router();
const orderLimiter = rateLimit({ windowMs: 10 * 60000, max: 15, standardHeaders: true, legacyHeaders: false, message: 'Too many orders from your network. Please wait a few minutes.' });
const formLimiter = rateLimit({ windowMs: 10 * 60000, max: 40, standardHeaders: true, legacyHeaders: false });

const COLUMNS = 'id, name, name_bn, slug, price, sale_price, stock, track_stock, allow_preorder, images, videos, featured, flash_ends_at, short_desc, short_desc_bn, category_id, sold_count, created_at, low_stock_at';

function helpers(theme, base) {
  const c1 = theme.colors.primary.replace('#', ''), c2 = theme.colors.accent.replace('#', '');
  return {
    pimg: (p, i = 0) => (p.images && p.images[i]) || `/ph/${encodeURIComponent(p.slug || 'p')}.svg?t=${encodeURIComponent(String(p.slug || '').replace(/-/g, ' ') + ' ' + p.name)}&c=${c1}&c2=${c2}`,
    catimg: (c) => c.image || `/ph/cat-${encodeURIComponent(c.slug || 'c')}.svg?t=${encodeURIComponent(String(c.slug || '').replace(/-/g, ' ') + ' ' + c.name)}&c=${c1}&c2=${c2}`,
    finalPrice: (p) => (p.sale_price != null && Number(p.sale_price) > 0 && Number(p.sale_price) < Number(p.price) ? Number(p.sale_price) : Number(p.price)),
    offPct: (p) => (p.sale_price && Number(p.sale_price) < Number(p.price) ? Math.round((1 - p.sale_price / p.price) * 100) : 0),
    inStock: (p) => !p.track_stock || p.stock > 0 || p.allow_preorder,
    url: (p) => base + p
  };
}

// In-memory store used by the theme preview on knackpark.com/preview/<theme>
function previewContext(t) {
  const theme = { key: t.key, name: t.name, layout: t.layout, category: t.category, colors: t.colors, fonts: t.fonts, radius: t.radius, hero: t.hero,
    sections: { categories: true, flash: true, featured: true, middle: true, catrows: true, newest: true, promo: true, trust: true, reviews: true }, logo: null, favicon: null, custom_css: '',
    opts: { ...mw.OPT_DEFAULTS } };
  const art = require('../art');
  const keys = t.sample.products.map(([n]) => art.pick(slugify(n).replace(/-/g, ' ') + ' ' + n));
  const ks = (o) => [0, 1, 2].map((j) => keys[(o + j) % keys.length]).join(',');
  const bimg = (o, v, h = '') => `/ph/banner/${t.key}-${o}.svg?c=${t.colors.primary.slice(1)}&c2=${t.colors.accent.slice(1)}&items=${ks(o)}&v=${v}${h ? '&h=' + h : ''}`;
  // previews show the theme's real catalog photos straight from the Pexels CDN
  const { photoUrl } = require('../themes');
  const S = t.sample;
  const pimgUrl = (id, w) => (id ? photoUrl(id, w) : null);
  const categories = S.categories.map((n, i) => ({ id: i + 1, name: n, slug: slugify(n), image: pimgUrl(S.catPhotos[i], 500) }));
  const products = S.products.map(([name, now, was, photo, ci], i) => ({
    id: i + 1, name, slug: slugify(name), price: was && was > now ? was : now, sale_price: was && was > now ? now : null, stock: 25, track_stock: true,
    images: photo ? [photoUrl(photo, 800)] : [], featured: true, flash_ends_at: i === 0 && was ? new Date(Date.now() + 2 * 86400000) : null, category_id: (ci || 0) + 1, short_desc: '', sold_count: 0
  }));
  const himg = (id, fallback) => (id ? photoUrl(id, 1600) : fallback);
  const store = { store_name: t.name, announcement: 'Cash on delivery all over Bangladesh', phone: '01XXXXXXXXX', whatsapp: '', delivery_inside: 70, delivery_outside: 130 };
  return {
    theme, store, tenant: { slug: 'preview', name: t.name }, feat: platform.ALL_ON, ctx: { features: platform.ALL_ON, plan: { single_product: false }, theme },
    categories, products, flashItems: products.filter((p) => p.flash_ends_at), featured: products, newest: products,
    banners: [{ title: 'New collection is here', subtitle: 'Original products, delivered all over Bangladesh', image: himg(S.hero[0], bimg(0, 0)), link: '/shop' }, { title: 'Up to 15% off this week', subtitle: 'Limited stock — order before it runs out', image: himg(S.hero[1], bimg(1, 1)), link: '/shop' }, { title: 'Cash on delivery', subtitle: 'Check the product, then pay', image: himg(S.hero[2], bimg(2, 2)), link: '/shop' }],
    middle: [{ title: 'Best sellers', subtitle: 'Loved by hundreds of happy customers', image: himg(S.middle[0], bimg(3, 1, 'mid')), link: '/shop' }],
    catRows: categories.slice(0, 2).map((c) => ({ ...c, items: products.filter((p) => p.category_id === c.id).concat(products).slice(0, 6) })),
    promos: [{ title: 'Free delivery', subtitle: 'On orders above ৳2,000 inside Dhaka' }, { title: 'Cash on delivery', subtitle: 'Pay when you receive your parcel' }],
    pages: [], cartCount: 0, customer: null, reviewsTop: [], srcset, ...helpers(theme, '/preview/' + t.key), ...i18n.make('en'), langMode: 'en'
  };
}
r.previewContext = previewContext;

// ---------------- common locals ----------------
function storeLang(req) {
  const S = req.ctx.settings;
  const mode = S.lang_mode || (S.lang === 'bn' ? 'bn' : 'en');
  if (mode !== 'both') return { mode, lang: mode };
  const chosen = (req.session.lang || {})[req.tenant.id];
  return { mode, lang: chosen === 'bn' || chosen === 'en' ? chosen : (S.default_lang === 'bn' ? 'bn' : 'en') };
}
r.storeLang = storeLang;

// Language switch (only when the store shows both languages)
r.get('/lang/:code', (req, res) => {
  if (['en', 'bn'].includes(req.params.code)) {
    req.session.lang = req.session.lang || {};
    req.session.lang[req.tenant.id] = req.params.code;
  }
  const back = String(req.query.back || '');
  res.redirect(require('../util').safePath(back, (res.locals.base || '') + '/'));
});

r.use(async (req, res, next) => {
  try {
    Object.assign(res.locals, helpers(req.ctx.theme, res.locals.base));
    const { mode, lang } = storeLang(req);
    const tr = i18n.make(lang);
    Object.assign(res.locals, tr, { langMode: mode });
    req.t = tr.t;
    res.locals.reqPath = req.originalUrl;
    res.locals.srcset = srcset;
    if (req.method === 'GET' && !/^\/(api|lang|robots|sitemap|manifest|sw|admin)/.test(req.path) && (req.get('accept') || '').includes('text/html')) {
      res.on('finish', () => { if (res.statusCode === 200) analytics.pageView(req, res.locals._an || {}); });
    }
    if (lang === 'bn') res.locals.money = (n) => '৳' + i18n.toBn(Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }));
    // device id (first-party cookie) used for blocking devices; order source from ad links
    {
      const m = String(req.get('cookie') || '').match(/(?:^|;\s*)kpd=(kp[a-f0-9]{16})/);
      req.deviceId = m ? m[1] : null;
      if (!req.deviceId && req.method === 'GET' && !req.path.startsWith('/admin')) {
        req.deviceId = 'kp' + token(8);
        res.append('Set-Cookie', `kpd=${req.deviceId}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${req.secure ? '; Secure' : ''}`);
      }
    }
    if (req.method === 'GET' && req.session && (req.query.utm_source || req.query.fbclid || req.query.src || req.query.ttclid)) {
      const raw = String(req.query.src || req.query.utm_source || (req.query.fbclid ? 'facebook' : req.query.ttclid ? 'tiktok' : '')).toLowerCase();
      const map = [['insta', 'instagram'], ['ig', 'instagram'], ['messenger', 'messenger'], ['whatsapp', 'whatsapp'], ['wa', 'whatsapp'], ['face', 'facebook'], ['fb', 'facebook'], ['meta', 'facebook'], ['tiktok', 'tiktok'], ['google', 'google'], ['youtube', 'youtube']];
      const k = (map.find(([needle]) => raw.includes(needle)) || [0, 'other'])[1];
      req.session.src = req.session.src || {}; req.session.src[req.tenant.id] = k;
    }
    const cart = cartOf(req);
    res.locals.cartCount = cart.reduce((a, b) => a + b.qty, 0);
    res.locals.customer = (req.session.customers || {})[req.tenant.id] || null;
    if (!req.path.startsWith('/admin')) {
      const open = await platform.storeOpen(req.tenant);
      if (!open && !['/robots.txt'].includes(req.path)) return res.status(503).render('store/closed', { title: req.ctx.settings.store_name, lock: await lockInfo(req.tenant) });
      const [cats, pages] = await Promise.all([
        req.tdb.q('SELECT id,name,name_bn,slug,image,parent_id FROM categories WHERE tenant_id=$1 AND active ORDER BY sort,name', [req.tenant.id]),
        req.tdb.q('SELECT title,title_bn,slug FROM pages WHERE tenant_id=$1 AND active ORDER BY id', [req.tenant.id])
      ]);
      res.locals.categories = cats.rows;
      res.locals.pages = pages.rows;
      res.locals.pageUrl = req.protocol + '://' + req.get('host') + req.originalUrl;
      res.locals.secrets = undefined;
    }
    next();
  } catch (e) { next(e); }
});

async function lockInfo(tenant) {
  const ps = await platform.settings();
  return {
    design: platform.LOCK_DESIGNS[tenant.lock_design] ? tenant.lock_design : (platform.LOCK_DESIGNS[ps.lock_design] ? ps.lock_design : 'construction'),
    title: tenant.lock_title || ps.lock_title,
    message: tenant.lock_message || ps.lock_message,
    showContact: ps.lock_show_contact === '1'
  };
}
r.lockInfo = lockInfo;

function cartOf(req) {
  req.session.carts = req.session.carts || {};
  return req.session.carts[req.tenant.id] = req.session.carts[req.tenant.id] || [];
}

async function cartDetails(req) {
  const cart = cartOf(req);
  if (!cart.length) return { items: [], subtotal: 0 };
  const ids = [...new Set(cart.map((c) => c.pid))];
  const prods = (await req.tdb.q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND id = ANY($2) AND status='active'`, [req.tenant.id, ids])).rows;
  const vids = cart.filter((c) => c.vid).map((c) => c.vid);
  const vars = vids.length ? (await req.tdb.q('SELECT * FROM product_variants WHERE tenant_id=$1 AND id = ANY($2)', [req.tenant.id, vids])).rows : [];
  const h = res_h(req);
  const items = [];
  for (const c of cart) {
    const p = prods.find((x) => x.id === c.pid);
    if (!p) continue;
    const v = c.vid ? vars.find((x) => x.id === c.vid) : null;
    const price = v && v.price != null ? Number(v.price) : h.finalPrice(p);
    items.push({ ...c, product: p, variant: v, price, line: price * c.qty });
  }
  return { items, subtotal: items.reduce((a, b) => a + b.line, 0) };
}
const res_h = (req) => helpers(req.ctx.theme, '');

function deliveryCharge(settings, zone, subtotal) {
  const free = num(settings.free_delivery_above, 0);
  if (free > 0 && subtotal >= free) return 0;
  return zone === 'outside' ? num(settings.delivery_outside, 130) : num(settings.delivery_inside, 70);
}

async function validateCoupon(req, code, subtotal, phone) {
  if (!code || !req.ctx.features.coupons) return { discount: 0, cashback: 0, coupon: null };
  const c = await req.tdb.one(`SELECT * FROM coupons WHERE tenant_id=$1 AND upper(code)=upper($2) AND active`, [req.tenant.id, code.trim()]);
  if (!c) return { error: 'Coupon not found.' };
  if (c.starts_at && new Date(c.starts_at) > new Date()) return { error: 'This coupon is not active yet.' };
  if (c.expires_at && new Date(c.expires_at) < new Date()) return { error: 'This coupon has expired.' };
  if (c.max_uses && c.used >= c.max_uses) return { error: 'This coupon has reached its limit.' };
  if (subtotal < Number(c.min_order)) return { error: `Minimum order for this coupon is ${money(c.min_order)}.` };
  if (phone && c.per_customer) {
    const used = await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND phone=$2 AND upper(coupon_code)=upper($3) AND status <> 'cancelled'`, [req.tenant.id, phone, c.code]);
    if (used.n >= c.per_customer) return { error: 'You have already used this coupon.' };
  }
  let discount = 0, cashback = 0;
  if (c.type === 'percent') discount = subtotal * Number(c.value) / 100;
  else if (c.type === 'fixed') discount = Number(c.value);
  else if (c.type === 'cashback') cashback = Number(c.value);
  if (c.max_discount) discount = Math.min(discount, Number(c.max_discount));
  discount = Math.min(Math.round(discount), subtotal);
  return { discount, cashback, coupon: c };
}

// ---------------- pages ----------------
r.get('/', async (req, res, next) => {
  try {
    const tid = req.tenant.id;
    if (req.ctx.plan && req.ctx.plan.single_product) {
      if (req.tenant.is_demo && mw.LANDING_DESIGNS[req.query.design]) res.locals.theme = { ...req.ctx.theme, opts: { ...req.ctx.theme.opts, landing: req.query.design } };
      const p = await req.tdb.one(`SELECT * FROM products WHERE tenant_id=$1 AND status='active' ORDER BY featured DESC, id LIMIT 1`, [tid]);
      const variants = p ? (await req.tdb.q('SELECT * FROM product_variants WHERE tenant_id=$1 AND product_id=$2 ORDER BY id', [tid, p.id])).rows : [];
      const reviews = p ? (await req.tdb.q('SELECT * FROM reviews WHERE tenant_id=$1 AND product_id=$2 AND approved ORDER BY id DESC LIMIT 12', [tid, p.id])).rows : [];
      return res.render('store/landing', { isLanding: true, title: (p && res.locals.L(p, 'name')) || res.locals.L(req.ctx.settings, 'store_name'), p, variants, reviews, eventId: 'vc-' + token(6) });
    }
    const hit = homeCache.get(tid);
    if (hit && Date.now() - hit.at < 30000) return res.render('store/home', hit.data);
    const opts = req.ctx.theme.opts || {};
    const [featured, newest, flash, banners, reviewsTop, catRows] = await Promise.all([
      req.tdb.q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active' AND featured ORDER BY id DESC LIMIT 8`, [tid]),
      req.tdb.q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active' ORDER BY created_at DESC LIMIT 8`, [tid]),
      req.tdb.q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active' AND flash_ends_at > now() ORDER BY flash_ends_at LIMIT 8`, [tid]),
      req.tdb.q(`SELECT * FROM banners WHERE tenant_id=$1 AND active ORDER BY sort, id`, [tid]),
      req.tdb.q(`SELECT r.*, p.name AS product_name, p.name_bn AS product_name_bn FROM reviews r JOIN products p ON p.id=r.product_id WHERE r.tenant_id=$1 AND r.approved AND r.rating>=4 ORDER BY r.id DESC LIMIT 6`, [tid]),
      opts.cat_rows === false ? { rows: [] } : req.tdb.q(`SELECT c.id, c.name, c.name_bn, c.slug, (SELECT json_agg(x) FROM (SELECT ${COLUMNS.split(',').map((s) => 'p.' + s.trim()).join(', ')} FROM products p WHERE p.tenant_id=$1 AND p.category_id=c.id AND p.status='active' ORDER BY p.featured DESC, p.id DESC LIMIT 10) x) AS items
        FROM categories c WHERE c.tenant_id=$1 AND c.parent_id IS NULL ORDER BY c.sort, c.id LIMIT $2`, [tid, Math.min(8, Number(opts.cat_row_count) || 4)])
    ]);
    const data = {
      title: res.locals.L(req.ctx.settings, 'meta_title') || res.locals.L(req.ctx.settings, 'store_name'),
      featured: featured.rows, newest: newest.rows, flashItems: flash.rows, products: newest.rows,
      banners: banners.rows.filter((b) => b.position === 'hero'), promos: banners.rows.filter((b) => b.position === 'promo'),
      middle: banners.rows.filter((b) => b.position === 'middle' && b.image),
      catRows: catRows.rows.filter((c) => (c.items || []).length >= 2),
      reviewsTop: reviewsTop.rows
    };
    homeCache.set(tid, { at: Date.now(), data });
    if (homeCache.size > 5000) homeCache.delete(homeCache.keys().next().value);
    res.render('store/home', data);
  } catch (e) { next(e); }
});
const homeCache = new Map();
mw.bust.on((tid) => homeCache.delete(tid));

async function listing(req, res, next, category) {
  try {
    const tid = req.tenant.id;
    const page = Math.min(10000, Math.max(1, int(req.query.page, 1) || 1)), per = 24;
    const params = [tid]; const where = [`tenant_id=$1`, `status='active'`];
    if (category) { params.push(category.id); where.push(`(category_id=$${params.length} OR category_id IN (SELECT id FROM categories WHERE tenant_id=$1 AND parent_id=$${params.length}))`); }
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q) { params.push('%' + q + '%'); where.push(`(name ILIKE $${params.length} OR name_bn ILIKE $${params.length} OR short_desc ILIKE $${params.length} OR sku ILIKE $${params.length})`); }
    if (req.query.min) { params.push(num(req.query.min)); where.push(`COALESCE(NULLIF(sale_price,0),price) >= $${params.length}`); }
    if (req.query.max) { params.push(num(req.query.max)); where.push(`COALESCE(NULLIF(sale_price,0),price) <= $${params.length}`); }
    if (req.query.instock) where.push(`(stock > 0 OR NOT track_stock OR allow_preorder)`);
    const sorts = { new: 'created_at DESC', low: 'COALESCE(NULLIF(sale_price,0),price) ASC', high: 'COALESCE(NULLIF(sale_price,0),price) DESC', popular: 'sold_count DESC', name: 'name ASC' };
    const sort = sorts[req.query.sort] ? req.query.sort : 'new';
    const total = (await req.tdb.one(`SELECT count(*)::int n FROM products WHERE ${where.join(' AND ')}`, params)).n;
    params.push(per, (page - 1) * per);
    const rows = (await req.tdb.q(`SELECT ${COLUMNS} FROM products WHERE ${where.join(' AND ')} ORDER BY ${sorts[sort]} LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    const slides = (await req.tdb.q(`SELECT * FROM banners WHERE tenant_id=$1 AND active AND image IS NOT NULL AND position='category' AND (category_id IS NULL OR category_id=$2) ORDER BY sort, id LIMIT 8`, [tid, category ? category.id : 0])).rows;
    res.render('store/shop', { slides, title: category ? res.locals.L(category, 'name') : (q ? `${res.locals.t('search').replace('…', '')}: ${q}` : res.locals.t('all_products')), products: rows, category, q, sort, page, pageCount: Math.ceil(total / per), total, query: req.query });
  } catch (e) { next(e); }
}
r.get('/shop', (req, res, next) => listing(req, res, next, null));
r.get('/category/:slug', async (req, res, next) => {
  const c = await req.tdb.one('SELECT * FROM categories WHERE tenant_id=$1 AND slug=$2 AND active', [req.tenant.id, req.params.slug]);
  if (!c) return res.status(404).render('store/notfound', { title: res.locals.t ? res.locals.t('page_not_found') : 'Not found' });
  listing(req, res, next, c);
});

// Live search (JSON) for the header search box
r.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 60);
  if (q.length < 2) return res.json([]);
  const rows = (await req.tdb.q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active' AND (name ILIKE $2 OR name_bn ILIKE $2) ORDER BY sold_count DESC LIMIT 6`, [req.tenant.id, '%' + q + '%'])).rows;
  const h = helpers(req.ctx.theme, res.locals.base);
  res.json(rows.map((p) => ({ name: res.locals.L(p, 'name'), url: res.locals.base + '/product/' + p.slug, price: res.locals.money(h.finalPrice(p)), img: h.pimg(p) })));
});

r.get('/product/:slug', async (req, res, next) => {
  try {
    const tid = req.tenant.id;
    const p = await req.tdb.one(`SELECT * FROM products WHERE tenant_id=$1 AND slug=$2 AND status='active'`, [tid, req.params.slug]);
    if (!p) return res.status(404).render('store/notfound', { title: res.locals.t('page_not_found') });
    const [variants, reviews, related, cat] = await Promise.all([
      req.tdb.q('SELECT * FROM product_variants WHERE tenant_id=$1 AND product_id=$2 ORDER BY id', [tid, p.id]),
      req.tdb.q('SELECT * FROM reviews WHERE tenant_id=$1 AND product_id=$2 AND approved ORDER BY id DESC LIMIT 30', [tid, p.id]),
      req.tdb.q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active' AND id<>$2 AND category_id IS NOT DISTINCT FROM $3 ORDER BY sold_count DESC LIMIT 4`, [tid, p.id, p.category_id]),
      p.category_id ? req.tdb.one('SELECT name, name_bn, slug FROM categories WHERE tenant_id=$1 AND id=$2', [tid, p.category_id]) : null
    ]);
    const avg = reviews.rows.length ? reviews.rows.reduce((a, b) => a + b.rating, 0) / reviews.rows.length : 0;
    res.locals._an = { productId: p.id };
    const slides = (await req.tdb.q(`SELECT * FROM banners WHERE tenant_id=$1 AND active AND image IS NOT NULL AND position='product' AND (category_id IS NULL OR category_id=$2) ORDER BY sort, id LIMIT 6`, [tid, p.category_id || 0])).rows;
    res.render('store/product', { slides, title: res.locals.L(p, 'name'), p, variants: variants.rows, reviews: reviews.rows, avg, related: related.rows, cat, eventId: 'vc-' + token(6) });
  } catch (e) { next(e); }
});

// Demo stores: browsing works, but no orders or reviews are saved
r.use((req, res, next) => {
  if (req.tenant.is_demo && req.method === 'POST' && /^\/(checkout|product\/[^/]+\/review)/.test(req.path)) {
    if (req.path === '/checkout/otp') return res.json({ ok: false, msg: 'Demo store: no SMS is sent.' });
    req.session.flash = { type: 'err', msg: req.t ? (res.locals.lang === 'bn' ? 'এটি একটি ডেমো স্টোর: অর্ডার নেওয়া হয় না।' : 'This is a demo store: orders are not placed.') : 'Demo store' };
    return res.redirect((res.locals.base || '') + (req.path.startsWith('/checkout') ? '/checkout' : '/'));
  }
  next();
});
r.post('/product/:slug/review', formLimiter, async (req, res, next) => {
  try {
    if (!req.ctx.features.reviews) return res.go('/product/' + req.params.slug);
    const p = await req.tdb.one(`SELECT id FROM products WHERE tenant_id=$1 AND slug=$2`, [req.tenant.id, req.params.slug]);
    const rating = Math.min(5, Math.max(1, int(req.body.rating, 5)));
    const name = String(req.body.name || '').trim().slice(0, 60);
    if (p && name) {
      await req.tdb.q('INSERT INTO reviews(tenant_id,product_id,name,phone,rating,body) VALUES ($1,$2,$3,$4,$5,$6)',
        [req.tenant.id, p.id, name, normPhone(req.body.phone) || null, rating, String(req.body.body || '').slice(0, 1500)]);
      req.flash('ok', req.t('review_thanks'));
    }
    res.go('/product/' + req.params.slug + '#reviews');
  } catch (e) { next(e); }
});

// ---------------- cart ----------------
r.post('/cart/add', async (req, res, next) => {
  try {
    const pid = int(req.body.pid), vid = int(req.body.vid) || null, qty = Math.max(1, Math.min(50, int(req.body.qty, 1)));
    const p = await req.tdb.one(`SELECT id, slug, stock, track_stock, allow_preorder FROM products WHERE tenant_id=$1 AND id=$2 AND status='active'`, [req.tenant.id, pid]);
    if (!p) return res.go('/cart');
    if (vid) {
      const v = await req.tdb.one('SELECT id FROM product_variants WHERE tenant_id=$1 AND id=$2 AND product_id=$3', [req.tenant.id, vid, pid]);
      if (!v) return res.go('/product/' + p.slug);
    } else {
      const hasV = await req.tdb.one('SELECT 1 AS x FROM product_variants WHERE tenant_id=$1 AND product_id=$2 LIMIT 1', [req.tenant.id, pid]);
      if (hasV) return res.go('/product/' + p.slug); // customer must choose size/color first
    }
    const cart = cartOf(req);
    analytics.event(req.tenant.id, { add_to_cart: 1 }, [['cart', String(pid)]]);
    const ex = cart.find((c) => c.pid === pid && (c.vid || null) === vid);
    if (ex) ex.qty = Math.min(50, ex.qty + qty); else cart.push({ pid, vid, qty });
    if (req.get('accept') === 'application/json') return res.json({ ok: true, count: cart.reduce((a, b) => a + b.qty, 0) });
    res.go(req.body.buy ? '/checkout' : '/cart');
  } catch (e) { next(e); }
});
r.post('/cart/update', (req, res) => {
  const cart = cartOf(req);
  const i = int(req.body.i, -1);
  if (cart[i]) {
    const qty = int(req.body.qty, 1);
    if (qty <= 0) cart.splice(i, 1); else cart[i].qty = Math.min(50, qty);
  }
  res.go('/cart');
});
r.post('/cart/remove', (req, res) => { const cart = cartOf(req); cart.splice(int(req.body.i, -1), 1); res.go('/cart'); });
r.get('/cart', async (req, res, next) => {
  try { const d = await cartDetails(req); res.render('store/cart', { title: res.locals.t('your_cart'), ...d }); } catch (e) { next(e); }
});

// Abandoned cart capture: called when the customer types phone on checkout
r.post('/cart/capture', formLimiter, async (req, res) => {
  try {
    if (!req.ctx.features.abandoned_cart) return res.json({ ok: false });
    const phone = normPhone(req.body.phone);
    if (!validPhone(phone)) return res.json({ ok: false });
    const d = await cartDetails(req);
    if (!d.items.length) return res.json({ ok: false });
    req.session.cartKey = req.session.cartKey || token(10);
    await req.tdb.q(`INSERT INTO abandoned_carts(tenant_id,session_key,name,phone,items,total,address,ip,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
      ON CONFLICT (tenant_id, session_key) DO UPDATE SET name=EXCLUDED.name, phone=EXCLUDED.phone, items=EXCLUDED.items, total=EXCLUDED.total, address=COALESCE(NULLIF(EXCLUDED.address,''),abandoned_carts.address), ip=EXCLUDED.ip, updated_at=now()`,
    [req.tenant.id, req.session.cartKey, String(req.body.name || '').slice(0, 80), phone,
      JSON.stringify(d.items.map((i) => ({ name: i.product.name, variant: i.variant ? i.variant.name : null, qty: i.qty, price: i.price }))), d.subtotal, String(req.body.address || '').slice(0, 300), req.ip]);
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false }); }
});

r.post('/cart/coupon', async (req, res, next) => {
  try {
    const d = await cartDetails(req);
    const v = await validateCoupon(req, String(req.body.code || ''), d.subtotal, null);
    if (v.error) { req.flash('err', i18n.msg(storeLang(req).lang, v.error)); delete req.session.coupon; } else if (v.coupon) { req.session.coupon = v.coupon.code; req.flash('ok', req.t('coupon_applied')); }
    res.go(req.body.back === 'checkout' ? '/checkout' : '/cart');
  } catch (e) { next(e); }
});

// ---------------- checkout ----------------
r.get('/checkout', async (req, res, next) => {
  try {
    const d = await cartDetails(req);
    if (!d.items.length) return res.go('/cart');
    const cv = await validateCoupon(req, req.session.coupon || '', d.subtotal, null);
    analytics.event(req.tenant.id, { checkouts: 1 });
    res.render('store/checkout', { title: res.locals.t('checkout'), ...d, coupon: cv.coupon ? cv.coupon.code : null, discount: cv.discount || 0, form: {}, error: null, eventId: 'ic-' + token(6) });
  } catch (e) { next(e); }
});

r.post('/checkout', orderLimiter, async (req, res, next) => {
  const S = req.ctx.settings, tid = req.tenant.id;
  const form = {
    name: String(req.body.name || '').trim().slice(0, 80), phone: normPhone(req.body.phone), email: String(req.body.email || '').trim().slice(0, 120),
    address: String(req.body.address || '').trim().slice(0, 400), zone: req.body.zone === 'outside' ? 'outside' : 'inside',
    note: String(req.body.note || '').trim().slice(0, 500), payment: String(req.body.payment || 'cod'), trx: String(req.body.trx || '').trim().slice(0, 40),
    coupon: String(req.body.coupon || req.session.coupon || '').trim(), ref: String(req.body.ref || '').trim().slice(0, 20),
    district: String(req.body.district || '').trim().slice(0, 60), thana: String(req.body.thana || '').trim().slice(0, 60)
  };
  if (S.ask_district && form.district) { // delivery zone follows the district (inside city = the store's city)
    const city = String(S.inside_city || 'Dhaka').toLowerCase();
    form.zone = form.district.toLowerCase() === city || city.includes(form.district.toLowerCase()) ? 'inside' : 'outside';
  }
  let d;
  const fail = async (error) => {
    error = i18n.msg(storeLang(req).lang, error);
    d = d || await cartDetails(req);
    res.status(400).render('store/checkout', { title: res.locals.t('checkout'), ...d, coupon: form.coupon, discount: 0, form, error, eventId: 'ic-' + token(6) });
  };
  try {
    d = await cartDetails(req);
    if (!d.items.length) return res.go('/cart');
    if (form.name.length < 2) return fail('Please enter your name.');
    if (!validPhone(form.phone)) return fail('Please enter a valid mobile number (01XXXXXXXXX).');
    if (form.address.length < 8) return fail('Please enter your full delivery address.');
    if (S.ask_district && S.require_district && (!form.district || !form.thana)) return fail('Please choose your district and thana.');
    const methods = ['cod'];
    if (S.bkash) methods.push('bkash');
    if (S.nagad) methods.push('nagad');
    if (S.cod === false) methods.shift();
    if (!methods.includes(form.payment)) return fail('Choose a payment method.');
    if (form.payment !== 'cod' && form.trx.length < 6) return fail('Enter the transaction ID (TrxID) of your payment.');
    const needAdvance = S.advance_delivery && form.payment === 'cod';
    if (needAdvance && form.trx.length < 6) return fail('Please pay the delivery charge in advance by bKash/Nagad and enter the TrxID.');

    // OTP on checkout (optional setting)
    if (S.otp_checkout && req.ctx.features.fake_order) {
      const verified = (req.session.verifiedPhones || {})[tid] || [];
      if (!verified.includes(form.phone)) return fail('Please verify your phone number with the code we sent.');
    }

    // Fake-order protection
    let risk = 0; const notes = [];
    const cust = await req.tdb.one('SELECT * FROM customers WHERE tenant_id=$1 AND phone=$2', [tid, form.phone]);
    if (req.ctx.features.fake_order) {
      const bl = await req.tdb.one(`SELECT id FROM blocklist WHERE tenant_id=$1 AND ((kind='phone' AND value=$2) OR (kind='ip' AND value=$3) OR (kind='device' AND value=$4)) LIMIT 1`, [tid, form.phone, req.ip || '-', req.deviceId || '-']);
      if (bl) { await req.tdb.q('UPDATE blocklist SET hits=hits+1 WHERE tenant_id=$1 AND id=$2', [tid, bl.id]); return fail('We could not place this order. Please call us to order.'); }
      if (cust && cust.blacklisted) return fail('We could not place this order. Please call us to order.');
      // same number ordering the same thing again within a few minutes = duplicate
      const dupMin = int(S.dup_minutes, 30);
      if (dupMin > 0) {
        const pids = d.items.map((i) => i.pid);
        const dup = await req.tdb.one(`SELECT o.order_no FROM orders o WHERE o.tenant_id=$1 AND o.phone=$2 AND o.created_at > now() - ($3::int * interval '1 minute')
          AND EXISTS (SELECT 1 FROM order_items i WHERE i.tenant_id=o.tenant_id AND i.order_id=o.id AND i.product_id = ANY($4)) ORDER BY o.id DESC LIMIT 1`, [tid, form.phone, dupMin, pids]);
        if (dup) {
          if (S.block_duplicates) return fail('You already placed this order a few minutes ago. We will call you to confirm it.');
          risk += 20; notes.push('possible duplicate of #' + dup.order_no);
        }
      }
      // courier success across all stores of the platform (counts only)
      const ps = await platform.settings();
      if (ps.network_check === '1' && req.ctx.features.network_check) {
        const nx = (await db.sq(`SELECT count(*) FILTER (WHERE status='delivered')::int good, count(*) FILTER (WHERE status='returned')::int bad FROM orders WHERE phone=$1 AND tenant_id<>$2`, [form.phone, tid])).rows[0];
        if (nx.bad >= 2 && nx.bad >= nx.good) { risk += Math.min(40, nx.bad * 10); notes.push(`returned ${nx.bad} parcel(s) on other stores`); }
        else if (nx.good >= 3 && nx.bad === 0) { risk -= 10; notes.push(`${nx.good} delivered on other stores`); }
      }
      const hist = await req.tdb.one(`SELECT count(*) FILTER (WHERE status IN ('returned','cancelled'))::int bad,
          count(*) FILTER (WHERE status='delivered')::int good,
          count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int today
        FROM orders WHERE tenant_id=$1 AND phone=$2`, [tid, form.phone]);
      const maxDay = int(S.max_orders_per_phone_day, 3);
      if (maxDay > 0 && hist.today >= maxDay) return fail('You have placed several orders today. Please call us to place another order.');
      if (hist.bad) { risk += Math.min(60, hist.bad * 25); notes.push(`${hist.bad} returned/cancelled before`); }
      if (hist.good) { risk -= Math.min(30, hist.good * 10); notes.push(`${hist.good} delivered before`); }
      if (form.address.length < 15) { risk += 15; notes.push('short address'); }
      if (!cust && d.subtotal > 10000) { risk += 15; notes.push('new customer, high value'); }
      if (/(.)\1{5,}/.test(form.phone)) { risk += 30; notes.push('suspicious number pattern'); }
      risk = Math.max(0, Math.min(100, risk));
      const limit = int(S.risk_block_at, 60) || 60;
      if (S.block_high_risk && risk >= limit) return fail('We need to confirm this order by phone. Please call us to order.');
      const ipMax = int(S.max_orders_per_ip_day, 0);
      if (ipMax > 0 && req.ip) {
        const ipn = await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND ip=$2 AND created_at > now() - interval '24 hours'`, [tid, req.ip]);
        if (ipn.n >= ipMax) return fail('Too many orders from this connection today. Please call us to order.');
      }
    }

    // Monthly order quota of the store's plan
    const mo = await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND created_at >= date_trunc('month', now())`, [tid]);
    if (mo.n >= req.ctx.quotas.max_orders_month) return fail('This store cannot take more online orders this month. Please call the store.');

    const cv = await validateCoupon(req, form.coupon, d.subtotal, form.phone);
    if (cv.error) return fail(cv.error);
    const delivery = deliveryCharge(S, form.zone, d.subtotal - (cv.discount || 0));
    const total = Math.max(0, d.subtotal - (cv.discount || 0) + delivery);

    const order = await req.tdb.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock($1)', [tid]);
      let costTotal = 0;
      for (const it of d.items) { // re-check and reserve stock inside the transaction
        const p = (await c.query('SELECT id, name, stock, track_stock, allow_preorder, cost_price FROM products WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tid, it.pid])).rows[0];
        if (!p) throw Object.assign(new Error('A product in your cart is no longer available.'), { user: true });
        if (it.vid) {
          const v = (await c.query('SELECT id, stock FROM product_variants WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tid, it.vid])).rows[0];
          if (p.track_stock && !p.allow_preorder && (!v || v.stock < it.qty)) throw Object.assign(new Error(`Not enough stock for ${p.name} (${it.variant ? it.variant.name : ''}).`), { user: true });
          if (p.track_stock) await c.query('UPDATE product_variants SET stock = stock - $1 WHERE tenant_id=$2 AND id=$3', [it.qty, tid, it.vid]);
        } else if (p.track_stock && !p.allow_preorder && p.stock < it.qty) {
          throw Object.assign(new Error(`Only ${p.stock} left of ${p.name}.`), { user: true });
        }
        if (p.track_stock) {
          await c.query('UPDATE products SET stock = stock - $1, sold_count = sold_count + $1, updated_at=now() WHERE tenant_id=$2 AND id=$3', [it.qty, tid, it.pid]);
        } else {
          await c.query('UPDATE products SET sold_count = sold_count + $1 WHERE tenant_id=$2 AND id=$3', [it.qty, tid, it.pid]);
        }
        it.cost = Number(p.cost_price || 0);
        costTotal += it.cost * it.qty;
      }
      const n = (await c.query('SELECT count(*)::int n FROM orders WHERE tenant_id=$1', [tid])).rows[0].n;
      const orderNo = String(100001 + n);
      let customerId;
      const ex = (await c.query('SELECT id FROM customers WHERE tenant_id=$1 AND phone=$2', [tid, form.phone])).rows[0];
      if (ex) {
        customerId = ex.id;
        await c.query('UPDATE customers SET name=$1, address=$2, email=COALESCE(NULLIF($3,\'\'),email), order_count=order_count+1, total_spent=total_spent+$4, district=COALESCE(NULLIF($7,\'\'),district), last_order_at=now() WHERE id=$5 AND tenant_id=$6',
          [form.name, form.address, form.email, total, customerId, tid, form.district]);
      } else {
        let referredBy = null;
        if (form.ref && req.ctx.features.loyalty) {
          const rr = (await c.query('SELECT id FROM customers WHERE tenant_id=$1 AND upper(referral_code)=upper($2)', [tid, form.ref])).rows[0];
          if (rr) referredBy = rr.id;
        }
        customerId = (await c.query(`INSERT INTO customers(tenant_id,name,phone,email,address,order_count,total_spent,referral_code,referred_by)
          VALUES ($1,$2,$3,$4,$5,1,$6,$7,$8) RETURNING id`, [tid, form.name, form.phone, form.email || null, form.address, total, token(3).toUpperCase(), referredBy])).rows[0].id;
      }
      const advance = needAdvance ? delivery : (form.payment !== 'cod' ? 0 : 0);
      const o = (await c.query(`INSERT INTO orders(tenant_id,order_no,customer_id,name,phone,email,address,zone,note,subtotal,discount,delivery_charge,total,cost_total,
          coupon_code,cashback,payment_method,payment_status,payment_trx,advance_paid,risk_score,risk_notes,ip,user_agent,device_id,source,district,thana)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28) RETURNING *`,
      [tid, orderNo, customerId, form.name, form.phone, form.email || null, form.address, form.zone, form.note || null, d.subtotal, cv.discount || 0, delivery, total, costTotal,
        cv.coupon ? cv.coupon.code : null, cv.cashback || 0, form.payment, 'unpaid', form.trx || null, advance, risk, notes.join('; ') || null, req.ip, String(req.get('user-agent') || '').slice(0, 250),
        req.deviceId || null, ((req.session.src || {})[tid]) || 'website', form.district || null, form.thana || null])).rows[0];
      for (const it of d.items) {
        await c.query('INSERT INTO order_items(tenant_id,order_id,product_id,variant_id,name,variant_name,price,cost,qty) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [tid, o.id, it.pid, it.vid, it.product.name, it.variant ? it.variant.name : null, it.price, it.cost || 0, it.qty]);
        await c.query('INSERT INTO inventory_movements(tenant_id,product_id,variant_id,change,reason,ref) VALUES ($1,$2,$3,$4,$5,$6)', [tid, it.pid, it.vid, -it.qty, 'order', orderNo]);
      }
      await c.query('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [tid, o.id, 'pending', 'Order placed online', 'customer']);
      if (cv.coupon) await c.query('UPDATE coupons SET used = used + 1 WHERE tenant_id=$1 AND id=$2', [tid, cv.coupon.id]);
      if (req.session.cartKey) await c.query('UPDATE abandoned_carts SET recovered=true WHERE tenant_id=$1 AND session_key=$2', [tid, req.session.cartKey]);
      return o;
    });

    req.session.carts[tid] = [];
    delete req.session.coupon;
    analytics.event(tid, { orders: 1, revenue: Number(order.total) }, d.items.map((i) => ['sold', String(i.pid)]));
    req.session.myOrders = req.session.myOrders || [];
    req.session.myOrders.push(order.id);

    // After-order actions (do not block the customer)
    if (S.order_sms && req.ctx.features.sms && (req.tenant.sms_used || 0) < req.ctx.quotas.sms_credits) {
      sendSms(tid, order.phone, `${S.store_name}: order #${order.order_no} received. Total ${money(order.total)}. We will call to confirm. Thank you!`).catch(() => {});
    }
    const secrets = decrypt((await req.tdb.one('SELECT secrets FROM store_settings WHERE tenant_id=$1', [tid])).secrets);
    if (req.ctx.features.pixel && S.pixel_id && secrets.capi_token) {
      capiEvent(S.pixel_id, secrets.capi_token, { eventName: 'Purchase', eventId: 'order-' + order.order_no, url: res.locals.pageUrl, ip: req.ip, ua: req.get('user-agent'),
        phone: order.phone, email: order.email, value: order.total, contentIds: d.items.map((i) => i.pid), testCode: S.capi_test_code }).catch(() => {});
    }
    res.go('/order/' + order.order_no + '/thanks');
  } catch (e) {
    if (e.user) return fail(e.message);
    next(e);
  }
});

// Phone OTP for checkout (if the store turned it on)
r.post('/checkout/otp', formLimiter, async (req, res) => {
  const phone = normPhone(req.body.phone);
  if (!validPhone(phone)) return res.json({ ok: false, msg: 'Invalid number' });
  if (req.body.code) {
    const k = req.session.checkoutOtp || {};
    if (k.phone === phone && k.tries < 5 && k.exp > Date.now() && await bcrypt.compare(String(req.body.code), k.hash)) {
      req.session.verifiedPhones = req.session.verifiedPhones || {};
      req.session.verifiedPhones[req.tenant.id] = [...(req.session.verifiedPhones[req.tenant.id] || []), phone];
      return res.json({ ok: true, verified: true });
    }
    if (k.phone === phone) k.tries = (k.tries || 0) + 1;
    return res.json({ ok: false, msg: 'Wrong code' });
  }
  const code = String(Math.floor(1000 + Math.random() * 9000));
  req.session.checkoutOtp = { phone, hash: await bcrypt.hash(code, 6), exp: Date.now() + 10 * 60000, tries: 0 };
  await sendSms(req.tenant.id, phone, `${req.ctx.settings.store_name} code: ${code}`);
  res.json({ ok: true, sent: true, dev: config.devMode && !config.sms.enabled ? code : undefined });
});

r.get('/order/:no/thanks', async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND order_no=$2', [req.tenant.id, req.params.no]);
    if (!o || !(req.session.myOrders || []).includes(o.id)) return res.go('/track');
    const items = (await req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2', [req.tenant.id, o.id])).rows;
    res.render('store/thanks', { title: res.locals.t('placed'), o, items });
  } catch (e) { next(e); }
});

r.get('/track', (req, res) => res.render('store/track', { title: res.locals.t('track_your_order'), o: null, events: [], error: null, form: { no: req.query.no || '', phone: '' } }));
r.post('/track', formLimiter, async (req, res, next) => {
  try {
    const no = String(req.body.no || '').trim(), phone = normPhone(req.body.phone);
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND order_no=$2 AND phone=$3', [req.tenant.id, no, phone]);
    if (!o) return res.render('store/track', { title: res.locals.t('track_your_order'), o: null, events: [], error: req.t('no_order'), form: { no, phone } });
    const events = (await req.tdb.q('SELECT * FROM order_events WHERE tenant_id=$1 AND order_id=$2 ORDER BY id', [req.tenant.id, o.id])).rows;
    const items = (await req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2', [req.tenant.id, o.id])).rows;
    res.render('store/track', { title: 'Order #' + o.order_no, o, items, events, error: null, form: { no, phone }, trackUrl: trackingUrl(o.courier, o.tracking_code) });
  } catch (e) { next(e); }
});

// ---------------- customer account (phone + OTP) ----------------
r.get('/account', async (req, res, next) => {
  try {
    const c = res.locals.customer;
    if (!c) return res.render('store/account', { title: res.locals.t('my_account'), step: 'phone', error: null, dev: null });
    const me = await req.tdb.one('SELECT * FROM customers WHERE tenant_id=$1 AND id=$2', [req.tenant.id, c.id]);
    const orders = (await req.tdb.q('SELECT * FROM orders WHERE tenant_id=$1 AND phone=$2 ORDER BY id DESC LIMIT 50', [req.tenant.id, me.phone])).rows;
    res.render('store/account', { title: res.locals.t('my_account'), step: 'home', me, orders, error: null, dev: null });
  } catch (e) { next(e); }
});
r.post('/account', formLimiter, async (req, res, next) => {
  try {
    const phone = normPhone(req.body.phone);
    if (req.body.step === 'phone') {
      if (!validPhone(phone)) return res.render('store/account', { title: res.locals.t('my_account'), step: 'phone', error: req.t ? i18n.msg(storeLang(req).lang, 'Enter a valid mobile number.') : '', dev: null });
      const code = String(Math.floor(1000 + Math.random() * 9000));
      req.session.acctOtp = { phone, hash: await bcrypt.hash(code, 6), exp: Date.now() + 10 * 60000, tries: 0 };
      await sendSms(req.tenant.id, phone, `${req.ctx.settings.store_name} login code: ${code}`);
      return res.render('store/account', { title: res.locals.t('my_account'), step: 'code', phone, error: null, dev: config.devMode && !config.sms.enabled ? code : null });
    }
    const k = req.session.acctOtp || {};
    if (k.phone !== phone || k.exp < Date.now() || k.tries >= 5 || !(await bcrypt.compare(String(req.body.code || ''), k.hash))) {
      k.tries = (k.tries || 0) + 1;
      return res.render('store/account', { title: res.locals.t('my_account'), step: 'code', phone, error: i18n.msg(storeLang(req).lang, 'Wrong or expired code.'), dev: null });
    }
    delete req.session.acctOtp;
    let me = await req.tdb.one('SELECT * FROM customers WHERE tenant_id=$1 AND phone=$2', [req.tenant.id, phone]);
    if (!me) me = await req.tdb.one(`INSERT INTO customers(tenant_id,phone,referral_code) VALUES ($1,$2,$3) RETURNING *`, [req.tenant.id, phone, token(3).toUpperCase()]);
    req.session.customers = req.session.customers || {};
    req.session.customers[req.tenant.id] = { id: me.id, phone };
    res.go('/account');
  } catch (e) { next(e); }
});
r.post('/account/logout', (req, res) => { if (req.session.customers) delete req.session.customers[req.tenant.id]; res.go('/'); });

r.get('/page/:slug', async (req, res) => {
  const p = await req.tdb.one('SELECT * FROM pages WHERE tenant_id=$1 AND slug=$2 AND active', [req.tenant.id, req.params.slug]);
  if (!p) return res.status(404).render('store/notfound', { title: res.locals.t ? res.locals.t('page_not_found') : 'Not found' });
  res.render('store/page', { title: res.locals.L(p, 'title'), page: p, body: sanitizeHtml(res.locals.L(p, 'body')) });
});

// ---------------- SEO + PWA ----------------
r.get('/robots.txt', (req, res) => {
  const origin = req.protocol + '://' + req.get('host') + res.locals.base;
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /checkout\nDisallow: /cart\nDisallow: /account\nSitemap: ${origin}/sitemap.xml\n`);
});
r.get('/sitemap.xml', async (req, res) => {
  const origin = req.protocol + '://' + req.get('host') + res.locals.base;
  const [p, c] = await Promise.all([
    req.tdb.q(`SELECT slug, updated_at FROM products WHERE tenant_id=$1 AND status='active' LIMIT 5000`, [req.tenant.id]),
    req.tdb.q('SELECT slug FROM categories WHERE tenant_id=$1 AND active', [req.tenant.id])
  ]);
  const urls = [`<url><loc>${origin}/</loc></url>`, `<url><loc>${origin}/shop</loc></url>`]
    .concat(c.rows.map((x) => `<url><loc>${origin}/category/${x.slug}</loc></url>`))
    .concat(p.rows.map((x) => `<url><loc>${origin}/product/${x.slug}</loc><lastmod>${new Date(x.updated_at).toISOString().slice(0, 10)}</lastmod></url>`));
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`);
});
r.get('/manifest.webmanifest', (req, res) => {
  const t = req.ctx.theme;
  res.json({ name: req.ctx.settings.store_name, short_name: String(req.ctx.settings.store_name).slice(0, 12), start_url: (res.locals.base || '') + '/',
    display: 'standalone', background_color: '#ffffff', theme_color: t.colors.primary,
    icons: [{ src: t.logo || `/ph/icon.svg?t=${encodeURIComponent(String(req.ctx.settings.store_name).slice(0, 2))}&c=${t.colors.primary.slice(1)}&c2=${t.colors.accent.slice(1)}`, sizes: '512x512', type: t.logo ? 'image/webp' : 'image/svg+xml' }] });
});
r.get('/sw.js', (req, res) => {
  res.type('application/javascript').set('Service-Worker-Allowed', (res.locals.base || '') + '/').send(
    `self.addEventListener('install',e=>self.skipWaiting());self.addEventListener('activate',e=>self.clients.claim());self.addEventListener('fetch',e=>{});`);
});

module.exports = r;
