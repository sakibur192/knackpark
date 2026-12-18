// Menu bar under the header: the store owner can reorder items, hide/show each one, rename it,
// add own links and style the whole bar (background, text, hover, active, borders, alignment).
// A store that never opened these settings keeps the old automatic menu exactly as before.
const hex = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : '');
const int = (v, min, max, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
const okLink = (v) => (/^(\/|https?:\/\/|#|tel:|mailto:)/.test(String(v || '')) ? String(v).slice(0, 300) : '/');
const txt = (v, n = 40) => String(v || '').replace(/[<>]/g, '').slice(0, n);

const AUTO_ON = ['all', 'cats', 'portfolio', 'blog', 'contact'];       // shown by default (= the old automatic menu)
const EFFECTS = ['color', 'underline', 'pill', 'box', 'lift'];
const ALIGN = ['left', 'center', 'right', 'spread'];

function cleanMenu(m) {
  if (!m || typeof m !== 'object') return null;
  const items = (Array.isArray(m.items) ? m.items : []).slice(0, 60).map((x) => {
    const k = String(x.k || '');
    if (!/^(all|home|track|portfolio|blog|contact|cat:\d+|x)$/.test(k)) return null;
    const o = { k, on: x.on !== false && x.on !== 'false' };
    if (x.label) o.label = txt(x.label); if (x.label_bn) o.label_bn = txt(x.label_bn);
    if (k === 'x') { o.link = okLink(x.link); if (!o.label && !o.label_bn) return null; if (x.newtab) o.newtab = true; }
    return o;
  }).filter(Boolean);
  const s = m.style && typeof m.style === 'object' ? m.style : {};
  const style = {};
  ['bg', 'color', 'hover_color', 'hover_bg', 'active_color', 'active_bg', 'item_bg', 'border_color', 'item_border', 'hover_border'].forEach((k) => { const v = hex(s[k]); if (v) style[k] = v; });
  if (s.size !== undefined && s.size !== '') style.size = int(s.size, 11, 22, 14);
  if (s.weight !== undefined && s.weight !== '') style.weight = [400, 500, 600, 700, 800].includes(+s.weight) ? +s.weight : 500;
  if (s.pad !== undefined && s.pad !== '') style.pad = int(s.pad, 4, 30, 14);
  if (s.height !== undefined && s.height !== '') style.height = int(s.height, 6, 26, 12);
  if (s.gap !== undefined && s.gap !== '') style.gap = int(s.gap, 0, 30, 0);
  if (s.radius !== undefined && s.radius !== '') style.radius = int(s.radius, 0, 30, 0);
  if (s.item_border_w !== undefined && s.item_border_w !== '') style.item_border_w = int(s.item_border_w, 0, 4, 0);
  if (s.border !== undefined) style.border = ['none', 'top', 'bottom', 'both'].includes(s.border) ? s.border : 'top';
  if (ALIGN.includes(s.align)) style.align = s.align;
  if (EFFECTS.includes(s.effect)) style.effect = s.effect;
  if (s.upper) style.upper = true;
  if (s.hide) style.hide = true;
  return { items, style };
}

// The menu entries the store has right now (used by the editor and to fill in new categories)
function autoEntries({ categories = [], hasAlbums, hasPosts, BZ = {}, lang = 'en', t = (k) => k, L = (o, k) => o[k] }) {
  const svc = BZ.service && !BZ.shop;
  const bn = lang === 'bn';
  const list = [
    { k: 'home', label: bn ? 'হোম' : 'Home', href: '/' },
    { k: 'all', label: svc ? t('all_services') : t('all_products'), href: '/shop' }
  ];
  categories.filter((c) => !c.parent_id).forEach((c) => list.push({ k: 'cat:' + c.id, label: L(c, 'name'), href: '/category/' + c.slug, cat: true }));
  list.push({ k: 'portfolio', label: bn ? (svc ? 'পোর্টফোলিও' : 'গ্যালারি') : (svc ? 'Portfolio' : 'Gallery'), href: '/portfolio', needs: hasAlbums ? '' : 'albums' });
  list.push({ k: 'blog', label: bn ? 'ব্লগ' : 'Blog', href: '/blog', needs: hasPosts ? '' : 'posts' });
  list.push({ k: 'contact', label: t('contact'), href: '/contact' });
  list.push({ k: 'track', label: svc ? t('track_booking') : t('track_order'), href: '/track' });
  return list;
}
const defaultOn = (e) => AUTO_ON.includes(e.cat ? 'cats' : e.k);

// Saved order + anything new since (a new category appears after the other categories)
function merged(menu, auto) {
  const byK = Object.fromEntries(auto.map((e) => [e.k, e]));
  const out = [];
  const seen = new Set();
  for (const it of (menu.items || [])) {
    if (it.k === 'x') { out.push({ ...it }); continue; }
    if (!byK[it.k] || seen.has(it.k)) continue; // category deleted
    seen.add(it.k); out.push({ ...byK[it.k], ...it, autoLabel: byK[it.k].label });
  }
  const missing = auto.filter((e) => !seen.has(e.k));
  for (const e of missing) {
    const item = { ...e, on: defaultOn(e), autoLabel: e.label };
    let at = out.length;
    if (e.cat) { const lastCat = out.map((x) => !!x.cat || x.k === 'all').lastIndexOf(true); if (lastCat >= 0) at = lastCat + 1; }
    out.splice(at, 0, item);
  }
  return out;
}

// What the storefront shows
function build(theme, ctx) {
  const menu = theme.menu;
  if (!menu || !Array.isArray(menu.items)) return null; // old automatic / custom menu, unchanged
  const auto = autoEntries(ctx);
  const lang = ctx.lang, B = ctx.B || '';
  const cur = String(ctx.reqPath || '').split('?')[0].replace(B, '') || '/';
  return merged(menu, auto).filter((x) => x.on !== false && !x.needs).map((x) => {
    const label = lang === 'bn' ? (x.label_bn || x.label || x.autoLabel) : (x.label || x.autoLabel || x.label_bn);
    const href = x.k === 'x' ? (x.link.startsWith('/') ? B + x.link : x.link) : B + x.href;
    const path = x.k === 'x' ? (x.link.startsWith('/') ? x.link : null) : x.href;
    const active = path && (path === '/' ? cur === '/' : cur === path || cur.startsWith(path + '/'));
    return { label, href, active, newtab: !!x.newtab };
  });
}

// CSS for the bar. Only what the owner changed is written, the rest comes from the theme.
function css(style) {
  const s = style || {};
  const r = [], A = 'nav.cats.kpm';
  const bar = [];
  if (s.bg) bar.push(`background:${s.bg}`);
  if (s.border) {
    const line = `1px solid ${s.border_color || '#f0f0f0'}`;
    bar.push(`border-top:${['top', 'both'].includes(s.border) ? line : '0'}`, `border-bottom:${['bottom', 'both'].includes(s.border) ? line : '0'}`);
  } else if (s.border_color) bar.push(`border-top-color:${s.border_color}`);
  if (bar.length) r.push(`${A}{${bar.join(';')}}`);
  if (s.align && s.align !== 'spread') r.push(`${A} .wrap{text-align:${s.align}}`);
  if (s.align === 'spread') r.push(`${A} .wrap{display:flex}${A} a{flex:1 0 auto;text-align:center}`);
  const a = [];
  if (s.color) a.push(`color:${s.color}`);
  if (s.size) a.push(`font-size:${s.size}px`);
  if (s.weight) a.push(`font-weight:${s.weight}`);
  if (s.pad != null || s.height != null) a.push(`padding:${s.height != null ? s.height : 12}px ${s.pad != null ? s.pad : 14}px`);
  if (s.gap) a.push(`margin:4px ${Math.round(s.gap / 2)}px`);
  if (s.radius != null) a.push(`border-radius:${s.radius}px`);
  if (s.item_bg) a.push(`background:${s.item_bg}`);
  if (s.item_border_w) a.push(`border:${s.item_border_w}px solid ${s.item_border || 'currentColor'}`);
  if (s.upper) a.push('text-transform:uppercase;letter-spacing:.04em');
  if (s.effect || s.hover_bg || s.hover_color) a.push('transition:color .18s,background .18s,border-color .18s,transform .18s');
  if (a.length) r.push(`${A} a{${a.join(';')}}`);
  const h = [];
  if (s.hover_color) h.push(`color:${s.hover_color}`);
  if (s.hover_bg) h.push(`background:${s.hover_bg}`);
  if (s.hover_border) h.push(`border-color:${s.hover_border}`);
  if (s.effect === 'lift') h.push('transform:translateY(-2px)');
  if (s.effect === 'pill' && !s.hover_bg) h.push('background:color-mix(in srgb,var(--primary) 12%,transparent)');
  if (s.effect === 'box' && !s.hover_border) h.push('box-shadow:inset 0 0 0 1.5px currentColor');
  if (h.length) r.push(`${A} a:hover{${h.join(';')}}`);
  if (s.effect === 'pill' && s.radius == null) r.push(`${A} a{border-radius:999px}`);
  if (s.effect === 'underline') {
    const c = s.hover_color || s.active_color || 'var(--primary)';
    r.push(`${A} a{position:relative}${A} a:after{content:'';position:absolute;left:${s.pad != null ? s.pad : 14}px;right:${s.pad != null ? s.pad : 14}px;bottom:${Math.max(2, (s.height != null ? s.height : 12) - 6)}px;height:2px;border-radius:2px;background:${c};transform:scaleX(0);transition:transform .2s}${A} a:hover:after,${A} a.on:after{transform:scaleX(1)}`);
  }
  const ac = [];
  if (s.active_color) ac.push(`color:${s.active_color}`);
  if (s.active_bg) ac.push(`background:${s.active_bg}`);
  if (ac.length) r.push(`${A} a.on{${ac.join(';')}}`);
  return r.join('');
}

module.exports = { cleanMenu, autoEntries, merged, build, css, defaultOn, EFFECTS, ALIGN };
