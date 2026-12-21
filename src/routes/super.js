// Super admin: knackpark.com/superadmin
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const config = require('../../config');
const db = require('../db');
const mw = require('../middleware');
const platform = require('../services/platform');
const provision = require('../services/provision');
const domains = require('../services/domains');
const { THEMES, THEME_MAP, CATEGORIES } = require('../themes');
const U = require('../util');
const { ssoUrl, storeBase } = require('./platform');
const { sendSms } = require('../services/integrations');
const marketing = require('../services/marketing');
const { upload, savePlatformImage, deletePlatformImage } = require('../services/uploads');

const r = express.Router();
const loginLimiter = rateLimit({ windowMs: 15 * 60000, max: 20, standardHeaders: true, legacyHeaders: false });
const log = (req, action, detail, tenantId = null) => U.audit(req, { tenantId, actorType: 'super', actorId: req.sadmin && req.sadmin.id, actorName: req.sadmin && req.sadmin.name, action, detail });

r.get('/superadmin/login', (req, res) => res.render('super/login', { title: 'Super admin', error: null }));
r.post('/superadmin/login', loginLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (await U.tooManyFailures('super', email, req.ip, 5, 30)) return res.status(429).render('super/login', { title: 'Super admin', error: 'Too many failed attempts. Wait 30 minutes.' });
    const u = (await db.q('SELECT * FROM super_admins WHERE email=$1 AND active', [email])).rows[0];
    const ok = u && await bcrypt.compare(String(req.body.password || ''), u.password_hash);
    await U.logAttempt('super', email, req.ip, !!ok);
    if (!ok) return res.status(401).render('super/login', { title: 'Super admin', error: 'Wrong email or password.' });
    if (u.totp_secret) {
      return req.session.regenerate((err) => { if (err) return next(err); req.session.superPending = { id: u.id, at: Date.now(), tries: 0 }; res.redirect('/superadmin/2fa'); });
    }
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.sadmin = { id: u.id, last: Date.now() };
      U.audit(req, { actorType: 'super', actorId: u.id, actorName: u.name, action: 'super.login' });
      res.redirect('/superadmin');
    });
  } catch (e) { next(e); }
});
r.get('/superadmin/2fa', (req, res) => (req.session.superPending ? res.render('super/twofa', { title: 'Two-factor login', error: null }) : res.redirect('/superadmin/login')));
r.post('/superadmin/2fa', loginLimiter, async (req, res, next) => {
  try {
    const p = req.session.superPending;
    if (!p || Date.now() - p.at > 5 * 60000 || p.tries >= 5) { delete req.session.superPending; return res.redirect('/superadmin/login'); }
    const u = (await db.q('SELECT * FROM super_admins WHERE id=$1 AND active', [p.id])).rows[0];
    if (!u || !U.totp.verify(req.body.code, u.totp_secret)) { p.tries++; return res.status(401).render('super/twofa', { title: 'Two-factor login', error: 'Wrong code.' }); }
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.sadmin = { id: u.id, last: Date.now() };
      U.audit(req, { actorType: 'super', actorId: u.id, actorName: u.name, action: 'super.login_2fa' });
      res.redirect('/superadmin');
    });
  } catch (e) { next(e); }
});
r.post('/superadmin/logout', (req, res) => { delete req.session.sadmin; res.redirect('/superadmin/login'); });

r.use('/superadmin', mw.superAuth, async (req, res, next) => {
  try {
    res.locals.nav = req.path;
    const c = await db.q(`SELECT (SELECT count(*) FROM platform_payments WHERE status='pending')::int pay,
      (SELECT count(*) FROM tenant_domains WHERE status='verified')::int dom,
      (SELECT count(*) FROM support_tickets WHERE status='open')::int tick`);
    res.locals.badges = c.rows[0];
    next();
  } catch (e) { next(e); }
});

// ---------------- dashboard ----------------
r.get('/superadmin', async (req, res, next) => {
  try {
    const [counts, revenue, signups, recent, expiring, storage, orders, plansMix] = await Promise.all([
      db.q(`SELECT count(*)::int total, count(*) FILTER (WHERE status='active')::int active, count(*) FILTER (WHERE status='trial')::int trial, count(*) FILTER (WHERE status='unpaid')::int unpaid,
        count(*) FILTER (WHERE status='expired')::int expired, count(*) FILTER (WHERE status='suspended')::int suspended FROM tenants`),
      db.q(`SELECT COALESCE(sum(amount) FILTER (WHERE reviewed_at >= date_trunc('month', now())),0)::float AS month,
        COALESCE(sum(amount) FILTER (WHERE reviewed_at >= date_trunc('year', now())),0)::float AS year, COALESCE(sum(amount),0)::float total FROM platform_payments WHERE status='approved'`),
      db.q(`SELECT to_char(d,'DD Mon') AS day, (SELECT count(*) FROM tenants t WHERE date_trunc('day', t.created_at)=d)::int n
        FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') d ORDER BY d`),
      db.q(`SELECT t.*, p.name AS plan FROM tenants t LEFT JOIN plans p ON p.id=t.plan_id ORDER BY t.id DESC LIMIT 8`),
      db.q(`SELECT t.*, p.name AS plan FROM tenants t LEFT JOIN plans p ON p.id=t.plan_id WHERE t.status IN ('active','trial') AND t.expires_at < now() + interval '5 days' ORDER BY t.expires_at LIMIT 10`),
      db.sq(`SELECT COALESCE(sum(bytes),0)::bigint b FROM media_files`),
      db.sq(`SELECT count(*)::int n, COALESCE(sum(total),0)::float gmv FROM orders WHERE created_at >= date_trunc('month', now())`),
      db.q(`SELECT p.name, count(t.id)::int n FROM plans p LEFT JOIN tenants t ON t.plan_id=p.id GROUP BY p.name ORDER BY n DESC`)
    ]);
    const dbSize = (await db.q('SELECT pg_database_size(current_database())::bigint b')).rows[0].b;
    const traffic = (await db.sq(`SELECT COALESCE(sum(views) FILTER (WHERE day = (now() AT TIME ZONE 'Asia/Dhaka')::date),0)::int today_views, COALESCE(sum(visitors) FILTER (WHERE day = (now() AT TIME ZONE 'Asia/Dhaka')::date),0)::int today_visitors,
      COALESCE(sum(visitors) FILTER (WHERE day > (now() AT TIME ZONE 'Asia/Dhaka')::date - 7),0)::int week_visitors, COALESCE(sum(views) FILTER (WHERE day > (now() AT TIME ZONE 'Asia/Dhaka')::date - 30),0)::int month_views FROM analytics_daily`)).rows[0];
    const topTraffic = (await db.sq(`SELECT t.id, t.name, t.slug, sum(a.visitors)::int visitors, sum(a.orders)::int orders FROM analytics_daily a JOIN tenants t ON t.id=a.tenant_id WHERE a.day > (now() AT TIME ZONE 'Asia/Dhaka')::date - 7 GROUP BY t.id ORDER BY visitors DESC LIMIT 6`)).rows;
    const R = U.dateRange(req, '30d');
    const pp = []; const rp = U.rangeSql('reviewed_at', R, pp);
    const pq = []; const prq = U.rangeSql('created_at', R, pq);
    const sup = { q: (sql, params) => db.sq(sql, params) };
    const [revSeries, signSeries, gmvSeries, period] = await Promise.all([
      U.series(db, { table: 'platform_payments', col: 'reviewed_at', where: "status='approved'", values: { total: 'sum(amount)', n: 'count(*)' }, r: R }),
      U.series(db, { table: 'tenants', values: { n: 'count(*)', paid: "count(*) FILTER (WHERE status='active')" }, r: R }),
      U.series(sup, { table: 'orders', values: { gmv: "sum(total) FILTER (WHERE status NOT IN ('cancelled','returned'))", n: 'count(*)' }, r: R }),
      (async () => ({
        revenue: (await db.q(`SELECT COALESCE(sum(amount),0)::float v, count(*)::int n FROM platform_payments WHERE status='approved' AND ${rp}`, pp)).rows[0],
        signups: (await db.q(`SELECT count(*)::int n, count(*) FILTER (WHERE start_choice='pay')::int paynow FROM tenants WHERE ${prq}`, pq)).rows[0],
        orders: (await db.sq(`SELECT count(*)::int n, COALESCE(sum(total) FILTER (WHERE status NOT IN ('cancelled','returned')),0)::float gmv FROM orders WHERE ${prq}`, pq)).rows[0],
        visitors: (await db.sq(`SELECT COALESCE(sum(visitors),0)::int v, COALESCE(sum(views),0)::int views FROM analytics_daily WHERE day BETWEEN $1 AND $2`, [R.from, R.to])).rows[0]
      }))()
    ]);
    // quick health check of uploaded photos (latest 40 files): are they still on disk?
    let photoMiss = 0, photoChecked = 0;
    try {
      const fsx = require('fs'), px = require('path');
      for (const m of (await db.sq(`SELECT path FROM media_files WHERE path LIKE '/uploads/%' ORDER BY id DESC LIMIT 40`)).rows) {
        photoChecked++; if (!fsx.existsSync(px.join(config.uploadsDir, m.path.replace(/^\/uploads\//, '')))) photoMiss++;
      }
    } catch (_) {}
    res.render('super/dashboard', { photoMiss, photoChecked, R, revSeries, signSeries, gmvSeries, period, query: req.query, title: 'Overview', c: counts.rows[0], rev: revenue.rows[0], signups: signups.rows, recent: recent.rows, expiring: expiring.rows,
      storageMb: Math.round(Number(storage.rows[0].b) / 1048576), dbMb: Math.round(Number(dbSize) / 1048576), orders: orders.rows[0], plansMix: plansMix.rows, traffic, topTraffic });
  } catch (e) { next(e); }
});

// ---------------- tenants ----------------
r.get('/superadmin/tenants', async (req, res, next) => {
  try {
    const { page, limit, offset } = U.paginate(req, 40);
    const params = []; const where = ['1=1'];
    if (req.query.q) { params.push('%' + req.query.q + '%'); where.push(`(t.name ILIKE $${params.length} OR t.slug ILIKE $${params.length} OR t.owner_phone ILIKE $${params.length} OR t.owner_email ILIKE $${params.length})`); }
    if (req.query.status) { params.push(req.query.status); where.push(`t.status=$${params.length}`); }
    if (req.query.plan) { params.push(U.int(req.query.plan)); where.push(`t.plan_id=$${params.length}`); }
    const total = (await db.q(`SELECT count(*)::int n FROM tenants t WHERE ${where.join(' AND ')}`, params)).rows[0].n;
    params.push(limit, offset);
    const rows = (await db.q(`SELECT t.*, p.name AS plan, (SELECT string_agg(domain, ', ') FROM tenant_domains d WHERE d.tenant_id=t.id AND d.status IN ('verified','active')) AS domains,
      EXISTS (SELECT 1 FROM platform_payments x WHERE x.tenant_id=t.id AND x.status='pending') AS pending_pay
      FROM tenants t LEFT JOIN plans p ON p.id=t.plan_id WHERE ${where.join(' AND ')} ORDER BY t.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    const plans = (await db.q('SELECT id, name FROM plans ORDER BY sort')).rows;
    res.render('super/tenants', { title: 'Stores', rows, total, page, pages: Math.ceil(total / limit), query: req.query, plans });
  } catch (e) { next(e); }
});
r.get('/superadmin/tenants/new', async (req, res, next) => {
  try { res.render('super/tenant-new', { title: 'Create store', plans: (await db.q('SELECT * FROM plans ORDER BY sort')).rows, themes: THEMES, error: null, f: {} }); } catch (e) { next(e); }
});
r.post('/superadmin/tenants/new', async (req, res, next) => {
  try {
    const f = req.body;
    const plans = (await db.q('SELECT * FROM plans ORDER BY sort')).rows;
    const slug = U.slugify(f.slug || f.storeName).replace(/[^a-z0-9-]/g, '');
    const fail = (error) => res.render('super/tenant-new', { title: 'Create store', plans, themes: THEMES, error, f });
    if (!(await provision.slugAvailable(slug))) return fail('Store address is taken or not allowed.');
    if (!U.validEmail(f.email) || !U.validPhone(f.phone) || String(f.password || '').length < 8) return fail('Valid email, phone and an 8+ char password are required.');
    const plan = plans.find((p) => String(p.id) === String(f.plan_id));
    if (!plan) return fail('Choose a plan.');
    const { tenant } = await provision.createStore({ storeName: f.storeName, slug, ownerName: f.ownerName || f.storeName, email: f.email, phone: U.normPhone(f.phone), password: f.password, planCode: plan.code, themeKey: f.theme, status: f.status || 'active', langMode: f.langMode });
    if (f.days) await db.q(`UPDATE tenants SET expires_at = now() + ($1 || ' days')::interval, status=$2 WHERE id=$3`, [String(U.int(f.days, 30)), f.status || 'active', tenant.id]);
    await log(req, 'tenant.create', slug, tenant.id);
    res.redirect('/superadmin/tenants/' + tenant.id);
  } catch (e) { next(e); }
});

r.get('/superadmin/tenants/:id(\\d+)', async (req, res, next) => {
  try {
    const t = (await db.q('SELECT * FROM tenants WHERE id=$1', [req.params.id])).rows[0];
    if (!t) return res.redirect('/superadmin/tenants');
    const plan = t.plan_id ? (await db.q('SELECT * FROM plans WHERE id=$1', [t.plan_id])).rows[0] : null;
    const tdb = db.forTenant(t.id);
    const [plans, users, doms, pays, usage, stats, logs] = await Promise.all([
      db.q('SELECT * FROM plans ORDER BY sort'),
      tdb.q('SELECT id,name,email,phone,role,active,last_login FROM tenant_users WHERE tenant_id=$1 ORDER BY id', [t.id]),
      db.q('SELECT * FROM tenant_domains WHERE tenant_id=$1 ORDER BY id', [t.id]),
      db.q('SELECT * FROM platform_payments WHERE tenant_id=$1 ORDER BY id DESC', [t.id]),
      platform.usage(t),
      tdb.one(`SELECT count(*)::int orders, COALESCE(sum(total),0)::float gmv, (SELECT count(*) FROM products WHERE tenant_id=$1)::int products, (SELECT count(*) FROM customers WHERE tenant_id=$1)::int customers FROM orders WHERE tenant_id=$1`, [t.id]),
      db.q('SELECT * FROM audit_logs WHERE tenant_id=$1 ORDER BY id DESC LIMIT 40', [t.id])
    ]);
    const traffic = await tdb.one(`SELECT COALESCE(sum(visitors) FILTER (WHERE day > (now() AT TIME ZONE 'Asia/Dhaka')::date - 7),0)::int week_visitors, COALESCE(sum(visitors) FILTER (WHERE day > (now() AT TIME ZONE 'Asia/Dhaka')::date - 30),0)::int month_visitors,
      COALESCE(sum(views) FILTER (WHERE day > (now() AT TIME ZONE 'Asia/Dhaka')::date - 30),0)::int month_views, COALESCE(sum(orders) FILTER (WHERE day > (now() AT TIME ZONE 'Asia/Dhaka')::date - 30),0)::int month_orders FROM analytics_daily WHERE tenant_id=$1`, [t.id]);
    res.render('super/tenant', { ps: await platform.settings(), traffic, title: t.name, t, plan, plans: plans.rows, users: users.rows, doms: doms.rows, pays: pays.rows, usage, stats, logs: logs.rows,
      quotas: platform.quotas(t, plan), features: platform.features(t, plan), LOCK_DESIGNS: platform.LOCK_DESIGNS, storeOpen: await platform.storeOpen(t), FEATURES: platform.FEATURES, QUOTA_KEYS: platform.QUOTA_KEYS, themes: THEMES, storeUrl: storeBase(req, t.slug) });
  } catch (e) { next(e); }
});
r.post('/superadmin/tenants/:id(\\d+)', async (req, res, next) => {
  try {
    const b = req.body, id = U.int(req.params.id);
    const t = (await db.q('SELECT * FROM tenants WHERE id=$1', [id])).rows[0];
    if (!t) return res.redirect('/superadmin/tenants');
    if (b.section === 'info') {
      const slug = U.slugify(b.slug || t.slug).replace(/[^a-z0-9-]/g, '');
      if (slug !== t.slug && !(await provision.slugAvailable(slug))) { req.flash('err', 'That store address is taken.'); return res.redirect('/superadmin/tenants/' + id); }
      if (b.customer_otp !== undefined) await db.q('UPDATE tenants SET customer_otp=$1 WHERE id=$2', [['on', 'off'].includes(b.customer_otp) ? b.customer_otp : null, id]);
      await db.q('UPDATE tenants SET name=$1, slug=$2, owner_name=$3, owner_phone=$4, owner_email=$5, notes=$6 WHERE id=$7',
        [String(b.name).slice(0, 80), slug, b.owner_name, U.normPhone(b.owner_phone), String(b.owner_email || '').toLowerCase(), String(b.notes || '').slice(0, 4000), id]);
      if (THEME_MAP[b.theme_key] && (b.theme_key !== t.theme_key || b.theme_reset || b.theme_sample)) {
        await provision.switchTheme(id, b.theme_key, { resetDesign: !!b.theme_reset, replaceSample: !!b.theme_sample });
        await log(req, 'tenant.theme', `${t.theme_key} -> ${b.theme_key}${b.theme_reset ? ' reset' : ''}${b.theme_sample ? ' samples' : ''}`, id);
        req.themeMsg = `Saved. Theme changed to ${THEME_MAP[b.theme_key].name} — the store shows it now.`;
      }
      mw.bust(id);
    }
    if (b.section === 'plan') {
      const status = ['trial', 'unpaid', 'active', 'suspended', 'expired'].includes(b.status) ? b.status : t.status;
      let expires = b.expires_at ? new Date(b.expires_at + 'T23:59:59+06:00') : t.expires_at;
      if (b.extend_days) expires = new Date(Math.max(Date.now(), new Date(t.expires_at || Date.now()).getTime()) + U.int(b.extend_days) * 86400000);
      await db.q('UPDATE tenants SET plan_id=$1, status=$2, expires_at=$3 WHERE id=$4', [U.int(b.plan_id) || t.plan_id, status, expires, id]);
      await log(req, 'tenant.plan', `plan=${b.plan_id} status=${status} expires=${expires && new Date(expires).toISOString().slice(0, 10)}`, id);
    }
    if (b.section === 'quotas') {
      const o = {};
      for (const k of Object.keys(platform.QUOTA_KEYS)) if (b['q_' + k] !== '' && b['q_' + k] != null) o[k] = U.int(b['q_' + k]);
      await db.q('UPDATE tenants SET quota_overrides=$1 WHERE id=$2', [JSON.stringify(o), id]);
      if (b.reset_sms) await db.q('UPDATE tenants SET sms_used=0 WHERE id=$1', [id]);
      await log(req, 'tenant.quotas', JSON.stringify(o), id);
    }
    if (b.section === 'features') {
      const plan = (await db.q('SELECT features FROM plans WHERE id=$1', [t.plan_id])).rows[0] || { features: {} };
      const o = {};
      for (const k of Object.keys(platform.FEATURES)) {
        const v = b['f_' + k]; // inherit | on | off
        if (v === 'on') o[k] = true; else if (v === 'off') o[k] = false;
      }
      await db.q('UPDATE tenants SET feature_overrides=$1 WHERE id=$2', [JSON.stringify(o), id]);
      await log(req, 'tenant.features', JSON.stringify(o), id);
    }
    if (b.section === 'reset') {
      if (String(b.confirm_slug || '').trim().toLowerCase() !== t.slug) { req.flash('err', `Type the store address "${t.slug}" to confirm the reset.`); return res.redirect('/superadmin/tenants/' + id); }
      const r = await provision.resetStore(id, { themeKey: b.reset_theme, langMode: b.reset_lang, keepStaff: b.keep_staff === '1' });
      const n = r.counts;
      await log(req, 'tenant.reset', `fresh start with ${r.theme}: ${n.products || 0} products, ${n.orders || 0} orders, ${n.customers || 0} customers removed`, id);
      req.flash('ok', `Store reset to a fresh start with the ${THEME_MAP[r.theme].name} theme. Removed ${n.products || 0} products, ${n.orders || 0} orders/bookings, ${n.customers || 0} customers and ${n.media_files || 0} files. The owner can log in as before.`);
      return res.redirect('/superadmin/tenants/' + id);
    }
    if (b.section === 'lock') {
      await db.q('UPDATE tenants SET lock_design=$1, lock_title=$2, lock_message=$3 WHERE id=$4',
        [platform.LOCK_DESIGNS[b.lock_design] ? b.lock_design : null, String(b.lock_title || '').slice(0, 120) || null, String(b.lock_message || '').slice(0, 600) || null, id]);
      if (b.lock_now) await db.q(`UPDATE tenants SET status='suspended' WHERE id=$1`, [id]);
      if (b.unlock_now) await db.q(`UPDATE tenants SET status='active', expires_at=GREATEST(COALESCE(expires_at, now()), now() + interval '1 day') WHERE id=$1 AND status IN ('suspended','expired')`, [id]);
      await log(req, 'tenant.lock_page', b.lock_now ? 'locked' : b.unlock_now ? 'unlocked' : 'updated', id);
    }
    if (b.section === 'user') {
      const tdb = db.forTenant(id);
      if (b.password && b.password.length >= 8) await tdb.q('UPDATE tenant_users SET password_hash=$1 WHERE tenant_id=$2 AND id=$3', [await bcrypt.hash(b.password, 12), id, U.int(b.user_id)]);
      if (b.toggle) await tdb.q('UPDATE tenant_users SET active=NOT active WHERE tenant_id=$1 AND id=$2', [id, U.int(b.user_id)]);
      await log(req, 'tenant.user_update', '#' + b.user_id, id);
    }
    mw.bust(id);
    req.flash('ok', req.themeMsg || 'Saved.');
    res.redirect('/superadmin/tenants/' + id);
  } catch (e) { next(e); }
});
r.post('/superadmin/tenants/:id(\\d+)/login-as', async (req, res, next) => {
  try {
    const t = (await db.q('SELECT * FROM tenants WHERE id=$1', [req.params.id])).rows[0];
    const owner = t && await db.forTenant(t.id).one(`SELECT id FROM tenant_users WHERE tenant_id=$1 AND role='owner' ORDER BY id LIMIT 1`, [t.id]);
    if (!owner) return res.redirect('/superadmin/tenants/' + req.params.id);
    await log(req, 'tenant.login_as', t.slug, t.id);
    res.redirect(await ssoUrl(req, t, owner.id, req.sadmin.id));
  } catch (e) { next(e); }
});
r.post('/superadmin/tenants/:id(\\d+)/delete', async (req, res, next) => {
  try {
    if (req.sadmin.role !== 'owner') return res.status(403).send('Only the owner super admin can delete stores.');
    const t = (await db.q('SELECT * FROM tenants WHERE id=$1', [req.params.id])).rows[0];
    if (!t || req.body.confirm !== t.slug) { req.flash('err', 'Type the store address exactly to confirm deletion.'); return res.redirect('/superadmin/tenants/' + req.params.id); }
    await db.stx((c) => c.query('DELETE FROM tenants WHERE id=$1', [t.id]));
    require('fs').rmSync(require('path').join(config.uploadsDir, String(t.id)), { recursive: true, force: true });
    await log(req, 'tenant.delete', t.slug);
    if (config.domains.mode === 'coolify') domains.scheduleSync();
    req.flash('ok', `Store ${t.slug} and all its data were deleted.`);
    res.redirect('/superadmin/tenants');
  } catch (e) { next(e); }
});
r.post('/superadmin/tenants/:id(\\d+)/reload-sample', async (req, res, next) => {
  try {
    const t = (await db.q('SELECT t.*, p.single_product FROM tenants t LEFT JOIN plans p ON p.id=t.plan_id WHERE t.id=$1', [req.params.id])).rows[0];
    if (t) {
      const st = await db.forTenant(t.id).one('SELECT data FROM store_settings WHERE tenant_id=$1', [t.id]);
      await provision.loadSample(t.id, t.theme_key, t.single_product, (st && st.data.lang_mode) || 'en');
      try { await provision.renderSampleMedia(t.id, t.theme_key, (st && st.data.lang_mode) || 'en'); } catch (e) { console.error('[demo images]', e.message); }
    }
    res.redirect('/superadmin/tenants/' + req.params.id);
  } catch (e) { next(e); }
});

// Preview of the lock page (expired / suspended stores)
r.get('/superadmin/lock-preview', async (req, res, next) => {
  try {
    const ps = await platform.settings();
    let t = req.query.tenant ? (await db.q('SELECT * FROM tenants WHERE id=$1', [U.int(req.query.tenant)])).rows[0] : null;
    const lock = t ? await require('./store').lockInfo(t) : { design: ps.lock_design, title: ps.lock_title, message: ps.lock_message, showContact: ps.lock_show_contact === '1' };
    if (platform.LOCK_DESIGNS[req.query.design]) lock.design = req.query.design;
    let store = { store_name: 'Your Store', phone: '01XXXXXXXXX', whatsapp: '01XXXXXXXXX' }, theme = null;
    if (t) { const ctx = await mw.buildContext(t); store = ctx.settings; theme = ctx.theme; }
    res.render('store/closed', { title: 'Lock page preview', lock, store, theme });
  } catch (e) { next(e); }
});

// ---------------- plans ----------------
r.get('/superadmin/plans', async (req, res, next) => {
  try {
    const rows = (await db.q('SELECT p.*, (SELECT count(*) FROM tenants t WHERE t.plan_id=p.id)::int tenants FROM plans p ORDER BY sort, price')).rows;
    res.render('super/plans', { title: 'Plans', rows, edit: rows.find((x) => String(x.id) === req.query.edit) || (req.query.new ? { features: platform.ALL_ON, period_days: 30 } : null), FEATURES: platform.FEATURES, QUOTA_KEYS: platform.QUOTA_KEYS });
  } catch (e) { next(e); }
});
r.post('/superadmin/plans', mw.superRole(), async (req, res, next) => {
  try {
    const b = req.body, id = U.int(b.id);
    const features = Object.fromEntries(Object.keys(platform.FEATURES).map((k) => [k, !!b['f_' + k]]));
    const optNum = (v) => (v === '' || v == null ? null : U.num(v));
    const cols = {
      code: U.slugify(b.code).replace(/-/g, '_'), name: String(b.name).slice(0, 60),
      price: U.num(b.price), monthly_enabled: !!b.monthly_enabled, price_quarterly: optNum(b.price_quarterly), price_yearly: optNum(b.price_yearly),
      trial_days: b.trial_days === '' ? null : U.int(b.trial_days), period_days: 30,
      single_product: !!b.single_product, features: JSON.stringify(features), is_public: !!b.is_public, sort: U.int(b.sort),
      for_kind: ['shop', 'service', 'any'].includes(b.for_kind) ? b.for_kind : 'shop'
    };
    if (cols.for_kind === 'service') cols.single_product = false; // a service website lists many services
    for (const k of Object.keys(platform.QUOTA_KEYS)) cols[k] = U.int(b[k]);
    // a landing-page plan shows exactly one product; a plan with more products is a full store
    if (cols.single_product && (cols.max_products > 1 || /multi/i.test(cols.code + ' ' + cols.name))) {
      req.flash('err', `"${cols.name}" allows ${cols.max_products} products, so it can't be a one-product landing page. Untick "Landing page only" (full store), or set Products to 1.`);
      return res.redirect('/superadmin/plans' + (id ? '?edit=' + id : '?new=1'));
    }
    const keys = Object.keys(cols), vals = Object.values(cols);
    if (id) await db.q(`UPDATE plans SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE id=$${keys.length + 1}`, [...vals, id]);
    else await db.q(`INSERT INTO plans(${keys.join(',')}) VALUES (${keys.map((k, i) => '$' + (i + 1)).join(',')})`, vals);
    await log(req, 'plan.save', vals[0]);
    const ids = (await db.q('SELECT id FROM tenants')).rows; ids.forEach((x) => mw.bust(x.id));
    req.flash('ok', 'Plan saved. Changes apply to every store on this plan.');
    res.redirect('/superadmin/plans');
  } catch (e) { next(e); }
});
r.post('/superadmin/plans/:id(\\d+)/delete', mw.superRole(), async (req, res, next) => {
  try {
    const n = (await db.q('SELECT count(*)::int n FROM tenants WHERE plan_id=$1', [req.params.id])).rows[0].n;
    if (n) req.flash('err', `${n} store(s) use this plan. Move them first, or hide the plan instead.`);
    else await db.q('DELETE FROM plans WHERE id=$1', [req.params.id]);
    res.redirect('/superadmin/plans');
  } catch (e) { next(e); }
});

// ---------------- themes ----------------
r.get('/superadmin/themes', async (req, res, next) => {
  try {
    const rows = (await db.q(`SELECT th.*, (SELECT count(*) FROM tenants t WHERE t.theme_key=th.key)::int used FROM themes th ORDER BY sort`)).rows;
    res.render('super/themes', { title: 'Themes', rows, THEME_MAP, categories: CATEGORIES });
  } catch (e) { next(e); }
});
r.post('/superadmin/themes/:key', async (req, res, next) => {
  try { await db.q('UPDATE themes SET enabled=NOT enabled WHERE key=$1', [req.params.key]); await log(req, 'theme.toggle', req.params.key); res.redirect('/superadmin/themes'); } catch (e) { next(e); }
});

// ---------------- domains ----------------
r.get('/superadmin/domains', async (req, res, next) => {
  try {
    const rows = (await db.q(`SELECT d.*, t.name, t.slug FROM tenant_domains d JOIN tenants t ON t.id=d.tenant_id ORDER BY d.status='verified' DESC, d.id DESC`)).rows;
    res.render('super/domains', { title: 'Custom domains', rows, list: (await domains.desiredDomainList()).join(','), mode: config.domains.mode, cfg: config.domains });
  } catch (e) { next(e); }
});
r.post('/superadmin/domains/:id(\\d+)', async (req, res, next) => {
  try {
    const row = (await db.q('SELECT * FROM tenant_domains WHERE id=$1', [req.params.id])).rows[0];
    if (row) {
      if (req.body.action === 'recheck') { const v = await domains.verify(row); req.flash(v.ok ? 'ok' : 'err', `${row.domain}: ${v.ok ? 'DNS OK' : v.error}`); }
      if (req.body.action === 'activate') await db.q(`UPDATE tenant_domains SET status='active', last_error=NULL WHERE id=$1`, [row.id]);
      if (req.body.action === 'deactivate') await db.q(`UPDATE tenant_domains SET status='pending' WHERE id=$1`, [row.id]);
      if (req.body.action === 'delete') await db.q('DELETE FROM tenant_domains WHERE id=$1', [row.id]);
      mw.bust(row.tenant_id);
      await log(req, 'domain.' + req.body.action, row.domain, row.tenant_id);
    }
    res.redirect('/superadmin/domains');
  } catch (e) { next(e); }
});
r.post('/superadmin/domains-sync', async (req, res, next) => {
  try {
    try { const x = await domains.syncCoolify(); if (x.skipped) req.flash('err', 'Coolify mode is off or token/appUuid missing in config.js'); else { await db.q(`UPDATE tenant_domains SET status='active' WHERE status='verified'`); req.flash('ok', 'Coolify updated and redeploy started.'); } } catch (e) { req.flash('err', e.message); }
    res.redirect('/superadmin/domains');
  } catch (e) { next(e); }
});

// ---------------- payments ----------------
r.get('/superadmin/payments', async (req, res, next) => {
  try {
    const status = ['pending', 'approved', 'rejected', 'all'].includes(req.query.status) ? req.query.status : 'pending';
    const R = U.dateRange(req, 'all');
    const params = []; const where = ['1=1'];
    if (status !== 'all') { params.push(status); where.push(`p.status=$${params.length}`); }
    if (req.query.method) { params.push(req.query.method); where.push(`p.method=$${params.length}`); }
    if (req.query.q) { params.push('%' + req.query.q + '%'); where.push(`(p.trx_id ILIKE $${params.length} OR p.sender ILIKE $${params.length} OR t.name ILIKE $${params.length} OR t.slug ILIKE $${params.length} OR p.invoice_no ILIKE $${params.length})`); }
    where.push(U.rangeSql('p.created_at', R, params));
    const W = where.join(' AND ');
    const rows = (await db.q(`SELECT p.*, t.name AS store, t.slug, t.status AS tstatus, t.expires_at, pl.name AS plan_name, m.name AS method_name,
        (SELECT count(*) FROM platform_payments x WHERE x.trx_id=p.trx_id AND x.id<>p.id)::int dup
      FROM platform_payments p JOIN tenants t ON t.id=p.tenant_id LEFT JOIN plans pl ON pl.id=p.plan_id LEFT JOIN platform_pay_methods m ON m.id=p.method_id
      WHERE ${W} ORDER BY p.id DESC LIMIT 500`, params)).rows;
    const sum = (await db.q(`SELECT count(*)::int n, COALESCE(sum(p.amount),0)::float total, COALESCE(sum(p.amount) FILTER (WHERE p.status='approved'),0)::float approved,
        COALESCE(sum(p.amount) FILTER (WHERE p.status='pending'),0)::float pending, COALESCE(sum(p.discount),0)::float discounts
      FROM platform_payments p JOIN tenants t ON t.id=p.tenant_id WHERE ${W}`, params)).rows[0];
    const byMethod = (await db.q(`SELECT p.method, count(*)::int n, COALESCE(sum(p.amount),0)::float total FROM platform_payments p JOIN tenants t ON t.id=p.tenant_id WHERE ${W} AND p.status='approved' GROUP BY 1 ORDER BY 3 DESC`, params)).rows;
    if (req.query.export) {
      const head = 'id,date,store,plan,period,qty,amount,discount,fee,method,sender,trx_id,status,invoice';
      const lines = rows.map((x) => [x.id, new Date(x.created_at).toISOString(), x.store, x.plan_name, x.period, x.qty, x.amount, x.discount, x.fee, x.method, x.sender || '', x.trx_id || '', x.status, x.invoice_no || ''].map((v) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(','));
      return res.type('text/csv').attachment('payments.csv').send('﻿' + [head, ...lines].join('\n'));
    }
    res.render('super/payments', { title: 'Payments', rows, status, R, sum, byMethod, query: req.query, methods: await platform.payMethods(true),
      tenants: (await db.q('SELECT id, name, slug FROM tenants ORDER BY name')).rows, plans: (await db.q('SELECT * FROM plans ORDER BY sort')).rows });
  } catch (e) { next(e); }
});
async function approvePayment(req, p) {
  const plan = (await db.q('SELECT * FROM plans WHERE id=$1', [p.plan_id])).rows[0];
  const t = (await db.q('SELECT * FROM tenants WHERE id=$1', [p.tenant_id])).rows[0];
  let days;
  const per = platform.PERIODS[p.period];
  if (per) {
    const qty = Math.max(1, Number(p.qty) || parseInt((String(p.note || '').match(/^(\d+)x/) || [0, '1'])[1], 10));
    days = per.days * qty;
  } else {
    days = Math.max(1, Math.round(Number(p.amount) / Math.max(1, Number(plan.price)))) * 30;
  }
  days += Number(p.bonus_days || 0);
  const cur = t.plan_id ? (await db.q('SELECT * FROM plans WHERE id=$1', [t.plan_id])).rows[0] : null;
  const qd = platform.changeQuote(t, cur, plan, days, 1);
  const expires = qd.expires;
  await db.q(`UPDATE tenants SET plan_id=$1, status='active', expires_at=$2, reminded_at=NULL WHERE id=$3`, [plan.id, expires, t.id]);
  if (cur && cur.id !== plan.id) {
    await log(req, 'tenant.plan_change', `${cur.code} -> ${plan.code} (${qd.kind}): ${qd.remainDays} unused days worth ৳${qd.credit} became ${qd.creditDays} days`, t.id);
  }
  const ps = await platform.settings();
  const inv = `${(ps.invoice_prefix || 'KP').replace(/[^A-Za-z0-9-]/g, '')}-${new Date().getFullYear()}-${String(p.id).padStart(5, '0')}`;
  await db.q(`UPDATE platform_payments SET status='approved', reviewed_by=$1, reviewed_at=now(), invoice_no=COALESCE(invoice_no,$3) WHERE id=$2`, [req.sadmin.id, p.id, inv]);
  if (p.coupon_code) await db.q('UPDATE platform_coupons SET used=used+1 WHERE upper(code)=upper($1)', [p.coupon_code]);
  marketing.track(null, 'Purchase', { value: Number(p.amount), transactionId: inv, phone: t.owner_phone, email: t.owner_email, externalId: 't' + t.id, tenantId: t.id, att: t.attribution || {}, contentIds: [plan.code] }).catch(() => {});
  mw.bust(t.id);
  await log(req, 'payment.approve', `${p.trx_id || ''} ৳${p.amount} -> ${plan.code} +${days}d until ${expires.toISOString().slice(0, 10)}`, t.id);
  if (ps.sms_on_approve === '1' && t.owner_phone) {
    sendSms(null, t.owner_phone, `${ps.brand_name || config.platformName}: payment ${U.money(p.amount)} received. ${t.name} is active until ${expires.toISOString().slice(0, 10)}. Invoice ${inv}. Thank you!`).catch(() => {});
  }
}
r.post('/superadmin/payments/:id(\\d+)', mw.superRole('billing'), async (req, res, next) => {
  try {
    const p = (await db.q('SELECT * FROM platform_payments WHERE id=$1', [req.params.id])).rows[0];
    if (p && p.status === 'pending') {
      if (req.body.action === 'approve') { await approvePayment(req, p); req.flash('ok', 'Payment approved and the store extended.'); }
      if (req.body.action === 'reject') {
        const why = String(req.body.note || '').slice(0, 200) || 'Payment not found';
        await db.q(`UPDATE platform_payments SET status='rejected', admin_note=$1, reviewed_by=$2, reviewed_at=now() WHERE id=$3`, [why, req.sadmin.id, p.id]);
        await log(req, 'payment.reject', `${p.trx_id}: ${why}`, p.tenant_id);
        const t = (await db.q('SELECT name, owner_phone FROM tenants WHERE id=$1', [p.tenant_id])).rows[0];
        const ps = await platform.settings();
        if (t && t.owner_phone && ps.sms_on_approve === '1') sendSms(null, t.owner_phone, `${ps.brand_name || config.platformName}: we could not verify your payment (TrxID ${p.trx_id}). Reason: ${why}. Please check and submit again.`).catch(() => {});
        req.flash('ok', 'Payment rejected. The store owner was told why.');
      }
    }
    if (p && req.body.action === 'note') { await db.q('UPDATE platform_payments SET admin_note=$1 WHERE id=$2', [String(req.body.note || '').slice(0, 300), p.id]); req.flash('ok', 'Note saved.'); }
    res.redirect('/superadmin/payments' + (req.body.back ? '?' + String(req.body.back).replace(/[^\w=&%.-]/g, '') : ''));
  } catch (e) { next(e); }
});
r.post('/superadmin/payments/manual', mw.superRole('billing'), async (req, res, next) => {
  try {
    const b = req.body;
    const plan = (await db.q('SELECT * FROM plans WHERE id=$1', [U.int(b.plan_id)])).rows[0];
    if (!plan || !U.int(b.tenant_id)) { req.flash('err', 'Choose a store and a plan.'); return res.redirect('/superadmin/payments'); }
    const period = platform.PERIODS[b.period] ? b.period : 'monthly';
    const qty = Math.min(24, Math.max(1, U.int(b.qty, 1)));
    const amount = b.amount !== '' && b.amount != null ? U.num(b.amount) : (Number(plan[platform.PERIODS[period].col] || 0) * qty);
    const p = (await db.q(`INSERT INTO platform_payments(tenant_id,plan_id,amount,method,sender,trx_id,note,period,qty,admin_note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [U.int(b.tenant_id), plan.id, amount, b.method || 'cash', U.normPhone(b.sender) || null, String(b.trx_id || '').trim() || null, `${qty}x ${period}`, period, qty, 'Added by super admin'])).rows[0];
    await approvePayment(req, p);
    req.flash('ok', 'Payment recorded and store extended.');
    res.redirect('/superadmin/payments?status=approved');
  } catch (e) { next(e); }
});
r.get('/superadmin/payments/:id(\\d+)/invoice', async (req, res, next) => {
  try {
    const p = (await db.q(`SELECT p.*, pl.name AS plan_name, m.name AS method_name FROM platform_payments p LEFT JOIN plans pl ON pl.id=p.plan_id LEFT JOIN platform_pay_methods m ON m.id=p.method_id WHERE p.id=$1`, [U.int(req.params.id)])).rows[0];
    if (!p) return res.redirect('/superadmin/payments');
    const t = (await db.q('SELECT * FROM tenants WHERE id=$1', [p.tenant_id])).rows[0];
    res.render('shared/invoice', { p, t, ps: await platform.settings(), brand: config.platformName });
  } catch (e) { next(e); }
});

// ---------------- marketing & self analytics for the platform itself ----------------
const MKW = (R, params, col = 'at') => U.rangeSql(col, R, params);
r.get('/superadmin/marketing', mw.superRole(), async (req, res, next) => {
  try {
    const R = U.dateRange(req, '7d');
    const one = async (from, to) => {
      const p = []; const w = MKW({ from, to }, p);
      return (await db.q(`SELECT count(DISTINCT vid) FILTER (WHERE kind='pageview')::int visitors, count(DISTINCT vid) FILTER (WHERE kind='pageview' AND is_new)::int new_visitors,
          count(DISTINCT sid) FILTER (WHERE kind='pageview')::int sessions, count(*) FILTER (WHERE kind='pageview')::int views,
          count(*) FILTER (WHERE kind='lead')::int leads, count(*) FILTER (WHERE kind='signup')::int signups, count(*) FILTER (WHERE kind='trial')::int trials,
          count(*) FILTER (WHERE kind='checkout')::int checkouts, count(*) FILTER (WHERE kind='purchase')::int purchases, COALESCE(sum(value) FILTER (WHERE kind='purchase'),0)::float revenue
        FROM pa_hits WHERE ${w}`, p)).rows[0];
    };
    const [cur, prev] = await Promise.all([one(R.from, R.to), one(R.prev[0], R.prev[1])]);
    const series = await U.series(db, { table: 'pa_hits', col: 'at', values: { visitors: "count(DISTINCT vid) FILTER (WHERE kind='pageview')", views: "count(*) FILTER (WHERE kind='pageview')", signups: "count(*) FILTER (WHERE kind='signup')", revenue: "sum(value) FILTER (WHERE kind='purchase')" }, r: R });
    const p = []; const w = MKW(R, p);
    const q = async (sql) => (await db.q(sql, p)).rows;
    const [funnel] = await q(`SELECT count(DISTINCT vid) FILTER (WHERE kind='pageview')::int visitors, count(DISTINCT vid) FILTER (WHERE kind='pageview' AND path IN ('/pricing','/themes','/demo'))::int interested,
        count(DISTINCT vid) FILTER (WHERE kind='pageview' AND path='/signup')::int signup_page, count(*) FILTER (WHERE kind='lead')::int leads, count(*) FILTER (WHERE kind='signup')::int signups,
        count(DISTINCT tenant_id) FILTER (WHERE kind='checkout')::int checkouts, count(DISTINCT tenant_id) FILTER (WHERE kind='purchase')::int paid FROM pa_hits WHERE ${w}`);
    const firsts = `SELECT DISTINCT ON (vid) vid, COALESCE(source,'(direct)') s, COALESCE(medium,'') m, COALESCE(campaign,'') c, path, device, browser, os, country FROM pa_hits WHERE kind='pageview' AND source IS NOT NULL AND ${w} ORDER BY vid, at`;
    const srcV = await q(`SELECT s, m, count(*)::int visitors FROM (${firsts}) f GROUP BY 1,2`);
    const srcC = await q(`SELECT COALESCE(source,'(direct)') s, COALESCE(medium,'') m, count(*) FILTER (WHERE kind='lead')::int leads, count(*) FILTER (WHERE kind='signup')::int signups,
        count(*) FILTER (WHERE kind='purchase')::int purchases, COALESCE(sum(value) FILTER (WHERE kind='purchase'),0)::float revenue FROM pa_hits WHERE kind<>'pageview' AND ${w} GROUP BY 1,2`);
    const merge = (A, B, keyf) => { const m = new Map(); A.forEach((x) => m.set(keyf(x), { ...x, leads: 0, signups: 0, purchases: 0, revenue: 0 })); B.forEach((x) => { const k = keyf(x); m.set(k, { visitors: 0, ...(m.get(k) || {}), ...x, visitors: (m.get(k) || {}).visitors || 0 }); }); return [...m.values()].sort((a, b) => b.visitors - a.visitors || b.signups - a.signups); };
    const sources = merge(srcV, srcC, (x) => x.s + '|' + x.m);
    const campV = await q(`SELECT s, m, c, count(*)::int visitors FROM (${firsts}) f WHERE c<>'' GROUP BY 1,2,3`);
    const campC = await q(`SELECT COALESCE(source,'(direct)') s, COALESCE(medium,'') m, campaign c, count(*) FILTER (WHERE kind='lead')::int leads, count(*) FILTER (WHERE kind='signup')::int signups,
        count(*) FILTER (WHERE kind='purchase')::int purchases, COALESCE(sum(value) FILTER (WHERE kind='purchase'),0)::float revenue FROM pa_hits WHERE kind<>'pageview' AND campaign IS NOT NULL AND campaign<>'' AND ${w} GROUP BY 1,2,3`);
    const campaigns = merge(campV, campC, (x) => x.s + '|' + x.m + '|' + x.c);
    const landing = await q(`SELECT path, count(*)::int n FROM (SELECT DISTINCT ON (sid) sid, path FROM pa_hits WHERE kind='pageview' AND ${w} ORDER BY sid, at) x GROUP BY 1 ORDER BY 2 DESC LIMIT 12`);
    const pages = await q(`SELECT path, count(*)::int views, count(DISTINCT vid)::int visitors FROM pa_hits WHERE kind='pageview' AND ${w} GROUP BY 1 ORDER BY 2 DESC LIMIT 15`);
    const dim = async (col) => q(`SELECT COALESCE(${col},'—') k, count(DISTINCT vid)::int n FROM pa_hits WHERE kind='pageview' AND ${w} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`);
    const [devices, browsers, oses, countries, refs] = await Promise.all([dim('device'), dim('browser'), dim('os'), dim('country'),
      q(`SELECT ref_host k, count(DISTINCT vid)::int n FROM pa_hits WHERE kind='pageview' AND ref_host IS NOT NULL AND ${w} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`)]);
    const recent = (await db.q(`SELECT h.at, h.kind, h.source, h.medium, h.campaign, h.value, h.vid, t.id tid, t.name, t.slug, t.status FROM pa_hits h LEFT JOIN tenants t ON t.id=h.tenant_id
      WHERE h.kind IN ('signup','purchase','checkout') ORDER BY h.at DESC LIMIT 15`)).rows;
    const allTime = (await db.q(`SELECT COALESCE(NULLIF(t.attribution->>'s',''),'(unknown)') s, COALESCE(t.attribution->>'m','') m, count(*)::int stores, count(*) FILTER (WHERE t.status='active')::int active,
        COALESCE(sum((SELECT sum(amount) FROM platform_payments x WHERE x.tenant_id=t.id AND x.status='approved')),0)::float paid FROM tenants t WHERE NOT t.is_demo GROUP BY 1,2 ORDER BY 5 DESC, 3 DESC LIMIT 20`)).rows;
    const live = (await db.q(`SELECT count(DISTINCT vid)::int n FROM pa_hits WHERE kind='pageview' AND at > now() - interval '5 minutes'`)).rows[0].n;
    const { ps, sec } = await marketing.settings();
    const channels = { meta: !!(ps.mk_meta_pixel), meta_api: !!(ps.mk_meta_pixel && sec.mk_meta_token), ga4: !!ps.mk_ga4_id, tiktok: !!ps.mk_tiktok_pixel, pinterest: !!ps.mk_pinterest_tag, gads: !!ps.mk_gads_id, gtm: !!ps.mk_gtm_id, clarity: !!ps.mk_clarity_id };
    res.render('super/marketing', { title: 'Marketing & analytics', tab: 'overview', R, query: req.query, cur, prev, series, funnel, sources, campaigns, landing, pages, devices, browsers, oses, countries, refs, recent, allTime, live, channels });
  } catch (e) { next(e); }
});
r.get('/superadmin/marketing/live', mw.superRole(), async (req, res, next) => {
  try {
    const rows = (await db.q(`SELECT h.*, t.name tname, t.id tid FROM pa_hits h LEFT JOIN tenants t ON t.id=h.tenant_id ORDER BY h.at DESC LIMIT 80`)).rows;
    const active = (await db.q(`SELECT DISTINCT ON (vid) vid, path, source, device, browser, at FROM pa_hits WHERE kind='pageview' AND at > now() - interval '5 minutes' ORDER BY vid, at DESC`)).rows;
    if (req.query.json) return res.json({ active: active.length, pages: Object.entries(active.reduce((a, x) => { a[x.path] = (a[x.path] || 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 8), rows: rows.slice(0, 40).map((x) => ({ at: x.at, kind: x.kind, path: x.path, source: x.source, campaign: x.campaign, device: x.device, browser: x.browser, vid: x.vid, value: Number(x.value), tname: x.tname, tid: x.tid })) });
    res.render('super/marketing', { title: 'Marketing & analytics', tab: 'live', rows, active });
  } catch (e) { next(e); }
});
r.get('/superadmin/marketing/visitor/:vid', mw.superRole(), async (req, res, next) => {
  try {
    const vid = String(req.params.vid).replace(/[^a-z0-9]/gi, '').slice(0, 30);
    const rows = (await db.q(`SELECT h.*, t.name tname, t.slug FROM pa_hits h LEFT JOIN tenants t ON t.id=h.tenant_id WHERE h.vid=$1 ORDER BY h.at LIMIT 500`, [vid])).rows;
    const stores = (await db.q(`SELECT id, name, slug, status, created_at FROM tenants WHERE attribution->>'vid'=$1`, [vid])).rows;
    res.render('super/marketing', { title: 'Visitor journey', tab: 'visitor', vid, rows, stores });
  } catch (e) { next(e); }
});
r.get('/superadmin/marketing/setup', mw.superRole(), async (req, res, next) => {
  try {
    const { ps, sec } = await marketing.settings();
    const has = Object.fromEntries(marketing.SECRET_KEYS.map((k) => [k, !!sec[k]]));
    const sum = (await db.q(`SELECT channel, count(*) FILTER (WHERE ok)::int ok, count(*) FILTER (WHERE NOT ok)::int bad, max(at) FILTER (WHERE ok) last_ok FROM pa_event_log WHERE at > now() - interval '7 days' GROUP BY 1`)).rows;
    res.render('super/marketing', { title: 'Pixels & tracking setup', tab: 'setup', s: ps, has, sum: Object.fromEntries(sum.map((x) => [x.channel, x])), domain: config.platformDomain });
  } catch (e) { next(e); }
});
r.post('/superadmin/marketing/setup', mw.superRole(), async (req, res, next) => {
  try {
    const b = req.body, out = {};
    const clean = (k, re, n = 120) => { const v = String(b[k] || '').trim().slice(0, n); out[k] = !v || re.test(v) ? v : ''; if (v && !re.test(v)) throw Object.assign(new Error(`"${v}" does not look right for this field.`), { user: true }); };
    try {
      clean('mk_meta_pixel', /^\d{8,20}$/); clean('mk_meta_test_code', /^[A-Z0-9]{3,20}$/i, 20);
      clean('mk_ga4_id', /^G-[A-Z0-9]{4,15}$/i); clean('mk_gads_id', /^AW-\d{6,15}$/i); clean('mk_gads_signup_label', /^[A-Za-z0-9_-]{4,40}$/); clean('mk_gads_purchase_label', /^[A-Za-z0-9_-]{4,40}$/);
      clean('mk_gtm_id', /^GTM-[A-Z0-9]{4,12}$/i); clean('mk_tiktok_pixel', /^[A-Z0-9]{10,30}$/i); clean('mk_pinterest_tag', /^\d{8,20}$/); clean('mk_pinterest_account', /^\d{6,25}$/);
      clean('mk_clarity_id', /^[a-z0-9]{6,15}$/i);
    } catch (e) { req.flash('err', e.message); return res.redirect('/superadmin/marketing/setup'); }
    ['mk_ga4_id', 'mk_gads_id', 'mk_gtm_id'].forEach((k) => { out[k] = out[k].toUpperCase(); });
    out.mk_track_staff = b.mk_track_staff ? '1' : '0';
    out.mk_retention_days = String(Math.max(30, Math.min(1500, U.int(b.mk_retention_days, 400))));
    const { sec } = await marketing.settings();
    marketing.SECRET_KEYS.forEach((k) => { if (b[k]) sec[k] = String(b[k]).trim().slice(0, 600); });
    [].concat(b.clear || []).forEach((k) => { if (marketing.SECRET_KEYS.includes(k)) delete sec[k]; });
    out.mk_secrets = U.encrypt(sec);
    await platform.setSettings(out);
    await log(req, 'marketing.setup');
    req.flash('ok', 'Tracking settings saved. They are live on the website now.');
    res.redirect('/superadmin/marketing/setup');
  } catch (e) { next(e); }
});
r.post('/superadmin/marketing/test', mw.superRole(), async (req, res, next) => {
  try {
    const before = (await db.q('SELECT COALESCE(max(id),0)::bigint m FROM pa_event_log')).rows[0].m;
    await marketing.serverEvent(req, 'Lead', { att: { ip: req.ip, ua: String(req.get('user-agent') || ''), url: `https://${config.platformDomain}/signup` }, email: 'test@example.com', externalId: 'test' });
    const rows = (await db.q('SELECT * FROM pa_event_log WHERE id > $1 ORDER BY id', [before])).rows;
    if (!rows.length) req.flash('err', 'Nothing was sent: add a pixel ID together with its access token / API secret first.');
    else req.flash(rows.every((x) => x.ok) ? 'ok' : 'err', rows.map((x) => `${x.channel}: ${x.ok ? 'received ✓' : 'failed (' + (x.status || 'no answer') + ') ' + String(x.message || '').slice(0, 120)}`).join(' · '));
    res.redirect('/superadmin/marketing/setup');
  } catch (e) { next(e); }
});
r.get('/superadmin/marketing/seo', mw.superRole(), async (req, res, next) => {
  try { res.render('super/marketing', { title: 'SEO', tab: 'seo', s: await platform.settings(), PAGES: marketing.PAGE_SEO, domain: config.platformDomain }); } catch (e) { next(e); }
});
r.post('/superadmin/marketing/seo', mw.superRole(), async (req, res, next) => {
  try {
    const b = req.body, out = {};
    marketing.PAGE_SEO.forEach((k) => { out[`mk_seo_${k}_title`] = String(b[`mk_seo_${k}_title`] || '').trim().slice(0, 90); out[`mk_seo_${k}_desc`] = String(b[`mk_seo_${k}_desc`] || '').trim().slice(0, 300); });
    ['mk_verify_google', 'mk_verify_bing', 'mk_verify_facebook', 'mk_verify_pinterest', 'mk_verify_yandex'].forEach((k) => {
      let v = String(b[k] || '').trim(); const m = v.match(/content=["']([^"']+)["']/); if (m) v = m[1];
      out[k] = v.replace(/[^A-Za-z0-9_\-=.]/g, '').slice(0, 120);
    });
    out.mk_seo_jsonld = b.mk_seo_jsonld ? '1' : '0';
    await platform.setSettings(out);
    await log(req, 'marketing.seo');
    req.flash('ok', 'SEO settings saved.');
    res.redirect('/superadmin/marketing/seo');
  } catch (e) { next(e); }
});
r.get('/superadmin/marketing/log', mw.superRole(), async (req, res, next) => {
  try {
    const ch = ['meta', 'tiktok', 'pinterest', 'ga4'].includes(req.query.ch) ? req.query.ch : null;
    const rows = (await db.q(`SELECT l.*, t.name tname FROM pa_event_log l LEFT JOIN tenants t ON t.id=l.tenant_id ${ch ? 'WHERE channel=$1' : ''} ORDER BY l.id DESC LIMIT 300`, ch ? [ch] : [])).rows;
    res.render('super/marketing', { title: 'Server events log', tab: 'log', rows, ch });
  } catch (e) { next(e); }
});
r.get('/superadmin/marketing/links', mw.superRole(), (req, res) => res.render('super/marketing', { title: 'Ad link builder', tab: 'links', domain: config.platformDomain }));

// ---------------- website: branding, landing page, legal pages, billing rules ----------------
r.get('/superadmin/site', mw.superRole(), async (req, res, next) => {
  try {
    const ps = await platform.settings();
    res.render('super/site', { title: 'Website & branding', tab: ['brand', 'landing', 'legal', 'billing'].includes(req.query.tab) ? req.query.tab : 'brand', s: ps, L: platform.landing(ps), LD: platform.LANDING_DEFAULT, icons: SITE_ICONS });
  } catch (e) { next(e); }
});
const SITE_ICONS = ['shield', 'truck', 'trending-up', 'shopping-cart', 'wallet', 'palette', 'globe', 'tag', 'users', 'zap', 'smartphone', 'chart-line', 'gift', 'headset', 'lock', 'package', 'receipt', 'sparkles', 'store', 'whatsapp', 'bell', 'languages', 'credit-card', 'star'];
r.post('/superadmin/site', mw.superRole(), upload.fields([{ name: 'brand_logo', maxCount: 1 }, { name: 'brand_favicon', maxCount: 1 }, { name: 'og_image', maxCount: 1 }, { name: 'hero_image', maxCount: 1 }]), mw.csrfCheck, async (req, res, next) => {
  try {
    const b = req.body, tab = b.tab, ps = await platform.settings(), out = {};
    const str = (k, n = 300) => { out[k] = String(b[k] || '').trim().slice(0, n); };
    const img = async (field, dir, opts) => {
      if (b['remove_' + field]) { deletePlatformImage(ps[field]); out[field] = ''; }
      if (req.files && req.files[field]) { const u = await savePlatformImage(req.files[field][0], dir, opts); deletePlatformImage(ps[field]); out[field] = u; }
    };
    try {
      if (tab === 'brand') {
        ['brand_name', 'seo_title', 'social_facebook', 'social_youtube', 'social_instagram', 'social_tiktok', 'topbar_link', 'support_phone', 'support_whatsapp', 'support_email'].forEach((k) => str(k, 200));
        ['seo_description', 'footer_about', 'company_address', 'topbar_text'].forEach((k) => str(k, 500));
        ['chat_whatsapp', 'chat_messenger'].forEach((k) => str(k, 120)); ['chat_message', 'chat_label'].forEach((k) => str(k, 300));
        out.chat_on = b.chat_on ? '1' : '0'; out.chat_call = b.chat_call ? '1' : '0';
        out.chat_position = b.chat_position === 'left' ? 'left' : 'right'; out.chat_pages = b.chat_pages === 'home' ? 'home' : 'all';
        ['brand_color', 'brand_color2'].forEach((k) => { out[k] = /^#[0-9a-f]{6}$/i.test(b[k] || '') ? b[k] : ps[k]; });
        await img('brand_logo', 'brand', { maxWidth: 500, format: 'png' });
        await img('brand_favicon', 'brand', { square: 128, format: 'png' });
        await img('og_image', 'brand', { maxWidth: 1200 });
      }
      if (tab === 'landing') {
        const L = platform.landing(ps);
        const list = (k) => [].concat(b[k] || []);
        L.hero = { ...L.hero };
        ['badge', 'title', 'title2', 'title_bn', 'title2_bn', 'subtitle', 'cta', 'cta2'].forEach((k) => { L.hero[k] = String(b['hero_' + k] || '').trim().slice(0, 400); });
        if (b.remove_hero_image) { deletePlatformImage(L.hero.image); L.hero.image = ''; }
        if (req.files && req.files.hero_image) { const u = await savePlatformImage(req.files.hero_image[0], 'brand', { maxWidth: 1400 }); deletePlatformImage(L.hero.image); L.hero.image = u; }
        const zip = (keys, map) => { const cols = keys.map(list); return cols[0].map((_, i) => map(...cols.map((c) => String(c[i] || '').trim()))); };
        L.stats = zip(['stat_v', 'stat_l'], (v, l) => ({ v: v.slice(0, 20), l: l.slice(0, 60) })).filter((x) => x.v);
        L.steps = zip(['step_t', 'step_d'], (t, d) => ({ t: t.slice(0, 80), d: d.slice(0, 300) })).filter((x) => x.t);
        L.features = zip(['feat_i', 'feat_t', 'feat_d'], (i, t, d) => ({ i: SITE_ICONS.includes(i) ? i : 'sparkles', t: t.slice(0, 80), d: d.slice(0, 300) })).filter((x) => x.t);
        L.testimonials = zip(['tm_name', 'tm_role', 'tm_text'], (n, r2, t) => ({ name: n.slice(0, 60), role: r2.slice(0, 80), text: t.slice(0, 500) })).filter((x) => x.name && x.text);
        L.faq = zip(['faq_q', 'faq_a'], (q, a) => ({ q: q.slice(0, 200), a: a.slice(0, 1000) })).filter((x) => x.q && x.a);
        L.cta = { title: String(b.cta_title || '').slice(0, 120), text: String(b.cta_text || '').slice(0, 300), button: String(b.cta_button || '').slice(0, 40) };
        const sec = new Set([].concat(b.sections || []));
        L.sections = Object.fromEntries(Object.keys(platform.LANDING_DEFAULT.sections).map((k) => [k, sec.has(k)]));
        out.landing_json = JSON.stringify(L);
        if (b.reset) out.landing_json = '';
      }
      if (tab === 'legal') ['terms_text', 'privacy_text', 'refund_text'].forEach((k) => { out[k] = String(b[k] || '').slice(0, 20000); });
      if (tab === 'billing') {
        ['pay_note_en', 'pay_note_bn', 'invoice_prefix', 'invoice_footer', 'reminder_days'].forEach((k) => str(k, 300));
        out.reminder_days = String(out.reminder_days || '').split(/[,\s]+/).map((x) => parseInt(x, 10)).filter((x) => x > 0 && x < 60).join(',');
        ['allow_trial', 'allow_pay_now', 'reminder_sms', 'sms_on_approve', 'network_check'].forEach((k) => { out[k] = b[k] ? '1' : '0'; });
        if (out.allow_trial === '0' && out.allow_pay_now === '0') out.allow_pay_now = '1';
        out.trial_days = String(Math.max(0, Math.min(90, U.int(b.trial_days, 7))));
      }
    } catch (e) { req.flash('err', e.message || 'Upload failed'); return res.redirect('/superadmin/site?tab=' + encodeURIComponent(tab || 'brand')); }
    await platform.setSettings(out);
    await log(req, 'site.' + tab);
    req.flash('ok', 'Saved. The website is updated.');
    res.redirect('/superadmin/site?tab=' + encodeURIComponent(tab || 'brand'));
  } catch (e) { next(e); }
});

// ---------------- payment methods (how stores pay the platform) ----------------
r.get('/superadmin/pay-methods', mw.superRole('billing'), async (req, res, next) => {
  try {
    const rows = await platform.payMethods(true);
    res.render('super/pay-methods', { title: 'Payment methods', rows, edit: rows.find((x) => String(x.id) === req.query.edit) || (req.query.new ? {} : null), ACTIONS: platform.PAY_ACTIONS, STEPS: platform.STEPS });
  } catch (e) { next(e); }
});
r.post('/superadmin/pay-methods', mw.superRole('billing'), upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'qr', maxCount: 1 }]), mw.csrfCheck, async (req, res, next) => {
  try {
    const b = req.body, id = U.int(b.id);
    const str = (k, n = 200) => String(b[k] || '').trim().slice(0, n) || null;
    const cur = id ? (await db.q('SELECT * FROM platform_pay_methods WHERE id=$1', [id])).rows[0] : null;
    if (b.action === 'delete' && cur) {
      await db.q('DELETE FROM platform_pay_methods WHERE id=$1', [id]);
      deletePlatformImage(cur.logo); deletePlatformImage(cur.qr);
      await log(req, 'paymethod.delete', cur.name);
      req.flash('ok', 'Payment method deleted.');
      return res.redirect('/superadmin/pay-methods');
    }
    if (b.action === 'toggle' && cur) { await db.q('UPDATE platform_pay_methods SET enabled=NOT enabled WHERE id=$1', [id]); return res.redirect('/superadmin/pay-methods'); }
    const name = str('name', 60);
    if (!name) { req.flash('err', 'Enter a name.'); return res.redirect('/superadmin/pay-methods?new=1'); }
    let logo = cur ? cur.logo : null, qr = cur ? cur.qr : null;
    try {
      if (req.files && req.files.logo) { const u = await savePlatformImage(req.files.logo[0], 'pay', { maxWidth: 300, format: 'png' }); deletePlatformImage(logo); logo = u; }
      if (req.files && req.files.qr) { const u = await savePlatformImage(req.files.qr[0], 'pay', { maxWidth: 600, format: 'png' }); deletePlatformImage(qr); qr = u; }
    } catch (e) { req.flash('err', e.message); return res.redirect('/superadmin/pay-methods?edit=' + (id || '')); }
    if (b.remove_logo) { deletePlatformImage(logo); logo = null; }
    if (b.remove_qr) { deletePlatformImage(qr); qr = null; }
    const vals = [String(b.code || U.slugify(name)).replace(/[^a-z0-9_-]/gi, '').toLowerCase().slice(0, 30) || 'method', name, ['mobile', 'bank', 'other'].includes(b.kind) ? b.kind : 'mobile',
      platform.PAY_ACTIONS[b.action_type] ? b.action_type : 'send_money', str('account_type', 30), str('number', 40), str('account_name', 100), str('bank_name', 100), str('branch', 100), str('routing', 30),
      Math.max(0, Math.min(10, U.num(b.fee_percent))), /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#475569', logo, qr,
      str('steps_en', 3000), str('steps_bn', 3000), str('note_en', 500), str('note_bn', 500), !!b.require_screenshot, !!b.require_sender, !!b.enabled, U.int(b.sort)];
    if (cur) {
      await db.q(`UPDATE platform_pay_methods SET code=$1,name=$2,kind=$3,action=$4,account_type=$5,number=$6,account_name=$7,bank_name=$8,branch=$9,routing=$10,fee_percent=$11,color=$12,logo=$13,qr=$14,
        steps_en=$15,steps_bn=$16,note_en=$17,note_bn=$18,require_screenshot=$19,require_sender=$20,enabled=$21,sort=$22 WHERE id=$23`, [...vals, id]);
    } else {
      await db.q(`INSERT INTO platform_pay_methods(code,name,kind,action,account_type,number,account_name,bank_name,branch,routing,fee_percent,color,logo,qr,steps_en,steps_bn,note_en,note_bn,require_screenshot,require_sender,enabled,sort)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`, vals);
    }
    await log(req, 'paymethod.save', name);
    req.flash('ok', 'Payment method saved.');
    res.redirect('/superadmin/pay-methods');
  } catch (e) { next(e); }
});

// ---------------- coupons for plan payments ----------------
r.get('/superadmin/coupons', mw.superRole('billing'), async (req, res, next) => {
  try {
    const rows = (await db.q('SELECT * FROM platform_coupons ORDER BY id DESC')).rows;
    res.render('super/coupons', { title: 'Plan coupons', rows, plans: (await db.q('SELECT id,name FROM plans ORDER BY sort')).rows, edit: rows.find((x) => String(x.id) === req.query.edit) || null, PERIODS: platform.PERIODS });
  } catch (e) { next(e); }
});
r.post('/superadmin/coupons', mw.superRole('billing'), async (req, res, next) => {
  try {
    const b = req.body, id = U.int(b.id);
    if (b.action === 'delete' && id) { await db.q('DELETE FROM platform_coupons WHERE id=$1', [id]); req.flash('ok', 'Coupon deleted.'); return res.redirect('/superadmin/coupons'); }
    if (b.action === 'toggle' && id) { await db.q('UPDATE platform_coupons SET active=NOT active WHERE id=$1', [id]); return res.redirect('/superadmin/coupons'); }
    const code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30);
    if (code.length < 3) { req.flash('err', 'Coupon code must be at least 3 letters or numbers.'); return res.redirect('/superadmin/coupons'); }
    const planIds = [].concat(b.plan_ids || []).map((x) => U.int(x)).filter(Boolean);
    const periods = [].concat(b.periods || []).filter((x) => platform.PERIODS[x]);
    const d = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v + 'T00:00:00+06:00' : null);
    const vals = [code, ['percent', 'fixed', 'days'].includes(b.type) ? b.type : 'percent', U.num(b.value), planIds.length ? planIds : null, periods.length ? periods : null,
      U.int(b.max_uses) || null, Math.max(1, U.int(b.per_tenant, 1)), !!b.first_payment_only, d(b.starts_at), b.expires_at ? String(b.expires_at) + 'T23:59:59+06:00' : null, String(b.note || '').slice(0, 200) || null, !!b.active];
    try {
      if (id) await db.q(`UPDATE platform_coupons SET code=$1,type=$2,value=$3,plan_ids=$4,periods=$5,max_uses=$6,per_tenant=$7,first_payment_only=$8,starts_at=$9,expires_at=$10,note=$11,active=$12 WHERE id=$13`, [...vals, id]);
      else await db.q(`INSERT INTO platform_coupons(code,type,value,plan_ids,periods,max_uses,per_tenant,first_payment_only,starts_at,expires_at,note,active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, vals);
    } catch (e) { req.flash('err', 'That coupon code already exists.'); return res.redirect('/superadmin/coupons'); }
    await log(req, 'coupon.save', code);
    req.flash('ok', 'Coupon saved.');
    res.redirect('/superadmin/coupons');
  } catch (e) { next(e); }
});

// ---------------- support & announcements ----------------
r.get('/superadmin/support', async (req, res, next) => {
  try {
    const rows = (await db.sq(`SELECT s.*, t.name AS store, t.slug FROM support_tickets s JOIN tenants t ON t.id=s.tenant_id ORDER BY (s.status='open') DESC, s.updated_at DESC LIMIT 200`)).rows;
    let open = null, msgs = [];
    if (req.query.t) { open = rows.find((x) => String(x.id) === req.query.t); if (open) msgs = (await db.sq('SELECT * FROM ticket_messages WHERE ticket_id=$1 ORDER BY id', [open.id])).rows; }
    res.render('super/support', { title: 'Support tickets', rows, open, msgs });
  } catch (e) { next(e); }
});
r.post('/superadmin/support/:id(\\d+)', async (req, res, next) => {
  try {
    const t = (await db.sq('SELECT * FROM support_tickets WHERE id=$1', [req.params.id])).rows[0];
    if (t) {
      if (req.body.body) await db.sq('INSERT INTO ticket_messages(tenant_id,ticket_id,from_super,author,body) VALUES ($1,$2,true,$3,$4)', [t.tenant_id, t.id, req.sadmin.name, String(req.body.body).slice(0, 5000)]);
      await db.sq('UPDATE support_tickets SET status=$1, updated_at=now() WHERE id=$2', [req.body.close ? 'closed' : 'answered', t.id]);
    }
    res.redirect('/superadmin/support?t=' + req.params.id);
  } catch (e) { next(e); }
});
r.get('/superadmin/announcements', async (req, res, next) => {
  try { res.render('super/announcements', { title: 'Announcements', rows: (await db.q('SELECT * FROM announcements ORDER BY id DESC')).rows }); } catch (e) { next(e); }
});
r.post('/superadmin/announcements', async (req, res, next) => {
  try {
    const b = req.body;
    if (b.id && b.action === 'toggle') await db.q('UPDATE announcements SET active=NOT active WHERE id=$1', [U.int(b.id)]);
    else if (b.id && b.action === 'delete') await db.q('DELETE FROM announcements WHERE id=$1', [U.int(b.id)]);
    else if (b.title) await db.q('INSERT INTO announcements(title,body,level) VALUES ($1,$2,$3)', [String(b.title).slice(0, 150), String(b.body || '').slice(0, 2000), ['info', 'warn', 'success'].includes(b.level) ? b.level : 'info']);
    res.redirect('/superadmin/announcements');
  } catch (e) { next(e); }
});
r.post('/superadmin/broadcast-sms', mw.superRole(), async (req, res, next) => {
  try {
    const { sendSms } = require('../services/integrations');
    const msg = String(req.body.message || '').slice(0, 300);
    const status = req.body.status || 'all';
    const rows = (await db.q(`SELECT owner_phone FROM tenants WHERE owner_phone IS NOT NULL AND ($1='all' OR status=$1)`, [status])).rows;
    let n = 0;
    for (const t of rows) { if (msg && U.validPhone(t.owner_phone)) { await sendSms(null, t.owner_phone, msg); n++; } }
    await log(req, 'broadcast.sms', `${n} stores: ${msg.slice(0, 60)}`);
    req.flash('ok', `SMS sent to ${n} store owners.`);
    res.redirect('/superadmin/announcements');
  } catch (e) { next(e); }
});

// ---------------- usage & security ----------------
// Photo check: every photo a store shows must exist on disk. When ALL are missing the uploads
// folder was not kept between deploys (Coolify: persistent volume at /app/uploads is missing).
r.get('/superadmin/photo-check', async (req, res, next) => {
  try {
    const fs = require('fs'), path = require('path'), { usedUploads } = require('../services/uploads');
    const ts = (await db.sq('SELECT id, name, slug, status FROM tenants ORDER BY id DESC LIMIT 1000')).rows;
    const rows = []; let total = 0, missing = 0;
    for (const t of ts) {
      const used = [...await usedUploads(t.id)];
      const gone = used.filter((u) => !fs.existsSync(path.join(config.uploadsDir, String(t.id), path.basename(u))));
      total += used.length; missing += gone.length;
      if (used.length) rows.push({ ...t, used: used.length, gone: gone.length, sample: gone.slice(0, 3) });
    }
    rows.sort((x, y) => y.gone - x.gone);
    let writable = true; try { fs.accessSync(config.uploadsDir, fs.constants.W_OK); } catch (_) { writable = false; }
    res.render('super/photo-check', { title: 'Photo check', rows, total, missing, writable, dir: config.uploadsDir });
  } catch (e) { next(e); }
});
r.get('/superadmin/usage', async (req, res, next) => {
  try {
    const rows = (await db.sq(`SELECT t.id, t.name, t.slug, t.status, p.name AS plan, p.storage_mb, p.max_products, p.max_orders_month, t.quota_overrides,
      (SELECT COALESCE(sum(bytes),0) FROM media_files m WHERE m.tenant_id=t.id)::bigint bytes,
      (SELECT count(*) FROM products x WHERE x.tenant_id=t.id)::int products,
      (SELECT count(*) FROM orders o WHERE o.tenant_id=t.id AND o.created_at >= date_trunc('month', now()))::int orders_month,
      t.sms_used FROM tenants t LEFT JOIN plans p ON p.id=t.plan_id ORDER BY bytes DESC LIMIT 300`)).rows;
    rows.forEach((x) => {
      const q = platform.quotas(x, x);
      x.q = q; x.mb = Math.round(Number(x.bytes) / 1048576 * 10) / 10;
      x.pct = q.storage_mb ? Math.round(x.mb / q.storage_mb * 100) : 0;
    });
    res.render('super/usage', { title: 'Usage & resources', rows });
  } catch (e) { next(e); }
});
r.get('/superadmin/security', async (req, res, next) => {
  try {
    const [fails, locked, logs] = await Promise.all([
      db.q(`SELECT scope, identifier, ip, count(*)::int n, max(created_at) last FROM login_attempts WHERE NOT success AND created_at > now() - interval '24 hours' GROUP BY 1,2,3 ORDER BY n DESC LIMIT 50`),
      db.q(`SELECT scope, identifier, count(*)::int n FROM login_attempts WHERE NOT success AND created_at > now() - interval '15 minutes' GROUP BY 1,2 HAVING count(*) >= 5`),
      db.q(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200`)
    ]);
    const role = (await db.q('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0] || {};
    const rls = (await db.q(`SELECT count(*)::int n FROM pg_class WHERE relrowsecurity AND relforcerowsecurity AND relname = ANY($1)`, [db.TENANT_TABLES])).rows[0].n;
    const checks = [
      { ok: rls === db.TENANT_TABLES.length, label: `Row-Level Security enabled on ${rls}/${db.TENANT_TABLES.length} tenant tables` },
      { ok: !role.rolsuper && !role.rolbypassrls, label: 'App connects with a non-superuser database role (RLS enforced by PostgreSQL)', fix: 'See README → Hardening to create a dedicated role.' },
      { ok: !/CHANGE_ME/.test(config.sessionSecret), label: 'Session secret changed from default', fix: 'Edit sessionSecret in config.js' },
      { ok: !/CHANGE_ME/.test(config.encryptionKey), label: 'Encryption key changed from default', fix: 'Edit encryptionKey in config.js (before any store saves keys)' },
      { ok: !config.devMode, label: 'Dev mode is off', fix: 'Set devMode: false in config.js' },
      { ok: config.sms.enabled, label: 'SMS gateway configured (OTP + order SMS)', fix: 'Fill sms.urlTemplate in config.js' },
      { ok: config.domains.serverIp !== '0.0.0.0', label: 'Server IP set for custom domain checks', fix: 'Set domains.serverIp in config.js' }
    ];
    res.render('super/security', { title: 'Security center', fails: fails.rows, locked: locked.rows, logs: logs.rows, checks });
  } catch (e) { next(e); }
});
r.get('/superadmin/audit', async (req, res, next) => {
  try {
    const params = []; let where = '1=1';
    if (req.query.q) { params.push('%' + req.query.q + '%'); where = '(action ILIKE $1 OR detail ILIKE $1 OR actor_name ILIKE $1)'; }
    const rows = (await db.q(`SELECT a.*, t.slug FROM audit_logs a LEFT JOIN tenants t ON t.id=a.tenant_id WHERE ${where} ORDER BY a.id DESC LIMIT 500`, params)).rows;
    res.render('super/audit', { title: 'Audit log', rows, query: req.query });
  } catch (e) { next(e); }
});

// ---------------- settings & team ----------------
r.get('/superadmin/settings', async (req, res, next) => {
  try {
    const me = (await db.q('SELECT totp_secret FROM super_admins WHERE id=$1', [req.sadmin.id])).rows[0];
    let setup = null;
    if (!me.totp_secret) {
      req.session.totpSetup = req.session.totpSetup || U.totp.secret();
      setup = { secret: req.session.totpSetup, qr: await require('qrcode').toDataURL(U.totp.url(req.sadmin.email, config.platformName + ' Super Admin', req.session.totpSetup), { margin: 1, width: 200 }) };
    }
    const hasPexels = !!(await db.q(`SELECT 1 FROM platform_settings WHERE key='pexels_key' AND value<>''`)).rowCount;
    res.render('super/settings', { hasPexels, title: 'Platform settings', has2fa: !!me.totp_secret, setup, LOCK_DESIGNS: platform.LOCK_DESIGNS, s: await platform.settings(), admins: (await db.q('SELECT id,name,email,role,active FROM super_admins ORDER BY id')).rows, cfg: { sms: config.sms.enabled, mode: config.domains.mode, devMode: config.devMode } });
  } catch (e) { next(e); }
});
r.post('/superadmin/settings', mw.superRole(), async (req, res, next) => {
  try {
    const b = req.body;
    const keys = ['trial_days', 'grace_days', 'delete_after_days', 'bkash_number', 'nagad_number', 'rocket_number', 'support_phone', 'support_whatsapp', 'support_email', 'lock_title', 'lock_message'];
    const obj = Object.fromEntries(keys.map((k) => [k, String(b[k] || '').trim().slice(0, 200)]));
    ['signup_open', 'require_otp', 'customer_otp', 'maintenance', 'footer_branding', 'lock_show_contact'].forEach((k) => { obj[k] = b[k] ? '1' : '0'; });
    obj.lock_design = platform.LOCK_DESIGNS[b.lock_design] ? b.lock_design : 'construction';
    await platform.setSettings(obj);
    await log(req, 'platform.settings');
    req.flash('ok', 'Platform settings saved.');
    res.redirect('/superadmin/settings');
  } catch (e) { next(e); }
});
// ---------- copy / move data between stores ----------
r.get('/superadmin/transfer', mw.superRole(), async (req, res, next) => {
  try {
    const transfer = require('../services/transfer');
    const tenants = (await db.q('SELECT id, name, slug, status FROM tenants ORDER BY name')).rows;
    res.render('super/transfer', { title: 'Copy or move data', tenants, PARTS: transfer.PARTS, preview: null, f: { from: U.int(req.query.from) || '', to: '', parts: ['catalog', 'pages', 'banners', 'coupons'], mode: 'copy' } });
  } catch (e) { next(e); }
});
r.post('/superadmin/transfer', mw.superRole(), async (req, res, next) => {
  const transfer = require('../services/transfer');
  const b = req.body;
  const parts = [...new Set([].concat(b.parts || []).flatMap((x) => String(x).split(',')).filter((p) => transfer.PARTS[p]))];
  const f = { from: U.int(b.from), to: U.int(b.to), parts, mode: b.mode === 'move' ? 'move' : 'copy', ignore: !!b.ignore_limits };
  try {
    const tenants = (await db.q('SELECT id, name, slug, status FROM tenants ORDER BY name')).rows;
    const from = tenants.find((t) => t.id === f.from), to = tenants.find((t) => t.id === f.to);
    if (!from || !to || from.id === to.id) { req.flash('err', 'Choose two different stores.'); return res.redirect('/superadmin/transfer'); }
    if (!parts.length) { req.flash('err', 'Choose what to copy.'); return res.redirect('/superadmin/transfer?from=' + f.from); }
    if (b.step !== 'confirm') {
      const pv = await transfer.plan(from.id, to.id, parts);
      return res.render('super/transfer', { title: 'Copy or move data', tenants, PARTS: transfer.PARTS, preview: { ...pv, from, to }, f });
    }
    if (String(b.confirm_slug || '').trim().toLowerCase() !== to.slug) { req.flash('err', `Type the target store address "${to.slug}" to confirm.`); return res.redirect('/superadmin/transfer?from=' + f.from); }
    const out = await transfer.run({ fromId: from.id, toId: to.id, parts, mode: f.mode, ignoreLimits: f.ignore });
    mw.bust(from.id); mw.bust(to.id);
    const summary = Object.entries(out).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing';
    await log(req, 'tenant.transfer', `${f.mode} ${from.slug} -> ${to.slug}: ${parts.join('+')} (${summary})`, to.id);
    await log(req, 'tenant.transfer', `${f.mode} ${from.slug} -> ${to.slug}: ${parts.join('+')}`, from.id);
    req.flash('ok', `${f.mode === 'move' ? 'Moved' : 'Copied'} from ${from.name} to ${to.name}: ${summary}.`);
    res.redirect('/superadmin/tenants/' + to.id);
  } catch (e) { req.flash('err', e.message || 'Transfer failed. Nothing was changed.'); res.redirect('/superadmin/transfer?from=' + (f.from || '')); }
});

r.post('/superadmin/photos', mw.superRole(), async (req, res, next) => {
  try {
    const photos = require('../services/photos');
    const a = req.body.action;
    if (a === 'check') {
      const r = await photos.checkCatalog();
      req.flash(r.broken.length ? 'err' : 'ok', r.broken.length
        ? `${r.total - r.broken.length} of ${r.total} theme photos load. Not loading (these use a drawing instead): ${r.broken.slice(0, 12).map((b) => b.where[0] + ' (#' + b.id + ')').join('; ')}${r.broken.length > 12 ? ' …' : ''}`
        : `All ${r.total} theme photos load from this server.`);
      await log(req, 'platform.photos_check', `${r.broken.length} broken of ${r.total}`);
      return res.redirect('/superadmin/settings');
    }
    if (a === 'remove') { await db.q(`DELETE FROM platform_settings WHERE key='pexels_key'`); req.flash('ok', 'Stock photo key removed. New stores get drawn pictures.'); }
    else if (a === 'test') {
      try { const r = await photos.search('lipstick ' + Date.now().toString(36).slice(-2), { perPage: 3 }); req.flash(r.length ? 'ok' : 'err', r.length ? `Key works: found ${r.length} photos.` : 'The key works but no photos were found.'); }
      catch (e) { req.flash('err', 'Test failed: ' + e.message + '. Check the key and that your server can reach api.pexels.com.'); }
    } else {
      const k = String(req.body.pexels_key || '').trim();
      if (!/^[A-Za-z0-9]{20,100}$/.test(k)) { req.flash('err', 'That does not look like a Pexels API key.'); return res.redirect('/superadmin/settings'); }
      await db.q(`INSERT INTO platform_settings(key,value) VALUES ('pexels_key',$1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [U.encrypt({ k })]);
      await db.q('DELETE FROM stock_searches');
      // give the demo stores real photos in the background
      setImmediate(async () => {
        for (const t of (await db.q('SELECT id, slug, theme_key FROM tenants WHERE is_demo')).rows) {
          try { await provision.renderSampleMedia(t.id, t.theme_key, 'both', { replace: true }); if (t.slug === 'demo-landing') await provision.demoVideo(t); mw.bust(t.id); } catch (e) { console.error('[demo photos]', e.message); }
        }
      });
      req.flash('ok', 'Stock photo key saved. Press "Test key" to check it. The demo stores are getting real photos in the background (about a minute).');
    }
    await log(req, 'platform.photos', a);
    res.redirect('/superadmin/settings');
  } catch (e) { next(e); }
});
r.post('/superadmin/tenants/:id(\\d+)/refresh-photos', mw.superRole(), async (req, res, next) => {
  try {
    const t = (await db.q('SELECT * FROM tenants WHERE id=$1', [req.params.id])).rows[0];
    if (!t) return res.redirect('/superadmin/tenants');
    const st = await db.forTenant(t.id).one('SELECT data FROM store_settings WHERE tenant_id=$1', [t.id]);
    const r = await provision.renderSampleMedia(t.id, t.theme_key, (st && st.data.lang_mode) || 'en', { replace: true });
    mw.bust(t.id);
    await log(req, 'tenant.refresh_photos', `${t.slug}: ${r.photos} photos, ${r.drawn} drawn`, t.id);
    req.flash('ok', `Sample pictures refreshed: ${r.photos} real photos${r.drawn ? `, ${r.drawn} products drawn (no photo found or no key)` : ''}. Only sample products, sample categories and sample slides were changed.`);
    res.redirect('/superadmin/tenants/' + t.id);
  } catch (e) { next(e); }
});
r.post('/superadmin/admins', mw.superRole(), async (req, res, next) => {
  try {
    const b = req.body;
    if (b.id && b.action === 'toggle' && U.int(b.id) !== req.sadmin.id) await db.q('UPDATE super_admins SET active=NOT active WHERE id=$1', [U.int(b.id)]);
    else if (b.email && b.password && b.password.length >= 10) {
      await db.q('INSERT INTO super_admins(name,email,password_hash,role) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING',
        [String(b.name || b.email).slice(0, 60), b.email.toLowerCase(), await bcrypt.hash(b.password, 12), ['owner', 'support', 'billing'].includes(b.role) ? b.role : 'support']);
    } else req.flash('err', 'Email and a 10+ character password are required.');
    await log(req, 'super.admins', b.email || '#' + b.id);
    res.redirect('/superadmin/settings');
  } catch (e) { next(e); }
});
r.post('/superadmin/2fa-setup', async (req, res, next) => {
  try {
    if (req.body.action === 'enable') {
      if (!req.session.totpSetup || !U.totp.verify(req.body.code, req.session.totpSetup)) { req.flash('err', 'Wrong code.'); return res.redirect('/superadmin/settings'); }
      await db.q('UPDATE super_admins SET totp_secret=$1 WHERE id=$2', [req.session.totpSetup, req.sadmin.id]);
      delete req.session.totpSetup; await log(req, 'super.2fa_on'); req.flash('ok', 'Two-factor authentication is on.');
    } else {
      const u = (await db.q('SELECT password_hash FROM super_admins WHERE id=$1', [req.sadmin.id])).rows[0];
      if (!(await bcrypt.compare(String(req.body.password || ''), u.password_hash))) { req.flash('err', 'Password is wrong.'); return res.redirect('/superadmin/settings'); }
      await db.q('UPDATE super_admins SET totp_secret=NULL WHERE id=$1', [req.sadmin.id]); await log(req, 'super.2fa_off'); req.flash('ok', 'Two-factor authentication turned off.');
    }
    res.redirect('/superadmin/settings');
  } catch (e) { next(e); }
});
r.post('/superadmin/password', async (req, res, next) => {
  try {
    const u = (await db.q('SELECT * FROM super_admins WHERE id=$1', [req.sadmin.id])).rows[0];
    if (!(await bcrypt.compare(String(req.body.current || ''), u.password_hash)) || String(req.body.password || '').length < 10) {
      req.flash('err', 'Current password wrong, or new password shorter than 10 characters.');
    } else {
      await db.q('UPDATE super_admins SET password_hash=$1 WHERE id=$2', [await bcrypt.hash(req.body.password, 12), u.id]);
      await log(req, 'super.password');
      req.flash('ok', 'Password changed.');
    }
    res.redirect('/superadmin/settings');
  } catch (e) { next(e); }
});

module.exports = r;
