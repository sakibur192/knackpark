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
  maintenance: '0',
  footer_branding: '1',
  lock_design: 'construction',
  lock_title: 'We are building something new',
  lock_message: 'Our online store is under construction. Please check back soon.',
  lock_show_contact: '1'
};

let cache = null, cacheAt = 0;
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
  courier: 'Courier booking (Steadfast / Pathao / RedX)',
  pixel: 'Meta Pixel + Conversion API, TikTok, GA4',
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
function features(tenant, plan) {
  return { ...(plan ? plan.features : {}), ...(tenant.feature_overrides || {}) };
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
  if (tenant.status === 'suspended') return false;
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

module.exports = { changeQuote, dayPrice, settings, setSettings, FEATURES, QUOTA_KEYS, PERIODS, planPeriods, LOCK_DESIGNS, seed, quotas, features, usage, storeOpen, ALL_ON };
