// Creates a new store: tenant row, owner account, settings, theme and sample catalog.
const bcrypt = require('bcryptjs');
const db = require('../db');
const { THEME_MAP, BN } = require('../themes');
const { slugify } = require('../util');
const platform = require('./platform');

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
      const r = await c.query(`INSERT INTO categories(tenant_id,name,name_bn,slug,sort) VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT (tenant_id, slug) DO UPDATE SET name=EXCLUDED.name, name_bn=EXCLUDED.name_bn RETURNING id`, [tenantId, main(name), BN[name] || null, slugify(name), i]);
      catIds.push(r.rows[0].id);
    }
    const list = singleProduct ? theme.sample.products.slice(0, 1) : theme.sample.products;
    for (let i = 0; i < list.length; i++) {
      const [name, price] = list[i];
      const bn = BN[name] || name;
      const sale = i % 2 === 0 ? Math.round(price * 0.85) : null;
      const descEn = `<p>Premium quality <b>${name}</b>, carefully checked before delivery. This is a sample product from your <b>${theme.name}</b> theme — replace the name, price, photos and this text from <b>Admin → Products</b>.</p><ul><li>100% quality checked</li><li>Cash on delivery all over Bangladesh</li><li>Easy return within 3 days if damaged or wrong</li></ul>`;
      const descBn = `<p>প্রিমিয়াম মানের <b>${bn}</b>, ডেলিভারির আগে ভালোভাবে যাচাই করা। এটি আপনার <b>${theme.name}</b> থিমের একটি নমুনা পণ্য — <b>অ্যাডমিন → প্রোডাক্টস</b> থেকে নাম, দাম, ছবি ও এই লেখা বদলে নিন।</p><ul><li>১০০% মান যাচাইকৃত</li><li>সারা বাংলাদেশে ক্যাশ অন ডেলিভারি</li><li>ভুল বা ক্ষতিগ্রস্ত হলে ৩ দিনের মধ্যে সহজ রিটার্ন</li></ul>`;
      const shortEn = `Premium ${name.toLowerCase()} — original product, fast delivery.`;
      const shortBn = `প্রিমিয়াম ${bn} — অরিজিনাল পণ্য, দ্রুত ডেলিভারি।`;
      await c.query(`INSERT INTO products(tenant_id,category_id,name,name_bn,slug,short_desc,short_desc_bn,description,description_bn,price,sale_price,cost_price,stock,featured,is_sample,flash_ends_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,$15) ON CONFLICT (tenant_id, slug) DO NOTHING`,
      [tenantId, catIds[i % catIds.length], main(name), bn, slugify(name),
        langMode === 'bn' ? shortBn : shortEn, shortBn, langMode === 'bn' ? descBn : descEn, descBn,
        price, sale, Math.round(price * 0.65), 25, i < 4, i === 0 ? new Date(Date.now() + 3 * 86400000) : null]);
    }
    const bnMain = langMode === 'bn';
    await c.query(`INSERT INTO banners(tenant_id,title,title_bn,subtitle,subtitle_bn,link,position,sort) VALUES
      ($1,'Free delivery','ফ্রি ডেলিভারি',$2,$3,'/shop','promo',1),
      ($1,'Cash on delivery','ক্যাশ অন ডেলিভারি',$4,$5,'/shop','promo',2)`,
    [tenantId, bnMain ? 'ঢাকার ভেতরে ৳২,০০০ এর বেশি অর্ডারে' : 'On orders above ৳2,000 inside Dhaka', 'ঢাকার ভেতরে ৳২,০০০ এর বেশি অর্ডারে',
      bnMain ? 'পণ্য হাতে পেয়ে টাকা দিন' : 'Pay when you receive your parcel', 'পণ্য হাতে পেয়ে টাকা দিন']);
    if (bnMain) await c.query(`UPDATE banners SET title=title_bn WHERE tenant_id=$1`, [tenantId]);
    const pages = [
      ['About us', 'আমাদের সম্পর্কে', 'about', '<p>Tell your customers your story here.</p>', '<p>এখানে আপনার ব্যবসার গল্প লিখুন।</p>'],
      ['Return policy', 'রিটার্ন নীতি', 'return-policy', '<p>Products can be returned within 3 days if damaged or wrong.</p>', '<p>ভুল বা ক্ষতিগ্রস্ত পণ্য ৩ দিনের মধ্যে ফেরত দেওয়া যাবে।</p>'],
      ['Privacy policy', 'গোপনীয়তা নীতি', 'privacy-policy', '<p>We only use your information to deliver your order.</p>', '<p>আপনার তথ্য শুধু অর্ডার ডেলিভারির জন্য ব্যবহার করা হয়।</p>'],
      ['Terms & conditions', 'শর্তাবলি', 'terms', '<p>By ordering you agree to our terms.</p>', '<p>অর্ডার করার মাধ্যমে আপনি আমাদের শর্তাবলিতে সম্মত হচ্ছেন।</p>']
    ];
    for (const [t, tb, sl, b, bb] of pages) {
      await c.query(`INSERT INTO pages(tenant_id,title,title_bn,slug,body,body_bn) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [tenantId, bnMain ? tb : t, tb, sl, bnMain ? bb : b, bb]);
    }
  });
}

async function createStore({ storeName, slug, ownerName, email, phone, password, passwordHash, planCode, themeKey, status, langMode }) {
  const LM = ['en', 'bn', 'both'].includes(langMode) ? langMode : 'en';
  const s = await platform.settings();
  const plan = (await db.q('SELECT * FROM plans WHERE code=$1', [planCode])).rows[0];
  if (!plan) throw new Error('Plan not found');
  const theme = THEME_MAP[themeKey] ? themeKey : 'saree';
  const trialDays = plan.trial_days != null ? Number(plan.trial_days) : Number(s.trial_days || 0);
  const expires = new Date(Date.now() + (trialDays > 0 ? trialDays : 0) * 86400000);
  const hash = passwordHash || await bcrypt.hash(password, 12);

  const t = (await db.q(`INSERT INTO tenants(slug,name,owner_name,owner_phone,owner_email,plan_id,theme_key,niche,status,expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9) RETURNING *`,
  [slug, storeName, ownerName, phone, email.toLowerCase(), plan.id, theme, status || (trialDays > 0 ? 'trial' : 'expired'), expires])).rows[0];

  const tdb = db.forTenant(t.id);
  const owner = (await tdb.q(`INSERT INTO tenant_users(tenant_id,name,email,phone,password_hash,role,permissions)
     VALUES ($1,$2,$3,$4,$5,'owner','["all"]') RETURNING id`, [t.id, ownerName, email.toLowerCase(), phone, hash])).rows[0];

  await tdb.q(`INSERT INTO store_settings(tenant_id,data,theme) VALUES ($1,$2,$3)`, [t.id, JSON.stringify({
    store_name: storeName, phone, email: email.toLowerCase(), whatsapp: phone, address: '',
    delivery_inside: 70, delivery_outside: 130, free_delivery_above: 0, inside_city: 'Dhaka',
    cod: true, bkash: false, bkash_number: '', nagad: false, nagad_number: '', advance_delivery: false,
    currency: '৳', lang_mode: LM, default_lang: LM === 'bn' ? 'bn' : 'en', meta_title: storeName, meta_description: '',
    announcement: LM === 'bn' ? 'সারা বাংলাদেশে ক্যাশ অন ডেলিভারি 🚚' : 'Cash on delivery all over Bangladesh 🚚', announcement_bn: 'সারা বাংলাদেশে ক্যাশ অন ডেলিভারি 🚚', inside_city_bn: 'ঢাকা', order_sms: false, otp_checkout: false,
    max_orders_per_phone_day: 3, block_high_risk: false, loyalty_rate: 0, referral_bonus: 0
  }), JSON.stringify({})]);

  await loadSample(t.id, theme, plan.single_product, LM);
  return { tenant: t, ownerId: owner.id };
}

async function clearSample(tenantId) {
  const tdb = db.forTenant(tenantId);
  await tdb.q('DELETE FROM products WHERE tenant_id=$1 AND is_sample=true', [tenantId]);
  await tdb.q(`DELETE FROM categories c WHERE tenant_id=$1 AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id=c.id)`, [tenantId]);
}

module.exports = { createStore, slugAvailable, validSlug, loadSample, clearSample, RESERVED };
