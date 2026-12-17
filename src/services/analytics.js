// Built-in store analytics: daily visitors, page views, product views, cart, checkout, orders,
// revenue, traffic sources, devices and top pages. Server-side, so ad blockers can't hide visits.
const crypto = require('crypto');
const db = require('../db');

const BOT = /bot|crawl|spider|slurp|facebookexternalhit|embedly|preview|monitor|pingdom|lighthouse|headless|curl|wget|python|axios|node-fetch|go-http|java\//i;
const day = () => new Date(Date.now() + 6 * 3600000).toISOString().slice(0, 10); // Asia/Dhaka date

function device(ua) {
  if (/ipad|tablet|kindle|silk|playbook/i.test(ua)) return 'Tablet';
  if (/mobi|android|iphone|ipod|opera mini|iemobile/i.test(ua)) return 'Mobile';
  return 'Desktop';
}
function source(req) {
  const utm = String(req.query.utm_source || '').toLowerCase().slice(0, 30);
  if (utm) return utm.replace(/^fb$/, 'facebook').replace(/[^a-z0-9_.-]/g, '').replace(/^./, (c) => c.toUpperCase());
  if (req.query.fbclid) return 'Facebook';
  if (req.query.gclid) return 'Google Ads';
  const ref = String(req.get('referer') || '');
  if (!ref) return 'Direct';
  let host = '';
  try { host = new URL(ref).hostname.replace(/^www\./, ''); } catch (_) { return 'Direct'; }
  if (host === req.hostname) return null; // internal navigation
  if (/facebook|fb\.com|fb\.me/.test(host)) return 'Facebook';
  if (/messenger/.test(host)) return 'Messenger';
  if (/instagram/.test(host)) return 'Instagram';
  if (/google\./.test(host)) return 'Google';
  if (/bing|duckduckgo|yahoo/.test(host)) return 'Search';
  if (/youtube|youtu\.be/.test(host)) return 'YouTube';
  if (/tiktok/.test(host)) return 'TikTok';
  if (/wa\.me|whatsapp/.test(host)) return 'WhatsApp';
  return host.slice(0, 40);
}

async function bump(tid, fields, keys) {
  const d = day();
  const cols = Object.keys(fields);
  const tdb = db.forTenant(tid);
  await tdb.q(`INSERT INTO analytics_daily(tenant_id, day, ${cols.join(',')}) VALUES ($1,$2,${cols.map((c, i) => '$' + (i + 3)).join(',')})
    ON CONFLICT (tenant_id, day) DO UPDATE SET ${cols.map((c) => `${c} = analytics_daily.${c} + EXCLUDED.${c}`).join(',')}`, [tid, d, ...Object.values(fields)]);
  for (const [kind, key] of keys || []) {
    if (!key) continue;
    await tdb.q(`INSERT INTO analytics_keys(tenant_id, day, kind, key, count) VALUES ($1,$2,$3,$4,1)
      ON CONFLICT (tenant_id, day, kind, key) DO UPDATE SET count = analytics_keys.count + 1`, [tid, d, kind, String(key).slice(0, 120)]);
  }
}

// Called for every storefront page view (HTML GET with status 200)
async function pageView(req, extra = {}) {
  try {
    const ua = String(req.get('user-agent') || '');
    if (!ua || BOT.test(ua) || req.get('purpose') === 'prefetch' || req.get('sec-purpose')) return;
    const tid = req.tenant.id;
    const vh = crypto.createHash('sha256').update(`${tid}|${day()}|${req.ip}|${ua}`).digest('hex').slice(0, 32);
    const ins = await db.forTenant(tid).q(`INSERT INTO analytics_visitors(tenant_id, day, vhash) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [tid, day(), vh]);
    const isNew = ins.rowCount > 0;
    const fields = { views: 1 };
    const keys = [['page', extra.page || req.path]];
    if (isNew) { fields.visitors = 1; keys.push(['source', source(req) || 'Direct'], ['device', device(ua)]); }
    else { const s = source(req); if (s && s !== 'Direct') keys.push(['source', s]); }
    const camp = String(req.query.utm_campaign || '').replace(/[^\w .\-|/]/g, '').slice(0, 60);
    if (camp) keys.push(['campaign', camp]);
    if (extra.productId) { fields.product_views = 1; keys.push(['product', String(extra.productId)]); }
    await bump(tid, fields, keys);
  } catch (e) { if (process.env.KP_DEBUG) console.error('[analytics]', e.message); }
}
const event = (tid, fields, keys) => bump(tid, fields, keys).catch(() => {});

async function prune() {
  await db.sq(`DELETE FROM analytics_visitors WHERE day < (now() AT TIME ZONE 'Asia/Dhaka')::date - 2`);
  await db.sq(`DELETE FROM analytics_keys WHERE day < (now() AT TIME ZONE 'Asia/Dhaka')::date - 400`);
}

module.exports = { pageView, event, prune, day, device, source };
