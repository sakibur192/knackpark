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

const COLUMNS = 'id, name, name_bn, slug, price, sale_price, stock, track_stock, allow_preorder, images, videos, featured, flash_ends_at, short_desc, short_desc_bn, category_id, sold_count, created_at, low_stock_at, item_type, booking';
const bookingSvc = require('../services/booking');
const pb = require('../services/pagebuilder');
const seo = require('../services/seo');

function helpers(theme, base) {
  const c1 = theme.colors.primary.replace('#', ''), c2 = theme.colors.accent.replace('#', '');
  return {
    pimg: (p, i = 0) => (p.images && p.images[i]) || `/ph/${encodeURIComponent(p.slug || 'p')}.svg?t=${encodeURIComponent(String(p.slug || '').replace(/-/g, ' ') + ' ' + p.name)}&c=${c1}&c2=${c2}`,
    catimg: (c) => c.image || `/ph/cat-${encodeURIComponent(c.slug || 'c')}.svg?t=${encodeURIComponent(String(c.slug || '').replace(/-/g, ' ') + ' ' + c.name)}&c=${c1}&c2=${c2}`,
    finalPrice: (p) => (p.sale_price != null && Number(p.sale_price) > 0 && Number(p.sale_price) < Number(p.price) ? Number(p.sale_price) : Number(p.price)),
    offPct: (p) => (p.sale_price && Number(p.sale_price) < Number(p.price) ? Math.round((1 - p.sale_price / p.price) * 100) : 0),
    inStock: (p) => p.item_type === 'service' || !p.track_stock || p.stock > 0 || p.allow_preorder,
    url: (p) => base + p,
    isSvc: (p) => p && p.item_type === 'service',
    unitOf: (p, lang) => bookingSvc.unitLabel(p, lang)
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
  const svc = t.kind === 'service';
  const products = S.products.map(([name, now, was, photo, ci], i) => ({
    id: i + 1, name, slug: slugify(name), price: was && was > now ? was : now, sale_price: was && was > now ? now : null, stock: 25, track_stock: !svc,
    images: photo ? [photoUrl(photo, 800)] : [], featured: true, flash_ends_at: !svc && i === 0 && was ? new Date(Date.now() + 2 * 86400000) : null, category_id: (ci || 0) + 1, short_desc: '', sold_count: 0,
    ...(svc ? { item_type: 'service', booking: svcBooking(S.items[i]) } : {})
  }));
  const himg = (id, fallback) => (id ? photoUrl(id, 1600) : fallback);
  const store = { store_name: t.name, announcement: svc ? 'Book online in under a minute — we call you to confirm' : 'Cash on delivery all over Bangladesh', phone: '01XXXXXXXXX', whatsapp: '', delivery_inside: 70, delivery_outside: 130 };
  if (svc) { theme.kind = 'service'; theme.mode = t.mode; theme.booking = t.booking; theme.sections = { ...mw.SECTION_DEFAULTS.service }; }
  const biz = bookingSvc.biz({}, theme);
  const ctx = {
    theme, store, biz, tenant: { slug: 'preview', name: t.name }, feat: platform.ALL_ON, ctx: { features: platform.ALL_ON, plan: { single_product: false }, theme, biz },
    categories, products, flashItems: products.filter((p) => p.flash_ends_at), featured: products, newest: products,
    banners: (svc ? svcSlides(t) : [['New collection is here', 'Original products, delivered all over Bangladesh'], ['Up to 15% off this week', 'Limited stock — order before it runs out'], ['Cash on delivery', 'Check the product, then pay']])
      .slice(0, 3).map(([title, subtitle], i) => ({ title, subtitle, image: himg(S.hero[i], bimg(i, i)), link: '/shop' })),
    middle: [{ title: svc ? (svcSlides(t)[3] || [])[0] : 'Best sellers', subtitle: svc ? (svcSlides(t)[3] || [])[1] : 'Loved by hundreds of happy customers', image: himg(S.middle[0], bimg(3, 1, 'mid')), link: '/shop' }],
    catRows: categories.slice(0, 2).map((c) => ({ ...c, items: products.filter((p) => p.category_id === c.id).concat(products).slice(0, 6) })),
    promos: [{ title: 'Free delivery', subtitle: 'On orders above ৳2,000 inside Dhaka' }, { title: 'Cash on delivery', subtitle: 'Pay when you receive your parcel' }],
    pages: [], cartCount: 0, customer: null, reviewsTop: [], srcset, ...helpers(theme, '/preview/' + t.key), ...i18n.make('en'), langMode: 'en'
  };
  ctx.store.address = 'Dhaka, Bangladesh';
  Object.assign(ctx, pb.helpers('en', false), { sanitize: sanitizeHtml, query: {}, pbTypes: pb.TYPES, pageBlocks: require('../presets').blocksFor(t.key) });
  ctx.bd = pb.previewData(t, ctx);
  ctx.hasAlbums = ctx.bd.albums.length > 0; ctx.hasPosts = ctx.bd.posts.length > 0;
  return ctx;
}
r.previewContext = previewContext;
// booking details of a sample service item (themes_services.json row)
function svcBooking(it) {
  if (!it) return {};
  const ex = it[10] || {};
  const b = { unit: it[6] || '', minutes: it[7] || 0, includes: it[8] || [], includes_bn: it[9] || [] };
  ['mode', 'batches', 'capacity', 'qty', 'min_qty', 'por', 'at_home', 'series', 'series_bn'].forEach((k) => { if (ex[k] !== undefined) b[k] = ex[k]; });
  return b;
}
r.svcBooking = svcBooking;
// Slider texts of a service theme: [title, subtitle] (English; Bangla in svcSlidesBn)
function svcSlides(t, bn) {
  const M = { package: bn ? ['তারিখ বাছাই করে এখনই বুক করুন', 'অল্প অগ্রিমে আপনার দিনটি নিশ্চিত করুন'] : ['Pick your date and book online', 'Secure your day with a small advance'],
    appointment: bn ? ['অনলাইনে অ্যাপয়েন্টমেন্ট নিন', 'খালি সময় দেখে এক মিনিটেই বুক করুন'] : ['Book your appointment online', 'See free times and book in a minute'],
    stay: bn ? ['আপনার থাকার জায়গা বুক করুন', 'খালি আছে কিনা দেখুন, সাথে সাথে বুকিং'] : ['Book your stay', 'Check availability and book instantly'],
    enroll: bn ? ['নতুন ব্যাচে ভর্তি চলছে', 'আসন সীমিত — আজই ভর্তি হোন'] : ['New batches are open', 'Seats are limited — enroll today'],
    inquiry: bn ? ['আপনার প্রজেক্ট নিয়ে কথা বলুন', '২৪ ঘণ্টার মধ্যে কোটেশন পাবেন'] : ["Let's talk about your project", 'Get a quote within 24 hours'] }[t.mode] || [];
  return [
    [bn ? t.name_bn : t.name, bn ? t.hero.subtitle_bn : t.hero.subtitle],
    [M[0], M[1]],
    bn ? ['বিশ্বস্ত, অভিজ্ঞ ও সময়নিষ্ঠ', 'শত শত সন্তুষ্ট গ্রাহক আমাদের ওপর ভরসা রাখেন'] : ['Trusted, experienced, on time', 'Hundreds of happy clients rely on us'],
    bn ? ['আমাদের জনপ্রিয় প্যাকেজগুলো দেখুন', 'দাম ও কী কী থাকছে — সব এক জায়গায়'] : ['See our most popular packages', 'Prices and what is included, all in one place']
  ];
}
r.svcSlides = svcSlides;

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
    // the visual editor loads the store with ?kp_edit=1 inside its preview frame
    const edit = req.query.kp_edit === '1' && req.session && req.session.tuser && req.session.tuser.tenant_id === req.tenant.id && req.method === 'GET';
    if (edit) { res.locals.editMode = true; res.locals.theme = pb.withDraft(req.ctx.theme); res.set('Cache-Control', 'no-store'); }
    Object.assign(res.locals, pb.helpers(lang, edit));
    res.locals.sanitize = sanitizeHtml; res.locals.query = req.query;
    req.otpOn = res.locals.otpOn = await platform.customerOtp(req.tenant);
    res.locals.reqPath = req.originalUrl;
    res.locals.srcset = srcset;
    if (!edit && req.method === 'GET' && !/^\/(api|lang|robots|sitemap|manifest|sw|admin)/.test(req.path) && (req.get('accept') || '').includes('text/html')) {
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
    res.locals.blistCount = (((req.session.blist || {})[req.tenant.id]) || []).length; // v2.5 booking list
    res.locals.customer = (req.session.customers || {})[req.tenant.id] || null;
    if (!req.path.startsWith('/admin')) {
      const open = await platform.storeOpen(req.tenant);
      if (!open && !['/robots.txt'].includes(req.path)) return res.status(503).render('store/closed', { title: req.ctx.settings.store_name, lock: await lockInfo(req.tenant) });
      const [cats, pages, extra] = await Promise.all([
        req.tdb.q('SELECT id,name,name_bn,slug,image,parent_id FROM categories WHERE tenant_id=$1 AND active ORDER BY sort,name', [req.tenant.id]),
        req.tdb.q('SELECT title,title_bn,slug FROM pages WHERE tenant_id=$1 AND active ORDER BY id', [req.tenant.id]),
        req.tdb.one(`SELECT EXISTS (SELECT 1 FROM albums WHERE tenant_id=$1 AND active) a, EXISTS (SELECT 1 FROM posts WHERE tenant_id=$1 AND status='published' AND published_at <= now()) p`, [req.tenant.id])
      ]);
      res.locals.hasAlbums = !!(extra && extra.a); res.locals.hasPosts = !!(extra && extra.p);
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

// ---------------- portfolio, blog, contact ----------------
r.get('/portfolio', async (req, res, next) => {
  try {
    const albums = (await req.tdb.q(`SELECT id, title, title_bn, slug, kind, kind_bn, images, videos, location, event_date FROM albums WHERE tenant_id=$1 AND active ORDER BY featured DESC, sort, id DESC LIMIT 200`, [req.tenant.id])).rows;
    if (!albums.length) return res.status(404).render('store/notfound', { title: res.locals.t('page_not_found') });
    const name = res.locals.lang === 'bn' ? 'পোর্টফোলিও' : 'Portfolio';
    res.render('store/portfolio', { title: name, albums, jsonLd: seo.listing(req, res, name, '/portfolio'), ogImage: seo.abs(req, ((albums[0] || {}).images || [])[0]) });
  } catch (e) { next(e); }
});
r.get('/portfolio/:slug', async (req, res, next) => {
  try {
    const a = await req.tdb.one(`SELECT * FROM albums WHERE tenant_id=$1 AND slug=$2 AND active`, [req.tenant.id, req.params.slug]);
    if (!a) return res.status(404).render('store/notfound', { title: res.locals.t('page_not_found') });
    const more = (await req.tdb.q(`SELECT title, title_bn, slug, images FROM albums WHERE tenant_id=$1 AND active AND id<>$2 ORDER BY featured DESC, sort, id DESC LIMIT 3`, [req.tenant.id, a.id])).rows;
    res.render('store/album', { title: res.locals.tx(a, 'title'), a, more, jsonLd: seo.album(req, res, a), ogImage: seo.abs(req, (a.images || [])[0]), metaDesc: res.locals.tx(a, 'description') || undefined });
  } catch (e) { next(e); }
});
r.get('/blog', async (req, res, next) => {
  try {
    const posts = (await req.tdb.q(`SELECT id, title, title_bn, slug, excerpt, excerpt_bn, cover, published_at, tags FROM posts WHERE tenant_id=$1 AND status='published' AND published_at <= now() ORDER BY published_at DESC LIMIT 60`, [req.tenant.id])).rows;
    if (!posts.length) return res.status(404).render('store/notfound', { title: res.locals.t('page_not_found') });
    const name = res.locals.lang === 'bn' ? 'ব্লগ' : 'Blog';
    res.render('store/blog', { title: name, posts, jsonLd: seo.listing(req, res, name, '/blog') });
  } catch (e) { next(e); }
});
r.get('/blog/:slug', async (req, res, next) => {
  try {
    const p = await req.tdb.one(`SELECT * FROM posts WHERE tenant_id=$1 AND slug=$2 AND status='published' AND published_at <= now()`, [req.tenant.id, req.params.slug]);
    if (!p) return res.status(404).render('store/notfound', { title: res.locals.t('page_not_found') });
    if (!res.locals.editMode) req.tdb.q('UPDATE posts SET views=views+1 WHERE tenant_id=$1 AND id=$2', [req.tenant.id, p.id]).catch(() => {});
    const more = (await req.tdb.q(`SELECT title, title_bn, slug, cover, published_at, excerpt, excerpt_bn FROM posts WHERE tenant_id=$1 AND status='published' AND published_at <= now() AND id<>$2 ORDER BY published_at DESC LIMIT 3`, [req.tenant.id, p.id])).rows;
    res.render('store/post', { title: p.meta_title || res.locals.tx(p, 'title'), post: p, more, jsonLd: seo.post(req, res, p), ogImage: seo.abs(req, p.cover), ogType: 'article', metaDesc: p.meta_description || res.locals.tx(p, 'excerpt') || undefined });
  } catch (e) { next(e); }
});
r.get('/contact', async (req, res, next) => {
  try {
    const blocks = pb.blocksOf(res.locals.theme);
    const cb = blocks.find((b) => b.type === 'contact') || { id: 'bcontactpg', type: 'contact', on: true, d: { form: true, map: true } };
    const name = res.locals.t('contact');
    res.render('store/contactpage', { title: name, b: { ...cb, on: true }, d: { ...cb.d, form: true }, bd: {}, jsonLd: seo.listing(req, res, name, '/contact') });
  } catch (e) { next(e); }
});
const contactLimiter = rateLimit({ windowMs: 10 * 60000, max: 6, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => (req.tenant ? req.tenant.id : 0) + ':' + req.ip, message: 'Too many messages. Please try again later.' });
r.post('/contact', contactLimiter, async (req, res, next) => {
  try {
    const b = req.body || {};
    const wantsJson = (req.get('accept') || '').includes('application/json');
    const fail = (msg) => (wantsJson ? res.status(400).json({ ok: false, error: msg }) : (req.flash && req.flash('err', msg), res.redirect((res.locals.base || '') + '/contact')));
    if (b.website) return wantsJson ? res.json({ ok: true }) : res.redirect((res.locals.base || '') + '/contact'); // bots fill the hidden field
    const name = String(b.name || '').trim().slice(0, 80), phone = normPhone(b.phone), message = String(b.message || '').trim().slice(0, 2000);
    if (!name || !message) return fail(res.locals.lang === 'bn' ? 'নাম ও বার্তা লিখুন।' : 'Please write your name and message.');
    if (!validPhone(phone)) return fail(res.locals.t('invalid_phone') || 'Please enter a valid phone number.');
    if (req.tenant.is_demo) return wantsJson ? res.json({ ok: true, demo: true }) : res.redirect((res.locals.base || '') + '/contact?sent=1');
    const src = (req.session.src || {})[req.tenant.id] || null;
    await req.tdb.q(`INSERT INTO contact_messages(tenant_id, name, phone, email, message, page, source, ip) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [req.tenant.id, name, phone, String(b.email || '').slice(0, 120) || null, message, String(b.page || '').slice(0, 200), src, req.ip]);
    analytics.event(req.tenant.id, { messages: 1, leads: 1 }, [['lead', 'contact']]);
    const S = req.ctx.settings, evId = 'lead-' + token(6);
    if (req.ctx.features.pixel && S.pixel_id) {
      const sec = decrypt((await req.tdb.one('SELECT secrets FROM store_settings WHERE tenant_id=$1', [req.tenant.id])).secrets) || {};
      if (sec.capi_token) capiEvent(S.pixel_id, sec.capi_token, { eventName: 'Lead', eventId: evId, url: res.locals.pageUrl, ip: req.ip, ua: req.get('user-agent'), phone, testCode: S.capi_test_code }).catch(() => {});
    }
    if (wantsJson) return res.json({ ok: true, eventId: evId });
    res.redirect((res.locals.base || '') + '/contact?sent=1');
  } catch (e) { next(e); }
});
// clicks and steps the server cannot see (WhatsApp / call buttons, opening the booking form)
const EV = { whatsapp: { whatsapp_clicks: 1 }, call: { call_clicks: 1 }, book_start: { booking_starts: 1 } };
r.post('/api/ev', formLimiter, (req, res) => {
  const k = String((req.body && req.body.e) || '');
  if (EV[k] && !res.locals.editMode) analytics.event(req.tenant.id, EV[k], [['click', k]]);
  res.status(204).end();
});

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
    const edit = !!res.locals.editMode;
    const hit = !edit && homeCache.get(tid + ':' + res.locals.lang);
    if (hit && Date.now() - hit.at < 30000) return res.render('store/home', hit.data);
    const pageBlocks = pb.blocksOf(res.locals.theme, { draft: edit });
    const bd = await pb.loadData(req, pageBlocks, COLUMNS);
    const data = {
      title: res.locals.L(req.ctx.settings, 'meta_title') || res.locals.L(req.ctx.settings, 'store_name'),
      pageBlocks, bd, pbTypes: pb.TYPES, products: Object.values(bd.products || {})[0] || bd.services || [],
      jsonLd: seo.home(req, res, pageBlocks)
    };
    if (!edit) { homeCache.set(tid + ':' + res.locals.lang, { at: Date.now(), data }); if (homeCache.size > 5000) homeCache.delete(homeCache.keys().next().value); }
    res.render('store/home', data);
  } catch (e) { next(e); }
});
const homeCache = new Map();
mw.bust.on((tid) => { for (const k of homeCache.keys()) if (k.startsWith(tid + ':')) homeCache.delete(k); });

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
    const svcOnly = req.ctx.biz.service && !req.ctx.biz.shop;
    res.render('store/shop', { slides, title: category ? res.locals.L(category, 'name') : (q ? `${res.locals.t(svcOnly ? 'search_services' : 'search').replace('…', '')}: ${q}` : res.locals.t(svcOnly ? 'all_services' : 'all_products')), products: rows, category, q, sort, page, pageCount: Math.ceil(total / per), total, query: req.query });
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
    const seoX = { jsonLd: seo.item(req, res, p, { reviews: reviews.rows, avg, cat }), ogImage: seo.abs(req, (p.images || [])[0]), ogType: 'product',
      metaDesc: p.meta_description || res.locals.L(p, 'short_desc') || undefined, title: p.meta_title || res.locals.L(p, 'name') };
    if (p.item_type === 'service') return res.render('store/service', { blist: await listView(req, p.id), p, reviews: reviews.rows, avg, related: related.rows, cat, eventId: 'vc-' + token(6), form: {}, error: null, ...svcView(req, p), ...seoX });
    res.render('store/product', { slides, p, variants: variants.rows, reviews: reviews.rows, avg, related: related.rows, cat, eventId: 'vc-' + token(6), ...seoX });
  } catch (e) { next(e); }
});

// ---------------- service bookings (v2.0) ----------------
function svcView(req, p) {
  const cfg = req.ctx.biz.cfg, S = req.ctx.settings;
  const mode = bookingSvc.itemMode(p, cfg);
  const pays = [];
  if (S.bkash && S.bkash_number) pays.push({ k: 'bkash', n: 'bKash', bn: 'বিকাশ', no: S.bkash_number });
  if (S.nagad && S.nagad_number) pays.push({ k: 'nagad', n: 'Nagad', bn: 'নগদ', no: S.nagad_number });
  const qt = bookingSvc.quote(p, cfg, {});
  return { cfg, mode, pays, qt, today: require('../util').dhakaToday(),
    multi: bookingSvc.multiOk(p, cfg), mmin: bookingSvc.multiMin(p), mmax: bookingSvc.multiMax(p), listOn: bookingSvc.listOk(p, cfg) };
}
r.svcView = svcView;

// ---------- v2.5: several days and several services in one booking ----------
// The booking list lives in the session: [{ id, dates: ['YYYY-MM-DD'], time, qty }]
const blistOf = (req) => { req.session.blist = req.session.blist || {}; return (req.session.blist[req.tenant.id] = (req.session.blist[req.tenant.id] || []).slice(0, 12)); };
const fmtDay = (d, lang) => { const x = new Date(d + 'T00:00:00Z'); const mo = lang === 'bn' ? ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রি', 'মে', 'জুন', 'জুলা', 'আগ', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'] : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; const s2 = x.getUTCDate() + ' ' + mo[x.getUTCMonth()]; return lang === 'bn' ? i18n.toBn(s2) : s2; };
const daysText = (ds, lang) => ds.map((d) => fmtDay(d, lang)).join(', ');
// Booking-list entries with their services, ready to show (skip services that are gone or no longer allowed)
async function listView(req, exceptId) {
  const cfg = req.ctx.biz.cfg, lang = res2lang(req), list = blistOf(req);
  if (!list.length) return { entries: [], subtotal: 0 };
  const items = (await req.tdb.q(`SELECT * FROM products WHERE tenant_id=$1 AND id = ANY($2) AND status='active' AND item_type='service'`, [req.tenant.id, list.map((e) => e.id)])).rows;
  const entries = [];
  for (const e of list) {
    const p = items.find((x) => x.id === e.id);
    if (!p || p.id === exceptId || !bookingSvc.listOk(p, cfg)) continue;
    const lines = (e.dates || []).map((d) => ({ item: p, date: d, qty: e.qty }));
    const q = bookingSvc.quoteLines(lines, cfg);
    entries.push({ id: p.id, p, dates: e.dates, time: e.time, qty: e.qty, text: daysText(e.dates || [], lang), timeLabel: timeLabelOf(e.time, p, cfg, lang), amount: q.total, sub: q.subtotal, disc: q.discount });
  }
  return { entries, subtotal: entries.reduce((a, x) => a + x.amount, 0) };
}
function res2lang(req) { return storeLang(req).lang; }
function timeLabelOf(time, p, cfg, lang) {
  if (!time) return '';
  if (bookingSvc.itemMode(p, cfg) === 'appointment') return bookingSvc.label12(time, lang);
  const oi = (cfg.time_options || []).indexOf(time);
  return oi >= 0 && lang === 'bn' && (cfg.time_options_bn || [])[oi] ? cfg.time_options_bn[oi] : time;
}
// What the customer picked on a service page → { entry, err }. Checks the days and time, not the free places.
function pickedEntry(p, cfg, b) {
  const mode = bookingSvc.itemMode(p, cfg);
  let dates = [].concat(b.dates || []).join(',').split(',').map((x) => String(x).trim()).filter(Boolean);
  if (!dates.length && b.date) dates = [String(b.date).slice(0, 10)];
  dates = [...new Set(dates)].filter((d) => bookingSvc.validDate(d)).sort().slice(0, 31);
  const time = String(b.time || '').slice(0, 80), qty = Math.max(1, int(b.qty, 1));
  if (!dates.length) return { err: mode === 'appointment' ? 'Please choose a date.' : 'Please choose your days.' };
  if (mode === 'appointment') {
    if (dates.length > 1) dates = dates.slice(0, 1);
    if (!/^\d{2}:\d{2}$/.test(time)) return { err: 'Please choose a time.' };
  } else if (mode === 'package') {
    const multi = bookingSvc.multiOk(p, cfg);
    if (!multi && dates.length > 1) dates = dates.slice(0, 1);
    if (multi && dates.length < bookingSvc.multiMin(p)) return { err: 'MIN:' + bookingSvc.multiMin(p) };
    if (multi && dates.length > bookingSvc.multiMax(p)) return { err: 'MAX:' + bookingSvc.multiMax(p) };
    if ((cfg.time_options || []).length && cfg.time_required && !time) return { err: 'Please choose a time.' };
  } else return { err: 'Please choose a date.' };
  for (const d of dates) if (!bookingSvc.dateOpen(cfg, d).ok) return { err: 'DAY:' + d };
  const t2 = mode === 'package' && (cfg.time_options || []).indexOf(time) < 0 ? '' : time;
  return { entry: { id: p.id, dates, time: t2, qty } };
}
function entryMsg(err, lang, t) {
  if (err.startsWith('MIN:')) return t('days_min', { n: err.slice(4) });
  if (err.startsWith('MAX:')) return t('days_max', { n: err.slice(4) });
  if (err.startsWith('DAY:')) return fmtDay(err.slice(4), lang) + ': ' + (lang === 'bn' ? 'এই দিনে বুকিং নেওয়া হয় না। অন্য দিন বাছাই করুন।' : 'bookings are not taken on this day. Please choose another day.');
  return i18n.msg(lang, err);
}

// Calendar of a month for the multi-day picker: places left per day (-1 = closed)
r.get('/api/availability/month', async (req, res) => {
  try {
    const tid = req.tenant.id, cfg = req.ctx.biz.cfg;
    const p = await req.tdb.one(`SELECT id, price, sale_price, booking, item_type FROM products WHERE tenant_id=$1 AND id=$2 AND status='active'`, [tid, int(req.query.item)]);
    const m = String(req.query.m || '');
    if (!p || !/^\d{4}-\d{2}$/.test(m)) return res.json({ ok: false });
    const from = m + '-01', to = bookingSvc.addDays(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1)).toISOString().slice(0, 10), -1);
    const days = await bookingSvc.monthLeft(req.tdb, tid, cfg, p, from, to, String(req.query.time || ''));
    // places already taken by this customer's own booking list (same service) are shown as taken
    res.json({ ok: true, days });
  } catch (e) { res.json({ ok: false }); }
});

// Booking list page: everything the customer added + one details form
r.get('/booking-list', async (req, res, next) => {
  try {
    const lv = await listView(req, null);
    const cfg = req.ctx.biz.cfg, S = req.ctx.settings;
    const pays = [];
    if (S.bkash && S.bkash_number) pays.push({ k: 'bkash', n: 'bKash', bn: 'বিকাশ', no: S.bkash_number });
    if (S.nagad && S.nagad_number) pays.push({ k: 'nagad', n: 'Nagad', bn: 'নগদ', no: S.nagad_number });
    const q = bookingSvc.quoteLines(lv.entries.flatMap((e) => e.dates.map((d) => ({ item: e.p, date: d, qty: e.qty }))), cfg);
    res.render('store/booking-list', { title: res.locals.t('booking_list'), lv, q, cfg, pays, form: {}, error: null, added: !!req.query.added, noindex: true });
  } catch (e) { next(e); }
});
r.post('/booking-list/remove', async (req, res) => {
  const list = blistOf(req), id = int(req.body.id);
  req.session.blist[req.tenant.id] = list.filter((e) => e.id !== id);
  res.go(req.body.back === 'page' && req.body.slug ? '/product/' + String(req.body.slug).replace(/[^a-z0-9-]/gi, '') + '#book' : '/booking-list');
});
r.post('/booking-list', async (req, res, next) => {
  try {
    const lv = await listView(req, null);
    if (!lv.entries.length) return res.go('/booking-list');
    return placeMulti(req, res, next, lv.entries.map((e) => ({ p: e.p, entry: { id: e.id, dates: e.dates, time: e.time, qty: e.qty } })), null);
  } catch (e) { next(e); }
});

// Place a booking with several lines (days and/or services). `entries` = [{ p, entry }]
async function placeMulti(req, res, next, entries, page) {
  const tid = req.tenant.id, S = req.ctx.settings, cfg = req.ctx.biz.cfg, lang = storeLang(req).lang, t = res.locals.t;
  const b = req.body;
  const form = {
    name: String(b.name || '').trim().slice(0, 80), phone: normPhone(b.phone), email: String(b.email || '').trim().slice(0, 120),
    address: String(b.address || '').trim().slice(0, 400), note: String(b.note || '').trim().slice(0, 1000),
    pay: b.pay === 'advance' ? 'advance' : 'later', method: ['bkash', 'nagad'].includes(b.method) ? b.method : 'bkash', trx: String(b.trx || '').trim().slice(0, 40),
    fields: [].concat(b.field || []).map((x) => String(x || '').trim().slice(0, 300)), dates: String(b.dates || ''), date: String(b.date || ''), time: String(b.time || ''), qty: int(b.qty, 1)
  };
  const fail = async (error) => {
    if (page) return page(error, form);
    const lv = await listView(req, null);
    const pays = [];
    if (S.bkash && S.bkash_number) pays.push({ k: 'bkash', n: 'bKash', bn: 'বিকাশ', no: S.bkash_number });
    if (S.nagad && S.nagad_number) pays.push({ k: 'nagad', n: 'Nagad', bn: 'নগদ', no: S.nagad_number });
    const q = bookingSvc.quoteLines(lv.entries.flatMap((e) => e.dates.map((d) => ({ item: e.p, date: d, qty: e.qty }))), cfg);
    res.status(400).render('store/booking-list', { title: t('booking_list'), lv, q, cfg, pays, form, error: i18n.msg(lang, error), added: false, noindex: true });
  };
  if (req.tenant.is_demo) return fail(lang === 'bn' ? 'এটি একটি ডেমো স্টোর: বুকিং নেওয়া হয় না।' : 'This is a demo store: bookings are not saved.');
  if (form.name.length < 2) return fail('Please enter your name.');
  if (!validPhone(form.phone)) return fail('Please enter a valid mobile number (01XXXXXXXXX).');
  const needAddr = cfg.ask_address || cfg.at_home || entries.some((e) => (e.p.booking || {}).at_home);
  if (needAddr && form.address.length < 6) return fail('Please enter the address for the service.');
  const fieldDefs = (cfg.fields || []).filter((f) => f && f.label), fieldVals = {};
  for (let i = 0; i < fieldDefs.length; i++) {
    const v = form.fields[i] || '';
    if (fieldDefs[i].required && !v) return fail('Please fill in: ' + (lang === 'bn' && fieldDefs[i].label_bn ? fieldDefs[i].label_bn : fieldDefs[i].label));
    if (v) fieldVals[fieldDefs[i].label] = v;
  }
  // every booked day is one line
  const lines = [];
  for (const { p, entry } of entries) {
    const bk = p.booking || {};
    if (bk.qty && Number(bk.min_qty) > 1 && entry.qty < Number(bk.min_qty)) return fail('Minimum quantity is ' + bk.min_qty);
    for (const d of entry.dates) {
      if (!bookingSvc.dateOpen(cfg, d).ok) return fail(fmtDay(d, lang) + ': ' + (lang === 'bn' ? 'এই দিনে বুকিং নেওয়া হয় না।' : 'bookings are not taken on this day.'));
      lines.push({ item: p, mode: bookingSvc.itemMode(p, cfg), date: d, time: entry.time || '', qty: entry.qty });
    }
  }
  if (!lines.length) return fail('Your booking list is empty.');
  if (lines.length > 40) return fail('Please call us for bookings of more than 40 days.');
  const q = bookingSvc.quoteLines(lines, cfg);
  const advanceOnline = q.advance > 0 && (S.bkash || S.nagad);
  if (advanceOnline && (form.pay === 'advance' || cfg.pay_later === false) && form.trx.length < 6) return fail('Enter the TrxID of your advance payment.');
  if (!advanceOnline) form.pay = 'later';
  if (req.ctx.features.fake_order) {
    const bl = await req.tdb.one(`SELECT id FROM blocklist WHERE tenant_id=$1 AND ((kind='phone' AND value=$2) OR (kind='ip' AND value=$3) OR (kind='device' AND value=$4)) LIMIT 1`, [tid, form.phone, req.ip || '-', req.deviceId || '-']);
    if (bl) return fail('We could not place this order. Please call us to order.');
    const today = await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND phone=$2 AND created_at > now() - interval '24 hours'`, [tid, form.phone]);
    const maxDay = int(S.max_orders_per_phone_day, 3);
    if (maxDay > 0 && today.n >= Math.max(maxDay, 3)) return fail('You have placed several orders today. Please call us to place another order.');
  }
  const mo = await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND created_at >= date_trunc('month', now())`, [tid]);
  if (mo.n >= req.ctx.quotas.max_orders_month) return fail('This store cannot take more online orders this month. Please call the store.');
  const nameOf = (p) => (lang === 'bn' && p.name_bn ? p.name_bn : p.name);
  let order;
  try {
    order = await req.tdb.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock($1)', [tid]);
      const lockedDb = { q: (sql, prm) => c.query(sql, prm), one: async (sql, prm) => (await c.query(sql, prm)).rows[0] };
      // free places, checked inside the lock: lines that share the same places are counted together
      const need = new Map();
      for (const l of lines) {
        const own = Number((l.item.booking || {}).capacity) > 0;
        const k = l.mode === 'appointment' ? `a|${l.date}|${l.time}` : own ? `i${l.item.id}|${l.date}|${(cfg.time_options || []).length ? l.time : ''}` : `b|${l.date}`;
        if (!need.has(k)) need.set(k, { n: 0, l }); need.get(k).n++;
      }
      for (const { n, l } of need.values()) {
        const who = nameOf(l.item) + ' — ' + fmtDay(l.date, lang);
        if (l.mode === 'appointment') {
          const sl = await bookingSvc.slots(lockedDb, tid, cfg, l.date, lang);
          const x = sl.slots.find((y) => y.t === l.time);
          if (!sl.open || !x || x.off || x.left < n) throw Object.assign(new Error(who + ': ' + (lang === 'bn' ? 'এই সময়টি আর খালি নেই। অন্য সময় বা দিন বাছাই করুন।' : 'this time is no longer free. Please choose another time or day.')), { user: true });
        } else {
          const d = await bookingSvc.dayLeft(lockedDb, tid, cfg, l.item, l.date, l.time);
          if (!d.open || d.left < n) throw Object.assign(new Error(who + ': ' + (lang === 'bn' ? 'এই দিনটি ভরে গেছে। দিনটি বাদ দিন বা বদলান।' : 'this day is fully booked. Please remove or change that day.')), { user: true });
        }
      }
      const cnt = (await c.query('SELECT count(*)::int n FROM orders WHERE tenant_id=$1', [tid])).rows[0].n;
      const orderNo = String(100001 + cnt);
      let customerId;
      const ex = (await c.query('SELECT id FROM customers WHERE tenant_id=$1 AND phone=$2', [tid, form.phone])).rows[0];
      if (ex) {
        customerId = ex.id;
        await c.query(`UPDATE customers SET name=$1, address=COALESCE(NULLIF($2,''),address), email=COALESCE(NULLIF($3,''),email), order_count=order_count+1, total_spent=total_spent+$4, last_order_at=now() WHERE id=$5 AND tenant_id=$6`,
          [form.name, form.address, form.email, q.total, customerId, tid]);
      } else {
        customerId = (await c.query(`INSERT INTO customers(tenant_id,name,phone,email,address,order_count,total_spent,referral_code) VALUES ($1,$2,$3,$4,$5,1,$6,$7) RETURNING id`,
          [tid, form.name, form.phone, form.email || null, form.address || '', q.total, token(3).toUpperCase()])).rows[0].id;
      }
      const sorted = lines.slice().sort((a, x) => (a.date + a.time).localeCompare(x.date + x.time));
      const svcIds = [...new Set(lines.map((l) => l.item.id))];
      const first = sorted[0];
      const modes = [...new Set(lines.map((l) => l.mode))];
      const title = svcIds.length > 1 ? svcIds.map((id) => lines.find((l) => l.item.id === id).item.name).join(' + ') : first.item.name;
      const titleBn = svcIds.length > 1 ? svcIds.map((id) => { const it = lines.find((l) => l.item.id === id).item; return it.name_bn || it.name; }).join(' + ') : (first.item.name_bn || null);
      const booking = {
        item_id: first.item.id, item_name: title, item_name_bn: titleBn, mode: modes.length === 1 ? modes[0] : 'package', multi: true,
        date: first.date, time: first.time || null, time_label: timeLabelOf(first.time, first.item, cfg, lang) || null, qty: 1, fields: fieldVals,
        lines: sorted.map((l) => ({ item_id: l.item.id, item_name: l.item.name, item_name_bn: l.item.name_bn || null, mode: l.mode, date: l.date, time: l.time || '',
          time_label: timeLabelOf(l.time, l.item, cfg, lang) || '', qty: l.qty, price: l.price, amount: l.amount, unit: (l.item.booking || {}).unit || '' })),
        days: [...new Set(lines.map((l) => l.date))].length, price: q.subtotal, discount: q.discount, advance: q.advance, due: q.due,
        pay: form.pay, method: form.pay === 'advance' ? form.method : null, at_home: !!(cfg.at_home || lines.some((l) => (l.item.booking || {}).at_home)), lang
      };
      const status = cfg.auto_confirm && (form.pay === 'later' || !q.advance) ? 'confirmed' : 'pending';
      const allDays = [...new Set(sorted.map((l) => l.date))];
      const o = (await c.query(`INSERT INTO orders(tenant_id,order_no,customer_id,name,phone,email,address,zone,note,subtotal,discount,delivery_charge,total,cost_total,
          payment_method,payment_status,payment_trx,advance_paid,status,ip,user_agent,device_id,source,kind,booking,booking_date,booking_end,booking_time,booking_days)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'inside',$8,$9,$10,0,$11,0,$12,'unpaid',$13,0,$14,$15,$16,$17,$18,'booking',$19,$20,NULL,$21,$22) RETURNING *`,
      [tid, orderNo, customerId, form.name, form.phone, form.email || null, form.address || '-', form.note || null, q.subtotal, q.discount, q.total,
        form.pay === 'advance' ? form.method : 'later', form.trx || null, status, req.ip, String(req.get('user-agent') || '').slice(0, 250), req.deviceId || null,
        ((req.session.src || {})[tid]) || 'website', JSON.stringify(booking), first.date, first.time || null, allDays])).rows[0];
      // one invoice line per service: price × days (dates in the line text)
      for (const id of svcIds) {
        const ls = sorted.filter((l) => l.item.id === id), it = ls[0].item;
        const tl = [...new Set(ls.map((l) => timeLabelOf(l.time, it, cfg, lang)).filter(Boolean))].join(' / ');
        await c.query('INSERT INTO order_items(tenant_id,order_id,product_id,variant_id,name,variant_name,price,cost,qty) VALUES ($1,$2,$3,NULL,$4,$5,$6,0,$7)',
          [tid, o.id, id, it.name, [daysText(ls.map((l) => l.date), lang), tl].filter(Boolean).join(' · ').slice(0, 250), ls[0].price, ls.reduce((a, l) => a + l.qty, 0)]);
        await c.query('UPDATE products SET sold_count = sold_count + 1 WHERE tenant_id=$1 AND id=$2', [tid, id]);
      }
      await c.query('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [tid, o.id, status, `Booked online (${lines.length} day/service lines)`, 'customer']);
      return o;
    });
  } catch (e) {
    if (e.user) return fail(e.message);
    return next(e);
  }
  req.session.blist[tid] = [];
  analytics.event(tid, { bookings: 1, revenue: Number(order.total) }, lines.map((l) => ['sold', String(l.item.id)]).slice(0, 10));
  req.session.myOrders = req.session.myOrders || [];
  req.session.myOrders.push(order.id);
  if ((S.order_sms || cfg.sms_on_booking) && req.ctx.features.sms && (req.tenant.sms_used || 0) < req.ctx.quotas.sms_credits) {
    const ds = order.booking_days.map((d) => bookingSvc.ymd(d));
    const when = ds.length > 1 ? ds[0] + ' … ' + ds[ds.length - 1] + ' (' + ds.length + ' days)' : ds[0];
    sendSms(tid, order.phone, `${S.store_name}: booking #${order.order_no} received for ${when}. We will call you to confirm. Thank you!`).catch(() => {});
  }
  try {
    const secrets = decrypt((await req.tdb.one('SELECT secrets FROM store_settings WHERE tenant_id=$1', [tid])).secrets);
    if (req.ctx.features.pixel && S.pixel_id && secrets.capi_token) {
      capiEvent(S.pixel_id, secrets.capi_token, { eventName: 'Schedule', eventId: 'order-' + order.order_no, url: res.locals.pageUrl, ip: req.ip, ua: req.get('user-agent'),
        phone: order.phone, email: order.email, value: order.total, contentIds: [...new Set(lines.map((l) => l.item.id))], testCode: S.capi_test_code }).catch(() => {});
    }
  } catch (_) {}
  res.go('/order/' + order.order_no + '/thanks');
}

// Free dates / times for the booking form (JSON)
r.get('/api/availability', async (req, res) => {
  try {
    const tid = req.tenant.id, cfg = req.ctx.biz.cfg, lang = res.locals.lang;
    const p = await req.tdb.one(`SELECT id, price, sale_price, booking, item_type FROM products WHERE tenant_id=$1 AND id=$2 AND status='active'`, [tid, int(req.query.item)]);
    if (!p) return res.json({ ok: false });
    const mode = bookingSvc.itemMode(p, cfg), date = String(req.query.date || '');
    const why = { past: '', far: '', bad: '', closed: req.t('closed_day') };
    if (mode === 'appointment') {
      const r2 = await bookingSvc.slots(req.tdb, tid, cfg, date, lang);
      if (!r2.open) return res.json({ ok: false, msg: why[r2.why] || req.t('closed_day') });
      const free = r2.slots.filter((x) => !x.off);
      return res.json({ ok: free.length > 0, msg: free.length ? '' : req.t('no_slots'), slots: r2.slots });
    }
    if (mode === 'stay') {
      const to = String(req.query.to || '');
      if (!bookingSvc.validDate(date) || !bookingSvc.validDate(to) || to <= date) return res.json({ ok: false, msg: '' });
      const d = bookingSvc.dateOpen({ ...cfg, days: [0, 1, 2, 3, 4, 5, 6] }, date);
      if (!d.ok) return res.json({ ok: false, msg: req.t('closed_day') });
      const r2 = await bookingSvc.rangeLeft(req.tdb, tid, p, date, to);
      const q = bookingSvc.quote(p, cfg, { nights: bookingSvc.daysBetween(date, to), qty: req.query.qty });
      return res.json({ ok: r2.left > 0, msg: r2.left > 0 ? '' : req.t('fully_booked'), left: r2.left, q });
    }
    const r2 = await bookingSvc.dayLeft(req.tdb, tid, cfg, p, date, String(req.query.time || ''));
    if (!r2.open) return res.json({ ok: false, msg: why[r2.why] || req.t('closed_day') });
    res.json({ ok: r2.left > 0, msg: r2.left > 0 ? '' : req.t('fully_booked'), left: r2.left });
  } catch (e) { res.json({ ok: false }); }
});

const bookLimiter = rateLimit({ windowMs: 10 * 60000, max: 12, keyGenerator: (req) => (req.tenant ? req.tenant.id : 0) + ':' + req.ip, standardHeaders: true, legacyHeaders: false, message: 'Too many bookings from your network. Please wait a few minutes.' });
r.post('/book/:slug', bookLimiter, async (req, res, next) => {
  const tid = req.tenant.id, S = req.ctx.settings, cfg = req.ctx.biz.cfg, lang = storeLang(req).lang;
  let p;
  const b = req.body;
  const form = {
    date: String(b.date || '').slice(0, 10), end: String(b.end || '').slice(0, 10), time: String(b.time || '').slice(0, 80), batch: String(b.batch || '').slice(0, 120), dates: String([].concat(b.dates || []).join(',')).slice(0, 400),
    qty: int(b.qty, 1), name: String(b.name || '').trim().slice(0, 80), phone: normPhone(b.phone), email: String(b.email || '').trim().slice(0, 120),
    address: String(b.address || '').trim().slice(0, 400), note: String(b.note || '').trim().slice(0, 1000), budget: String(b.budget || '').trim().slice(0, 60),
    pay: b.pay === 'advance' ? 'advance' : 'later', method: ['bkash', 'nagad'].includes(b.method) ? b.method : 'bkash', trx: String(b.trx || '').trim().slice(0, 40),
    fields: [].concat(b.field || []).map((x) => String(x || '').trim().slice(0, 300))
  };
  const fail = async (error) => {
    error = i18n.msg(lang, error);
    if (!p) return res.go('/shop');
    const [reviews, related] = await Promise.all([
      req.tdb.q('SELECT * FROM reviews WHERE tenant_id=$1 AND product_id=$2 AND approved ORDER BY id DESC LIMIT 30', [tid, p.id]),
      req.tdb.q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active' AND id<>$2 AND category_id IS NOT DISTINCT FROM $3 ORDER BY sold_count DESC LIMIT 4`, [tid, p.id, p.category_id])
    ]);
    res.status(400).render('store/service', { blist: await listView(req, p.id), title: res.locals.L(p, 'name'), p, reviews: reviews.rows, avg: 0, related: related.rows, cat: null, eventId: 'vc-' + token(6), form, error, ...svcView(req, p) });
  };
  try {
    p = await req.tdb.one(`SELECT * FROM products WHERE tenant_id=$1 AND slug=$2 AND status='active' AND item_type='service'`, [tid, req.params.slug]);
    if (!p) return res.go('/shop');
    if (req.tenant.is_demo) return fail(lang === 'bn' ? 'এটি একটি ডেমো স্টোর: বুকিং নেওয়া হয় না।' : 'This is a demo store: bookings are not saved.');
    const mode = bookingSvc.itemMode(p, cfg), bk = p.booking || {};
    // v2.5: several days, or "add another service", or other services already in the booking list
    const multi = bookingSvc.multiOk(p, cfg), listOn = bookingSvc.listOk(p, cfg);
    if ((multi || listOn) && (mode === 'package' || mode === 'appointment')) {
      const others = listOn ? (await listView(req, p.id)).entries : [];
      const nDates = [].concat(b.dates || []).join(',').split(',').filter((x) => bookingSvc.validDate(String(x).trim())).length;
      if ((b.add === '1' && listOn) || others.length || nDates > 1) {
        const pk = pickedEntry(p, cfg, b);
        if (pk.err) return fail(entryMsg(pk.err, lang, res.locals.t));
        if (b.add === '1' && listOn) {
          // quick check that the days are still free, then into the list
          for (const d of pk.entry.dates) {
            const ok = mode === 'appointment' ? ((await bookingSvc.slots(req.tdb, tid, cfg, d, lang)).slots.find((y) => y.t === pk.entry.time) || { off: true }).off === false
              : (await bookingSvc.dayLeft(req.tdb, tid, cfg, p, d, pk.entry.time)).left > 0;
            if (!ok) return fail(fmtDay(d, lang) + ': ' + (lang === 'bn' ? 'এই দিনটি ভরে গেছে।' : 'this day is fully booked.'));
          }
          const list = blistOf(req).filter((e) => e.id !== p.id);
          list.push(pk.entry); req.session.blist[tid] = list.slice(-12);
          return res.go('/booking-list?added=1');
        }
        const entries = others.map((e) => ({ p: e.p, entry: { id: e.id, dates: e.dates, time: e.time, qty: e.qty } })).concat([{ p, entry: pk.entry }]);
        return placeMulti(req, res, next, entries, (err, f2) => fail(err));
      }
    }
    if (form.name.length < 2) return fail('Please enter your name.');
    if (!validPhone(form.phone)) return fail('Please enter a valid mobile number (01XXXXXXXXX).');
    const needAddr = cfg.ask_address || cfg.at_home || bk.at_home;
    if (needAddr && form.address.length < 6) return fail('Please enter the address for the service.');
    const fieldDefs = (cfg.fields || []).filter((f) => f && f.label);
    const fieldVals = {};
    for (let i = 0; i < fieldDefs.length; i++) {
      const v = form.fields[i] || '';
      if (fieldDefs[i].required && !v) return fail('Please fill in: ' + (lang === 'bn' && fieldDefs[i].label_bn ? fieldDefs[i].label_bn : fieldDefs[i].label));
      if (v) fieldVals[fieldDefs[i].label] = v;
    }
    let nights = 1, timeLabel = form.time;
    if (mode === 'package') {
      if (!bookingSvc.validDate(form.date)) return fail('Please choose a date.');
      if ((cfg.time_options || []).length && cfg.time_required && !form.time) return fail('Please choose a time.');
      const oi = (cfg.time_options || []).indexOf(form.time);
      if (form.time && oi < 0) form.time = '';
      if (oi >= 0 && lang === 'bn' && (cfg.time_options_bn || [])[oi]) timeLabel = cfg.time_options_bn[oi];
    } else if (mode === 'appointment') {
      if (!bookingSvc.validDate(form.date)) return fail('Please choose a date.');
      if (!/^\d{2}:\d{2}$/.test(form.time)) return fail('Please choose a time.');
      timeLabel = bookingSvc.label12(form.time, lang);
    } else if (mode === 'stay') {
      if (!bookingSvc.validDate(form.date) || !bookingSvc.validDate(form.end) || form.end <= form.date) return fail('Please choose your check-in and check-out dates.');
      nights = bookingSvc.daysBetween(form.date, form.end);
      if (nights > 60) return fail('Please choose your check-in and check-out dates.');
    } else if (mode === 'enroll') {
      const batches = (bk.batches || []).filter(Boolean);
      if (batches.length && !batches.includes(form.batch)) return fail('Please choose a batch.');
    } else if (mode === 'inquiry') {
      if (form.note.length < 5) return fail('Please tell us a little about what you need.');
      if (form.date && !bookingSvc.validDate(form.date)) form.date = '';
    }
    if (bk.qty && Number(bk.min_qty) > 1 && form.qty < Number(bk.min_qty)) return fail('Minimum quantity is ' + bk.min_qty);
    const q = bookingSvc.quote(p, cfg, { qty: form.qty, nights });
    const advanceOnline = q.advance > 0 && (S.bkash || S.nagad);
    if (advanceOnline && (form.pay === 'advance' || cfg.pay_later === false) && form.trx.length < 6) return fail('Enter the TrxID of your advance payment.');
    if (!advanceOnline) form.pay = 'later';

    // fake-order protection (blocked numbers/devices, too many bookings a day)
    if (req.ctx.features.fake_order) {
      const bl = await req.tdb.one(`SELECT id FROM blocklist WHERE tenant_id=$1 AND ((kind='phone' AND value=$2) OR (kind='ip' AND value=$3) OR (kind='device' AND value=$4)) LIMIT 1`, [tid, form.phone, req.ip || '-', req.deviceId || '-']);
      if (bl) return fail('We could not place this order. Please call us to order.');
      const today = await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND phone=$2 AND created_at > now() - interval '24 hours'`, [tid, form.phone]);
      const maxDay = int(S.max_orders_per_phone_day, 3);
      if (maxDay > 0 && today.n >= Math.max(maxDay, 3)) return fail('You have placed several orders today. Please call us to place another order.');
    }
    const mo = await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND created_at >= date_trunc('month', now())`, [tid]);
    if (mo.n >= req.ctx.quotas.max_orders_month) return fail('This store cannot take more online orders this month. Please call the store.');

    const order = await req.tdb.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock($1)', [tid]);
      // availability is checked again inside the lock, so two people cannot take the last place at the same time
      const lockedDb = { q: (sql, prm) => c.query(sql, prm), one: async (sql, prm) => (await c.query(sql, prm)).rows[0] };
      if (mode === 'appointment') {
        const sl = await bookingSvc.slots(lockedDb, tid, cfg, form.date, lang);
        const x = sl.slots.find((y) => y.t === form.time);
        if (!sl.open) throw Object.assign(new Error('This date is not available. Please choose another.'), { user: true });
        if (!x || x.off) throw Object.assign(new Error('This time was just booked. Please choose another time.'), { user: true });
      } else if (mode === 'package') {
        const d = await bookingSvc.dayLeft(lockedDb, tid, cfg, p, form.date, form.time);
        if (!d.open || d.left <= 0) throw Object.assign(new Error('This date is not available. Please choose another.'), { user: true });
      } else if (mode === 'stay') {
        if (form.date < require('../util').dhakaToday()) throw Object.assign(new Error('This date is not available. Please choose another.'), { user: true });
        const d = await bookingSvc.rangeLeft(lockedDb, tid, p, form.date, form.end);
        if (d.left <= 0) throw Object.assign(new Error('Sorry, nothing is free for these dates.'), { user: true });
      }
      const n = (await c.query('SELECT count(*)::int n FROM orders WHERE tenant_id=$1', [tid])).rows[0].n;
      const orderNo = String(100001 + n);
      let customerId;
      const ex = (await c.query('SELECT id FROM customers WHERE tenant_id=$1 AND phone=$2', [tid, form.phone])).rows[0];
      if (ex) {
        customerId = ex.id;
        await c.query(`UPDATE customers SET name=$1, address=COALESCE(NULLIF($2,''),address), email=COALESCE(NULLIF($3,''),email), order_count=order_count+1, total_spent=total_spent+$4, last_order_at=now() WHERE id=$5 AND tenant_id=$6`,
          [form.name, form.address, form.email, q.subtotal, customerId, tid]);
      } else {
        customerId = (await c.query(`INSERT INTO customers(tenant_id,name,phone,email,address,order_count,total_spent,referral_code) VALUES ($1,$2,$3,$4,$5,1,$6,$7) RETURNING id`,
          [tid, form.name, form.phone, form.email || null, form.address || '', q.subtotal, token(3).toUpperCase()])).rows[0].id;
      }
      const booking = {
        item_id: p.id, item_name: p.name, item_name_bn: p.name_bn || null, mode, date: form.date || null, end: mode === 'stay' ? form.end : null, nights: mode === 'stay' ? nights : null,
        time: form.time || null, time_label: timeLabel || null, batch: form.batch || null, qty: q.qty, unit: bk.unit || '', fields: fieldVals, budget: form.budget || null,
        price: q.price, advance: q.advance, due: q.due, pay: form.pay, method: form.pay === 'advance' ? form.method : null, at_home: !!(cfg.at_home || bk.at_home), lang
      };
      const status = cfg.auto_confirm && mode !== 'inquiry' && (form.pay === 'later' || !q.advance) ? 'confirmed' : 'pending';
      const o = (await c.query(`INSERT INTO orders(tenant_id,order_no,customer_id,name,phone,email,address,zone,note,subtotal,discount,delivery_charge,total,cost_total,
          payment_method,payment_status,payment_trx,advance_paid,status,ip,user_agent,device_id,source,kind,booking,booking_date,booking_end,booking_time)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'inside',$8,$9,0,0,$9,0,$10,'unpaid',$11,0,$12,$13,$14,$15,$16,'booking',$17,$18,$19,$20) RETURNING *`,
      [tid, orderNo, customerId, form.name, form.phone, form.email || null, form.address || '-', form.note || null, q.subtotal, form.pay === 'advance' ? form.method : 'later', form.trx || null, status,
        req.ip, String(req.get('user-agent') || '').slice(0, 250), req.deviceId || null, ((req.session.src || {})[tid]) || 'website', JSON.stringify(booking),
        form.date || null, mode === 'stay' ? form.end : null, form.time || null])).rows[0];
      await c.query('INSERT INTO order_items(tenant_id,order_id,product_id,variant_id,name,variant_name,price,cost,qty) VALUES ($1,$2,$3,NULL,$4,$5,$6,0,$7)',
        [tid, o.id, p.id, p.name, [timeLabel, form.batch].filter(Boolean).join(' · ') || null, q.price * q.nights, q.qty]);
      await c.query('UPDATE products SET sold_count = sold_count + 1 WHERE tenant_id=$1 AND id=$2', [tid, p.id]);
      await c.query('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [tid, o.id, status, mode === 'inquiry' ? 'Request sent online' : 'Booked online', 'customer']);
      return o;
    });
    analytics.event(tid, mode === 'inquiry' ? { leads: 1 } : { bookings: 1, revenue: Number(order.total) }, [['sold', String(p.id)], ['lead', mode]]);
    req.session.myOrders = req.session.myOrders || [];
    req.session.myOrders.push(order.id);
    if ((S.order_sms || cfg.sms_on_booking) && req.ctx.features.sms && (req.tenant.sms_used || 0) < req.ctx.quotas.sms_credits) {
      const when = [order.booking_date ? bookingSvc.ymd(order.booking_date) : '', order.booking.time_label || ''].filter(Boolean).join(' ');
      sendSms(tid, order.phone, `${S.store_name}: booking #${order.order_no} received${when ? ' for ' + when : ''}. We will call you to confirm. Thank you!`).catch(() => {});
    }
    const secrets = decrypt((await req.tdb.one('SELECT secrets FROM store_settings WHERE tenant_id=$1', [tid])).secrets);
    if (req.ctx.features.pixel && S.pixel_id && secrets.capi_token) {
      const ev = mode === 'inquiry' ? 'Lead' : mode === 'enroll' ? 'SubmitApplication' : 'Schedule';
      capiEvent(S.pixel_id, secrets.capi_token, { eventName: ev, eventId: 'order-' + order.order_no, url: res.locals.pageUrl, ip: req.ip, ua: req.get('user-agent'),
        phone: order.phone, email: order.email, value: order.total, contentIds: [p.id], testCode: S.capi_test_code }).catch(() => {});
    }
    res.go('/order/' + order.order_no + '/thanks');
  } catch (e) {
    if (e.user) return fail(e.message);
    next(e);
  }
});

// Demo stores: browsing works, but no orders or reviews are saved
r.use((req, res, next) => {
  if (req.tenant.is_demo && req.method === 'POST' && /^\/(checkout|book\/|product\/[^/]+\/review)/.test(req.path)) {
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
    if (S.otp_checkout && req.ctx.features.fake_order && req.otpOn) {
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
  if (!req.otpOn) return res.json({ ok: false, msg: 'Phone codes are not used on this store.' });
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

// Invoice / money receipt the store sent the customer (signed link, no login)
r.get('/receipt/:code', async (req, res, next) => {
  try {
    const docsSvc = require('../services/docs');
    const id = docsSvc.verify(req.tenant.id, req.params.code);
    const o = id ? await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND id=$2', [req.tenant.id, id]) : null;
    if (!o) return res.status(404).render('store/notfound', { title: res.locals.t('page_not_found') });
    const items = (await req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2 ORDER BY id', [req.tenant.id, o.id])).rows;
    const S = req.ctx.settings || {}, opt = docsSvc.settingsOf(S), q = req.query;
    const type = q.type === 'receipt' ? 'receipt' : 'invoice';
    const paper = docsSvc.PAPERS[q.paper] ? q.paper : (docsSvc.PAPERS[opt.paper] && !docsSvc.PAPERS[opt.paper].roll ? opt.paper : 'a4');
    const design = docsSvc.DESIGNS[opt.design] ? opt.design : 'classic';
    const lang = ['en', 'bn'].includes(q.lang) ? q.lang : (['en', 'bn'].includes(opt.lang) ? opt.lang : storeLang(req).lang);
    const link = req.protocol + '://' + req.get('host') + (res.locals.base || '') + '/receipt/' + req.params.code + (type === 'receipt' ? '?type=receipt' : '');
    const d = docsSvc.build({ o, items, store: S, theme: req.ctx.theme, tenant: req.tenant, type, lang, opt, link });
    const qr = opt.show_qr !== false ? await require('qrcode').toDataURL(link, { margin: 0, width: 180 }) : null;
    res.set('X-Robots-Tag', 'noindex');
    res.render('shared/doc', { d, design, paper, mode: 'public', qr, link, back: '', settingsUrl: '', waNum: '', msg: '', DESIGNS: docsSvc.DESIGNS, PAPERS: docsSvc.PAPERS, autoprint: q.print === '1' });
  } catch (e) { next(e); }
});
r.get('/order/:no/thanks', async (req, res, next) => {
  try {
    const o = await req.tdb.one('SELECT * FROM orders WHERE tenant_id=$1 AND order_no=$2', [req.tenant.id, req.params.no]);
    if (!o || !(req.session.myOrders || []).includes(o.id)) return res.go('/track');
    const items = (await req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2', [req.tenant.id, o.id])).rows;
    res.render('store/thanks', { title: res.locals.t('placed'), o, items, receiptUrl: (res.locals.base || '') + '/receipt/' + require('../services/docs').code(req.tenant.id, o.id) });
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
    res.render('store/track', { title: 'Order #' + o.order_no, o, items, events, error: null, form: { no, phone }, trackUrl: trackingUrl(o.courier, o.tracking_code), receiptUrl: (res.locals.base || '') + '/receipt/' + require('../services/docs').code(req.tenant.id, o.id) });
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
    const lang = storeLang(req).lang;
    if (!req.otpOn) {
      // No SMS codes: the customer proves it's them with an order / booking number sent to that mobile
      const no = String(req.body.order_no || '').trim().replace(/^#/, '').slice(0, 40);
      req.session.acctTries = (req.session.acctTries || 0) + 1;
      const ok = validPhone(phone) && no && req.session.acctTries <= 10 &&
        await req.tdb.one('SELECT id FROM orders WHERE tenant_id=$1 AND phone=$2 AND lower(order_no)=lower($3)', [req.tenant.id, phone, no]);
      if (!ok) return res.render('store/account', { title: res.locals.t('my_account'), step: 'phone', phone, error: i18n.msg(lang, req.session.acctTries > 10 ? 'Too many tries. Please try again later.' : '') || res.locals.t('wrong_order_no'), dev: null });
      req.session.acctTries = 0;
      let me = await req.tdb.one('SELECT * FROM customers WHERE tenant_id=$1 AND phone=$2', [req.tenant.id, phone]);
      if (!me) me = await req.tdb.one(`INSERT INTO customers(tenant_id,phone,referral_code) VALUES ($1,$2,$3) RETURNING *`, [req.tenant.id, phone, token(3).toUpperCase()]);
      req.session.customers = req.session.customers || {};
      req.session.customers[req.tenant.id] = { id: me.id, phone };
      return res.go('/account');
    }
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
  const [p, c, al, po, pg] = await Promise.all([
    req.tdb.q(`SELECT slug, updated_at FROM products WHERE tenant_id=$1 AND status='active' LIMIT 5000`, [req.tenant.id]),
    req.tdb.q('SELECT slug FROM categories WHERE tenant_id=$1 AND active', [req.tenant.id]),
    req.tdb.q('SELECT slug, created_at FROM albums WHERE tenant_id=$1 AND active LIMIT 1000', [req.tenant.id]),
    req.tdb.q(`SELECT slug, published_at FROM posts WHERE tenant_id=$1 AND status='published' AND published_at <= now() LIMIT 2000`, [req.tenant.id]),
    req.tdb.q('SELECT slug FROM pages WHERE tenant_id=$1 AND active', [req.tenant.id])
  ]);
  const urls = [`<url><loc>${origin}/</loc><priority>1.0</priority></url>`, `<url><loc>${origin}/shop</loc></url>`, `<url><loc>${origin}/contact</loc></url>`]
    .concat(al.rows.length ? [`<url><loc>${origin}/portfolio</loc></url>`] : []).concat(al.rows.map((x) => `<url><loc>${origin}/portfolio/${x.slug}</loc><lastmod>${new Date(x.created_at).toISOString().slice(0, 10)}</lastmod></url>`))
    .concat(po.rows.length ? [`<url><loc>${origin}/blog</loc></url>`] : []).concat(po.rows.map((x) => `<url><loc>${origin}/blog/${x.slug}</loc><lastmod>${new Date(x.published_at).toISOString().slice(0, 10)}</lastmod></url>`))
    .concat(pg.rows.map((x) => `<url><loc>${origin}/page/${x.slug}</loc></url>`))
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
