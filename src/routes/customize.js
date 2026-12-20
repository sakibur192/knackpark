// Visual editor: the store owner edits the home page with a live preview. Changes go to a draft first
// (store_settings.theme.draft) and only reach the live site when they press Publish.
const mw = require('../middleware');
const blocks = require('../blocks');
const pb = require('../services/pagebuilder');
const { THEME_MAP, EN_FONTS, BN_FONTS } = require('../themes');
const { mediaUpload, saveImage, cleanupTmp } = require('../services/uploads');
const menuSvc = require('../services/menu');

const hex = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : undefined);
const fontOk = (list, v) => (list.some((f) => (f.name || f) === v) ? v : undefined);

function cleanDesign(d) {
  const o = {};
  if (d && d.colors && typeof d.colors === 'object') { o.colors = {}; ['primary', 'accent', 'bg', 'text', 'surface'].forEach((k) => { const v = hex(d.colors[k]); if (v) o.colors[k] = v; }); }
  if (d && d.fonts && typeof d.fonts === 'object') { o.fonts = {}; const h = fontOk(EN_FONTS, d.fonts.heading), b = fontOk(EN_FONTS, d.fonts.body), n = fontOk(BN_FONTS, d.fonts.bn); if (h) o.fonts.heading = h; if (b) o.fonts.body = b; if (n) o.fonts.bn = n; }
  if (d && d.radius !== undefined && d.radius !== '' && d.radius !== null) o.radius = Math.min(30, Math.max(0, Math.round(Number(d.radius) || 0)));
  if (d && ['classic', 'boutique', 'tech', 'fresh'].includes(d.layout)) o.layout = d.layout;
  if (d && Array.isArray(d.nav)) o.nav = d.nav.slice(0, 12).map((n) => ({ label: String(n.label || '').slice(0, 40), label_bn: String(n.label_bn || '').slice(0, 40), link: /^(\/|https?:\/\/|#|tel:|mailto:)/.test(String(n.link || '')) ? String(n.link).slice(0, 300) : '/' })).filter((n) => n.label || n.label_bn);
  if (d && d.hdr && typeof d.hdr === 'object') o.hdr = { search: d.hdr.search !== false, menu_pos: d.hdr.menu_pos === 'header' ? 'header' : 'below' };
  if (d && d.menu && d.menu.reset) o.menu = { reset: true };
  else if (d && d.menu !== undefined) { const m = menuSvc.cleanMenu(d.menu); if (m) o.menu = m; }
  return o;
}

module.exports = function mount(r, { T, log }) {
  const load = async (req) => {
    const st = await req.tdb.one('SELECT theme FROM store_settings WHERE tenant_id=$1', [T(req)]);
    return (st && st.theme) || {};
  };
  const save = (req, o) => req.tdb.q('UPDATE store_settings SET theme=$1 WHERE tenant_id=$2', [JSON.stringify(o), T(req)]);

  // every item the menu bar can show for this store (categories, portfolio, blog, contact…)
  const menuAuto = async (req, res) => {
    const tid = T(req);
    const [cats, al, po] = await Promise.all([
      req.tdb.q('SELECT id, name, name_bn, slug, parent_id FROM categories WHERE tenant_id=$1 AND active ORDER BY sort, name', [tid]),
      req.tdb.one('SELECT count(*)::int n FROM albums WHERE tenant_id=$1 AND active', [tid]),
      req.tdb.one(`SELECT count(*)::int n FROM posts WHERE tenant_id=$1 AND status='published'`, [tid])]);
    const BZ = req.ctx.biz || {};
    const i18n = require('../i18n');
    const t = (k) => (i18n.D.en[k] || k), tb = (k) => (i18n.D.bn[k] || i18n.D.en[k] || k);
    const base = { categories: cats.rows, hasAlbums: al.n > 0, hasPosts: po.n > 0, BZ };
    const en = menuSvc.autoEntries({ ...base, lang: 'en', t, L: (o, k) => o[k] || o[k + '_bn'] });
    const bn = menuSvc.autoEntries({ ...base, lang: 'bn', t: tb, L: (o, k) => o[k + '_bn'] || o[k] });
    return en.map((e, i) => ({ k: e.k, label: e.label, label_bn: bn[i].label, needs: e.needs || '', cat: !!e.cat, on: menuSvc.defaultOn(e) }));
  };

  r.get('/customize', mw.perm('settings'), async (req, res, next) => {
    try {
      const theme = req.ctx.theme;
      res.render('admin/customize', { title: 'Edit website', layoutFull: true, themeName: (THEME_MAP[theme.key] || {}).name || theme.key });
    } catch (e) { next(e); }
  });

  // Everything the editor needs in one go
  r.get('/customize/state', mw.perm('settings'), async (req, res, next) => {
    try {
      const o = await load(req), th = req.ctx.theme;
      const live = { blocks: pb.blocksOf(th), colors: th.colors, fonts: th.fonts, radius: th.radius, layout: th.layout, nav: th.nav || [], menu: th.menu || null, hdr: { search: th.opts.search !== false, menu_pos: th.opts.menu_pos || 'below', header: th.opts.header } };
      const draft = o.draft ? { ...live, ...o.draft } : null;
      const biz = req.ctx.biz || {};
      const types = {};
      for (const [k, v] of Object.entries(blocks.TYPES)) types[k] = { name: v.name, icon: v.icon, group: v.group, kinds: v.kinds || ['shop', 'service'], variants: v.variants || null, fields: v.fields };
      res.json({ live, draft, hasDraft: !!o.draft, types, order: blocks.ORDER, icons: blocks.ICONS, enFonts: EN_FONTS.map((f) => f.name || f), bnFonts: BN_FONTS,
        kind: biz.service && !biz.shop ? 'service' : (biz.service ? 'both' : 'shop'), langMode: req.ctx.settings.lang_mode || 'en', base: res.locals.base || '', themeKey: th.key,
        defaults: pb.defaults(th.key), menuAuto: await menuAuto(req, res) });
    } catch (e) { next(e); }
  });

  r.post('/customize/save', mw.perm('settings'), async (req, res, next) => {
    try {
      const d = req.body && req.body.draft;
      if (!d || typeof d !== 'object') return res.status(400).json({ ok: false });
      const o = await load(req);
      o.draft = { ...cleanDesign(d), blocks: blocks.clean(d.blocks), at: Date.now() };
      await save(req, o);
      mw.bust(T(req));
      res.json({ ok: true, at: o.draft.at });
    } catch (e) { next(e); }
  });

  r.post('/customize/publish', mw.perm('settings'), async (req, res, next) => {
    try {
      const o = await load(req);
      if (!o.draft) return res.json({ ok: true, nothing: true });
      const d = o.draft;
      o.blocks = d.blocks;
      if (d.colors && Object.keys(d.colors).length) o.colors = { ...(o.colors || {}), ...d.colors };
      if (d.fonts && Object.keys(d.fonts).length) o.fonts = { ...(o.fonts || {}), ...d.fonts };
      if (d.radius !== undefined) o.radius = d.radius;
      if (d.layout) o.layout = d.layout;
      if (d.nav) o.nav = d.nav;
      if (d.menu) { if (d.menu.reset) delete o.menu; else o.menu = d.menu; }
      if (d.hdr) o.opts = { ...(o.opts || {}), search: d.hdr.search !== false, menu_pos: d.hdr.menu_pos === 'header' ? 'header' : 'below' };
      delete o.draft;
      await save(req, o);
      mw.bust(T(req));
      await log(req, 'website.publish', (o.blocks || []).length + ' sections');
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  r.post('/customize/discard', mw.perm('settings'), async (req, res, next) => {
    try { const o = await load(req); delete o.draft; await save(req, o); mw.bust(T(req)); res.json({ ok: true }); } catch (e) { next(e); }
  });

  // back to the theme's ready-made page (as a draft, so nothing changes until Publish)
  r.post('/customize/reset', mw.perm('settings'), async (req, res, next) => {
    try { const o = await load(req); o.draft = { ...(o.draft || {}), blocks: pb.defaults(req.ctx.theme.key), at: Date.now() }; await save(req, o); mw.bust(T(req)); res.json({ ok: true }); } catch (e) { next(e); }
  });

  r.post('/customize/upload', mw.perm('settings'), (req, res, next) => mediaUpload.single('file')(req, res, (err) => (err ? res.status(400).json({ ok: false, error: err.message }) : next())), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ ok: false, error: 'No file' });
      const url = await saveImage(req.tenant, req.ctx.quotas, req.file, { maxWidth: 1900 });
      res.json({ ok: true, url });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); } finally { cleanupTmp(req); }
  });

  // pick from photos already uploaded to the store
  r.get('/customize/media', mw.perm('settings'), async (req, res, next) => {
    try {
      const rows = (await req.tdb.q(`SELECT path FROM media_files WHERE tenant_id=$1 AND path ~ '\\.(webp|jpe?g|png)$' ORDER BY id DESC LIMIT 120`, [T(req)])).rows;
      res.json({ items: rows.map((x) => x.path) });
    } catch (e) { next(e); }
  });
};
