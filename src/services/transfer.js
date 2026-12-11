// Copy or move data from one store to another (super admin only).
// Everything runs in ONE database transaction: either all of it is copied, or nothing is.
// Pictures and videos are physically copied into the target store's folder, so the two stores never
// share files (deleting or editing in one store can never touch the other).
const fs = require('fs');
const path = require('path');
const config = require('../../config');
const db = require('../db');
const platform = require('./platform');
const { token } = require('../util');

const PARTS = {
  catalog: 'Categories, products, variants, photos and videos',
  reviews: 'Product reviews (needs catalog)',
  pages: 'Pages (about, policies …)',
  banners: 'Banners & sliders',
  coupons: 'Coupons',
  design: 'Theme and design (colors, fonts, logo, home page layout)',
  customers: 'Customers',
  orders: 'Orders with items and history (needs customers + catalog for links)'
};

const uploadRe = (tid) => new RegExp(`/uploads/${tid}/[A-Za-z0-9._-]+`, 'g');
function variantsOf(url) {
  const m = url.match(/^(.*)\.(webp|mp4|webm|gif|png|jpe?g)$/i);
  if (!m) return [url];
  return [url, `${m[1]}-400.webp`, `${m[1]}-800.webp`, `${m[1]}-poster.webp`];
}

// Everything the selected parts would bring along
async function plan(fromId, toId, parts) {
  const P = new Set(parts);
  const one = async (sql) => (await db.sq(sql, [fromId])).rows[0].n;
  const count = {};
  if (P.has('catalog')) { count.categories = await one('SELECT count(*)::int n FROM categories WHERE tenant_id=$1'); count.products = await one('SELECT count(*)::int n FROM products WHERE tenant_id=$1'); }
  if (P.has('reviews')) count.reviews = await one('SELECT count(*)::int n FROM reviews WHERE tenant_id=$1');
  if (P.has('pages')) count.pages = await one('SELECT count(*)::int n FROM pages WHERE tenant_id=$1');
  if (P.has('banners')) count.banners = await one('SELECT count(*)::int n FROM banners WHERE tenant_id=$1');
  if (P.has('coupons')) count.coupons = await one('SELECT count(*)::int n FROM coupons WHERE tenant_id=$1');
  if (P.has('customers')) count.customers = await one('SELECT count(*)::int n FROM customers WHERE tenant_id=$1');
  if (P.has('orders')) count.orders = await one('SELECT count(*)::int n FROM orders WHERE tenant_id=$1');
  // files referenced by the chosen parts
  const urls = new Set();
  const grab = (v) => { (JSON.stringify(v || '').match(uploadRe(fromId)) || []).forEach((u) => urls.add(u)); };
  if (P.has('catalog')) { (await db.sq('SELECT images, videos, description, description_bn FROM products WHERE tenant_id=$1', [fromId])).rows.forEach(grab); (await db.sq('SELECT image FROM categories WHERE tenant_id=$1', [fromId])).rows.forEach(grab); }
  if (P.has('reviews')) (await db.sq('SELECT image FROM reviews WHERE tenant_id=$1', [fromId])).rows.forEach(grab);
  if (P.has('banners')) (await db.sq('SELECT image FROM banners WHERE tenant_id=$1', [fromId])).rows.forEach(grab);
  if (P.has('pages')) (await db.sq('SELECT body, body_bn FROM pages WHERE tenant_id=$1', [fromId])).rows.forEach(grab);
  if (P.has('design')) (await db.sq('SELECT theme FROM store_settings WHERE tenant_id=$1', [fromId])).rows.forEach(grab);
  let bytes = 0;
  const media = (await db.sq('SELECT path, bytes FROM media_files WHERE tenant_id=$1', [fromId])).rows;
  const sizeOf = new Map(media.map((m) => [m.path, Number(m.bytes)]));
  for (const u of urls) bytes += sizeOf.get(u) || 0;
  // target limits
  const to = (await db.q('SELECT * FROM tenants WHERE id=$1', [toId])).rows[0];
  if (!to) throw new Error('Target store not found.');
  const toPlan = to && to.plan_id ? (await db.q('SELECT * FROM plans WHERE id=$1', [to.plan_id])).rows[0] : null;
  const quotas = platform.quotas(to, toPlan);
  const toProducts = (await db.sq('SELECT count(*)::int n FROM products WHERE tenant_id=$1', [toId])).rows[0].n;
  const toBytes = Number((await db.sq('SELECT COALESCE(sum(bytes),0)::bigint b FROM media_files WHERE tenant_id=$1', [toId])).rows[0].b);
  const problems = [];
  if (count.products && quotas.max_products && toProducts + count.products > quotas.max_products) problems.push(`Target plan allows ${quotas.max_products} products; it has ${toProducts} and would get ${count.products} more.`);
  if (bytes && toBytes + bytes > quotas.storage_mb * 1048576) problems.push(`Target storage would be ${Math.ceil((toBytes + bytes) / 1048576)} MB; its plan allows ${quotas.storage_mb} MB.`);
  if (P.has('orders') && !(P.has('customers'))) problems.push('Orders without customers: orders will be copied but not linked to customer accounts.');
  if (P.has('reviews') && !P.has('catalog')) problems.push('Reviews need the catalog; reviews will be skipped.');
  return { count, files: urls.size, bytes, urls: [...urls], problems, blocking: problems.some((p) => /^Target/.test(p)) };
}

function uniq(base, taken) {
  let s = base, i = 2;
  while (taken.has(s)) s = `${base}-${i++}`;
  taken.add(s);
  return s;
}

async function run({ fromId, toId, parts, mode = 'copy', ignoreLimits = false }) {
  fromId = Number(fromId); toId = Number(toId);
  if (!fromId || !toId || fromId === toId) throw new Error('Choose two different stores.');
  const P = new Set(parts.filter((p) => PARTS[p]));
  if (!P.size) throw new Error('Choose what to copy.');
  const pl = await plan(fromId, toId, [...P]);
  if (pl.blocking && !ignoreLimits) throw new Error(pl.problems.filter((p) => /^Target/.test(p)).join(' '));

  // 1) copy files (outside the transaction; removed again if the transaction fails)
  const srcDir = path.join(config.uploadsDir, String(fromId)), dstDir = path.join(config.uploadsDir, String(toId));
  fs.mkdirSync(dstDir, { recursive: true });
  const map = new Map(); const written = [];
  for (const url of pl.urls) {
    const base = Date.now().toString(36) + '-' + token(6);
    const m = url.match(/^\/uploads\/\d+\/(.+?)\.(webp|mp4|webm|gif|png|jpe?g)$/i);
    if (!m) continue;
    for (const v of variantsOf(url)) {
      const name = path.basename(v);
      if (!/^[A-Za-z0-9._-]+$/.test(name)) continue;
      const src = path.join(srcDir, name);
      if (!src.startsWith(srcDir + path.sep) || !fs.existsSync(src)) continue;
      const newName = name.replace(m[1], base);
      fs.copyFileSync(src, path.join(dstDir, newName));
      written.push(path.join(dstDir, newName));
    }
    map.set(url, `/uploads/${toId}/${base}.${m[2]}`);
  }
  const swap = (v) => {
    if (v === null || v === undefined) return v;
    const isStr = typeof v === 'string';
    const s = (isStr ? v : JSON.stringify(v)).replace(uploadRe(fromId), (u) => map.get(u) || u);
    return isStr ? s : JSON.parse(s);
  };

  const out = { categories: 0, products: 0, variants: 0, reviews: 0, pages: 0, banners: 0, coupons: 0, customers: 0, customersMerged: 0, orders: 0, files: map.size };
  try {
    await db.stx(async (c) => {
      // lock both stores against parallel transfers
      await c.query('SELECT pg_advisory_xact_lock($1), pg_advisory_xact_lock($2)', [900000 + fromId, 900000 + toId]);
      const rows = async (t, extra = '') => (await c.query(`SELECT * FROM ${t} WHERE tenant_id=$1 ${extra}`, [fromId])).rows;
      const taken = async (t, col) => new Set((await c.query(`SELECT ${col} FROM ${t} WHERE tenant_id=$1`, [toId])).rows.map((r) => r[col]));
      const insert = async (t, obj) => {
        const cols = Object.keys(obj);
        const r = await c.query(`INSERT INTO ${t}(${cols.join(',')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, cols.map((k) => (obj[k] !== null && typeof obj[k] === 'object' && !(obj[k] instanceof Date) ? JSON.stringify(obj[k]) : obj[k])));
        return r.rows[0].id;
      };
      const strip = (r) => { const o = { ...r }; delete o.id; o.tenant_id = toId; return o; };
      const catMap = new Map(), prodMap = new Map(), varMap = new Map(), custMap = new Map();

      if (P.has('catalog')) {
        const slugs = await taken('categories', 'slug');
        const cats = await rows('categories', 'ORDER BY parent_id NULLS FIRST, id');
        for (const r of cats) {
          const o = strip(r); o.slug = uniq(r.slug, slugs); o.parent_id = r.parent_id ? catMap.get(r.parent_id) || null : null; o.image = swap(r.image);
          catMap.set(r.id, await insert('categories', o)); out.categories++;
        }
        const pslugs = await taken('products', 'slug');
        for (const r of await rows('products', 'ORDER BY id')) {
          const o = strip(r); o.slug = uniq(r.slug, pslugs); o.category_id = r.category_id ? catMap.get(r.category_id) || null : null;
          o.images = swap(r.images || []); o.videos = swap(r.videos || []); o.description = swap(r.description); o.description_bn = swap(r.description_bn); o.sold_count = 0;
          prodMap.set(r.id, await insert('products', o)); out.products++;
        }
        for (const r of await rows('product_variants', 'ORDER BY id')) {
          if (!prodMap.has(r.product_id)) continue;
          const o = strip(r); o.product_id = prodMap.get(r.product_id);
          varMap.set(r.id, await insert('product_variants', o)); out.variants++;
        }
      }
      if (P.has('reviews') && P.has('catalog')) {
        for (const r of await rows('reviews')) { if (!prodMap.has(r.product_id)) continue; const o = strip(r); o.product_id = prodMap.get(r.product_id); o.image = swap(r.image); await insert('reviews', o); out.reviews++; }
      }
      if (P.has('pages')) {
        const s = await taken('pages', 'slug');
        for (const r of await rows('pages')) {
          const o = strip(r); o.body = swap(r.body); o.body_bn = swap(r.body_bn);
          if (s.has(r.slug)) { // same address (e.g. return-policy): the copied page replaces the target's
            await c.query('UPDATE pages SET title=$1, body=$2, title_bn=$3, body_bn=$4, active=$5 WHERE tenant_id=$6 AND slug=$7', [o.title, o.body, o.title_bn, o.body_bn, o.active, toId, r.slug]); out.pages++; continue;
          }
          s.add(r.slug); await insert('pages', o); out.pages++;
        }
      }
      if (P.has('banners')) {
        for (const r of await rows('banners')) { const o = strip(r); o.image = swap(r.image); o.category_id = r.category_id ? catMap.get(r.category_id) || null : null; await insert('banners', o); out.banners++; }
      }
      if (P.has('coupons')) {
        const codes = await taken('coupons', 'code');
        for (const r of await rows('coupons')) { if (codes.has(r.code)) continue; const o = strip(r); o.used = 0; await insert('coupons', o); out.coupons++; }
      }
      if (P.has('design')) {
        const src = (await c.query('SELECT theme FROM store_settings WHERE tenant_id=$1', [fromId])).rows[0];
        const t = (await c.query('SELECT theme_key FROM tenants WHERE id=$1', [fromId])).rows[0];
        await c.query('UPDATE store_settings SET theme=$1 WHERE tenant_id=$2', [JSON.stringify(swap((src && src.theme) || {})), toId]);
        await c.query('UPDATE tenants SET theme_key=$1 WHERE id=$2', [t.theme_key, toId]);
      }
      if (P.has('customers')) {
        const existing = new Map((await c.query('SELECT id, phone FROM customers WHERE tenant_id=$1', [toId])).rows.map((r) => [r.phone, r.id]));
        for (const r of await rows('customers', 'ORDER BY id')) {
          if (existing.has(r.phone)) { custMap.set(r.id, existing.get(r.phone)); out.customersMerged++; continue; }
          const o = strip(r); o.referred_by = null; o.referral_code = r.referral_code ? r.referral_code + token(2).toUpperCase() : null;
          custMap.set(r.id, await insert('customers', o)); out.customers++;
        }
      }
      if (P.has('orders')) {
        const nos = await taken('orders', 'order_no');
        const ordMap = new Map();
        for (const r of await rows('orders', 'ORDER BY id')) {
          const o = strip(r); o.order_no = nos.has(r.order_no) ? uniq('M' + r.order_no, nos) : (nos.add(r.order_no), r.order_no);
          o.customer_id = r.customer_id ? custMap.get(r.customer_id) || null : null; o.handled_by = null; o.consignment_id = r.consignment_id;
          ordMap.set(r.id, await insert('orders', o)); out.orders++;
        }
        for (const r of await rows('order_items')) {
          if (!ordMap.has(r.order_id)) continue;
          const o = strip(r); o.order_id = ordMap.get(r.order_id); o.product_id = r.product_id ? prodMap.get(r.product_id) || null : null; o.variant_id = r.variant_id ? varMap.get(r.variant_id) || null : null;
          await insert('order_items', o);
        }
        for (const r of await rows('order_events')) {
          if (!ordMap.has(r.order_id)) continue;
          const o = strip(r); o.order_id = ordMap.get(r.order_id); o.by_user = null; await insert('order_events', o);
        }
      }
      // register copied files to the target (storage quota)
      const media = new Map((await c.query('SELECT path, bytes, credit FROM media_files WHERE tenant_id=$1', [fromId])).rows.map((m) => [m.path, m]));
      for (const [oldUrl, newUrl] of map) {
        const m = media.get(oldUrl) || { bytes: 0, credit: null };
        await c.query('INSERT INTO media_files(tenant_id, path, bytes, credit) VALUES ($1,$2,$3,$4)', [toId, newUrl, m.bytes, m.credit]);
      }
      // MOVE: remove what was moved from the source store
      if (mode === 'move') {
        if (P.has('orders')) await c.query('DELETE FROM orders WHERE tenant_id=$1', [fromId]);
        if (P.has('customers')) await c.query('DELETE FROM customers WHERE tenant_id=$1', [fromId]);
        if (P.has('reviews') && P.has('catalog')) await c.query('DELETE FROM reviews WHERE tenant_id=$1', [fromId]);
        if (P.has('catalog')) { await c.query('DELETE FROM products WHERE tenant_id=$1', [fromId]); await c.query('UPDATE banners SET category_id=NULL WHERE tenant_id=$1', [fromId]); await c.query('DELETE FROM categories WHERE tenant_id=$1', [fromId]); }
        if (P.has('pages')) await c.query('DELETE FROM pages WHERE tenant_id=$1', [fromId]);
        if (P.has('banners')) await c.query('DELETE FROM banners WHERE tenant_id=$1', [fromId]);
        if (P.has('coupons')) await c.query('DELETE FROM coupons WHERE tenant_id=$1', [fromId]);
      }
    });
  } catch (e) {
    for (const f of written) { try { fs.unlinkSync(f); } catch (_) {} }
    throw e;
  }
  // after a move, delete the source files that are no longer used by anything left in the source store
  if (mode === 'move') {
    const left = new Set();
    const grab = (v) => (JSON.stringify(v || '').match(uploadRe(fromId)) || []).forEach((u) => left.add(u));
    for (const sql of ['SELECT images, videos, description, description_bn FROM products WHERE tenant_id=$1', 'SELECT image FROM categories WHERE tenant_id=$1', 'SELECT image FROM banners WHERE tenant_id=$1', 'SELECT image FROM reviews WHERE tenant_id=$1', 'SELECT body, body_bn FROM pages WHERE tenant_id=$1', 'SELECT theme FROM store_settings WHERE tenant_id=$1']) (await db.sq(sql, [fromId])).rows.forEach(grab);
    const { deleteImage } = require('./uploads');
    for (const u of map.keys()) if (!left.has(u)) await deleteImage(fromId, u);
  }
  return out;
}

module.exports = { PARTS, plan, run };
