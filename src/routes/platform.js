// knackpark.com — marketing site, theme gallery, signup, login, password reset.
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const config = require('../../config');
const db = require('../db');
const platform = require('../services/platform');
const provision = require('../services/provision');
const { sendSms } = require('../services/integrations');
const { THEMES, THEME_MAP, CATEGORIES } = require('../themes');
const { token, normPhone, validPhone, validEmail, slugify, audit, tooManyFailures, logAttempt } = require('../util');

const r = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60000, max: 30, standardHeaders: true, legacyHeaders: false });

function storeBase(req, slug) {
  const onMainDomain = req.hostname === config.platformDomain || req.hostname === 'www.' + config.platformDomain;
  // Use subdomains only on the real domain; on any other link (Coolify test link, IP, localhost) use /s/<store>
  if (!config.useSubdomains || !onMainDomain) return `${req.protocol}://${req.get('host')}/s/${slug}`;
  return `https://${slug}.${config.platformDomain}`;
}
async function ssoUrl(req, tenant, userId, impersonatedBy = null, next = '') {
  const t = token(32);
  await db.q('INSERT INTO login_tokens(token,user_id,tenant_id,impersonated_by,expires_at) VALUES ($1,$2,$3,$4, now() + interval \'2 minutes\')',
    [t, userId, tenant.id, impersonatedBy]);
  return `${storeBase(req, tenant.slug)}/admin/sso?token=${t}${next ? '&next=' + encodeURIComponent(next) : ''}`;
}
r.storeBase = storeBase;
r.ssoUrl = ssoUrl;

async function common(req, res, next) {
  res.locals.ps = await platform.settings();
  res.locals.plans = (await db.q('SELECT * FROM plans WHERE is_public=true ORDER BY sort, price')).rows;
  res.locals.periodsOf = platform.planPeriods;
  next();
}
r.use(common);
const marketing = require('../services/marketing');
r.use(marketing.middleware);
const SEO_PATH = { '/': 'home', '/pricing': 'pricing', '/themes': 'themes', '/demo': 'demo', '/signup': 'signup', '/login': 'login' };
r.use(async (req, res, next) => {
  try {
    res.locals.mk = await marketing.viewConfig(req, res);
    res.locals.mk.events = [];
    const ps = res.locals.ps; const k = SEO_PATH[req.path];
    res.locals.seo = { key: k || null, title: k ? ps['mk_seo_' + k + '_title'] || '' : '', desc: k ? ps['mk_seo_' + k + '_desc'] || '' : '', canonical: `https://${config.platformDomain}${req.path === '/' ? '/' : req.path}`, noindex: /^\/(signup\/verify|forgot|login\/choose)/.test(req.path) };
    if (/^\/(pricing|themes|demo)/.test(req.path)) res.locals.mk.events.push({ name: 'ViewContent', id: res.locals.mkEventId, page: true });
    next();
  } catch (e) { next(e); }
});
// robots.txt + sitemap.xml for the platform website
r.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /superadmin\nDisallow: /signup/verify\nDisallow: /forgot\nDisallow: /api/\nSitemap: https://${config.platformDomain}/sitemap.xml\n`));
r.get('/sitemap.xml', (req, res) => {
  const base = `https://${config.platformDomain}`;
  const urls = ['/', '/pricing', '/themes', '/demo', '/signup', '/terms', '/privacy', '/refund'].map((u, i) => `<url><loc>${base}${u}</loc><changefreq>${i < 4 ? 'weekly' : 'monthly'}</changefreq><priority>${i === 0 ? '1.0' : i < 4 ? '0.8' : '0.4'}</priority></url>`);
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`);
});

r.use((req, res, next) => { res.locals.designs = require('../middleware').LANDING_DESIGNS; next(); });
r.get('/', async (req, res, next) => {
  try {
    const on = new Set((await db.q('SELECT key FROM themes WHERE enabled=true')).rows.map((x) => x.key));
    const all = THEMES.filter((t) => on.has(t.key));
    const ps = res.locals.ps;
    res.render('platform/home', { title: ps.seo_title || `${ps.brand_name || config.platformName} — Your complete online store in 5 minutes`, allThemes: all, featured: all.slice(0, 8), categories: CATEGORIES, themeCount: all.length || THEMES.length, L: platform.landing(ps) });
  } catch (e) { next(e); }
});
r.get('/demo', async (req, res, next) => {
  try {
    // pictures straight from the demo stores, so they always show the current demo photos
    const pic = async (slug, sql) => { const t = (await db.q('SELECT id FROM tenants WHERE slug=$1 AND is_demo', [slug])).rows[0]; return t ? ((await db.forTenant(t.id).one(sql, [t.id])) || {}).u : null; };
    const storePic = await pic('demo', `SELECT image AS u FROM banners WHERE tenant_id=$1 AND position='hero' AND image IS NOT NULL ORDER BY sort, id LIMIT 1`);
    const landingPic = await pic('demo-landing', `SELECT images->>0 AS u FROM products WHERE tenant_id=$1 AND status='active' ORDER BY featured DESC, id LIMIT 1`);
    res.render('platform/demo', { title: 'Live demo stores', designs: require('../middleware').LANDING_DESIGNS, storePic, landingPic });
  } catch (e) { next(e); }
});
r.get('/pricing', (req, res) => res.render('platform/pricing', { title: 'Pricing' }));

r.get('/themes', async (req, res) => {
  const enabled = new Set((await db.q('SELECT key FROM themes WHERE enabled=true')).rows.map((x) => x.key));
  const cat = req.query.c || '';
  const catKind = (CATEGORIES.find((c) => c.key === cat) || {}).kind;
  const kind = ['shop', 'service'].includes(req.query.k) ? req.query.k : (catKind || 'shop');
  const all = THEMES.filter((t) => enabled.has(t.key));
  const list = all.filter((t) => (t.kind || 'shop') === kind && (!cat || t.category === cat));
  res.render('platform/themes', { title: 'Website themes', list, categories: CATEGORIES, cat, kind, nShop: all.filter((t) => t.kind !== 'service').length, nSvc: all.filter((t) => t.kind === 'service').length });
});

// Live preview of any theme with its sample catalog (no database writes)
r.get('/preview/:key', async (req, res) => {
  const t = THEME_MAP[req.params.key];
  if (!t) return res.redirect('/themes');
  const preview = require('./store').previewContext(t);
  res.render('store/home', { ...preview, base: '/preview/' + t.key, title: t.name + ' — preview', isPreview: true });
});

// Preview: the services / products list and a single item page (booking form shown, nothing is saved)
r.get('/preview/:key/shop', (req, res) => {
  const t = THEME_MAP[req.params.key];
  if (!t) return res.redirect('/themes');
  const pv = require('./store').previewContext(t);
  res.render('store/shop', { ...pv, base: '/preview/' + t.key, title: t.kind === 'service' ? 'All services' : 'All products', isPreview: true, slides: [], category: null, q: '', sort: 'new', page: 1, pageCount: 1, total: pv.products.length, query: {} });
});
r.get('/preview/:key/product/:slug', (req, res) => {
  const t = THEME_MAP[req.params.key];
  if (!t) return res.redirect('/themes');
  const pv = require('./store').previewContext(t);
  const p = pv.products.find((x) => x.slug === req.params.slug);
  if (!p) return res.redirect('/preview/' + t.key);
  const ii = pv.products.indexOf(p);
  const it = t.kind === 'service' ? t.sample.items[ii] : null;
  const desc = it ? `<p><b>${it[0]}</b> by <b>${t.name}</b>. Choose a date, send your booking in a minute and we will call you to confirm every detail.</p>` : `<p>Sample product of the <b>${t.name}</b> theme.</p>`;
  const P = { ...p, description: desc, short_desc: it ? (it[8] || []).slice(0, 2).join(' · ') : '', images: p.images, videos: [] };
  const cat = pv.categories.find((c) => c.id === p.category_id) || null;
  const related = pv.products.filter((x) => x.id !== p.id && x.category_id === p.category_id).slice(0, 3);
  const common = { ...pv, base: '/preview/' + t.key, title: p.name, isPreview: true, p: P, reviews: [], avg: 0, related, cat, eventId: 'pv', pageUrl: 'https://' + config.platformDomain + req.originalUrl };
  if (t.kind === 'service') {
    const bs = require('../services/booking');
    const cfg = pv.biz.cfg;
    return res.render('store/service', { ...common, form: {}, error: null, cfg, mode: bs.itemMode(P, cfg), pays: [{ k: 'bkash', n: 'bKash', bn: 'বিকাশ', no: '01XXXXXXXXX' }], qt: bs.quote(P, cfg, {}), today: require('../util').dhakaToday() });
  }
  res.render('store/product', { ...common, variants: [], slides: [] });
});
// Preview booking form: free times are shown from the theme's opening hours (nothing booked)
// preview of the portfolio, blog and contact pages with the theme's sample content
r.get('/preview/:key/:page(portfolio|blog|contact)/:slug?', (req, res) => {
  const t = THEME_MAP[req.params.key];
  if (!t) return res.redirect('/themes');
  const pv = require('./store').previewContext(t);
  const base = '/preview/' + t.key, pg = req.params.page, slug = req.params.slug;
  const common = { ...pv, base, isPreview: true, more: [], pageUrl: 'https://' + config.platformDomain + req.originalUrl };
  if (pg === 'portfolio') {
    if (!slug) return res.render('store/portfolio', { ...common, title: 'Portfolio', albums: pv.bd.albums });
    const a = pv.bd.albums.find((x) => x.slug === slug); if (!a) return res.redirect(base + '/portfolio');
    return res.render('store/album', { ...common, title: a.title, a: { ...a, videos: [] }, more: pv.bd.albums.filter((x) => x !== a).slice(0, 3) });
  }
  if (pg === 'blog') {
    if (!slug) return res.render('store/blog', { ...common, title: 'Blog', posts: pv.bd.posts });
    const p = pv.bd.posts.find((x) => x.slug === slug); if (!p) return res.redirect(base + '/blog');
    return res.render('store/post', { ...common, title: p.title, post: p, more: pv.bd.posts.filter((x) => x !== p).slice(0, 3) });
  }
  const cb = pv.pageBlocks.find((b) => b.type === 'contact') || { id: 'bcontactpv', type: 'contact', on: true, d: { form: true, map: true } };
  res.render('store/contactpage', { ...common, title: 'Contact', b: cb, d: { ...cb.d, form: true }, bd: {} });
});
r.get('/preview/:key/api/availability', (req, res) => {
  const t = THEME_MAP[req.params.key];
  if (!t) return res.json({ ok: false });
  const bs = require('../services/booking');
  const cfg = bs.biz({}, { kind: t.kind, mode: t.mode, booking: t.booking }).cfg;
  const date = String(req.query.date || '');
  const d = bs.dateOpen(cfg, date);
  if (!d.ok) return res.json({ ok: false, msg: 'Closed on this day' });
  const fake = { q: async () => ({ rows: [] }), one: async () => ({ n: 0 }) };
  bs.slots(fake, 0, cfg, date, 'en').then((r2) => res.json({ ok: true, slots: r2.slots, left: cfg.per_day })).catch(() => res.json({ ok: false }));
});

r.get('/api/slug', async (req, res) => {
  const s = slugify(req.query.s || '').replace(/[^a-z0-9-]/g, '');
  res.json({ slug: s, available: await provision.slugAvailable(s) });
});

// ---------------- Signup ----------------
r.get('/signup', (req, res) => {
  const enabledThemes = THEMES;
  const wantSvc = req.query.k === 'service' || req.query.plan === 'service';
  const theme = req.query.theme || (wantSvc ? (THEMES.find((t) => t.kind === 'service') || {}).key : '') || '';
  const svc = THEME_MAP[theme] && THEME_MAP[theme].kind === 'service';
  res.render('platform/signup', { title: 'Create your store', themes: enabledThemes, categories: CATEGORIES, form: { plan: req.query.plan || (svc ? 'service' : 'multi'), theme, langMode: 'both' }, error: null });
});

r.post('/signup', authLimiter, async (req, res, next) => {
  try {
    const ps = res.locals.ps;
    const f = {
      storeName: String(req.body.storeName || '').trim().slice(0, 80),
      slug: slugify(req.body.slug || req.body.storeName).replace(/[^a-z0-9-]/g, ''),
      ownerName: String(req.body.ownerName || '').trim().slice(0, 80),
      phone: normPhone(req.body.phone),
      email: String(req.body.email || '').trim().toLowerCase(),
      password: String(req.body.password || ''),
      plan: req.body.plan, theme: req.body.theme,
      langMode: ['en', 'bn', 'both'].includes(req.body.langMode) ? req.body.langMode : 'en',
      landing: require('../middleware').LANDING_DESIGNS[req.body.landing] ? req.body.landing : 'bold',
      start: req.body.start === 'pay' ? 'pay' : 'trial'
    };
    const fail = (error) => res.status(400).render('platform/signup', { title: 'Create your store', themes: THEMES, categories: CATEGORIES, form: f, error });
    if (ps.signup_open !== '1') return fail('New signups are paused right now. Please contact support.');
    if (f.storeName.length < 2) return fail('Enter your store name.');
    if (!(await provision.slugAvailable(f.slug))) return fail(`The store address "${f.slug}" is taken or not allowed. Try another.`);
    if (f.ownerName.length < 2) return fail('Enter your name.');
    if (!validPhone(f.phone)) return fail('Enter a valid Bangladeshi mobile number (01XXXXXXXXX).');
    if (!validEmail(f.email)) return fail('Enter a valid email address.');
    if (f.password.length < 8 || !/\d/.test(f.password) || !/[a-zA-Z]/.test(f.password)) return fail('Password must be at least 8 characters with letters and numbers.');
    if (!THEME_MAP[f.theme]) return fail('Choose a theme for your store.');
    const plan = (await db.q('SELECT * FROM plans WHERE code=$1 AND is_public=true', [f.plan])).rows[0];
    if (!plan) return fail('Choose a plan.');
    // the design decides the kind of website; the plan has to be one offered for that kind
    const kind = THEME_MAP[f.theme].kind === 'service' ? 'service' : 'shop';
    const fk = plan.for_kind || 'shop';
    if (kind === 'service' && plan.single_product) return fail('A service & booking website needs the Service & Booking plan. Please choose it.');
    if (fk !== 'any' && fk !== kind && !(kind === 'service' && fk === 'shop' && !(await db.q(`SELECT 1 FROM plans WHERE is_public AND for_kind IN ('service','any')`)).rows.length)) {
      return fail(kind === 'service' ? 'Please choose the Service & Booking plan for a service website.' : 'That plan is for service & booking websites. Please choose an online shop plan.');
    }
    if (kind === 'service') f.landing = 'bold'; // not used: service websites have no landing page
    const trialDays = ps.allow_trial === '0' ? 0 : (plan.trial_days != null ? Number(plan.trial_days) : Number(ps.trial_days || 0));
    if (f.start === 'trial' && trialDays <= 0) f.start = 'pay';
    if (f.start === 'pay' && ps.allow_pay_now === '0' && trialDays > 0) f.start = 'trial';

    if (ps.require_otp === '1' && (config.sms.enabled || config.devMode)) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      await db.q(`INSERT INTO otp_codes(phone,code,expires_at) VALUES ($1,$2, now() + interval '10 minutes')
                  ON CONFLICT (phone) DO UPDATE SET code=EXCLUDED.code, attempts=0, expires_at=EXCLUDED.expires_at`, [f.phone, await bcrypt.hash(code, 8)]);
      await sendSms(null, f.phone, `${config.platformName} verification code: ${code}`);
      const { password, ...rest } = f;
      req.session.pendingSignup = { ...rest, passwordHash: await bcrypt.hash(password, 12) };
      req.session.devOtp = config.devMode && !config.sms.enabled ? code : null;
      req.session.leadEvent = 'e' + require('crypto').randomBytes(8).toString('hex');
      marketing.track(req, 'Lead', { eventId: req.session.leadEvent, phone: f.phone, email: f.email }).catch(() => {});
      return res.redirect('/signup/verify');
    }
    return finishSignup(req, res, f);
  } catch (e) { next(e); }
});

r.get('/signup/verify', (req, res) => {
  if (!req.session.pendingSignup) return res.redirect('/signup');
  if (req.session.leadEvent) { res.locals.mk.events.push({ name: 'Lead', id: req.session.leadEvent }); delete req.session.leadEvent; }
  res.render('platform/otp', { title: 'Verify your phone', phone: req.session.pendingSignup.phone, devOtp: req.session.devOtp, error: null, action: '/signup/verify' });
});
r.post('/signup/verify', authLimiter, async (req, res, next) => {
  try {
    const f = req.session.pendingSignup;
    if (!f) return res.redirect('/signup');
    const row = (await db.q('SELECT * FROM otp_codes WHERE phone=$1 AND expires_at > now()', [f.phone])).rows[0];
    const fail = (error) => res.render('platform/otp', { title: 'Verify your phone', phone: f.phone, devOtp: req.session.devOtp, error, action: '/signup/verify' });
    if (!row) return fail('Code expired. Go back and sign up again.');
    if (row.attempts >= 5) return fail('Too many wrong attempts. Sign up again in 10 minutes.');
    if (!(await bcrypt.compare(String(req.body.code || '').trim(), row.code))) {
      await db.q('UPDATE otp_codes SET attempts=attempts+1 WHERE phone=$1', [f.phone]);
      return fail('Wrong code. Try again.');
    }
    await db.q('DELETE FROM otp_codes WHERE phone=$1', [f.phone]);
    delete req.session.pendingSignup; delete req.session.devOtp;
    if (!(await provision.slugAvailable(f.slug))) return res.redirect('/signup');
    return finishSignup(req, res, f);
  } catch (e) { next(e); }
});

async function finishSignup(req, res, f) {
  const { tenant, ownerId } = await provision.createStore({
    storeName: f.storeName, slug: f.slug, ownerName: f.ownerName, email: f.email, phone: f.phone,
    password: f.password, passwordHash: f.passwordHash, planCode: f.plan, themeKey: f.theme, langMode: f.langMode, landing: f.landing, startChoice: f.start
  });
  await audit(req, { tenantId: tenant.id, actorType: 'tenant', actorId: ownerId, actorName: f.ownerName, action: 'store.created', detail: `${f.slug} plan=${f.plan} theme=${f.theme} start=${f.start}` });
  const att = marketing.captureAttribution(req);
  await db.q('UPDATE tenants SET attribution=$1 WHERE id=$2', [JSON.stringify(att), tenant.id]);
  const who = { phone: f.phone, email: f.email, externalId: 't' + tenant.id, tenantId: tenant.id, att };
  marketing.track(req, 'CompleteRegistration', who).then(() => (tenant.status === 'trial' ? marketing.track(req, 'StartTrial', who) : null)).catch(() => {});
  res.redirect(await ssoUrl(req, tenant, ownerId, null, tenant.status === 'unpaid' ? '/admin/billing?first=1' : '/admin?welcome=1'));
}

// ---------------- Login ----------------
r.get('/login', (req, res) => res.render('platform/login', { title: 'Log in', error: null, stores: null, email: '' }));
r.post('/login', authLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const fail = (error) => res.status(401).render('platform/login', { title: 'Log in', error, stores: null, email });
    if (await tooManyFailures('tenant', email, req.ip)) return fail('Too many failed attempts. Wait 15 minutes and try again.');
    const users = (await db.sq(`SELECT u.id, u.password_hash, u.tenant_id, u.active, t.name AS store_name, t.slug
        FROM tenant_users u JOIN tenants t ON t.id=u.tenant_id WHERE lower(u.email)=$1 ORDER BY t.created_at`, [email])).rows;
    const ok = [];
    for (const u of users) if (u.active && await bcrypt.compare(password, u.password_hash)) ok.push(u);
    await logAttempt('tenant', email, req.ip, ok.length > 0);
    if (!ok.length) return fail('Wrong email or password.');
    if (ok.length === 1) {
      const t = (await db.q('SELECT * FROM tenants WHERE id=$1', [ok[0].tenant_id])).rows[0];
      return res.redirect(await ssoUrl(req, t, ok[0].id));
    }
    req.session.loginChoices = { at: Date.now(), list: ok.map((u) => ({ uid: u.id, tid: u.tenant_id })) };
    res.render('platform/login', { title: 'Choose your store', error: null, stores: ok, email });
  } catch (e) { next(e); }
});

r.post('/login/choose', authLimiter, async (req, res, next) => {
  try {
    const c = req.session.loginChoices;
    if (!c || Date.now() - c.at > 5 * 60000) return res.redirect('/login');
    const pick = c.list.find((x) => String(x.tid) === String(req.body.tenant));
    if (!pick) return res.redirect('/login');
    delete req.session.loginChoices;
    const t = (await db.q('SELECT * FROM tenants WHERE id=$1', [pick.tid])).rows[0];
    res.redirect(await ssoUrl(req, t, pick.uid));
  } catch (e) { next(e); }
});

// ---------------- Forgot password (OTP to owner phone) ----------------
r.get('/forgot', (req, res) => res.render('platform/forgot', { title: 'Reset password', step: 1, error: null, devOtp: null }));
r.post('/forgot', authLimiter, async (req, res, next) => {
  try {
    if (req.body.step === '1') {
      const phone = normPhone(req.body.phone);
      if (!validPhone(phone)) return res.render('platform/forgot', { title: 'Reset password', step: 1, error: 'Enter a valid mobile number.', devOtp: null });
      const exists = (await db.sq('SELECT 1 FROM tenant_users WHERE phone=$1 LIMIT 1', [phone])).rowCount;
      const code = String(Math.floor(100000 + Math.random() * 900000));
      if (exists) {
        await db.q(`INSERT INTO otp_codes(phone,code,expires_at) VALUES ($1,$2, now() + interval '10 minutes')
          ON CONFLICT (phone) DO UPDATE SET code=EXCLUDED.code, attempts=0, expires_at=EXCLUDED.expires_at`, [phone, await bcrypt.hash(code, 8)]);
        await sendSms(null, phone, `${config.platformName} password reset code: ${code}`);
      }
      req.session.resetPhone = phone;
      return res.render('platform/forgot', { title: 'Reset password', step: 2, error: null, devOtp: config.devMode && !config.sms.enabled && exists ? code : null });
    }
    const phone = req.session.resetPhone;
    const fail = (error) => res.render('platform/forgot', { title: 'Reset password', step: 2, error, devOtp: null });
    if (!phone) return res.redirect('/forgot');
    const row = (await db.q('SELECT * FROM otp_codes WHERE phone=$1 AND expires_at > now()', [phone])).rows[0];
    if (!row || row.attempts >= 5) return fail('Code expired or too many attempts. Start again.');
    if (!(await bcrypt.compare(String(req.body.code || '').trim(), row.code))) {
      await db.q('UPDATE otp_codes SET attempts=attempts+1 WHERE phone=$1', [phone]);
      return fail('Wrong code.');
    }
    const pw = String(req.body.password || '');
    if (pw.length < 8 || !/\d/.test(pw) || !/[a-zA-Z]/.test(pw)) return fail('Password must be at least 8 characters with letters and numbers.');
    await db.sq('UPDATE tenant_users SET password_hash=$1 WHERE phone=$2', [await bcrypt.hash(pw, 12), phone]);
    await db.q('DELETE FROM otp_codes WHERE phone=$1', [phone]);
    delete req.session.resetPhone;
    res.render('platform/login', { title: 'Log in', error: null, stores: null, email: '', notice: 'Password changed. Log in with your new password.' });
  } catch (e) { next(e); }
});

r.get('/terms', (req, res) => res.render('platform/page', { title: 'Terms of service', body: 'terms' }));
r.get('/privacy', (req, res) => res.render('platform/page', { title: 'Privacy policy', body: 'privacy' }));
r.get('/refund', (req, res) => res.render('platform/page', { title: 'Refund policy', body: 'refund' }));

module.exports = r;
