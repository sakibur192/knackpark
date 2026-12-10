// SMS, courier (Steadfast / Pathao / RedX) and Meta Conversion API.
const crypto = require('crypto');
const config = require('../../config');
const db = require('../db');

// ---------------- SMS ----------------
async function sendSms(tenantId, phone, message) {
  let ok = false;
  if (config.sms.enabled && config.sms.urlTemplate) {
    try {
      const url = config.sms.urlTemplate.replace('{number}', encodeURIComponent('88' + phone)).replace('{message}', encodeURIComponent(message));
      const res = await fetch(url);
      ok = res.ok;
    } catch (e) { console.error('[sms]', e.message); }
  } else {
    console.log(`[sms:disabled] to ${phone}: ${message}`);
  }
  await db.q('INSERT INTO sms_logs(tenant_id, phone, message, ok) VALUES ($1,$2,$3,$4)', [tenantId, phone, message, ok]).catch(() => {});
  if (tenantId && ok) await db.q('UPDATE tenants SET sms_used = sms_used + 1 WHERE id=$1', [tenantId]);
  return ok;
}

// ---------------- Courier ----------------
// Steadfast (packzy) API. Docs: https://steadfast.com.bd -> API
async function steadfastCreate(keys, order) {
  const res = await fetch('https://portal.packzy.com/api/v1/create_order', {
    method: 'POST',
    headers: { 'Api-Key': keys.steadfast_api_key, 'Secret-Key': keys.steadfast_secret_key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      invoice: order.order_no,
      recipient_name: order.name,
      recipient_phone: order.phone,
      recipient_address: order.address,
      cod_amount: Math.max(0, Number(order.total) - Number(order.advance_paid || 0)),
      note: order.note || ''
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status !== 200 || !data.consignment) throw new Error(data.message || ('Steadfast error ' + res.status));
  return { consignment_id: String(data.consignment.consignment_id), tracking_code: data.consignment.tracking_code };
}
async function steadfastStatus(keys, consignmentId) {
  const res = await fetch('https://portal.packzy.com/api/v1/status_by_cid/' + encodeURIComponent(consignmentId), {
    headers: { 'Api-Key': keys.steadfast_api_key, 'Secret-Key': keys.steadfast_secret_key }
  });
  const data = await res.json().catch(() => ({}));
  return data.delivery_status || null;
}

// Pathao Courier (merchant API, needs client id/secret + store id)
async function pathaoToken(keys) {
  const base = keys.pathao_base || 'https://api-hermes.pathao.com';
  const res = await fetch(base + '/aladdin/api/v1/issue-token', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: keys.pathao_client_id, client_secret: keys.pathao_client_secret, username: keys.pathao_username, password: keys.pathao_password, grant_type: 'password' })
  });
  const d = await res.json().catch(() => ({}));
  if (!d.access_token) throw new Error('Pathao login failed: ' + (d.message || res.status));
  return { base, token: d.access_token };
}
async function pathaoCreate(keys, order) {
  const { base, token } = await pathaoToken(keys);
  const res = await fetch(base + '/aladdin/api/v1/orders', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      store_id: Number(keys.pathao_store_id), merchant_order_id: order.order_no,
      recipient_name: order.name, recipient_phone: order.phone, recipient_address: order.address,
      delivery_type: 48, item_type: 2, item_quantity: 1, item_weight: 0.5,
      amount_to_collect: Math.max(0, Number(order.total) - Number(order.advance_paid || 0)), special_instruction: order.note || ''
    })
  });
  const d = await res.json().catch(() => ({}));
  if (!d.data || !d.data.consignment_id) throw new Error('Pathao: ' + (d.message || res.status));
  return { consignment_id: d.data.consignment_id, tracking_code: d.data.consignment_id };
}

// RedX (needs API token from RedX merchant panel)
async function redxCreate(keys, order) {
  const res = await fetch('https://openapi.redx.com.bd/v1.0.0-beta/parcel', {
    method: 'POST', headers: { 'API-ACCESS-TOKEN': 'Bearer ' + keys.redx_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customer_name: order.name, customer_phone: order.phone, delivery_area: keys.redx_area || 'Dhaka',
      delivery_area_id: Number(keys.redx_area_id || 1), customer_address: order.address, merchant_invoice_id: order.order_no,
      cash_collection_amount: String(Math.max(0, Number(order.total) - Number(order.advance_paid || 0))), parcel_weight: 500, value: String(order.total)
    })
  });
  const d = await res.json().catch(() => ({}));
  if (!d.tracking_id) throw new Error('RedX: ' + (d.message || res.status));
  return { consignment_id: d.tracking_id, tracking_code: d.tracking_id };
}

async function bookCourier(courier, keys, order) {
  if (courier === 'steadfast') return steadfastCreate(keys, order);
  if (courier === 'pathao') return pathaoCreate(keys, order);
  if (courier === 'redx') return redxCreate(keys, order);
  throw new Error('Unknown courier');
}
function trackingUrl(courier, code) {
  if (!code) return null;
  if (courier === 'steadfast') return 'https://steadfast.com.bd/t/' + encodeURIComponent(code);
  if (courier === 'pathao') return 'https://merchant.pathao.com/tracking?consignment_id=' + encodeURIComponent(code);
  if (courier === 'redx') return 'https://redx.com.bd/track-parcel/?trackingId=' + encodeURIComponent(code);
  return null;
}

// ---------------- Meta Conversion API ----------------
const sha = (v) => crypto.createHash('sha256').update(String(v).trim().toLowerCase()).digest('hex');
async function capiEvent(pixelId, accessToken, { eventName, eventId, url, ip, ua, phone, email, value, currency = 'BDT', contentIds = [], testCode }) {
  if (!pixelId || !accessToken) return;
  const user_data = { client_ip_address: ip, client_user_agent: ua };
  if (phone) user_data.ph = [sha('88' + phone)];
  if (email) user_data.em = [sha(email)];
  const body = {
    data: [{ event_name: eventName, event_time: Math.floor(Date.now() / 1000), event_id: eventId, action_source: 'website', event_source_url: url, user_data,
      custom_data: { value: Number(value || 0), currency, content_ids: contentIds.map(String), content_type: 'product' } }]
  };
  if (testCode) body.test_event_code = testCode;
  try {
    const res = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) console.error('[capi]', res.status, (await res.text()).slice(0, 200));
  } catch (e) { console.error('[capi]', e.message); }
}

module.exports = { sendSms, bookCourier, steadfastStatus, trackingUrl, capiEvent };
