// Page builder runtime: which blocks a store shows (live or the editor's draft), the data they need,
// and the small helpers the block templates use.
const B = require('../blocks');
const presets = require('../presets');
const { photoUrl, THEME_MAP } = require('../themes');

// legacy section switches → turn the matching preset blocks off
const LEGACY = { categories: (b) => b.type === 'categories', flash: (b) => b.type === 'flash', featured: (b) => b.type === 'products' && b.d.source === 'featured', promo: (b) => b.type === 'promo',
  newest: (b) => b.type === 'products' && b.d.source === 'newest', reviews: (b) => b.type === 'testimonials', middle: (b) => b.type === 'slider', catrows: (b) => b.type === 'catrows', trust: (b) => b.type === 'trust', steps: (b) => b.type === 'steps', gallery: (b) => b.type === 'gallery' };

function defaults(themeKey, legacySections) {
  const blocks = presets.blocksFor(themeKey);
  if (legacySections) for (const [k, v] of Object.entries(legacySections)) if (v === false && LEGACY[k]) blocks.forEach((b) => { if (LEGACY[k](b)) b.on = false; });
  return blocks;
}

// The blocks to render: saved ones, or the theme's ready-made page
function blocksOf(theme, { draft = false } = {}) {
  if (draft && theme.draft && Array.isArray(theme.draft.blocks)) return theme.draft.blocks;
  if (Array.isArray(theme.blocks) && theme.blocks.length) return theme.blocks;
  return defaults(theme.key, theme.legacySections);
}

// Draft design (colours, fonts, …) laid over the live theme, for the editor preview
const DESIGN_KEYS = ['colors', 'fonts', 'radius', 'layout', 'header', 'footer', 'nav', 'btn', 'custom_css'];
function withDraft(theme) {
  const d = theme.draft;
  if (!d) return theme;
  const t = { ...theme, blocks: d.blocks || theme.blocks };
  if (d.colors) t.colors = { ...theme.colors, ...d.colors };
  if (d.fonts) t.fonts = { ...theme.fonts, ...d.fonts };
  if (d.radius != null && d.radius !== '') t.radius = Number(d.radius);
  if (d.layout) t.layout = d.layout;
  ['header', 'footer', 'nav', 'btn', 'menu'].forEach((k) => { if (d[k]) t[k] = d[k]; });
  if (d.hdr) t.opts = { ...(t.opts || {}), search: d.hdr.search !== false, menu_pos: d.hdr.menu_pos === 'header' ? 'header' : 'below' };
  return t;
}

// image value → URL. 'pexels:123' is a theme photo served from the Pexels CDN.
function bimg(v, w = 1200) {
  const s = String(v || '');
  if (!s) return '';
  const m = s.match(/^pexels:(\d+)$/);
  if (m) return photoUrl(m[1], w);
  return s;
}

function helpers(lang, edit) {
  const bn = lang === 'bn';
  return {
    tx: (o, k) => { if (!o) return ''; const v = bn ? (o[k + '_bn'] || o[k]) : (o[k] || o[k + '_bn']); return v == null ? '' : String(v); },
    ef: (path) => (edit ? ` data-kf="${String(path).replace(/[^a-z0-9_.]/gi, '')}"` : ''),
    bimg,
    paras: (s) => String(s || '').split(/\n\s*\n|\r\n\s*\r\n/).map((x) => x.trim()).filter(Boolean),
    lines: (s) => String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
    ytId: (u) => { const m = String(u || '').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/))([A-Za-z0-9_-]{11})/); return m ? m[1] : ''; },
    fbVideo: (u) => /facebook\.com\/.+\/videos?\/|fb\.watch\//.test(String(u || '')),
    editMode: !!edit,
    seriesOf: (items, l) => seriesOf(items, l || lang)
  };
}

// Data the blocks need, loaded only for the block types on the page
async function loadData(req, blocks, COLUMNS) {
  const tid = req.tenant.id, q = (sql, p) => req.tdb.q(sql, p).then((r) => r.rows);
  const on = blocks.filter((b) => b.on !== false);
  const has = (t) => on.some((b) => b.type === t);
  const out = { products: {} };
  const jobs = [];
  for (const b of on.filter((x) => x.type === 'products')) {
    const lim = Math.min(24, Number(b.d.limit) || 8);
    const src = b.d.source || 'featured';
    let sql = `SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active'`, p = [tid];
    if (src === 'featured') sql += ' AND featured ORDER BY id DESC';
    else if (src === 'popular') sql += ' ORDER BY sold_count DESC, id DESC';
    else if (src === 'sale') sql += ' AND sale_price IS NOT NULL AND sale_price < price ORDER BY id DESC';
    else if (src === 'category') { p.push(String(b.d.category || '')); sql += ` AND category_id IN (SELECT id FROM categories WHERE tenant_id=$1 AND (slug=$2 OR parent_id IN (SELECT id FROM categories WHERE tenant_id=$1 AND slug=$2))) ORDER BY featured DESC, id DESC`; }
    else sql += ' ORDER BY created_at DESC';
    jobs.push(q(sql + ` LIMIT ${lim}`, p).then(async (rows) => {
      if (!rows.length && src === 'featured') rows = await q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active' ORDER BY id DESC LIMIT ${lim}`, [tid]);
      out.products[b.id] = rows;
    }));
  }
  if (has('packages') || has('compare')) jobs.push(q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active' AND item_type='service' ORDER BY featured DESC, price, id LIMIT 60`, [tid]).then((r) => { out.services = r; }));
  if (has('flash')) jobs.push(q(`SELECT ${COLUMNS} FROM products WHERE tenant_id=$1 AND status='active' AND flash_ends_at > now() ORDER BY flash_ends_at LIMIT 8`, [tid]).then((r) => { out.flashItems = r; }));
  if (has('hero') || has('promo') || has('slider')) jobs.push(q('SELECT * FROM banners WHERE tenant_id=$1 AND active ORDER BY sort, id', [tid]).then((r) => { out.banners = r.filter((b) => b.position === 'hero'); out.promos = r.filter((b) => b.position === 'promo'); out.middle = r.filter((b) => b.position === 'middle' && b.image); }));
  if (has('testimonials')) jobs.push(q(`SELECT r.*, p.name AS product_name, p.name_bn AS product_name_bn FROM reviews r JOIN products p ON p.id=r.product_id WHERE r.tenant_id=$1 AND r.approved AND r.rating>=4 ORDER BY r.id DESC LIMIT 9`, [tid]).then((r) => { out.reviewsTop = r; }));
  if (has('catrows')) {
    const b = on.find((x) => x.type === 'catrows');
    jobs.push(q(`SELECT c.id, c.name, c.name_bn, c.slug, (SELECT json_agg(x) FROM (SELECT ${COLUMNS.split(',').map((s) => 'p.' + s.trim()).join(', ')} FROM products p WHERE p.tenant_id=$1 AND p.category_id=c.id AND p.status='active' ORDER BY p.featured DESC, p.id DESC LIMIT 10) x) AS items
      FROM categories c WHERE c.tenant_id=$1 AND c.parent_id IS NULL ORDER BY c.sort, c.id LIMIT $2`, [tid, Math.min(8, Number(b.d.count) || 4)]).then((r) => { out.catRows = r.filter((c) => (c.items || []).length >= 2); }));
  }
  if (has('gallery')) jobs.push(q(`SELECT id, title, title_bn, slug, kind, kind_bn, images FROM albums WHERE tenant_id=$1 AND active ORDER BY featured DESC, sort, id DESC LIMIT 40`, [tid]).then((r) => { out.albums = r; }));
  if (has('gallery') && on.some((b) => b.type === 'gallery' && b.d.source === 'products')) jobs.push(q(`SELECT images FROM products WHERE tenant_id=$1 AND status='active' AND jsonb_array_length(images) > 0 ORDER BY featured DESC, id DESC LIMIT 30`, [tid]).then((r) => { out.productImages = r.flatMap((x) => x.images || []); }));
  if (has('blog')) jobs.push(q(`SELECT id, title, title_bn, slug, excerpt, excerpt_bn, cover, published_at FROM posts WHERE tenant_id=$1 AND status='published' AND published_at <= now() ORDER BY published_at DESC LIMIT 9`, [tid]).then((r) => { out.posts = r; }));
  await Promise.all(jobs);
  return out;
}

// Same data for the theme preview on knackpark.com/preview/<theme> (nothing in a database)
function previewData(t, ctx) {
  const out = { products: {}, services: ctx.products.filter((p) => p.item_type === 'service'), flashItems: ctx.flashItems, banners: ctx.banners, promos: ctx.promos, middle: ctx.middle, catRows: ctx.catRows, reviewsTop: [] };
  for (const b of presets.blocksFor(t.key).filter((x) => x.type === 'products')) {
    const src = b.d.source;
    out.products[b.id] = (src === 'newest' ? ctx.products.slice().reverse() : src === 'sale' ? ctx.products.filter((p) => p.sale_price) : ctx.products).slice(0, b.d.limit || 8);
  }
  out.albums = presets.albumsFor(t.key).map((a, i) => ({ id: i + 1, slug: require('../util').slugify(a.title), ...a }));
  out.posts = presets.postsFor(t.key).map((p, i) => ({ id: i + 1, slug: require('../util').slugify(p.title), published_at: new Date(Date.now() - (i + 2) * 86400000 * 3), ...p }));
  return out;
}

// Series (package groups) of a list of services, in first-seen order
function seriesOf(items, lang) {
  const seen = new Map();
  for (const p of items || []) { const s = p.booking && p.booking.series; if (s && !seen.has(s)) seen.set(s, (lang === 'bn' && p.booking.series_bn) || s); }
  return [...seen.entries()];
}

module.exports = { defaults, blocksOf, withDraft, bimg, helpers, loadData, previewData, seriesOf, DESIGN_KEYS, TYPES: B.TYPES };
