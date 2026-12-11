// Bangladeshi couriers: one place for booking, area lists, status sync and tracking links.
// API couriers book in one click; the rest keep the tracking code you type in.
const db = require('../db');
const BD = require('../data/bd_locations.json');

// location: how the booking form asks for the address
//   none    – address text only (Steadfast)
//   pathao  – city → zone → area, live from Pathao
//   carrybee– city → zone → area, live from CarryBee
//   redx    – district → RedX area, live from RedX
//   bd      – district → thana → area from the built-in Bangladesh list
const COURIERS = {
  steadfast: { name: 'Steadfast', api: true, location: 'none', color: '#16a34a', site: 'https://steadfast.com.bd',
    fields: [['steadfast_api_key', 'API key'], ['steadfast_secret_key', 'Secret key']],
    track: (c) => 'https://steadfast.com.bd/t/' + encodeURIComponent(c) },
  pathao: { name: 'Pathao Courier', api: true, location: 'pathao', color: '#e11d48', site: 'https://merchant.pathao.com',
    fields: [['pathao_client_id', 'Client ID'], ['pathao_client_secret', 'Client secret'], ['pathao_username', 'Merchant email'], ['pathao_password', 'Merchant password'], ['pathao_store_id', 'Store ID'], ['pathao_base', 'API base (leave empty for live)', true]],
    track: (c) => 'https://merchant.pathao.com/tracking?consignment_id=' + encodeURIComponent(c) },
  redx: { name: 'RedX', api: true, location: 'redx', color: '#dc2626', site: 'https://redx.com.bd',
    fields: [['redx_token', 'API access token'], ['redx_store_id', 'Pickup store ID (optional)', true]],
    track: (c) => 'https://redx.com.bd/track-parcel/?trackingId=' + encodeURIComponent(c) },
  carrybee: { name: 'CarryBee', api: true, location: 'carrybee', color: '#f59e0b', site: 'https://carrybee.com',
    fields: [['carrybee_client_id', 'Client ID'], ['carrybee_client_secret', 'Client secret'], ['carrybee_client_context', 'Client context'], ['carrybee_store_id', 'Store ID'], ['carrybee_base', 'API base (leave empty for live)', true]],
    track: (c) => 'https://carrybee.com/tracking?consignment=' + encodeURIComponent(c) },
  paperfly: { name: 'Paperfly', api: true, location: 'bd', color: '#0ea5e9', site: 'https://paperfly.com.bd', beta: true,
    fields: [['paperfly_username', 'Username'], ['paperfly_password', 'Password'], ['paperfly_key', 'Paperfly key'], ['paperfly_store', 'Pickup store / merchant name']],
    track: (c) => 'https://go.paperfly.com.bd/track/order/' + encodeURIComponent(c) },
  ecourier: { name: 'eCourier', api: true, location: 'bd', color: '#7c3aed', site: 'https://ecourier.com.bd', beta: true,
    fields: [['ecourier_user_id', 'User ID'], ['ecourier_api_key', 'API key'], ['ecourier_api_secret', 'API secret'], ['ecourier_package', 'Package code']],
    track: (c) => 'https://ecourier.com.bd/track/?tracking=' + encodeURIComponent(c) },
  deliverytiger: { name: 'Delivery Tiger', api: false, location: 'bd', color: '#ea580c', site: 'https://deliverytiger.com.bd', track: () => 'https://deliverytiger.com.bd/' },
  sundarban: { name: 'Sundarban Courier', api: false, location: 'bd', color: '#15803d', site: 'https://sundarbancourierltd.com', track: () => 'https://sundarbancourierltd.com/' },
  saparibahan: { name: 'SA Paribahan', api: false, location: 'bd', color: '#1d4ed8', site: 'https://www.saparibahan.com', track: () => 'https://www.saparibahan.com/' },
  janani: { name: 'Janani Express', api: false, location: 'bd', color: '#9333ea', site: '', track: () => null },
  karatoa: { name: 'Karatoa Courier (KCS)', api: false, location: 'bd', color: '#0f766e', site: 'https://www.kcsbd.com', track: () => 'https://www.kcsbd.com/' },
  ajr: { name: 'AJR Parcel & Courier', api: false, location: 'bd', color: '#b45309', site: '', track: () => null },
  shopup: { name: 'ShopUp / other', api: false, location: 'bd', color: '#475569', site: '', track: () => null },
  self: { name: 'Own delivery man', api: false, location: 'bd', color: '#334155', site: '', track: () => null }
};
const SECRET_FIELDS = Object.values(COURIERS).flatMap((c) => (c.fields || []).map((f) => f[0]));

function connected(secrets) {
  return Object.entries(COURIERS).filter(([, c]) => c.api && (c.fields || []).filter((f) => !f[2]).every((f) => secrets[f[0]])).map(([k]) => k);
}
function trackingUrl(courier, code) {
  if (!code || !COURIERS[courier]) return null;
  try { return COURIERS[courier].track(code); } catch (_) { return null; }
}
const codAmount = (o, opts = {}) => Math.max(0, opts.cod != null && opts.cod !== '' ? Number(opts.cod) : Number(o.total) - Number(o.advance_paid || 0));
const itemText = (o, opts) => String(opts.item || o.items_text || ('Order ' + o.order_no)).slice(0, 180);

async function jsonFetch(url, init = {}, timeout = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const text = await res.text();
    let body = {};
    try { body = JSON.parse(text); } catch (_) { body = { raw: text.slice(0, 300) }; }
    return { ok: res.ok, status: res.status, body };
  } finally { clearTimeout(t); }
}
const errText = (r, who) => {
  const b = r.body || {};
  const m = b.message || b.msg || b.error || (b.errors && JSON.stringify(b.errors)) || b.raw || ('HTTP ' + r.status);
  return `${who}: ${typeof m === 'string' ? m : JSON.stringify(m)}`.slice(0, 300);
};

// ---------- cache of area lists (same for every merchant) ----------
async function cached(courier, key, days, loader) {
  const row = (await db.q('SELECT data, at FROM courier_cache WHERE courier=$1 AND key=$2', [courier, key])).rows[0];
  if (row && Date.now() - new Date(row.at).getTime() < days * 86400000 && Array.isArray(row.data) && row.data.length) return row.data;
  const data = await loader();
  if (Array.isArray(data) && data.length) {
    await db.q(`INSERT INTO courier_cache(courier,key,data,at) VALUES ($1,$2,$3,now()) ON CONFLICT (courier,key) DO UPDATE SET data=EXCLUDED.data, at=now()`, [courier, key, JSON.stringify(data)]);
  }
  return data;
}

// ---------- built-in Bangladesh list ----------
function bdLocations(level, parent) {
  if (level === 'district') return BD.districts.map((d) => ({ id: d[0], name: d[0], bn: d[1] }));
  if (level === 'thana') return (BD.thanas[parent] || []).map((t) => ({ id: t[0], name: t[0], bn: t[1] }));
  if (level === 'area') return (BD.areas[parent] || []).map((a) => ({ id: a, name: a }));
  return [];
}

// ---------- Pathao ----------
const tokens = new Map();
async function pathaoToken(k) {
  const base = (k.pathao_base || 'https://api-hermes.pathao.com').replace(/\/+$/, '');
  const ck = k.pathao_client_id + ':' + k.pathao_username;
  const c = tokens.get(ck);
  if (c && c.exp > Date.now()) return { base, token: c.token };
  const r = await jsonFetch(base + '/aladdin/api/v1/issue-token', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_id: k.pathao_client_id, client_secret: k.pathao_client_secret, username: k.pathao_username, password: k.pathao_password, grant_type: 'password' }) });
  if (!r.body.access_token) throw new Error(errText(r, 'Pathao login failed'));
  tokens.set(ck, { token: r.body.access_token, exp: Date.now() + 50 * 60000 });
  return { base, token: r.body.access_token };
}
async function pathaoGet(k, path) {
  const { base, token } = await pathaoToken(k);
  const r = await jsonFetch(base + path, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } });
  if (!r.ok) throw new Error(errText(r, 'Pathao'));
  return (r.body.data && (r.body.data.data || r.body.data)) || [];
}
async function pathaoLocations(k, level, parent) {
  if (level === 'city') return cached('pathao', 'cities', 7, async () => (await pathaoGet(k, '/aladdin/api/v1/city-list')).map((x) => ({ id: x.city_id, name: x.city_name })));
  if (level === 'zone') return cached('pathao', 'zones:' + parent, 7, async () => (await pathaoGet(k, `/aladdin/api/v1/cities/${encodeURIComponent(parent)}/zone-list`)).map((x) => ({ id: x.zone_id, name: x.zone_name })));
  if (level === 'area') return cached('pathao', 'areas:' + parent, 7, async () => (await pathaoGet(k, `/aladdin/api/v1/zones/${encodeURIComponent(parent)}/area-list`)).map((x) => ({ id: x.area_id, name: x.area_name + (x.home_delivery_available === false ? ' (no home delivery)' : '') })));
  return [];
}
async function pathaoBook(k, o, m) {
  const { base, token } = await pathaoToken(k);
  const body = {
    store_id: Number(k.pathao_store_id), merchant_order_id: o.order_no,
    recipient_name: o.name, recipient_phone: o.phone, recipient_address: o.address,
    delivery_type: m.express ? 12 : 48, item_type: 2, item_quantity: Math.max(1, Number(m.qty) || 1), item_weight: Math.max(0.5, Number(m.weight) || 0.5),
    amount_to_collect: Math.round(codAmount(o, m)), item_description: itemText(o, m), special_instruction: String(m.note || o.note || '').slice(0, 200)
  };
  if (m.city_id) body.recipient_city = Number(m.city_id);
  if (m.zone_id) body.recipient_zone = Number(m.zone_id);
  if (m.area_id) body.recipient_area = Number(m.area_id);
  const r = await jsonFetch(base + '/aladdin/api/v1/orders', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  const d = r.body.data || {};
  if (!d.consignment_id) throw new Error(errText(r, 'Pathao'));
  return { consignment_id: String(d.consignment_id), tracking_code: String(d.consignment_id), charge: Number(d.delivery_fee || 0) };
}
async function pathaoStatus(k, o) {
  const { base, token } = await pathaoToken(k);
  const r = await jsonFetch(base + `/aladdin/api/v1/orders/${encodeURIComponent(o.consignment_id)}/info`, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } });
  return (r.body.data && (r.body.data.order_status || r.body.data.order_status_slug)) || null;
}

// ---------- RedX ----------
const REDX = 'https://openapi.redx.com.bd/v1.0.0-beta';
const redxHead = (k) => ({ 'API-ACCESS-TOKEN': 'Bearer ' + k.redx_token, 'Content-Type': 'application/json', Accept: 'application/json' });
async function redxLocations(k, level, parent) {
  if (level === 'district') return bdLocations('district');
  if (level === 'area') {
    return cached('redx', 'areas:' + parent, 7, async () => {
      const r = await jsonFetch(REDX + '/areas?district_name=' + encodeURIComponent(parent), { headers: redxHead(k) });
      if (!r.ok) throw new Error(errText(r, 'RedX'));
      return (r.body.areas || []).map((x) => ({ id: x.id, name: x.name + (x.post_code ? ' - ' + x.post_code : '') }));
    });
  }
  return [];
}
async function redxBook(k, o, m) {
  const body = {
    customer_name: o.name, customer_phone: o.phone, customer_address: o.address, merchant_invoice_id: o.order_no,
    delivery_area: String(m.area_name || o.thana || o.district || 'Dhaka').replace(/ - \d+$/, ''), delivery_area_id: Number(m.area_id || 0),
    cash_collection_amount: String(Math.round(codAmount(o, m))), parcel_weight: Math.round(Math.max(0.5, Number(m.weight) || 0.5) * 1000), value: String(Math.round(Number(o.total))),
    instruction: String(m.note || o.note || '').slice(0, 200)
  };
  if (k.redx_store_id) body.pickup_store_id = Number(k.redx_store_id);
  if (!body.delivery_area_id) throw new Error('RedX: choose the delivery area.');
  const r = await jsonFetch(REDX + '/parcel', { method: 'POST', headers: redxHead(k), body: JSON.stringify(body) });
  if (!r.body.tracking_id) throw new Error(errText(r, 'RedX'));
  return { consignment_id: String(r.body.tracking_id), tracking_code: String(r.body.tracking_id) };
}
async function redxStatus(k, o) {
  const r = await jsonFetch(REDX + '/parcel/info/' + encodeURIComponent(o.consignment_id), { headers: redxHead(k) });
  return (r.body.parcel && r.body.parcel.status) || null;
}

// ---------- Steadfast ----------
const SF = 'https://portal.packzy.com/api/v1';
const sfHead = (k) => ({ 'Api-Key': k.steadfast_api_key, 'Secret-Key': k.steadfast_secret_key, 'Content-Type': 'application/json', Accept: 'application/json' });
async function steadfastBook(k, o, m) {
  const r = await jsonFetch(SF + '/create_order', { method: 'POST', headers: sfHead(k), body: JSON.stringify({
    invoice: o.order_no, recipient_name: o.name, recipient_phone: o.phone,
    recipient_address: [o.address, o.area, o.thana, o.district].filter(Boolean).join(', ').slice(0, 250),
    cod_amount: Math.round(codAmount(o, m)), note: String(m.note || o.note || '').slice(0, 200), item_description: itemText(o, m)
  }) });
  if (r.body.status !== 200 || !r.body.consignment) throw new Error(errText(r, 'Steadfast'));
  return { consignment_id: String(r.body.consignment.consignment_id), tracking_code: r.body.consignment.tracking_code };
}
async function steadfastStatus(k, o) {
  const r = await jsonFetch(SF + '/status_by_cid/' + encodeURIComponent(o.consignment_id), { headers: sfHead(k) });
  return r.body.delivery_status || null;
}

// ---------- CarryBee ----------
const cbBase = (k) => (k.carrybee_base || 'https://developers.carrybee.com').replace(/\/+$/, '');
const cbHead = (k) => ({ 'Client-ID': k.carrybee_client_id, 'Client-Secret': k.carrybee_client_secret, 'Client-Context': k.carrybee_client_context, 'Content-Type': 'application/json', Accept: 'application/json' });
async function cbGet(k, path) {
  const r = await jsonFetch(cbBase(k) + path, { headers: cbHead(k) });
  if (!r.ok) throw new Error(errText(r, 'CarryBee'));
  const d = r.body.data || r.body;
  return d.cities || d.zones || d.areas || (Array.isArray(d) ? d : []);
}
async function carrybeeLocations(k, level, parent) {
  if (level === 'city') return cached('carrybee', 'cities', 7, async () => (await cbGet(k, '/api/v2/cities')).map((x) => ({ id: x.id, name: x.name })));
  if (level === 'zone') return cached('carrybee', 'zones:' + parent, 7, async () => (await cbGet(k, `/api/v2/cities/${encodeURIComponent(parent)}/zones`)).map((x) => ({ id: x.id, name: x.name })));
  if (level === 'area') {
    const [city, zone] = String(parent).split(':');
    return cached('carrybee', 'areas:' + parent, 7, async () => (await cbGet(k, `/api/v2/cities/${encodeURIComponent(city)}/zones/${encodeURIComponent(zone)}/areas`)).map((x) => ({ id: x.id, name: x.name })));
  }
  return [];
}
async function carrybeeBook(k, o, m) {
  if (!m.city_id || !m.zone_id) throw new Error('CarryBee: choose city and zone.');
  const body = {
    store_id: String(k.carrybee_store_id), merchant_order_id: o.order_no, delivery_type: m.express ? 2 : 1, product_type: 1,
    recipient_phone: o.phone, recipient_name: o.name, recipient_address: o.address, city_id: Number(m.city_id), zone_id: Number(m.zone_id),
    special_instruction: String(m.note || o.note || '').slice(0, 200), product_description: itemText(o, m),
    item_weight: Math.round(Math.max(0.5, Number(m.weight) || 0.5) * 1000), item_quantity: Math.max(1, Number(m.qty) || 1), collectable_amount: Math.round(codAmount(o, m))
  };
  if (m.area_id) body.area_id = Number(m.area_id);
  const r = await jsonFetch(cbBase(k) + '/api/v2/orders', { method: 'POST', headers: cbHead(k), body: JSON.stringify(body) });
  const d = r.body.data || {};
  const cid = (d.order && d.order.consignment_id) || d.consignment_id;
  if (!r.ok || !cid) throw new Error(errText(r, 'CarryBee'));
  return { consignment_id: String(cid), tracking_code: String(cid) };
}
async function carrybeeStatus(k, o) {
  const r = await jsonFetch(cbBase(k) + `/api/v2/orders/${encodeURIComponent(o.consignment_id)}/details`, { headers: cbHead(k) });
  const d = r.body.data || {};
  return d.transfer_status || d.status || d.order_status || null;
}

// ---------- Paperfly (beta) ----------
async function paperflyBook(k, o, m) {
  if (!m.district || !m.thana) throw new Error('Paperfly: choose district and thana.');
  const r = await jsonFetch('https://api.paperfly.com.bd/merchant/api/service/new_order.php', {
    method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(k.paperfly_username + ':' + k.paperfly_password).toString('base64'), paperflykey: k.paperfly_key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ merchantOrderReference: o.order_no, storeName: k.paperfly_store || '', productBrief: itemText(o, m), packagePrice: String(Math.round(codAmount(o, m))),
      max_weight: String(Math.max(0.5, Number(m.weight) || 0.5)), deliveryOption: m.express ? 'express' : 'regular', customerName: o.name, customerAddress: o.address,
      customerThana: m.thana, customerDistrict: m.district, customerPhone: o.phone })
  });
  const tn = r.body.success && (r.body.success.tracking_number || r.body.success.trackingNumber);
  if (!tn) throw new Error(errText(r, 'Paperfly'));
  return { consignment_id: String(tn), tracking_code: String(tn) };
}

// ---------- eCourier (beta) ----------
const EC = 'https://backoffice.ecourier.com.bd/api';
const ecHead = (k) => ({ 'USER-ID': k.ecourier_user_id, 'API-KEY': k.ecourier_api_key, 'API-SECRET': k.ecourier_api_secret, 'Content-Type': 'application/json' });
async function ecourierBook(k, o, m) {
  if (!m.district || !m.thana) throw new Error('eCourier: choose district and thana.');
  const zip = (String(m.area || '').match(/(\d{4})$/) || [])[1] || '';
  const r = await jsonFetch(EC + '/order-place', { method: 'POST', headers: ecHead(k), body: JSON.stringify({
    recipient_name: o.name, recipient_mobile: o.phone, recipient_city: m.district, recipient_thana: m.thana, recipient_area: String(m.area || m.thana).replace(/ - \d+$/, ''),
    recipient_zip: zip, recipient_address: o.address, package_code: k.ecourier_package || '', product_price: Math.round(codAmount(o, m)), actual_product_price: Math.round(Number(o.total)),
    payment_method: 'COD', parcel_type: 'BOX', number_of_item: Math.max(1, Number(m.qty) || 1), product_id: o.order_no, comments: String(m.note || '').slice(0, 200)
  }) });
  const id = r.body.ID || (r.body.data && r.body.data.ID);
  if (!r.body.success && !id) throw new Error(errText(r, 'eCourier'));
  return { consignment_id: String(id), tracking_code: String(id) };
}
async function ecourierStatus(k, o) {
  const r = await jsonFetch(EC + '/track', { method: 'POST', headers: ecHead(k), body: JSON.stringify({ ecr: o.consignment_id }) });
  const q = r.body.query_data || r.body.data || {};
  return q.status || (Array.isArray(q.status_history) && q.status_history.length ? q.status_history[q.status_history.length - 1].status : null) || null;
}

// ---------- public API ----------
async function locations(courier, secrets, level, parent) {
  const c = COURIERS[courier];
  if (!c) return [];
  if (c.location === 'pathao') return pathaoLocations(secrets, level, parent);
  if (c.location === 'carrybee') return carrybeeLocations(secrets, level, parent);
  if (c.location === 'redx') return redxLocations(secrets, level, parent);
  return bdLocations(level, parent);
}
const LEVELS = { none: [], pathao: ['city', 'zone', 'area'], carrybee: ['city', 'zone', 'area'], redx: ['district', 'area'], bd: ['district', 'thana', 'area'] };

async function book(courier, secrets, order, meta) {
  const c = COURIERS[courier];
  if (!c) throw new Error('Unknown courier');
  if (!c.api) return { consignment_id: null, tracking_code: String(meta.tracking_code || '').slice(0, 60) || null, manual: true };
  if (courier === 'steadfast') return steadfastBook(secrets, order, meta);
  if (courier === 'pathao') return pathaoBook(secrets, order, meta);
  if (courier === 'redx') return redxBook(secrets, order, meta);
  if (courier === 'carrybee') return carrybeeBook(secrets, order, meta);
  if (courier === 'paperfly') return paperflyBook(secrets, order, meta);
  if (courier === 'ecourier') return ecourierBook(secrets, order, meta);
  throw new Error('Unknown courier');
}
async function status(courier, secrets, order) {
  if (!order.consignment_id) return null;
  if (courier === 'steadfast') return steadfastStatus(secrets, order);
  if (courier === 'pathao') return pathaoStatus(secrets, order);
  if (courier === 'redx') return redxStatus(secrets, order);
  if (courier === 'carrybee') return carrybeeStatus(secrets, order);
  if (courier === 'ecourier') return ecourierStatus(secrets, order);
  return null;
}
// Map any courier's status text to our order status (or null = no change)
function mapStatus(s) {
  const t = String(s || '').toLowerCase();
  if (!t) return null;
  if (/partial/.test(t)) return null;
  if (/return|cancel|reject|paid_return|lost/.test(t)) return 'returned';
  if (/deliver(ed)?($|[^y])|completed|cash.?collected/.test(t) && !/out.?for|pending|delivery.?in/.test(t)) return 'delivered';
  if (/pick|transit|hub|in_review|assigned|out.?for|shipped|on.?the.?way|sorting/.test(t)) return 'shipped';
  return null;
}

module.exports = { COURIERS, SECRET_FIELDS, LEVELS, connected, trackingUrl, locations, book, status, mapStatus, bdLocations, BD };
