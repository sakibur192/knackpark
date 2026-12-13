// Marketing for the platform itself (knackpark.com): self-hosted analytics, ad pixels in the browser,
// server-side conversion APIs (Meta, TikTok, Pinterest, GA4), attribution of signups and payments.
// Runs only on the platform website; every store keeps its own pixels and analytics.
const crypto = require('crypto');
const db = require('../db');
const U = require('../util');
const platform = require('./platform');

const SECRET_KEYS = ['mk_meta_token', 'mk_tiktok_token', 'mk_pinterest_token', 'mk_ga4_secret'];
const PUBLIC_KEYS = ['mk_meta_pixel', 'mk_meta_test_code', 'mk_ga4_id', 'mk_gads_id', 'mk_gads_signup_label', 'mk_gads_purchase_label', 'mk_gtm_id', 'mk_tiktok_pixel',
  'mk_pinterest_tag', 'mk_pinterest_account', 'mk_clarity_id', 'mk_verify_google', 'mk_verify_bing', 'mk_verify_facebook', 'mk_verify_pinterest', 'mk_verify_yandex',
  'mk_seo_jsonld', 'mk_track_staff', 'mk_retention_days'];
const PAGE_SEO = ['home', 'pricing', 'themes', 'demo', 'signup', 'login'];

async function settings() {
  const ps = await platform.settings();
  let sec = {};
  try { sec = ps.mk_secrets ? U.decrypt(ps.mk_secrets) || {} : {}; } catch (_) { sec = {}; }
  return { ps, sec };
}

// ---------- tiny user-agent parser ----------
function device(ua) { if (/ipad|tablet|kindle|silk/i.test(ua)) return 'Tablet'; if (/mobi|android|iphone|ipod|opera mini/i.test(ua)) return 'Mobile'; return 'Desktop'; }
function browser(ua) {
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook app'; if (/Instagram/i.test(ua)) return 'Instagram app'; if (/musical_ly|TikTok|BytedanceWebview/i.test(ua)) return 'TikTok app';
  if (/Edg\//.test(ua)) return 'Edge'; if (/OPR\/|Opera/.test(ua)) return 'Opera'; if (/SamsungBrowser/.test(ua)) return 'Samsung Internet'; if (/UCBrowser/.test(ua)) return 'UC Browser';
  if (/Chrome\//.test(ua)) return 'Chrome'; if (/Firefox\//.test(ua)) return 'Firefox'; if (/Safari\//.test(ua)) return 'Safari'; return 'Other';
}
function os(ua) { if (/Android/i.test(ua)) return 'Android'; if (/iPhone|iPad|iOS/i.test(ua)) return 'iOS'; if (/Windows/i.test(ua)) return 'Windows'; if (/Mac OS X/i.test(ua)) return 'macOS'; if (/Linux/i.test(ua)) return 'Linux'; return 'Other'; }
const BOT = /bot|crawl|spider|slurp|facebookexternalhit|embedly|preview|monitor|pingdom|lighthouse|headless|curl|wget|python|axios|node-fetch|go-http|java\//i;

function cookies(req) {
  const out = {};
  String(req.get('cookie') || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
function sourceOf(req) {
  const q = req.query;
  const s = String(q.utm_source || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 40);
  const m = String(q.utm_medium || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 40);
  if (s) return { source: s.replace(/^(fb|meta)$/, 'facebook').replace(/^ig$/, 'instagram').replace(/^tt$/, 'tiktok'), medium: m || (q.fbclid || q.gclid || q.ttclid || q.epik ? 'cpc' : '') };
  if (q.fbclid) return { source: 'facebook', medium: m || 'paid' };
  if (q.gclid || q.gbraid || q.wbraid) return { source: 'google', medium: 'cpc' };
  if (q.ttclid) return { source: 'tiktok', medium: 'paid' };
  if (q.epik) return { source: 'pinterest', medium: 'paid' };
  const ref = String(req.get('referer') || '');
  if (!ref) return { source: '(direct)', medium: '(none)' };
  let host = '';
  try { host = new URL(ref).hostname.replace(/^www\./, '').toLowerCase(); } catch (_) { return { source: '(direct)', medium: '(none)' }; }
  if (host === req.hostname.replace(/^www\./, '')) return null;
  const map = [[/(^|\.)(facebook|fb)\.(com|me)$|^l\.facebook|^m\.facebook/, 'facebook', 'social'], [/instagram/, 'instagram', 'social'], [/messenger/, 'messenger', 'social'], [/tiktok/, 'tiktok', 'social'],
    [/pinterest|pin\.it/, 'pinterest', 'social'], [/youtube|youtu\.be/, 'youtube', 'social'], [/linkedin|lnkd/, 'linkedin', 'social'], [/t\.co$|twitter|x\.com/, 'x', 'social'],
    [/wa\.me|whatsapp/, 'whatsapp', 'social'], [/google\./, 'google', 'organic'], [/bing\./, 'bing', 'organic'], [/duckduckgo|yahoo|yandex|baidu/, host.split('.')[0], 'organic']];
  for (const [re, s2, md] of map) if (re.test(host)) return { source: s2, medium: md, ref: host };
  return { source: host.slice(0, 60), medium: 'referral', ref: host };
}

// ---------- the platform-site middleware: visitor id, first-touch attribution, page view ----------
function setCookie(res, req, name, value, days) {
  res.append('Set-Cookie', `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${days * 86400}; SameSite=Lax${req.secure ? '; Secure' : ''}`);
}
function middleware(req, res, next) {
  if (req.method !== 'GET' || req.path.startsWith('/superadmin') || req.path.startsWith('/api/') || req.path.startsWith('/preview/') || /\.(xml|txt|json|ico|png|svg)$/.test(req.path)) return next();
  const ck = cookies(req);
  let vid = /^v[a-f0-9]{20}$/.test(ck.kpv || '') ? ck.kpv : null;
  const isNew = !vid;
  if (!vid) { vid = 'v' + crypto.randomBytes(10).toString('hex'); setCookie(res, req, 'kpv', vid, 400); }
  let sid = /^s[a-f0-9]{12}$/.test(ck.kps || '') ? ck.kps : null;
  const continuing = !!sid;
  if (!sid) sid = 's' + crypto.randomBytes(6).toString('hex');
  res.append('Set-Cookie', `kps=${sid}; Path=/; Max-Age=1800; SameSite=Lax${req.secure ? '; Secure' : ''}`);
  req.kpVid = vid; req.kpSid = sid;
  const paidHit = req.query.fbclid || req.query.gclid || req.query.ttclid || req.query.epik || req.query.utm_source;
  const src = continuing && !paidHit ? null : sourceOf(req); // the source is taken when a visit starts (or a new ad click)
  // first touch kept 90 days; a new ad click replaces it (last paid click wins)
  let att = {};
  try { att = ck.kpa ? JSON.parse(ck.kpa) : {}; } catch (_) { att = {}; }
  const paid = req.query.fbclid || req.query.gclid || req.query.ttclid || req.query.epik || req.query.utm_source;
  if (src && (!att.s || paid)) {
    att = { s: src.source, m: src.medium, c: String(req.query.utm_campaign || '').slice(0, 80), ct: String(req.query.utm_content || '').slice(0, 80), t: String(req.query.utm_term || '').slice(0, 60),
      lp: req.path.slice(0, 80), r: (src.ref || '').slice(0, 60), at: Date.now() };
    if (req.query.fbclid) att.fbclid = String(req.query.fbclid).slice(0, 300);
    if (req.query.gclid) att.gclid = String(req.query.gclid).slice(0, 200);
    if (req.query.ttclid) att.ttclid = String(req.query.ttclid).slice(0, 200);
    if (req.query.epik) att.epik = String(req.query.epik).slice(0, 200);
    setCookie(res, req, 'kpa', JSON.stringify(att), 90);
    if (att.fbclid && !ck._fbc) setCookie(res, req, '_fbc', `fb.1.${Date.now()}.${att.fbclid}`, 90);
  }
  req.kpAtt = att;
  res.locals.mkEventId = 'e' + crypto.randomBytes(8).toString('hex');
  res.on('finish', () => {
    if (res.statusCode !== 200 || !String(res.get('content-type') || '').includes('text/html')) return;
    const ua = String(req.get('user-agent') || '');
    if (!ua || BOT.test(ua) || req.get('sec-purpose') || req.get('purpose') === 'prefetch') return;
    if (req.session && req.session.sadmin && res.locals.mkSettings && res.locals.mkSettings.mk_track_staff !== '1') return;
    const s2 = src || { source: null, medium: null };
    db.q(`INSERT INTO pa_hits(vid,sid,kind,path,title,ref_host,source,medium,campaign,content,term,device,browser,os,country,is_new)
      VALUES ($1,$2,'pageview',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [vid, sid, req.path.slice(0, 200), String(res.locals.title || '').slice(0, 120), s2.ref || null, s2.source, s2.medium,
      src ? String(req.query.utm_campaign || '').slice(0, 80) || null : null, src ? String(req.query.utm_content || '').slice(0, 80) || null : null, src ? String(req.query.utm_term || '').slice(0, 60) || null : null,
      device(ua), browser(ua), os(ua), String(req.get('cf-ipcountry') || '').slice(0, 2) || null, isNew]).catch(() => {});
    // server-side PageView / ViewContent for the ad platforms (same event id as the browser = no double counting)
    const kind = /^\/(pricing|themes|demo)/.test(req.path) ? 'view' : 'page';
    serverEvent(req, kind === 'view' ? 'ViewContent' : 'PageView', { eventId: res.locals.mkEventId, quiet: true }).catch(() => {});
  });
  next();
}
// Record a business event (lead, signup, trial, checkout, purchase) in our own analytics
async function hit(req, kind, { value = 0, tenantId = null, vid, att } = {}) {
  const a = att || req.kpAtt || {};
  const ua = String((req && req.get && req.get('user-agent')) || '');
  await db.q(`INSERT INTO pa_hits(vid,sid,kind,path,source,medium,campaign,content,term,device,browser,os,value,tenant_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [vid || (req && req.kpVid) || 'server', (req && req.kpSid) || null, kind, req && req.path ? req.path.slice(0, 200) : null, a.s || null, a.m || null, a.c || null, a.ct || null, a.t || null,
      ua ? device(ua) : null, ua ? browser(ua) : null, ua ? os(ua) : null, Number(value) || 0, tenantId]).catch(() => {});
}
// What we keep on the tenant at signup so later payments can be matched to the ad that brought them
function captureAttribution(req) {
  const ck = cookies(req);
  let saved = req.kpAtt;
  if (!saved) { try { saved = ck.kpa ? JSON.parse(ck.kpa) : {}; } catch (_) { saved = {}; } }
  const a = { ...(saved || {}) };
  a.vid = req.kpVid || ck.kpv || null;
  a.ip = req.ip; a.ua = String(req.get('user-agent') || '').slice(0, 300);
  if (ck._fbp) a.fbp = ck._fbp; if (ck._fbc) a.fbc = ck._fbc; if (ck._ttp) a.ttp = ck._ttp; if (ck._epik) a.epik = a.epik || ck._epik;
  const ga = String(ck._ga || '').match(/GA\d\.\d\.(\d+\.\d+)/); if (ga) a.gacid = ga[1];
  a.url = `${req.protocol}://${req.get('host')}${req.originalUrl}`.slice(0, 300);
  return a;
}

// ---------- server-side conversion APIs ----------
const sha = (v) => crypto.createHash('sha256').update(String(v).trim().toLowerCase()).digest('hex');
const phone88 = (p) => (p ? '88' + String(p).replace(/\D/g, '').replace(/^88/, '') : null);
async function post(url, body, headers = {}, timeout = 8000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
    const text = await r.text();
    return { ok: r.ok, status: r.status, text: text.slice(0, 400) };
  } catch (e) { return { ok: false, status: 0, text: String(e.message || e).slice(0, 200) }; } finally { clearTimeout(t); }
}
async function logEv(channel, event, r, tenantId, quiet) {
  if (quiet && r.ok) return; // page views are not logged unless they fail
  await db.q('INSERT INTO pa_event_log(channel,event,ok,status,message,tenant_id) VALUES ($1,$2,$3,$4,$5,$6)', [channel, event, r.ok, r.status, r.text, tenantId || null]).catch(() => {});
}
// Standard names per platform
const NAMES = {
  PageView: { tiktok: 'Pageview', pinterest: 'page_visit', ga4: 'page_view' },
  ViewContent: { tiktok: 'ViewContent', pinterest: 'view_category', ga4: 'view_item' },
  Lead: { tiktok: 'SubmitForm', pinterest: 'lead', ga4: 'generate_lead' },
  CompleteRegistration: { tiktok: 'CompleteRegistration', pinterest: 'signup', ga4: 'sign_up' },
  StartTrial: { tiktok: 'Subscribe', pinterest: 'custom', ga4: 'start_trial' },
  InitiateCheckout: { tiktok: 'InitiateCheckout', pinterest: 'add_to_cart', ga4: 'begin_checkout' },
  Purchase: { tiktok: 'CompletePayment', pinterest: 'checkout', ga4: 'purchase' }
};
// ctx: { eventId, value, phone, email, externalId, att (saved attribution), url, tenantId, quiet }
async function serverEvent(req, name, ctx = {}) {
  const { ps, sec } = await settings();
  const att = ctx.att || (req ? captureAttribution(req) : {});
  const ip = att.ip || (req && req.ip); const ua = att.ua || (req && String(req.get('user-agent') || ''));
  const url = ctx.url || att.url || (req ? `${req.protocol}://${req.get('host')}${req.originalUrl}` : `https://${require('../../config').platformDomain}/`);
  const eventId = ctx.eventId || ('e' + crypto.randomBytes(8).toString('hex'));
  const t = Math.floor(Date.now() / 1000);
  const value = Number(ctx.value || 0);
  const jobs = [];
  if (ps.mk_meta_pixel && sec.mk_meta_token) {
    const ud = { client_ip_address: ip, client_user_agent: ua };
    if (ctx.phone) ud.ph = [sha(phone88(ctx.phone))]; if (ctx.email) ud.em = [sha(ctx.email)]; if (ctx.externalId) ud.external_id = [sha(ctx.externalId)];
    if (att.fbp) ud.fbp = att.fbp; if (att.fbc) ud.fbc = att.fbc;
    const body = { data: [{ event_name: name, event_time: t, event_id: eventId, action_source: 'website', event_source_url: url, user_data: ud,
      custom_data: value ? { value, currency: 'BDT', content_type: 'product', content_ids: ctx.contentIds || [] } : undefined }] };
    if (ps.mk_meta_test_code) body.test_event_code = ps.mk_meta_test_code;
    jobs.push(post(`https://graph.facebook.com/v20.0/${encodeURIComponent(ps.mk_meta_pixel)}/events?access_token=${encodeURIComponent(sec.mk_meta_token)}`, body).then((r) => logEv('meta', name, r, ctx.tenantId, ctx.quiet)));
  }
  if (ps.mk_tiktok_pixel && sec.mk_tiktok_token) {
    const user = { ip, user_agent: ua };
    if (ctx.phone) user.phone = sha('+' + phone88(ctx.phone)); if (ctx.email) user.email = sha(ctx.email); if (ctx.externalId) user.external_id = sha(ctx.externalId);
    if (att.ttclid) user.ttclid = att.ttclid; if (att.ttp) user.ttp = att.ttp;
    const body = { event_source: 'web', event_source_id: ps.mk_tiktok_pixel, data: [{ event: NAMES[name] ? NAMES[name].tiktok : name, event_time: t, event_id: eventId, user, page: { url },
      properties: value ? { value, currency: 'BDT', content_type: 'product' } : {} }] };
    jobs.push(post('https://business-api.tiktok.com/open_api/v1.3/event/track/', body, { 'Access-Token': sec.mk_tiktok_token }).then((r) => {
      let okr = r.ok; try { okr = okr && JSON.parse(r.text).code === 0; } catch (_) { /* keep */ } return logEv('tiktok', name, { ...r, ok: okr }, ctx.tenantId, ctx.quiet);
    }));
  }
  if (ps.mk_pinterest_account && sec.mk_pinterest_token) {
    const ud = { client_ip_address: ip, client_user_agent: ua };
    if (ctx.phone) ud.ph = [sha(phone88(ctx.phone))]; if (ctx.email) ud.em = [sha(ctx.email)]; if (ctx.externalId) ud.external_id = [sha(ctx.externalId)];
    if (att.epik) ud.click_id = att.epik;
    const pn = NAMES[name] ? NAMES[name].pinterest : 'custom';
    const body = { data: [{ event_name: pn, action_source: 'web', event_time: t, event_id: eventId, event_source_url: url, user_data: ud, custom_data: value ? { currency: 'BDT', value: String(value) } : {} }] };
    jobs.push(post(`https://api.pinterest.com/v5/ad_accounts/${encodeURIComponent(ps.mk_pinterest_account)}/events`, body, { Authorization: 'Bearer ' + sec.mk_pinterest_token }).then((r) => logEv('pinterest', name, r, ctx.tenantId, ctx.quiet)));
  }
  if (ps.mk_ga4_id && sec.mk_ga4_secret && name !== 'PageView' && name !== 'ViewContent') { // GA4 sees page views from the browser tag
    const cid = att.gacid || (att.vid ? `${parseInt(att.vid.slice(1, 9), 16)}.${Math.floor((att.at || Date.now()) / 1000)}` : `${Date.now()}.1`);
    const params = { engagement_time_msec: 1 };
    if (value) { params.value = value; params.currency = 'BDT'; }
    if (ctx.transactionId) params.transaction_id = String(ctx.transactionId);
    if (att.s) { params.source = att.s; params.medium = att.m; if (att.c) params.campaign = att.c; }
    const body = { client_id: cid, events: [{ name: NAMES[name] ? NAMES[name].ga4 : name, params }] };
    if (ctx.externalId) body.user_id = String(ctx.externalId);
    jobs.push(post(`https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(ps.mk_ga4_id)}&api_secret=${encodeURIComponent(sec.mk_ga4_secret)}`, body)
      .then((r) => logEv('ga4', name, { ...r, ok: r.status >= 200 && r.status < 300 }, ctx.tenantId, ctx.quiet)));
  }
  await Promise.all(jobs);
  return eventId;
}
// Convenience for the business events: own analytics + every ad platform
async function track(req, name, ctx = {}) {
  const kind = { Lead: 'lead', CompleteRegistration: 'signup', StartTrial: 'trial', InitiateCheckout: 'checkout', Purchase: 'purchase' }[name] || 'event';
  const att = ctx.att || (req ? captureAttribution(req) : {});
  await hit(req, kind, { value: ctx.value, tenantId: ctx.tenantId, vid: att.vid, att });
  return serverEvent(req, name, { ...ctx, att });
}

// Data for the browser tags on platform pages
async function viewConfig(req, res) {
  const { ps } = await settings();
  res.locals.mkSettings = ps;
  return {
    meta: ps.mk_meta_pixel || '', ga4: ps.mk_ga4_id || '', gads: ps.mk_gads_id || '', gtm: ps.mk_gtm_id || '', tiktok: ps.mk_tiktok_pixel || '', pinterest: ps.mk_pinterest_tag || '',
    clarity: ps.mk_clarity_id || '', eventId: res.locals.mkEventId || '', verify: { google: ps.mk_verify_google, bing: ps.mk_verify_bing, facebook: ps.mk_verify_facebook, pinterest: ps.mk_verify_pinterest, yandex: ps.mk_verify_yandex },
    jsonld: ps.mk_seo_jsonld !== '0', skip: !!(req.session && req.session.sadmin && ps.mk_track_staff !== '1')
  };
}

module.exports = { SECRET_KEYS, PUBLIC_KEYS, PAGE_SEO, settings, middleware, hit, track, serverEvent, captureAttribution, viewConfig, sourceOf, NAMES };
