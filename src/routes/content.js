// Store admin: portfolio albums, blog posts and the contact-form inbox
const mw = require('../middleware');
const { mediaUpload, saveImage, deleteImage, deleteImages, cleanupTmp } = require('../services/uploads');

module.exports = function mount(r, { T, log, U }) {
  const up = (spec) => [(req, res, next) => spec(req, res, (err) => { if (err) { req.flash('err', err.message || 'Upload failed'); return res.go(req.originalUrl.replace(/\?.*/, '')); } next(); })];
  const strs = (v) => [].concat(v || []).map(String).filter(Boolean);
  const vids = (v) => String(v || '').split(/\s+/).map((s) => s.trim()).filter((s) => /^https:\/\//.test(s)).slice(0, 10);
  const bust = (req) => { try { mw.bust(T(req)); } catch (_) { /* ignore */ } };

  // ---------- portfolio ----------
  r.get('/portfolio', mw.perm('products'), async (req, res, next) => {
    try {
      const rows = (await req.tdb.q('SELECT * FROM albums WHERE tenant_id=$1 ORDER BY featured DESC, sort, id DESC', [T(req)])).rows;
      const edit = req.query.new ? { images: [], videos: [], active: true } : rows.find((x) => String(x.id) === req.query.edit) || null;
      res.render('admin/portfolio', { title: 'Portfolio', rows, edit });
    } catch (e) { next(e); }
  });
  r.post('/portfolio', mw.perm('products'), ...up(mediaUpload.fields([{ name: 'photos', maxCount: 40 }])), async (req, res, next) => {
    try {
      const b = req.body, id = U.int(b.id);
      if (b.action === 'delete' && id) {
        const a = await req.tdb.one('SELECT images FROM albums WHERE tenant_id=$1 AND id=$2', [T(req), id]);
        await req.tdb.q('DELETE FROM albums WHERE tenant_id=$1 AND id=$2', [T(req), id]);
        await deleteImages(T(req), ((a && a.images) || []).filter((u) => String(u).startsWith('/uploads/'))).catch(() => {});
        await log(req, 'album.delete', String(id)); bust(req); req.flash('ok', 'Album deleted.');
        return res.go('/admin/portfolio');
      }
      const title = String(b.title || '').trim().slice(0, 140);
      if (!title) { req.flash('err', 'Give the album a title.'); return res.go('/admin/portfolio' + (id ? '?edit=' + id : '?new=1')); }
      const old = id ? await req.tdb.one('SELECT * FROM albums WHERE tenant_id=$1 AND id=$2', [T(req), id]) : null;
      const keep = strs(b.keep), removed = ((old && old.images) || []).filter((u) => !keep.includes(u));
      const images = ((old && old.images) || []).filter((u) => keep.includes(u));
      for (const f of (req.files && req.files.photos) || []) images.push(await saveImage(req.tenant, req.ctx.quotas, f, { maxWidth: 1900 }));
      if (b.cover && images.includes(b.cover)) { images.splice(images.indexOf(b.cover), 1); images.unshift(b.cover); }
      const vals = [title, String(b.title_bn || '').trim().slice(0, 140) || null, String(b.kind || '').trim().slice(0, 60) || null, String(b.kind_bn || '').trim().slice(0, 60) || null,
        String(b.description || '').slice(0, 4000) || null, String(b.description_bn || '').slice(0, 4000) || null, JSON.stringify(images), JSON.stringify(vids(b.videos)),
        /^\d{4}-\d{2}-\d{2}$/.test(b.event_date || '') ? b.event_date : null, String(b.location || '').slice(0, 120) || null, b.featured === '1', U.int(b.sort) || 0, b.active !== '0'];
      let slug = U.slugify(b.slug || title) || 'album';
      if (await req.tdb.one('SELECT 1 FROM albums WHERE tenant_id=$1 AND slug=$2 AND id<>$3', [T(req), slug, id || 0])) slug += '-' + Date.now().toString(36).slice(-4);
      if (id) await req.tdb.q(`UPDATE albums SET title=$1,title_bn=$2,kind=$3,kind_bn=$4,description=$5,description_bn=$6,images=$7,videos=$8,event_date=$9,location=$10,featured=$11,sort=$12,active=$13,slug=$14,is_sample=false WHERE tenant_id=$15 AND id=$16`, [...vals, slug, T(req), id]);
      else await req.tdb.q(`INSERT INTO albums(title,title_bn,kind,kind_bn,description,description_bn,images,videos,event_date,location,featured,sort,active,slug,tenant_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`, [...vals, slug, T(req)]);
      await deleteImages(T(req), removed.filter((u) => String(u).startsWith('/uploads/'))).catch(() => {}); // after saving: only files nothing else uses
      await log(req, id ? 'album.update' : 'album.create', title); bust(req);
      req.flash('ok', 'Album saved.');
      res.go('/admin/portfolio');
    } catch (e) { next(e); } finally { cleanupTmp(req); }
  });

  // ---------- blog ----------
  r.get('/blog', mw.perm('settings'), async (req, res, next) => {
    try {
      const rows = (await req.tdb.q('SELECT id,title,title_bn,slug,status,published_at,views,cover,is_sample FROM posts WHERE tenant_id=$1 ORDER BY published_at DESC', [T(req)])).rows;
      let edit = null;
      if (req.query.new) edit = { status: 'published', published_at: new Date() };
      else if (req.query.edit) edit = await req.tdb.one('SELECT * FROM posts WHERE tenant_id=$1 AND id=$2', [T(req), U.int(req.query.edit)]);
      res.render('admin/blog', { title: 'Blog', rows, edit });
    } catch (e) { next(e); }
  });
  r.post('/blog', mw.perm('settings'), ...up(mediaUpload.fields([{ name: 'cover_file', maxCount: 1 }])), async (req, res, next) => {
    try {
      const b = req.body, id = U.int(b.id);
      if (b.action === 'delete' && id) { await req.tdb.q('DELETE FROM posts WHERE tenant_id=$1 AND id=$2', [T(req), id]); bust(req); req.flash('ok', 'Post deleted.'); return res.go('/admin/blog'); }
      const title = String(b.title || '').trim().slice(0, 200);
      if (!title) { req.flash('err', 'Write a title.'); return res.go('/admin/blog' + (id ? '?edit=' + id : '?new=1')); }
      const old = id ? await req.tdb.one('SELECT cover FROM posts WHERE tenant_id=$1 AND id=$2', [T(req), id]) : null;
      let cover = old ? old.cover : null;
      if (req.files && req.files.cover_file && req.files.cover_file[0]) { cover = await saveImage(req.tenant, req.ctx.quotas, req.files.cover_file[0], { maxWidth: 1600 }); }
      if (b.remove_cover) cover = null;
      const body = U.sanitizeHtml(String(b.body || '').slice(0, 60000)), bodyBn = b.body_bn ? U.sanitizeHtml(String(b.body_bn).slice(0, 60000)) : null;
      const pub = /^\d{4}-\d{2}-\d{2}/.test(b.published_at || '') ? new Date(b.published_at) : new Date();
      let slug = U.slugify(b.slug || title) || 'post';
      if (await req.tdb.one('SELECT 1 FROM posts WHERE tenant_id=$1 AND slug=$2 AND id<>$3', [T(req), slug, id || 0])) slug += '-' + Date.now().toString(36).slice(-4);
      const vals = [title, String(b.title_bn || '').trim().slice(0, 200) || null, slug, String(b.excerpt || '').slice(0, 400) || null, String(b.excerpt_bn || '').slice(0, 400) || null, body, bodyBn, cover,
        String(b.tags || '').slice(0, 200) || null, String(b.meta_title || '').slice(0, 70) || null, String(b.meta_description || '').slice(0, 170) || null, b.status === 'draft' ? 'draft' : 'published', pub];
      if (id) await req.tdb.q(`UPDATE posts SET title=$1,title_bn=$2,slug=$3,excerpt=$4,excerpt_bn=$5,body=$6,body_bn=$7,cover=$8,tags=$9,meta_title=$10,meta_description=$11,status=$12,published_at=$13,is_sample=false WHERE tenant_id=$14 AND id=$15`, [...vals, T(req), id]);
      else await req.tdb.q(`INSERT INTO posts(title,title_bn,slug,excerpt,excerpt_bn,body,body_bn,cover,tags,meta_title,meta_description,status,published_at,tenant_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [...vals, T(req)]);
      if (old && old.cover && old.cover !== cover && old.cover.startsWith('/uploads/')) await deleteImages(T(req), [old.cover]).catch(() => {});
      await log(req, id ? 'post.update' : 'post.create', title); bust(req);
      req.flash('ok', 'Post saved.');
      res.go('/admin/blog');
    } catch (e) { next(e); } finally { cleanupTmp(req); }
  });

  // ---------- contact inbox ----------
  r.get('/inbox', mw.perm('orders'), async (req, res, next) => {
    try {
      const st = ['new', 'read', 'replied', 'spam'].includes(req.query.s) ? req.query.s : '';
      const rows = (await req.tdb.q(`SELECT * FROM contact_messages WHERE tenant_id=$1 ${st ? 'AND status=$2' : "AND status<>'spam'"} ORDER BY id DESC LIMIT 300`, st ? [T(req), st] : [T(req)])).rows;
      const counts = (await req.tdb.q('SELECT status, count(*)::int n FROM contact_messages WHERE tenant_id=$1 GROUP BY status', [T(req)])).rows.reduce((a, x) => ({ ...a, [x.status]: x.n }), {});
      res.render('admin/inbox', { title: 'Inbox', rows, counts, st });
    } catch (e) { next(e); }
  });
  r.post('/inbox/:id', mw.perm('orders'), async (req, res, next) => {
    try {
      const s = req.body.status;
      if (s === 'delete') await req.tdb.q('DELETE FROM contact_messages WHERE tenant_id=$1 AND id=$2', [T(req), U.int(req.params.id)]);
      else if (['new', 'read', 'replied', 'spam'].includes(s)) await req.tdb.q('UPDATE contact_messages SET status=$1 WHERE tenant_id=$2 AND id=$3', [s, T(req), U.int(req.params.id)]);
      res.go('/admin/inbox' + (req.body.back ? '?s=' + encodeURIComponent(req.body.back) : ''));
    } catch (e) { next(e); }
  });
};
