// Creates a new store: tenant row, owner account, settings, theme and sample catalog.
const fs = require('fs');
const path = require('path');
const config = require('../../config');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { THEME_MAP, BN } = require('../themes');
const { slugify } = require('../util');
const platform = require('./platform');
const art = require('../art');

const RESERVED = new Set(['www', 'admin', 'api', 'app', 'mail', 'connect', 'superadmin', 'static', 'cdn', 'support', 'help', 'blog', 'shop', 'store', 'knackpark', 'dashboard', 'login', 'signup', 'ns1', 'ns2', 'smtp', 'ftp', 'cpanel', 'coolify']);

function validSlug(s) {
  return /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(s) && !RESERVED.has(s);
}

async function slugAvailable(slug) {
  if (!validSlug(slug)) return false;
  const r = await db.q('SELECT 1 FROM tenants WHERE slug=$1', [slug]);
  return !r.rowCount;
}

async function loadSample(tenantId, themeKey, singleProduct, langMode = 'en') {
  const theme = THEME_MAP[themeKey];
  if (!theme) return;
  const tdb = db.forTenant(tenantId);
  const main = (en) => (langMode === 'bn' ? (BN[en] || en) : en); // main field in the store's main language
  await tdb.tx(async (c) => {
    const catIds = [];
    for (let i = 0; i < theme.sample.categories.length; i++) {
      const name = theme.sample.categories[i];
      const r = await c.query(`INSERT INTO categories(tenant_id,name,name_bn,slug,sort,is_sample) VALUES ($1,$2,$3,$4,$5,true)
        ON CONFLICT (tenant_id, slug) DO UPDATE SET name=EXCLUDED.name, name_bn=EXCLUDED.name_bn RETURNING id`, [tenantId, main(name), BN[name] || null, slugify(name), i]);
      catIds.push(r.rows[0].id);
    }
    const list = singleProduct ? theme.sample.products.slice(0, 1) : theme.sample.products;
    if (theme.kind === 'service') {
      const svcBooking = require('../routes/store').svcBooking;
      for (let i = 0; i < list.length; i++) {
        const it = theme.sample.items[i];
        const [name, bn, now, was, , catIndex] = it;
        const bk = svcBooking(it);
        const price = was && was > now ? was : now, sale = was && was > now ? now : null;
        const li = (a) => (a || []).map((x) => `<li>${x}</li>`).join('');
        const descEn = `<p><b>${name}</b> by <b>${theme.name}</b>. Choose a date, send your booking in a minute and we will call you to confirm every detail.</p><ul>${li(bk.includes)}</ul><p>This is a sample service from your theme — change the name, price, photos and this text from <b>Admin → Services</b>.</p>`;
        const descBn = `<p><b>${theme.name_bn || theme.name}</b> এর <b>${bn}</b>। তারিখ বাছাই করে এক মিনিটেই বুকিং দিন, সব বিস্তারিত কনফার্ম করতে আমরা কল করবো।</p><ul>${li(bk.includes_bn)}</ul><p>এটি আপনার থিমের একটি নমুনা সার্ভিস — <b>অ্যাডমিন → সার্ভিস</b> থেকে নাম, দাম, ছবি ও এই লেখা বদলে নিন।</p>`;
        const shortEn = (bk.includes || []).slice(0, 2).join(' · '), shortBn = (bk.includes_bn || []).slice(0, 2).join(' · ');
        await c.query(`INSERT INTO products(tenant_id,category_id,name,name_bn,slug,short_desc,short_desc_bn,description,description_bn,price,sale_price,cost_price,stock,track_stock,featured,is_sample,item_type,booking)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL,0,false,$12,true,'service',$13) ON CONFLICT (tenant_id, slug) DO NOTHING`,
        [tenantId, catIds[Number.isInteger(catIndex) ? catIndex : i % catIds.length] || catIds[0], main(name), bn, slugify(name),
          langMode === 'bn' ? shortBn : shortEn, shortBn, langMode === 'bn' ? descBn : descEn, descBn, price, sale, i < 6, JSON.stringify(bk)]);
      }
    }
    for (let i = 0; i < (theme.kind === 'service' ? 0 : list.length); i++) {
      const [name, now, was, , catIndex] = list[i];
      const bn = BN[name] || name;
      const price = was && was > now ? was : now; // regular price
      const sale = was && was > now ? now : null; // offer price shown with the old price crossed out
      const descEn = `<p>Premium quality <b>${name}</b>, carefully checked before delivery. This is a sample product from your <b>${theme.name}</b> theme — replace the name, price, photos and this text from <b>Admin → Products</b>.</p><ul><li>100% quality checked</li><li>Cash on delivery all over Bangladesh</li><li>Easy return within 3 days if damaged or wrong</li></ul>`;
      const descBn = `<p>প্রিমিয়াম মানের <b>${bn}</b>, ডেলিভারির আগে ভালোভাবে যাচাই করা। এটি আপনার <b>${theme.name}</b> থিমের একটি নমুনা পণ্য — <b>অ্যাডমিন → প্রোডাক্টস</b> থেকে নাম, দাম, ছবি ও এই লেখা বদলে নিন।</p><ul><li>১০০% মান যাচাইকৃত</li><li>সারা বাংলাদেশে ক্যাশ অন ডেলিভারি</li><li>ভুল বা ক্ষতিগ্রস্ত হলে ৩ দিনের মধ্যে সহজ রিটার্ন</li></ul>`;
      const shortEn = `Premium ${name.toLowerCase()} — original product, fast delivery.`;
      const shortBn = `প্রিমিয়াম ${bn} — অরিজিনাল পণ্য, দ্রুত ডেলিভারি।`;
      await c.query(`INSERT INTO products(tenant_id,category_id,name,name_bn,slug,short_desc,short_desc_bn,description,description_bn,price,sale_price,cost_price,stock,featured,is_sample,flash_ends_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,$15) ON CONFLICT (tenant_id, slug) DO NOTHING`,
      [tenantId, catIds[Number.isInteger(catIndex) ? catIndex : i % catIds.length] || catIds[0], main(name), bn, slugify(name),
        langMode === 'bn' ? shortBn : shortEn, shortBn, langMode === 'bn' ? descBn : descEn, descBn,
        price, sale, Math.round(Math.min(price, sale || price) * 0.65), 25, i < 4, i === 0 && sale ? new Date(Date.now() + 3 * 86400000) : null]);
    }
    const bnMain = langMode === 'bn';
    if (theme.kind !== 'service') await c.query(`INSERT INTO banners(tenant_id,title,title_bn,subtitle,subtitle_bn,link,position,sort) VALUES
      ($1,'Free delivery','ফ্রি ডেলিভারি',$2,$3,'/shop','promo',1),
      ($1,'Cash on delivery','ক্যাশ অন ডেলিভারি',$4,$5,'/shop','promo',2)`,
    [tenantId, bnMain ? 'ঢাকার ভেতরে ৳২,০০০ এর বেশি অর্ডারে' : 'On orders above ৳2,000 inside Dhaka', 'ঢাকার ভেতরে ৳২,০০০ এর বেশি অর্ডারে',
      bnMain ? 'পণ্য হাতে পেয়ে টাকা দিন' : 'Pay when you receive your parcel', 'পণ্য হাতে পেয়ে টাকা দিন']);
    if (bnMain) await c.query(`UPDATE banners SET title=title_bn WHERE tenant_id=$1`, [tenantId]);
    const svcPages = theme.kind === 'service';
    const pages = svcPages ? [
      ['About us', 'আমাদের সম্পর্কে', 'about', `<p>${theme.hero.subtitle}. Tell your clients your story, your team and your experience here.</p>`, `<p>${theme.hero.subtitle_bn}। এখানে আপনার গল্প, টিম ও অভিজ্ঞতার কথা লিখুন।</p>`],
      ['Booking & cancellation policy', 'বুকিং ও বাতিলের নীতি', 'booking-policy', '<p>Your booking is confirmed after our call. Advance payments are refundable if you cancel at least 7 days before the date. Dates can be changed once, free of charge, subject to availability.</p>', '<p>আমাদের কলের পর আপনার বুকিং কনফার্ম হয়। তারিখের অন্তত ৭ দিন আগে বাতিল করলে অগ্রিম ফেরত দেওয়া হয়। খালি থাকা সাপেক্ষে একবার বিনা খরচে তারিখ পরিবর্তন করা যায়।</p>'],
      ['Privacy policy', 'গোপনীয়তা নীতি', 'privacy-policy', '<p>We only use your information to manage your booking.</p>', '<p>আপনার তথ্য শুধু আপনার বুকিং পরিচালনার জন্য ব্যবহার করা হয়।</p>'],
      ['Terms & conditions', 'শর্তাবলি', 'terms', '<p>By booking you agree to our terms.</p>', '<p>বুকিং করার মাধ্যমে আপনি আমাদের শর্তাবলিতে সম্মত হচ্ছেন।</p>']
    ] : [
      ['About us', 'আমাদের সম্পর্কে', 'about', '<p>Tell your customers your story here.</p>', '<p>এখানে আপনার ব্যবসার গল্প লিখুন।</p>'],
      ['Return policy', 'রিটার্ন নীতি', 'return-policy', '<p>Products can be returned within 3 days if damaged or wrong.</p>', '<p>ভুল বা ক্ষতিগ্রস্ত পণ্য ৩ দিনের মধ্যে ফেরত দেওয়া যাবে।</p>'],
      ['Privacy policy', 'গোপনীয়তা নীতি', 'privacy-policy', '<p>We only use your information to deliver your order.</p>', '<p>আপনার তথ্য শুধু অর্ডার ডেলিভারির জন্য ব্যবহার করা হয়।</p>'],
      ['Terms & conditions', 'শর্তাবলি', 'terms', '<p>By ordering you agree to our terms.</p>', '<p>অর্ডার করার মাধ্যমে আপনি আমাদের শর্তাবলিতে সম্মত হচ্ছেন।</p>']
    ];
    for (const [t, tb, sl, b, bb] of pages) {
      await c.query(`INSERT INTO pages(tenant_id,title,title_bn,slug,body,body_bn) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [tenantId, bnMain ? tb : t, tb, sl, bnMain ? bb : b, bb]);
    }
    // sample portfolio albums and blog posts written for this kind of business (the owner edits or removes them)
    const presets = require('../presets');
    const albums = presets.albumsFor(themeKey);
    for (let i = 0; i < albums.length; i++) {
      const a = albums[i];
      await c.query(`INSERT INTO albums(tenant_id,title,title_bn,slug,kind,kind_bn,images,featured,sort,is_sample) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true) ON CONFLICT (tenant_id, slug) DO NOTHING`,
        [tenantId, bnMain ? a.title_bn : a.title, a.title_bn, slugify(a.title), bnMain ? a.kind_bn : a.kind, a.kind_bn, JSON.stringify(a.images), i < 3, i]);
    }
    const posts = presets.postsFor(themeKey);
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      await c.query(`INSERT INTO posts(tenant_id,title,title_bn,slug,excerpt,excerpt_bn,body,body_bn,cover,published_at,is_sample) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() - ($10 || ' days')::interval, true) ON CONFLICT (tenant_id, slug) DO NOTHING`,
        [tenantId, bnMain ? p.title_bn : p.title, p.title_bn, slugify(p.title), bnMain ? p.excerpt_bn : p.excerpt, p.excerpt_bn, bnMain ? p.body_bn : p.body, p.body_bn, p.cover, String(3 + i * 5)]);
    }
  });
}

// Demo pictures for a new store, best source first:
//  1. the theme's own catalog photos (the real product photos used on ecom.baybex.com, from Pexels:
//     free for commercial use) — downloaded by your server, no key needed;
//  2. a Pexels search (only if a Pexels API key is saved) for anything without a catalog photo;
//  3. a drawing in the theme colors (always works, even offline).
// They become ordinary uploads, so owners can edit or replace them. opts.replace = swap existing sample
// pictures; opts.drawnOnly = drawings only (instant, used at signup before the photos arrive).
async function renderSampleMedia(tenantId, themeKey, langMode = 'en', opts = {}) {
  const theme = THEME_MAP[themeKey]; if (!theme) return { photos: 0, drawn: 0 };
  const sharp = require('sharp');
  const photos = require('./photos');
  const { writeWebpSet, deleteImage } = require('./uploads');
  const tdb = db.forTenant(tenantId), tenant = { id: tenantId };
  const C = theme.colors, bnMain = langMode === 'bn';
  const stat = { photos: 0, drawn: 0, failed: 0 };
  const png = (svg, density = 144) => sharp(Buffer.from(svg), { density }).png().toBuffer();
  const online = !opts.drawnOnly;
  let useStock = false;
  if (online) { try { useStock = !!(await photos.apiKey()); } catch (_) {} }
  const used = new Set();
  const search = async (query, n, orientation) => {
    if (!useStock) return [];
    try {
      const list = (await photos.search(query, { orientation, perPage: 10 })).filter((p) => !used.has(p.id));
      const out = list.slice(0, n); out.forEach((p) => used.add(p.id)); return out;
    } catch (e) { console.error('[photos]', e.message); if (/key/.test(e.message)) useStock = false; return []; }
  };
  // one picture: catalog photo -> search -> null (caller draws)
  const photo = async (catalogId, query, make, width, orientation = 'square') => {
    if (!online) return null;
    if (catalogId) {
      const ph = photos.catalog(catalogId);
      try { const url = await writeWebpSet(tenant, null, await make(ph), width, 82, photos.credit(ph)); used.add(ph.id); stat.photos++; return url; }
      catch (e) { stat.failed++; console.error('[photos] catalog', catalogId, e.message); }
    }
    for (const ph of await search(query, 1, orientation)) {
      try { const url = await writeWebpSet(tenant, null, await make(ph), width, 82, photos.credit(ph)); stat.photos++; return url; } catch (e) { console.error('[photos]', e.message); }
    }
    return null;
  };
  const catalogBySlug = new Map(theme.sample.products.map((x) => [slugify(x[0]), x]));

  const prodSql = opts.replace
    ? `SELECT id, name, slug, images FROM products WHERE tenant_id=$1 AND is_sample ORDER BY id`
    : `SELECT id, name, slug, images FROM products WHERE tenant_id=$1 AND is_sample AND (images IS NULL OR images='[]'::jsonb) ORDER BY id`;
  const prods = (await tdb.q(prodSql, [tenantId])).rows;
  const keys = [];
  for (const p of prods) {
    const cat = catalogBySlug.get(p.slug);
    const enName = cat ? cat[0] : p.name;
    const text = p.slug.replace(/-/g, ' ') + ' ' + enName, key = art.pick(text); keys.push(key);
    const imgs = [];
    const main = await photo(cat && cat[3], enName, (ph) => photos.productPhoto(ph), 1200);
    if (main) imgs.push(main);
    if (!imgs.length) {
      for (const [c1, c2] of [[C.primary, C.accent], [C.accent, C.primary]]) imgs.push(await writeWebpSet(tenant, null, await png(art.svg({ text, c1, c2 })), 1200));
      stat.drawn++;
    }
    await tdb.q('UPDATE products SET images=$1 WHERE tenant_id=$2 AND id=$3', [JSON.stringify(imgs), tenantId, p.id]);
    if (opts.replace) for (const old of (p.images || [])) if (!imgs.includes(old)) await deleteImage(tenantId, old);
  }
  const cats = (await tdb.q(`SELECT id, name, slug, image FROM categories WHERE tenant_id=$1 ${opts.replace ? 'AND (image IS NULL OR is_sample)' : 'AND image IS NULL'} ORDER BY sort, id`, [tenantId])).rows;
  for (const c of cats) {
    const ci = theme.sample.categories.findIndex((n) => slugify(n) === c.slug);
    const enName = ci >= 0 ? theme.sample.categories[ci] : c.name;
    let url = await photo(ci >= 0 ? theme.sample.catPhotos[ci] : null, enName, async (ph) => sharp(await photos.productPhoto(ph)).resize(600, 600).png().toBuffer(), 600);
    if (!url) url = await writeWebpSet(tenant, null, await png(art.svg({ text: c.slug.replace(/-/g, ' ') + ' ' + enName, c1: C.primary, c2: C.accent }), 96), 600, 80);
    const oldImg = c.image;
    await tdb.q('UPDATE categories SET image=$1 WHERE tenant_id=$2 AND id=$3', [url, tenantId, c.id]);
    if (opts.replace && oldImg && oldImg !== url) await deleteImage(tenantId, oldImg);
  }
  const existing = (await tdb.q(`SELECT id, image, is_sample FROM banners WHERE tenant_id=$1 AND image IS NOT NULL ORDER BY id`, [tenantId])).rows;
  if (existing.length && !opts.replace) return stat;
  if (opts.replace && existing.some((b) => !b.is_sample)) return stat; // owner has own slides: leave them alone
  const k = (o) => [0, 1, 2].map((j) => keys[(o + j) % Math.max(1, keys.length)] || 'shopping');
  const S = theme.sample, pn = S.products.map((x) => x[0]);
  const isSvc = theme.kind === 'service';
  const sv = isSvc ? require('../routes/store').svcSlides(theme) : null, svb = isSvc ? require('../routes/store').svcSlides(theme, true) : null;
  const slides = isSvc ? [
    ['hero', 600, 0, k(0), S.hero[0], pn[0], [sv[0][0], svb[0][0]], [sv[0][1], svb[0][1]], '/shop'],
    ['hero', 600, 1, k(1), S.hero[1], pn[1] || pn[0], [sv[1][0], svb[1][0]], [sv[1][1], svb[1][1]], '/shop'],
    ['hero', 600, 2, k(2), S.hero[2], pn[2] || pn[0], [sv[2][0], svb[2][0]], [sv[2][1], svb[2][1]], '/shop?sort=popular'],
    ['middle', 450, 1, k(3), S.middle[0], pn[3] || pn[0], [sv[3][0], svb[3][0]], [sv[3][1], svb[3][1]], '/shop?sort=popular']
  ] : [
    ['hero', 600, 0, k(0), S.hero[0], pn[0], ['New collection is here', 'নতুন কালেকশন চলে এসেছে'], ['Original products, delivered all over Bangladesh', 'অরিজিনাল পণ্য, সারা বাংলাদেশে ডেলিভারি'], '/shop?sort=new'],
    ['hero', 600, 1, k(1), S.hero[1], pn[1] || pn[0], ['Up to 15% off this week', 'এই সপ্তাহে ১৫% পর্যন্ত ছাড়'], ['Limited stock — order before it runs out', 'স্টক সীমিত — শেষ হওয়ার আগে অর্ডার করুন'], '/shop'],
    ['hero', 600, 2, k(2), S.hero[2], pn[2] || pn[0], ['Cash on delivery', 'ক্যাশ অন ডেলিভারি'], ['Check the product, then pay', 'পণ্য দেখে তারপর টাকা দিন'], '/shop?sort=popular'],
    ['middle', 450, 1, k(3), S.middle[0], pn[3] || pn[0], ['Best sellers of ' + theme.name, 'সবচেয়ে বেশি বিক্রি'], ['Loved by hundreds of happy customers', 'শত শত সন্তুষ্ট ক্রেতার পছন্দ'], '/shop?sort=popular'],
    ['middle', 450, 2, k(1), S.middle[1], S.categories[0] || pn[0], ['Free delivery on big orders', 'বড় অর্ডারে ফ্রি ডেলিভারি'], ['Inside Dhaka, on orders above ৳2,000', 'ঢাকার ভেতরে ৳২,০০০ এর বেশি অর্ডারে'], '/shop'],
    ['category', 350, 0, k(2), S.catPhotos[1] || S.catPhotos[0], S.categories[1] || pn[0], ['Fresh picks for you', 'আপনার জন্য বাছাই করা'], ['New items added every week', 'প্রতি সপ্তাহে নতুন পণ্য'], '/shop?sort=new']
  ];
  const made = [];
  for (const [i, [pos, h, v, items, pid, q, [t, tb], [st, stb], link]] of slides.entries()) {
    let url = await photo(pid, q, (ph) => photos.bannerPhoto(ph, h), 1600, 'landscape');
    if (!url) url = await writeWebpSet(tenant, null, await png(art.banner({ w: 1600, h, c1: C.primary, c2: C.accent, items, variant: v }), 72), 1600, 80);
    made.push([pos, i, url, t, tb, st, stb, link]);
  }
  // swap old sample slides only after all new pictures are ready (the shop never shows an empty slider)
  if (opts.replace) for (const b of existing) { await tdb.q('DELETE FROM banners WHERE tenant_id=$1 AND id=$2', [tenantId, b.id]); await deleteImage(tenantId, b.image); }
  for (const [pos, i, url, t, tb, st, stb, link] of made) {
    await tdb.q('INSERT INTO banners(tenant_id,title,title_bn,subtitle,subtitle_bn,link,position,sort,image,is_sample) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true)',
      [tenantId, bnMain ? tb : t, tb, bnMain ? stb : st, stb, link, pos, i, url]);
  }
  return stat;
}

// The settings a brand-new store starts with
function defaultSettings({ storeName, phone, email, LM, theme }) {
  return {
    store_name: storeName, phone, email: String(email || '').toLowerCase(), whatsapp: phone, address: '',
    delivery_inside: 70, delivery_outside: 130, free_delivery_above: 0, inside_city: 'Dhaka',
    cod: true, bkash: false, bkash_number: '', nagad: false, nagad_number: '', advance_delivery: false,
    currency: '৳', lang_mode: LM, default_lang: LM === 'bn' ? 'bn' : 'en', meta_title: storeName, meta_description: '',
    announcement: LM === 'bn' ? 'সারা বাংলাদেশে ক্যাশ অন ডেলিভারি' : 'Cash on delivery all over Bangladesh', announcement_bn: 'সারা বাংলাদেশে ক্যাশ অন ডেলিভারি', inside_city_bn: 'ঢাকা', order_sms: false, otp_checkout: false,
    max_orders_per_phone_day: 3, block_high_risk: false, loyalty_rate: 0, referral_bonus: 0,
    ...(THEME_MAP[theme] && THEME_MAP[theme].kind === 'service' ? {
      biz_type: 'service', courier_enabled: false, booking: { mode: THEME_MAP[theme].mode, multi_days: true, book_list: true },
      announcement: LM === 'bn' ? 'অনলাইনে বুকিং দিন — কনফার্ম করতে আমরা কল করবো' : 'Book online in a minute — we call you to confirm', announcement_bn: 'অনলাইনে বুকিং দিন — কনফার্ম করতে আমরা কল করবো'
    } : { biz_type: 'shop', courier_enabled: true, booking: { multi_days: true, book_list: true } }) // v2.5 features on for new stores
  };
}

// Deep clean one store and start it again as if it was just created: every product, order, customer, booking,
// photo, page, setting and statistic is deleted, then the theme's sample content is loaded again.
// Kept: the store itself (name, address, plan, trial / expiry, custom domains, billing history), the owner's
// login (and staff if asked), support tickets and the audit log.
const WIPE_ORDER = ['order_items', 'order_events', 'orders', 'product_variants', 'reviews', 'inventory_movements', 'abandoned_carts', 'products', 'categories',
  'customers', 'coupons', 'banners', 'pages', 'media_files', 'analytics_daily', 'analytics_keys', 'analytics_visitors', 'blocklist', 'supplier_payments', 'purchases',
  'expenses', 'suppliers', 'albums', 'posts', 'contact_messages', 'store_settings'];
async function resetStore(tenantId, { themeKey, langMode, keepStaff = false } = {}) {
  const t = (await db.q('SELECT t.*, p.single_product FROM tenants t LEFT JOIN plans p ON p.id=t.plan_id WHERE t.id=$1', [tenantId])).rows[0];
  if (!t) throw new Error('Store not found');
  if (t.is_demo) throw new Error('Demo stores reset themselves');
  const tdb = db.forTenant(tenantId);
  const old = await tdb.one('SELECT data FROM store_settings WHERE tenant_id=$1', [tenantId]);
  const LM = ['en', 'bn', 'both'].includes(langMode) ? langMode : ((old && old.data && old.data.lang_mode) || 'en');
  const theme = THEME_MAP[themeKey] ? themeKey : (THEME_MAP[t.theme_key] ? t.theme_key : 'saree');
  const counts = {};
  for (const tbl of WIPE_ORDER) {
    // tables added by later versions may be missing on an old database: skip them
    try { counts[tbl] = (await tdb.q(`DELETE FROM ${tbl} WHERE tenant_id=$1`, [tenantId])).rowCount; } catch (e) { if (!/does not exist/.test(e.message)) throw e; }
  }
  if (!keepStaff) counts.staff = (await tdb.q(`DELETE FROM tenant_users WHERE tenant_id=$1 AND role <> 'owner'`, [tenantId])).rowCount;
  await db.q('DELETE FROM login_tokens WHERE tenant_id=$1', [tenantId]).catch(() => {});
  try { await db.q(`UPDATE tenants SET attribution='{}'::jsonb WHERE id=$1`, [tenantId]); } catch (_) { /* older databases */ }
  // uploaded files of this store
  try { fs.rmSync(path.join(config.uploadsDir, String(tenantId)), { recursive: true, force: true }); } catch (_) { /* nothing uploaded */ }
  await db.q('UPDATE tenants SET theme_key=$1, niche=$1 WHERE id=$2', [theme, tenantId]);
  await tdb.q('INSERT INTO store_settings(tenant_id,data,theme) VALUES ($1,$2,$3)', [tenantId, JSON.stringify(defaultSettings({ storeName: t.name, phone: t.owner_phone, email: t.owner_email, LM, theme })),
    JSON.stringify(t.single_product ? { opts: { landing: 'bold' } } : {})]);
  await loadSample(tenantId, theme, t.single_product, LM);
  try { await renderSampleMedia(tenantId, theme, LM, { replace: true }); } catch (e) { console.error('[reset photos]', e.message); }
  try { require('../middleware').bust(tenantId); } catch (_) { /* cache clears itself */ }
  return { theme, counts };
}

async function createStore({ storeName, slug, ownerName, email, phone, password, passwordHash, planCode, themeKey, status, langMode, landing, photosNow, startChoice }) {
  const LM = ['en', 'bn', 'both'].includes(langMode) ? langMode : 'en';
  const s = await platform.settings();
  const plan = (await db.q('SELECT * FROM plans WHERE code=$1', [planCode])).rows[0];
  if (!plan) throw new Error('Plan not found');
  const theme = THEME_MAP[themeKey] ? THEME_MAP[themeKey].key : 'saree'; // old theme names map to the current ones
  let trialDays = plan.trial_days != null ? Number(plan.trial_days) : Number(s.trial_days || 0);
  if (startChoice === 'pay' || s.allow_trial === '0') trialDays = 0;
  if (startChoice === 'pay' && !status) status = 'unpaid';
  const expires = new Date(Date.now() + (trialDays > 0 ? trialDays : 0) * 86400000);
  const hash = passwordHash || await bcrypt.hash(password, 12);

  const t = (await db.q(`INSERT INTO tenants(slug,name,owner_name,owner_phone,owner_email,plan_id,theme_key,niche,status,expires_at,start_choice)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10) RETURNING *`,
  [slug, storeName, ownerName, phone, email.toLowerCase(), plan.id, theme, status || (trialDays > 0 ? 'trial' : 'unpaid'), expires, startChoice || (trialDays > 0 ? 'trial' : 'pay')])).rows[0];

  const tdb = db.forTenant(t.id);
  const owner = (await tdb.q(`INSERT INTO tenant_users(tenant_id,name,email,phone,password_hash,role,permissions)
     VALUES ($1,$2,$3,$4,$5,'owner','["all"]') RETURNING id`, [t.id, ownerName, email.toLowerCase(), phone, hash])).rows[0];

  await tdb.q(`INSERT INTO store_settings(tenant_id,data,theme) VALUES ($1,$2,$3)`, [t.id, JSON.stringify(defaultSettings({ storeName, phone, email, LM, theme })), JSON.stringify(plan.single_product ? { opts: { landing: landing || 'bold' } } : {})]);

  await loadSample(t.id, theme, plan.single_product, LM);
  // Signup returns at once; the real product photos (or drawings if they can't be downloaded) are added
  // in the background within seconds. Until then the shop shows matching drawings generated on the fly.
  const realPhotos = async () => {
    try {
      const r = await renderSampleMedia(t.id, theme, LM, { replace: true });
      if (r.photos) require('../middleware').bust(t.id);
    } catch (e) { console.error('[demo photos]', e.message); }
  };
  if (photosNow) await realPhotos(); else setImmediate(realPhotos);
  return { tenant: t, ownerId: owner.id };
}

async function clearSample(tenantId) {
  const tdb = db.forTenant(tenantId);
  await tdb.q('DELETE FROM products WHERE tenant_id=$1 AND is_sample=true', [tenantId]);
  await tdb.q(`DELETE FROM categories c WHERE tenant_id=$1 AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id=c.id)`, [tenantId]);
  await tdb.q('DELETE FROM albums WHERE tenant_id=$1 AND is_sample', [tenantId]);
  await tdb.q('DELETE FROM posts WHERE tenant_id=$1 AND is_sample', [tenantId]);
}

// Switch a store to another theme. Used by the store admin and the super admin, so both behave the same.
// resetDesign: drop saved colours, fonts, layout, corner radius and hero text, so the new theme's design shows.
// replaceSample: swap the old theme's sample products/categories/banners for the new theme's (real products are kept).
async function switchTheme(tenantId, key, { resetDesign = true, replaceSample = false } = {}) {
  const theme = THEME_MAP[key];
  if (!theme) return false;
  const tdb = db.forTenant(tenantId);
  const t = (await db.q('SELECT t.*, p.single_product FROM tenants t LEFT JOIN plans p ON p.id=t.plan_id WHERE t.id=$1', [tenantId])).rows[0];
  if (!t) return false;
  await db.q('UPDATE tenants SET theme_key=$1 WHERE id=$2', [key, tenantId]);
  const st = (await tdb.one('SELECT data, theme FROM store_settings WHERE tenant_id=$1', [tenantId])) || { data: {}, theme: {} };
  const data = st.data || {}, design = st.theme || {};
  const kind = theme.kind === 'service' ? 'service' : 'shop';
  const was = data.biz_type || (THEME_MAP[t.theme_key] && THEME_MAP[t.theme_key].kind === 'service' ? 'service' : 'shop');
  if (resetDesign) ['colors', 'fonts', 'layout', 'radius', 'hero', 'blocks', 'draft', 'nav'].forEach((k) => delete design[k]);
  if (was !== 'both' && was !== kind) {
    data.biz_type = kind; data.courier_enabled = kind === 'shop';
    if (kind === 'service') data.booking = { ...(data.booking || {}), mode: theme.mode };
    delete design.sections;
  }
  await tdb.q('UPDATE store_settings SET data=$1, theme=$2 WHERE tenant_id=$3', [JSON.stringify(data), JSON.stringify(design), tenantId]);
  if (replaceSample) {
    await clearSample(tenantId);
    await tdb.q('DELETE FROM banners WHERE tenant_id=$1 AND is_sample', [tenantId]);
    const lm = data.lang_mode || 'en';
    await loadSample(tenantId, key, t.single_product, lm);
    try { await renderSampleMedia(tenantId, key, lm, { replace: true }); } catch (e) { console.error('[theme switch images]', e.message); }
  }
  try { require('../middleware').bust(tenantId); } catch (e) { /* cache clears itself within 15 s */ }
  return true;
}

// Public demo stores (read-only dashboards). Created once at startup when config.demoStores is true.
const DEMOS = [
  { slug: 'demo', name: 'Glow Bazar', theme: 'beauty', plan: 'multi', phone: '01700000001' },
  { slug: 'demo-landing', name: 'Seoul Skin BD', theme: 'korean', plan: 'single', phone: '01700000002', landing: 'bold', video: true }
];
// The demo landing page's product gets a short video made from its photos
async function demoVideo(t) {
  try {
    const up = require('./uploads');
    const tdb = db.forTenant(t.id);
    const p = await tdb.one(`SELECT id, images, videos FROM products WHERE tenant_id=$1 ORDER BY featured DESC, id LIMIT 1`, [t.id]);
    if (!p || !(p.images || []).length) return;
    const v = await up.slideshowVideo(t, p.images);
    await tdb.q('UPDATE products SET videos=$1 WHERE tenant_id=$2 AND id=$3', [JSON.stringify([v]), t.id, p.id]);
    for (const old of p.videos || []) if (old.type === 'file') await up.deleteImage(t.id, old.url);
  } catch (e) { console.error('[demo video]', e.message); }
}
async function ensureDemos() {
  for (const d of DEMOS) {
    let t = (await db.q('SELECT * FROM tenants WHERE slug=$1', [d.slug])).rows[0];
    if (!t) {
      t = (await createStore({ storeName: d.name, slug: d.slug, ownerName: 'Demo Owner', email: 'demo@knackpark.com', phone: d.phone, password: 'demo1234', planCode: d.plan, themeKey: d.theme, status: 'active', langMode: 'both', landing: d.landing, photosNow: true })).tenant;
      if (d.video) await demoVideo(t);
      console.log('[demo] created demo store', d.slug);
    }
    if (!t.is_demo || new Date(t.expires_at) < new Date(Date.now() + 365 * 86400000)) await db.q(`UPDATE tenants SET is_demo=true, status='active', expires_at=now() + interval '50 years' WHERE id=$1`, [t.id]);
  }
}

module.exports = { resetStore, defaultSettings, switchTheme, demoVideo, DEMOS, ensureDemos, renderSampleMedia, createStore, slugAvailable, validSlug, loadSample, clearSample, RESERVED };
