// Platform-wide settings, plans, quotas and feature flags.
const db = require('../db');

const DEFAULT_SETTINGS = {
  trial_days: '7',
  grace_days: '3',
  delete_after_days: '60',
  bkash_number: '',
  nagad_number: '',
  rocket_number: '',
  support_phone: '',
  support_whatsapp: '',
  support_email: '',
  signup_open: '1',
  require_otp: '1',
  customer_otp: '0', // store customers: SMS OTP at login/checkout. Off unless the super admin turns it on
  maintenance: '0',
  footer_branding: '1',
  lock_design: 'construction',
  lock_title: 'We are building something new',
  lock_message: 'Our online store is under construction. Please check back soon.',
  lock_show_contact: '1',
  // v1.6 branding & landing page
  brand_name: '',
  brand_logo: '',
  brand_favicon: '',
  brand_color: '#7c3aed',
  brand_color2: '#f97316',
  seo_title: '',
  seo_description: 'Create your own e-commerce website in Bangladesh in 5 minutes. 98 themes for shops and service businesses, online booking, courier, bKash/Nagad, Meta Pixel, fake-order protection.',
  og_image: '',
  social_facebook: '',
  social_youtube: '',
  social_instagram: '',
  social_tiktok: '',
  footer_about: 'Complete e-commerce for Bangladeshi businesses.',
  company_address: '',
  topbar_text: '',
  topbar_link: '',
  landing_json: '',
  terms_text: '',
  privacy_text: '',
  refund_text: '',
  // v1.6 billing
  allow_trial: '1',
  allow_pay_now: '1',
  pay_note_en: 'We usually verify payments within 1-3 hours (9am-11pm).',
  pay_note_bn: 'আমরা সাধারণত ১-৩ ঘণ্টার মধ্যে পেমেন্ট যাচাই করি (সকাল ৯টা - রাত ১১টা)।',
  invoice_prefix: 'KP',
  invoice_footer: 'Thank you for choosing us.',
  reminder_days: '5,3,1',
  reminder_sms: '1',
  sms_on_approve: '1',
  auto_unlock_on_payment: '1',
  network_check: '1',
  // floating chat buttons on knackpark.com
  chat_on: '1',
  chat_whatsapp: '',
  chat_message: 'Hello, I want to open an online store on KnackPark.',
  chat_label: 'Need help? Chat with us',
  chat_position: 'right',
  chat_call: '0',
  chat_messenger: '',
  chat_pages: 'all'
};

// ---------- landing page (editable by super admin) ----------
const LANDING_DEFAULT = {
  hero: {
    badge: 'Built for Bangladeshi online sellers · English + বাংলা',
    title: 'Your complete online store,', title2: 'live in 5 minutes.',
    title_bn: 'আপনার সম্পূর্ণ অনলাইন দোকান,', title2_bn: '৫ মিনিটে চালু।',
    subtitle: 'Pick one of {themes} ready designs, add your products, and start taking orders with cash on delivery, bKash, Nagad, courier booking and Meta Pixel — all from your phone.',
    cta: 'Create my store', cta2: 'See a live demo', image: ''
  },
  stats: [{ v: '98', l: 'Ready themes' }, { v: '14', l: 'Couriers' }, { v: '5 min', l: 'To go live' }, { v: '24/7', l: 'Store open' }],
  steps: [
    { t: 'Sign up', d: 'Store name, phone, password. Your store gets its own address instantly.' },
    { t: 'Pick a theme', d: 'Fashion, beauty, gadgets, food, home, jewellery and more. Change colors and logo anytime.' },
    { t: 'Add products', d: 'Photos are resized and color-corrected automatically.' },
    { t: 'Get orders', d: 'Confirm, book courier in one click, track profit.' }
  ],
  features: [
    { i: 'shield', t: 'Fake-order protection', d: 'Return history check across stores, OTP, order limits, block by phone, IP or device.' },
    { i: 'truck', t: 'All Bangladeshi couriers', d: 'Steadfast, Pathao, RedX, CarryBee, Paperfly, eCourier and more, with area dropdowns like their own panels.' },
    { i: 'trending-up', t: 'Meta Pixel + Conversion API', d: 'Accurate tracking for your Facebook ads, plus TikTok Pixel and Google Analytics.' },
    { i: 'shopping-cart', t: 'Abandoned cart recovery', d: 'See who left without buying and call or WhatsApp them in one tap.' },
    { i: 'wallet', t: 'Profit, expenses & reports', d: 'Hourly, daily, weekly, monthly or any date range. Expenses and purchases included.' },
    { i: 'palette', t: '{themes} themes', d: 'Your own colors, fonts, logo, banners and sections. Switch theme without losing data.' },
    { i: 'globe', t: 'Your own domain', d: 'Connect yourshop.com with two DNS records. SSL is automatic.' },
    { i: 'tag', t: 'Discounts & coupons', d: 'Percent, fixed, cashback, flash sale timers, site-wide sale in one click.' },
    { i: 'users', t: 'Staff accounts', d: 'Give your team access with their own permissions. Every action is logged.' }
  ],
  testimonials: [],
  faq: [
    { q: 'Do I need any technical knowledge?', a: 'No. If you can use Facebook, you can run your store. Everything works from your phone.' },
    { q: 'How do I pay for my plan?', a: 'Send the amount by bKash, Nagad, Rocket or bank, then enter the transaction ID in your dashboard. We activate it within a few hours.' },
    { q: 'Can I use my own domain?', a: 'Yes. Add your domain in the dashboard and set two DNS records. SSL is free and automatic.' },
    { q: 'What happens to my data if I stop paying?', a: 'Your store is paused, not deleted. Renew any time within the grace period and everything comes back.' }
  ],
  cta: { title: 'Try it before you sign up', text: 'Two real demo stores with their dashboards. Look at everything; changes are switched off.', button: 'Open the demos' },
  sections: { stats: true, steps: true, features: true, demo: true, themes: true, testimonials: true, pricing: true, faq: true }
};
function landing(ps) {
  let saved = {};
  try { saved = ps && ps.landing_json ? JSON.parse(ps.landing_json) : {}; } catch (_) { saved = {}; }
  const L = JSON.parse(JSON.stringify(LANDING_DEFAULT));
  for (const k of Object.keys(saved)) {
    if (Array.isArray(L[k])) { if (Array.isArray(saved[k])) L[k] = saved[k]; }
    else if (L[k] && typeof L[k] === 'object') L[k] = { ...L[k], ...(saved[k] || {}) };
  }
  return L;
}

// ---------- payment methods tenants use to pay the platform ----------
const PAY_ACTIONS = { send_money: 'Send Money', cash_out: 'Cash Out', payment: 'Payment (merchant)', bank_transfer: 'Bank transfer', other: 'Other' };
const STEPS = {
  bkash: ['Open the bKash app or dial *247#', 'Choose "{action}"', 'Enter our number: {number}', 'Enter the amount: {amount}', 'Write reference: {reference}', 'Enter your bKash PIN to confirm', 'Copy the Transaction ID (TrxID) from the SMS and paste it below'],
  bkash_bn: ['বিকাশ অ্যাপ খুলুন অথবা *247# ডায়াল করুন', '"{action}" নির্বাচন করুন', 'আমাদের নম্বর দিন: {number}', 'টাকার পরিমাণ দিন: {amount}', 'রেফারেন্স লিখুন: {reference}', 'বিকাশ পিন দিয়ে নিশ্চিত করুন', 'এসএমএস থেকে ট্রানজেকশন আইডি (TrxID) কপি করে নিচে দিন'],
  nagad: ['Open the Nagad app or dial *167#', 'Choose "{action}"', 'Enter our number: {number}', 'Enter the amount: {amount}', 'Write reference: {reference}', 'Enter your Nagad PIN to confirm', 'Copy the Transaction ID (TxnID) and paste it below'],
  nagad_bn: ['নগদ অ্যাপ খুলুন অথবা *167# ডায়াল করুন', '"{action}" নির্বাচন করুন', 'আমাদের নম্বর দিন: {number}', 'টাকার পরিমাণ দিন: {amount}', 'রেফারেন্স লিখুন: {reference}', 'নগদ পিন দিয়ে নিশ্চিত করুন', 'ট্রানজেকশন আইডি কপি করে নিচে দিন'],
  rocket: ['Open the Rocket app or dial *322#', 'Choose "{action}"', 'Enter our number: {number}', 'Enter the amount: {amount}', 'Enter your Rocket PIN to confirm', 'Copy the TxnID and paste it below'],
  rocket_bn: ['রকেট অ্যাপ খুলুন অথবা *322# ডায়াল করুন', '"{action}" নির্বাচন করুন', 'আমাদের নম্বর দিন: {number}', 'টাকার পরিমাণ দিন: {amount}', 'রকেট পিন দিয়ে নিশ্চিত করুন', 'ট্রানজেকশন আইডি কপি করে নিচে দিন'],
  upay: ['Open the Upay app or dial *268#', 'Choose "{action}"', 'Enter our number: {number}', 'Enter the amount: {amount}', 'Enter your Upay PIN to confirm', 'Copy the Transaction ID and paste it below'],
  upay_bn: ['উপায় অ্যাপ খুলুন অথবা *268# ডায়াল করুন', '"{action}" নির্বাচন করুন', 'আমাদের নম্বর দিন: {number}', 'টাকার পরিমাণ দিন: {amount}', 'উপায় পিন দিয়ে নিশ্চিত করুন', 'ট্রানজেকশন আইডি কপি করে নিচে দিন'],
  bank: ['Transfer {amount} to the bank account shown (bank app, NPSB, BEFTN or deposit at the branch)', 'Write {reference} as the reference', 'Enter the bank transaction / deposit slip number below', 'Upload a photo of the slip or the transfer screenshot'],
  bank_bn: ['দেখানো ব্যাংক অ্যাকাউন্টে {amount} পাঠান (ব্যাংক অ্যাপ, NPSB, BEFTN বা শাখায় জমা)', 'রেফারেন্স হিসেবে {reference} লিখুন', 'নিচে ট্রানজেকশন / জমা স্লিপ নম্বর দিন', 'স্লিপের ছবি বা ট্রান্সফারের স্ক্রিনশট আপলোড করুন']
};
async function seedPayMethods() {
  const n = (await db.q('SELECT count(*)::int c FROM platform_pay_methods')).rows[0].c;
  if (n) return;
  const s = await settings();
  const rows = [
    ['bkash', 'bKash', 'mobile', 'send_money', 'Personal', s.bkash_number || '', '#e2136e', 1],
    ['nagad', 'Nagad', 'mobile', 'send_money', 'Personal', s.nagad_number || '', '#f6921e', 2],
    ['rocket', 'Rocket', 'mobile', 'send_money', 'Personal', s.rocket_number || '', '#8c3494', 3],
    ['upay', 'Upay', 'mobile', 'send_money', 'Personal', '', '#00599c', 4],
    ['bank', 'Bank transfer', 'bank', 'bank_transfer', null, '', '#0f766e', 5]
  ];
  for (const [code, name, kind, action, type, num, color, sort] of rows) {
    await db.q(`INSERT INTO platform_pay_methods(code,name,kind,action,account_type,number,color,steps_en,steps_bn,enabled,require_screenshot,sort)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [code, name, kind, action, type, num, color, STEPS[code].join('\n'), STEPS[code + '_bn'].join('\n'), !!num || code === 'bkash', code === 'bank', sort]);
  }
}
async function payMethods(all = false) {
  return (await db.q(`SELECT * FROM platform_pay_methods ${all ? '' : 'WHERE enabled'} ORDER BY sort, id`)).rows;
}
function fillSteps(text, vars) {
  return String(text || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
    .map((x) => x.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m)));
}

// ---------- platform coupons (discounts on plan payments) ----------
async function checkCoupon(code, { tenantId, plan, period, amount }) {
  code = String(code || '').trim().toUpperCase();
  if (!code) return { discount: 0, bonusDays: 0 };
  const c = (await db.q('SELECT * FROM platform_coupons WHERE upper(code)=$1 AND active', [code])).rows[0];
  const no = (error) => ({ error, discount: 0, bonusDays: 0 });
  if (!c) return no('This coupon code is not valid.');
  const now = Date.now();
  if (c.starts_at && new Date(c.starts_at).getTime() > now) return no('This coupon is not active yet.');
  if (c.expires_at && new Date(c.expires_at).getTime() < now) return no('This coupon has expired.');
  if (c.max_uses && c.used >= c.max_uses) return no('This coupon has been fully used.');
  if (c.plan_ids && c.plan_ids.length && plan && !c.plan_ids.includes(plan.id)) return no('This coupon is not for this plan.');
  if (c.periods && c.periods.length && period && !c.periods.includes(period)) return no('This coupon is not for this billing period.');
  if (tenantId) {
    const used = (await db.q(`SELECT count(*)::int n FROM platform_payments WHERE tenant_id=$1 AND upper(coupon_code)=$2 AND status<>'rejected'`, [tenantId, code])).rows[0].n;
    if (used >= Math.max(1, c.per_tenant)) return no('You have already used this coupon.');
    if (c.first_payment_only) {
      const paid = (await db.q(`SELECT count(*)::int n FROM platform_payments WHERE tenant_id=$1 AND status='approved'`, [tenantId])).rows[0].n;
      if (paid) return no('This coupon is only for the first payment.');
    }
  }
  let discount = 0, bonusDays = 0;
  if (c.type === 'percent') discount = Math.round(Number(amount) * Math.min(100, Number(c.value)) / 100);
  else if (c.type === 'fixed') discount = Math.min(Number(amount), Number(c.value));
  else if (c.type === 'days') bonusDays = Math.max(0, Math.round(Number(c.value)));
  return { coupon: c, discount, bonusDays };
}
// What the tenant has to send: plan price x qty, minus coupon, plus the method's cash-out fee
async function quote({ tenantId, plan, period, qty, couponCode, method }) {
  const per = planPeriods(plan).find((x) => x.key === period);
  if (!per) return { error: 'Choose a billing period.' };
  const base = per.price * qty;
  const cv = await checkCoupon(couponCode, { tenantId, plan, period, amount: base });
  const after = Math.max(0, base - (cv.discount || 0));
  const fee = method && Number(method.fee_percent) > 0 ? Math.ceil(after * Number(method.fee_percent) / 100) : 0;
  return { per, base, discount: cv.discount || 0, bonusDays: cv.bonusDays || 0, couponError: cv.error || null, coupon: cv.coupon || null, fee, total: after + fee, days: per.days * qty };
}

let cache = null, cacheAt = 0;
// May this store's customers get SMS OTP codes (account login, checkout)? Super admin decides.
async function customerOtp(tenant) {
  const v = tenant && tenant.customer_otp;
  if (v === 'on') return true;
  if (v === 'off') return false;
  return (await settings()).customer_otp === '1';
}
async function settings() {
  if (cache && Date.now() - cacheAt < 30000) return cache;
  const r = await db.q('SELECT key, value FROM platform_settings');
  const s = { ...DEFAULT_SETTINGS };
  r.rows.forEach((x) => { s[x.key] = x.value; });
  cache = s; cacheAt = Date.now();
  return s;
}
async function setSettings(obj) {
  for (const [k, v] of Object.entries(obj)) {
    await db.q(`INSERT INTO platform_settings(key, value) VALUES ($1,$2)
                ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, String(v ?? '')]);
  }
  cache = null;
}

// Every feature a plan can switch on or off.
const FEATURES = {
  courier: 'Courier booking (Steadfast, Pathao, RedX, CarryBee, Paperfly, eCourier + manual couriers)',
  pixel: 'Meta Pixel + Conversion API, TikTok, GA4 (included in every plan)',
  coupons: 'Coupons & cashback',
  reviews: 'Product reviews',
  abandoned_cart: 'Abandoned cart recovery',
  fake_order: 'Fake-order protection & blacklist',
  custom_domain: 'Custom domain',
  staff: 'Staff accounts',
  reports: 'Profit & loss reports',
  flash_sale: 'Flash sale timer',
  loyalty: 'Loyalty points & referral',
  sms: 'Order SMS',
  csv_import: 'CSV product import',
  expenses: 'Expenses, suppliers & purchases',
  network_check: 'Courier success check across all stores',
  remove_branding: 'Remove "Powered by KnackPark"'
};
const ALL_ON = Object.fromEntries(Object.keys(FEATURES).map((k) => [k, true]));

const QUOTA_KEYS = {
  max_products: 'Products',
  storage_mb: 'Storage (MB)',
  max_orders_month: 'Orders per month',
  max_staff: 'Staff accounts',
  sms_credits: 'SMS credits',
  max_domains: 'Custom domains',
  max_images_per_product: 'Images per product',
  max_videos_per_product: 'Videos per product',
  max_videos_total: 'Videos in the whole store',
  video_max_mb: 'Max size of one video (MB)'
};

// Billing periods the super admin can price separately for each plan.
const PERIODS = {
  monthly: { label: 'Monthly', days: 30, col: 'price' },
  quarterly: { label: '3 months', days: 90, col: 'price_quarterly' },
  yearly: { label: 'Yearly', days: 365, col: 'price_yearly' }
};
function planPeriods(plan) {
  const out = [];
  if (plan.monthly_enabled !== false && Number(plan.price) > 0) out.push({ key: 'monthly', ...PERIODS.monthly, price: Number(plan.price) });
  if (plan.price_quarterly != null && Number(plan.price_quarterly) > 0) out.push({ key: 'quarterly', ...PERIODS.quarterly, price: Number(plan.price_quarterly) });
  if (plan.price_yearly != null && Number(plan.price_yearly) > 0) out.push({ key: 'yearly', ...PERIODS.yearly, price: Number(plan.price_yearly) });
  return out;
}

// Lock page shown on the storefront when a store is expired or suspended.
const LOCK_DESIGNS = { construction: 'Under construction', maintenance: 'Maintenance / back soon', minimal: 'Minimal coming soon' };

async function seed(config, bcrypt) {
  const plans = await db.q('SELECT count(*)::int c FROM plans');
  if (!plans.rows[0].c) {
    const base = { ...ALL_ON, remove_branding: false };
    await db.q(`INSERT INTO plans(code,name,price,period_days,max_products,storage_mb,max_orders_month,max_staff,sms_credits,max_domains,single_product,features,sort)
      VALUES ('single','Single Product',499,30,1,500,2000,1,50,1,true,$1,1),
             ('multi','Multi Product',999,30,1000,2048,5000,3,100,1,false,$1,2)`, [JSON.stringify(base)]);
    await db.q(`UPDATE plans SET price_quarterly = round(price * 3 * 0.9), price_yearly = round(price * 12 * 0.8)`);
    await db.q(`UPDATE plans SET max_images_per_product=5, max_videos_per_product=1, max_videos_total=1, video_max_mb=20 WHERE code='single'`);
    await db.q(`UPDATE plans SET max_images_per_product=8, max_videos_per_product=1, max_videos_total=30, video_max_mb=30 WHERE code='multi'`);
  }
  const { THEMES, ALIASES } = require('../themes');
  for (const t of THEMES) {
    await db.q(`INSERT INTO themes(key,name,category,sort) VALUES ($1,$2,$3,$4) ON CONFLICT (key) DO UPDATE SET name=EXCLUDED.name, category=EXCLUDED.category, sort=EXCLUDED.sort`,
      [t.key, t.name, t.category, t.sort]);
  }
  // stores created with a theme name from an older version move to the matching current theme
  for (const [old, cur] of Object.entries(ALIASES)) await db.q('UPDATE tenants SET theme_key=$1 WHERE theme_key=$2', [cur, old]);
  try { await db.q('DELETE FROM themes WHERE NOT (key = ANY($1))', [THEMES.map((t) => t.key)]); } catch (_) { /* still referenced somewhere: harmless */ }
  // Service & booking websites have their own plan: ৳499/month, a full service website (not a landing page).
  // Super admin can change the price and limits later in Plans.
  if (!(await db.q(`SELECT 1 FROM plans WHERE code='service' OR for_kind='service'`)).rows.length) {
    const mp = (await db.q(`SELECT features FROM plans WHERE NOT single_product ORDER BY sort, id LIMIT 1`)).rows[0];
    await db.q(`INSERT INTO plans(code,name,price,period_days,max_products,storage_mb,max_orders_month,max_staff,sms_credits,max_domains,single_product,features,sort,for_kind,is_public,
        price_quarterly,price_yearly,monthly_enabled,max_images_per_product,max_videos_per_product,max_videos_total,video_max_mb)
      VALUES ('service','Service & Booking',499,30,50,1024,2000,2,50,1,false,$1,0,'service',true,1347,4790,true,8,1,10,30)`,
    [JSON.stringify((mp && mp.features) || { ...ALL_ON, remove_branding: false })]);
  }
  // Repair: a plan that allows many products can't be a one-product landing page.
  // (The Multi Product plan was once saved with "landing page" ticked, so its stores opened as landing pages.)
  const bad = (await db.q(`UPDATE plans SET single_product=false
      WHERE single_product AND (max_products > 1 OR code='multi' OR name ILIKE '%multi%') RETURNING code`)).rows;
  if (bad.length) console.log('[plans] fixed landing-page flag on multi-product plan(s):', bad.map((x) => x.code).join(', '));
  await seedPayMethods();
  await db.q(`UPDATE plans SET features = features || '{"expenses":true,"network_check":true}'::jsonb WHERE NOT (features ? 'expenses')`);
  const sa = await db.q('SELECT count(*)::int c FROM super_admins');
  if (!sa.rows[0].c) {
    await db.q('INSERT INTO super_admins(name,email,password_hash,role) VALUES ($1,$2,$3,$4)',
      [config.superAdmin.name, config.superAdmin.email.toLowerCase(), await bcrypt.hash(config.superAdmin.password, 12), 'owner']);
    console.log('[seed] super admin created:', config.superAdmin.email);
  }
}

// Effective quotas = plan quotas, overridden per tenant by super admin.
function quotas(tenant, plan) {
  const o = tenant.quota_overrides || {};
  const out = {};
  for (const k of Object.keys(QUOTA_KEYS)) out[k] = o[k] != null && o[k] !== '' ? Number(o[k]) : Number(plan ? plan[k] : 0);
  return out;
}
// Pixel / tracking, SEO and the store's own analytics are part of every plan
const ALWAYS = { pixel: true };
function features(tenant, plan) {
  return { ...(plan ? plan.features : {}), ...(tenant.feature_overrides || {}), ...ALWAYS };
}

async function usage(t) {
  const tdb = db.forTenant(t.id);
  const [p, s, o, st] = await Promise.all([
    tdb.one('SELECT count(*)::int c FROM products WHERE tenant_id=$1', [t.id]),
    tdb.one('SELECT COALESCE(sum(bytes),0)::bigint b FROM media_files WHERE tenant_id=$1', [t.id]),
    tdb.one(`SELECT count(*)::int c FROM orders WHERE tenant_id=$1 AND created_at >= date_trunc('month', now())`, [t.id]),
    tdb.one(`SELECT count(*)::int c FROM tenant_users WHERE tenant_id=$1 AND role <> 'owner'`, [t.id])
  ]);
  const v = await tdb.one(`SELECT COALESCE(sum(jsonb_array_length(videos)),0)::int videos,
      COALESCE(max(jsonb_array_length(images)),0)::int maximg, COALESCE(max(jsonb_array_length(videos)),0)::int maxvid,
      COALESCE((SELECT round(max(bytes)/1048576.0,1) FROM media_files m WHERE m.tenant_id=$1 AND (m.path LIKE '%.mp4' OR m.path LIKE '%.webm')),0)::float biggest
    FROM products WHERE tenant_id=$1`, [t.id]);
  const d = await db.q(`SELECT count(*)::int c FROM tenant_domains WHERE tenant_id=$1 AND domain NOT LIKE 'www.%'`, [t.id]);
  return {
    max_products: p.c,
    storage_mb: Math.round((Number(s.b) / 1048576) * 10) / 10,
    max_orders_month: o.c,
    max_staff: st.c,
    sms_credits: t.sms_used || 0,
    max_domains: d.rows[0].c,
    max_images_per_product: v.maximg,
    max_videos_per_product: v.maxvid,
    max_videos_total: v.videos,
    video_max_mb: v.biggest
  };
}

// Is the storefront allowed to serve? (trial/active and not past grace)
async function storeOpen(tenant) {
  if (tenant.status === 'suspended' || tenant.status === 'unpaid') return false;
  if (!tenant.expires_at) return true;
  const s = await settings();
  const graceMs = Number(s.grace_days || 0) * 86400000;
  return new Date(tenant.expires_at).getTime() + graceMs > Date.now();
}

// What a renewal / plan change gives. Changing plan converts the unused paid days of the current plan
// into days of the new plan by value (upgrade = fewer days, downgrade = more days). Trial days are free,
// so paying during a trial starts the paid time today.
const dayPrice = (plan) => Math.max(0, Number((plan && plan.price) || 0)) / 30;
function changeQuote(tenant, cur, next, periodDays, qty = 1, now = Date.now()) {
  const exp = new Date(tenant.expires_at || now).getTime();
  const remain = Math.max(0, (exp - now) / 86400000);
  const paidActive = tenant.status === 'active' && remain > 0;
  let start = now, credit = 0, creditDays = 0, kind = 'new';
  if (paidActive && cur && next && cur.id === next.id) { start = exp; kind = 'renew'; }
  else if (paidActive && cur && next) {
    credit = remain * dayPrice(cur);
    creditDays = dayPrice(next) > 0 ? credit / dayPrice(next) : remain;
    start = now + creditDays * 86400000;
    kind = dayPrice(next) >= dayPrice(cur) ? 'upgrade' : 'downgrade';
  }
  const days = periodDays * qty;
  return { kind, remainDays: Math.floor(remain), credit: Math.round(credit), creditDays: Math.floor(creditDays), days, expires: new Date(start + days * 86400000) };
}

module.exports = { customerOtp, LANDING_DEFAULT, landing, PAY_ACTIONS, STEPS, seedPayMethods, payMethods, fillSteps, checkCoupon, quote, changeQuote, dayPrice, settings, setSettings, FEATURES, QUOTA_KEYS, PERIODS, planPeriods, LOCK_DESIGNS, seed, quotas, features, usage, storeOpen, ALL_ON };
