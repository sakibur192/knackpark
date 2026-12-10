// Custom domain connection: DNS verification + activation on Coolify.
const dns = require('dns').promises;
const db = require('../db');
const config = require('../../config');

const resolver = new dns.Resolver();
resolver.setServers(['1.1.1.1', '8.8.8.8']); // public resolvers, not the container's cache

function cleanDomain(d) {
  return String(d || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
}
function validDomain(d) {
  return /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(d)
    && !d.endsWith('.' + config.platformDomain) && d !== config.platformDomain;
}

async function checkDns(domain, token) {
  const result = { txt: false, a: false, cname: false, records: {} };
  try {
    const txt = await resolver.resolveTxt('_knackpark.' + domain);
    result.records.txt = txt.map((x) => x.join(''));
    result.txt = result.records.txt.includes(token);
  } catch (_) {}
  try {
    const a = await resolver.resolve4(domain);
    result.records.a = a;
    result.a = a.includes(config.domains.serverIp);
  } catch (_) {}
  try {
    const c = await resolver.resolveCname(domain);
    result.records.cname = c;
    result.cname = c.some((x) => x.replace(/\.$/, '') === config.domains.cnameTarget || x.replace(/\.$/, '').endsWith('.' + config.platformDomain));
  } catch (_) {}
  // Pointing the domain at our server (A or CNAME) proves control of DNS.
  // The TXT record is an extra method for domains behind a proxy such as Cloudflare.
  result.ok = result.a || result.cname || result.txt;
  result.pointsHere = result.a || result.cname;
  return result;
}

async function coolifyRequest(method, path, body) {
  const c = config.domains.coolify;
  const res = await fetch(c.url.replace(/\/$/, '') + '/api/v1' + path, {
    method,
    headers: { Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Coolify ${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  try { return JSON.parse(text); } catch (_) { return text; }
}

// Builds the full domain list for the Coolify application:
// platform domain + wildcard + every active custom domain.
async function desiredDomainList() {
  const r = await db.q(`SELECT domain FROM tenant_domains WHERE status IN ('verified','active') ORDER BY id`);
  const list = [
    'https://' + config.platformDomain,
    'https://www.' + config.platformDomain,
    'https://*.' + config.platformDomain
  ];
  r.rows.forEach((x) => list.push('https://' + x.domain));
  return [...new Set(list)];
}

async function syncCoolify() {
  const c = config.domains.coolify;
  if (config.domains.mode !== 'coolify' || !c.token || !c.appUuid) return { skipped: true };
  const domains = (await desiredDomainList()).join(',');
  await coolifyRequest('PATCH', `/applications/${c.appUuid}`, { domains });
  await coolifyRequest('GET', `/deploy?uuid=${encodeURIComponent(c.appUuid)}&force=false`);
  return { ok: true, domains };
}

let syncTimer = null;
function scheduleSync() {
  // Batch several activations into one redeploy.
  if (syncTimer) return;
  syncTimer = setTimeout(async () => {
    syncTimer = null;
    try {
      const r = await syncCoolify();
      if (r.ok) {
        await db.q(`UPDATE tenant_domains SET status='active', last_error=NULL WHERE status='verified'`);
        console.log('[domains] Coolify updated:', r.domains);
      }
    } catch (e) {
      console.error('[domains] Coolify sync failed:', e.message);
      await db.q(`UPDATE tenant_domains SET last_error=$1 WHERE status='verified'`, ['Coolify sync failed: ' + e.message.slice(0, 200)]);
    }
  }, 20000);
}

async function verify(row) {
  const r = await checkDns(row.domain, row.verify_token);
  let status = row.status;
  let err = null;
  if (r.ok) {
    if (row.status === 'pending' || row.status === 'failed') {
      status = config.domains.mode === 'coolify' ? 'verified' : 'verified';
    }
    if (!r.pointsHere) err = 'Ownership verified by TXT, but the domain does not point to the server yet (add the A or CNAME record).';
  } else {
    err = 'DNS records not found yet. DNS changes can take 5 minutes to 24 hours.';
    if (row.status !== 'active') status = 'pending';
  }
  await db.q('UPDATE tenant_domains SET status=$1, last_check=now(), last_error=$2 WHERE id=$3', [status, err, row.id]);
  if (status === 'verified' && config.domains.mode === 'coolify') scheduleSync();
  return { ...r, status, error: err };
}

async function recheckPending() {
  const r = await db.q(`SELECT * FROM tenant_domains WHERE status IN ('pending','failed')
     AND (last_check IS NULL OR last_check < now() - interval '5 minutes') AND created_at > now() - interval '14 days' LIMIT 50`);
  for (const row of r.rows) { try { await verify(row); } catch (e) { console.error('[domains]', e.message); } }
}

module.exports = { cleanDomain, validDomain, checkDns, verify, recheckPending, syncCoolify, desiredDomainList, scheduleSync };
