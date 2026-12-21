// KnackPark visual editor: sections list + forms on the left, live preview on the right.
(function () {
  var ED = document.getElementById('ed'), BASE = ED.dataset.base, CSRF = ED.dataset.csrf, A = BASE + '/admin/customize';
  var frame = document.getElementById('edFrame'), panel = document.getElementById('edPanel'), statusEl = document.getElementById('edStatus');
  var S = null, D = null, sel = null, tab = 'sections', lang = 'en', hist = [], saveT = null, reloadT = null, scrollY0 = 0, saving = false, pendingReload = false, hasDraft = false;
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function api(path, body, raw) {
    var o = { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'x-csrf-token': CSRF, Accept: 'application/json' } };
    if (body && !raw) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); } else if (raw) o.body = body;
    return fetch(A + path, o).then(function (r) { return r.json(); });
  }
  function status(t) { statusEl.textContent = t; }
  function uid() { return 'b' + Math.random().toString(36).slice(2, 10); }
  function T(type) { return S.types[type] || { name: type, fields: [] }; }
  function blk(id) { return D.blocks.find(function (b) { return b.id === id; }); }
  function bilingual() { return S.langMode === 'both'; }

  // ---------------- saving / preview ----------------
  function snapshot() { hist.push(JSON.stringify(D)); if (hist.length > 60) hist.shift(); $('#edUndo').disabled = false; }
  function changed(opts) {
    opts = opts || {};
    hasDraft = true; $('#edPublish').disabled = false; $('#edDiscard').hidden = false;
    status('Saving…'); clearTimeout(saveT);
    saveT = setTimeout(function () {
      saving = true;
      api('/save', { draft: D }).then(function (j) {
        saving = false; status(j.ok ? 'Draft saved — not live until you publish' : 'Could not save');
        if (pendingReload) { pendingReload = false; reload(); }
      }).catch(function () { saving = false; status('Offline — not saved'); });
    }, opts.fast ? 120 : 450);
    if (opts.reload !== false) { clearTimeout(reloadT); reloadT = setTimeout(function () { if (saving || saveT) pendingReload = true; else reload(); }, opts.text ? 1400 : 500); }
  }
  function reload() {
    if (saveT && !saving) { pendingReload = true; return; }
    $('#edLoading').classList.add('on');
    var u = BASE + '/?kp_edit=1&_=' + Date.now();
    frame.src = lang === 'bn' || frame.dataset.lang !== lang ? BASE + '/lang/' + lang + '?back=' + encodeURIComponent((BASE || '') + '/?kp_edit=1&_=' + Date.now()) : u;
    frame.dataset.lang = lang;
  }
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || !e.data.kp) return;
    var m = e.data;
    if (m.t === 'menu') { tab = 'menu'; tabs(); draw(); return; }
    if (m.t === 'ready') {
      $('#edLoading').classList.remove('on');
      post({ t: 'scrollTo', y: scrollY0 });
      var names = {}; D.blocks.forEach(function (b) { names[b.id] = T(b.type).name; }); post({ t: 'names', names: names });
      if (sel) post({ t: 'select', id: sel });
    }
    if (m.t === 'scroll') scrollY0 = m.y;
    if (m.t === 'select') { sel = m.id; tab = 'sections'; tabs(); draw(); }
    if (m.t === 'act') act(m.act, m.id);
    if (m.t === 'text') {
      var b = blk(m.id); if (!b) return; snapshot();
      setPath(b.d, m.path + (lang === 'bn' && bilingual() ? '_bn' : ''), m.value);
      changed({ text: true }); draw();
    }
  });
  function post(m) { m.kp = 1; try { frame.contentWindow.postMessage(m, location.origin); } catch (_) { /* frame loading */ } }
  function setPath(o, path, v) { var p = path.split('.'); for (var i = 0; i < p.length - 1; i++) { var k = /^\d+$/.test(p[i]) ? +p[i] : p[i]; if (o[k] == null) o[k] = {}; o = o[k]; } o[p[p.length - 1]] = v; }

  // ---------------- block actions ----------------
  function act(a, id) {
    var i = D.blocks.findIndex(function (b) { return b.id === id; }); if (i < 0) return;
    snapshot();
    if (a === 'up' && i > 0) D.blocks.splice(i - 1, 0, D.blocks.splice(i, 1)[0]);
    if (a === 'down' && i < D.blocks.length - 1) D.blocks.splice(i + 1, 0, D.blocks.splice(i, 1)[0]);
    if (a === 'dup') { var c = clone(D.blocks[i]); c.id = uid(); D.blocks.splice(i + 1, 0, c); sel = c.id; }
    if (a === 'hide') D.blocks[i].on = D.blocks[i].on === false;
    if (a === 'del') { if (!confirm('Delete the "' + T(D.blocks[i].type).name + '" section?')) { hist.pop(); return; } D.blocks.splice(i, 1); sel = null; }
    changed(); draw();
  }
  function add(type) {
    snapshot();
    var t = T(type), b = { id: uid(), type: type, on: true, d: {} };
    var tpl = (S.defaults || []).find(function (x) { return x.type === type; });
    if (tpl) { b.d = clone(tpl.d); if (tpl.v) b.v = tpl.v; } else {
      if (t.variants) b.v = t.variants[0][0];
      b.d = { title: t.name };
      if (type === 'features' || type === 'steps' || type === 'trust') b.d.items = [{ icon: 'sparkles', title: 'Title', text: 'Short description' }, { icon: 'heart', title: 'Title', text: 'Short description' }, { icon: 'star', title: 'Title', text: 'Short description' }];
      if (type === 'faq') b.d.items = [{ q: 'Your question?', a: 'Your answer.' }];
      if (type === 'stats') b.d = { items: [{ value: '100+', label: 'Happy customers' }, { value: '5 yrs', label: 'Experience' }, { value: '4.9★', label: 'Rating' }], bg: 'dark' };
      if (type === 'testimonials') b.d.source = 'both';
      if (type === 'gallery') { b.d.source = 'albums'; b.d.layout = 'masonry'; b.d.limit = 9; b.d.filter = true; }
      if (type === 'contact') { b.d.form = true; b.d.map = true; }
      if (type === 'products') { b.d.source = 'newest'; b.d.limit = 8; }
      if (type === 'packages') { b.d.tabs = true; b.d.limit = 12; }
      if (type === 'cta') { b.d = { title: 'Ready to get started?', text: 'Talk to us today.', btn: 'Contact us', link: '/contact', bg: 'brand', whatsapp: true }; }
      if (type === 'text') b.d = { title: 'Title', text: 'Write anything here.' };
      if (type === 'compare') b.d.items = [{ name: 'Basic', price: '৳5,000', period: 'per month', features: 'Feature one\nFeature two' }, { name: 'Standard', price: '৳9,000', period: 'per month', features: 'Everything in Basic\nFeature three', highlight: true }, { name: 'Premium', price: '৳15,000', period: 'per month', features: 'Everything in Standard\nFeature four' }];
    }
    var at = sel ? D.blocks.findIndex(function (x) { return x.id === sel; }) + 1 : D.blocks.length;
    D.blocks.splice(at, 0, b); sel = b.id; closeModal(); changed({ fast: true }); draw();
  }

  // ---------------- panels ----------------
  function tabs() { $$('.ed-tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); }); }
  function draw() { if (tab === 'sections') { if (sel && blk(sel)) form(blk(sel)); else list(); } else if (tab === 'style') style(); else menu(); }
  function summary(b) {
    var d = b.d || {}, s = d.title || d.title_bn || d.eyebrow || (d.items && d.items.length ? d.items.length + ' items' : '');
    if (b.type === 'hero') s = (b.v ? (T('hero').variants.find(function (v) { return v[0] === b.v; }) || [, ''])[1] : '') + (d.title ? ' · ' + d.title : '');
    return s || '';
  }
  function list() {
    var h = '<div class="sl" id="sl">' + D.blocks.map(function (b) {
      var t = T(b.type);
      return '<div class="sl-item' + (b.on === false ? ' off' : '') + (sel === b.id ? ' on' : '') + '" draggable="true" data-id="' + b.id + '"><i class="ico i-grip-vertical sl-grip"></i><span class="sl-ic"><i class="ico i-' + esc(t.icon || 'layers') + '"></i></span><span class="sl-name"><b>' + esc(t.name) + '</b><small>' + esc(summary(b)) + '</small></span>'
        + '<button class="sl-btn" data-a="hide" title="' + (b.on === false ? 'Show' : 'Hide') + '"><i class="ico i-' + (b.on === false ? 'eye-off' : 'eye') + '"></i></button></div>';
    }).join('') + '</div><button class="eb light ed-add" id="addBtn"><i class="ico i-plus"></i> Add section</button>'
      + '<p class="ed-hint"><b>Tip:</b> click any section in the preview to edit it, click text to type directly. Drag sections here to reorder. Changes are saved as a draft — press <b>Publish</b> to make them live.</p>'
      + '<button class="eb light sm" id="resetBtn" style="margin-top:6px">Start again from the theme’s design</button>';
    panel.innerHTML = h;
    $('#addBtn').onclick = library;
    $('#resetBtn').onclick = function () { if (!confirm('Replace your sections with the theme’s ready-made page? (You can still Discard or Undo before publishing.)')) return; snapshot(); D.blocks = clone(S.defaults); sel = null; changed({ fast: true }); draw(); };
    var drag = null;
    $$('.sl-item', panel).forEach(function (el) {
      el.addEventListener('click', function (e) { var a = e.target.closest('[data-a]'); if (a) { act(a.dataset.a, el.dataset.id); return; } sel = el.dataset.id; post({ t: 'select', id: sel }); draw(); });
      el.addEventListener('dragstart', function (e) { drag = el.dataset.id; el.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', drag); } catch (_) { } });
      el.addEventListener('dragend', function () { el.classList.remove('drag'); $$('.sl-item.over').forEach(function (x) { x.classList.remove('over'); }); });
      el.addEventListener('dragover', function (e) { e.preventDefault(); $$('.sl-item.over').forEach(function (x) { x.classList.remove('over'); }); el.classList.add('over'); });
      el.addEventListener('drop', function (e) {
        e.preventDefault(); if (!drag || drag === el.dataset.id) return;
        snapshot(); var from = D.blocks.findIndex(function (b) { return b.id === drag; }); var item = D.blocks.splice(from, 1)[0];
        var to = D.blocks.findIndex(function (b) { return b.id === el.dataset.id; }); D.blocks.splice(to, 0, item); changed(); draw();
      });
    });
  }
  function library() {
    var groups = {};
    S.order.forEach(function (k) { var t = S.types[k]; if (S.kind !== 'both' && t.kinds.indexOf(S.kind) < 0) return; (groups[t.group] = groups[t.group] || []).push(k); });
    $('#edMTitle').textContent = 'Add a section';
    $('#edMBody').innerHTML = Object.keys(groups).map(function (g) { return '<div class="grp-t">' + esc(g) + '</div><div class="lib">' + groups[g].map(function (k) { return '<button data-add="' + k + '"><span class="ic"><i class="ico i-' + esc(S.types[k].icon || 'layers') + '"></i></span>' + esc(S.types[k].name) + '</button>'; }).join('') + '</div>'; }).join('');
    $$('[data-add]', $('#edMBody')).forEach(function (b) { b.onclick = function () { add(b.dataset.add); }; });
    $('#edModal').hidden = false;
  }
  function closeModal() { $('#edModal').hidden = true; }
  $('#edModal').addEventListener('click', function (e) { if (e.target.id === 'edModal' || e.target.closest('[data-close]')) closeModal(); });

  // ---------------- block form ----------------
  function form(b) {
    var t = T(b.type);
    var h = '<div class="fhead"><button class="eb light sm" id="fBack"><i class="ico i-arrow-left"></i></button><b>' + esc(t.name) + '</b>'
      + '<button class="sl-btn" data-a="up" title="Move up"><i class="ico i-arrow-up"></i></button><button class="sl-btn" data-a="down" title="Move down"><i class="ico i-arrow-down"></i></button><button class="sl-btn" data-a="dup" title="Duplicate"><i class="ico i-copy"></i></button><button class="sl-btn" data-a="hide" title="Hide / show"><i class="ico i-' + (b.on === false ? 'eye-off' : 'eye') + '"></i></button><button class="sl-btn" data-a="del" title="Delete"><i class="ico i-trash-2"></i></button></div>';
    if (b.on === false) h += '<p class="ed-hint" style="margin-top:-6px">This section is hidden on your website.</p>';
    if (t.variants) h += '<div class="ff"><label>Style</label><div class="fv">' + t.variants.map(function (v) { return '<button data-v="' + v[0] + '" class="' + (b.v === v[0] ? 'on' : '') + '">' + esc(v[1]) + '</button>'; }).join('') + '</div></div>';
    h += '<div id="fFields">' + fields(t.fields, b.d, '') + '</div>';
    if (b.type === 'gallery') h += '<p class="ed-hint">Albums are managed in <a href="' + BASE + '/admin/portfolio" target="_blank">Portfolio</a>.</p>';
    if (b.type === 'packages' || b.type === 'products') h += '<p class="ed-hint">Items come from <a href="' + BASE + '/admin/products" target="_blank">' + (S.kind === 'service' ? 'Services & packages' : 'Products') + '</a>. Series is set on each service.</p>';
    if (b.type === 'promo' || b.type === 'slider' || (b.type === 'hero' && b.v === 'slider')) h += '<p class="ed-hint">Slides come from <a href="' + BASE + '/admin/banners" target="_blank">Banners</a>.</p>';
    if (b.type === 'blog') h += '<p class="ed-hint">Write posts in <a href="' + BASE + '/admin/blog" target="_blank">Blog</a>.</p>';
    if (b.type === 'contact') h += '<p class="ed-hint">Phone, WhatsApp, email and address come from Settings. Messages arrive in <a href="' + BASE + '/admin/inbox" target="_blank">Inbox</a>.</p>';
    panel.innerHTML = h;
    $('#fBack').onclick = function () { sel = null; post({ t: 'select', id: null }); draw(); };
    $$('.fhead [data-a]', panel).forEach(function (x) { x.onclick = function () { act(x.dataset.a, b.id); }; });
    $$('[data-v]', panel).forEach(function (x) { x.onclick = function () { snapshot(); b.v = x.dataset.v; changed({ fast: true }); draw(); }; });
    bindFields($('#fFields'), t.fields, b.d, b);
  }
  function val(d, k) { return d[k] == null ? '' : d[k]; }
  function fields(fs, d, pre) { return fs.map(function (f) { return field(f, d, pre); }).join(''); }
  function field(f, d, pre) {
    var k = pre + f.k, v = d[f.k], h = '<div class="ff" data-k="' + k + '"><label>' + esc(f.l) + '</label>';
    if (f.type === 'text' || f.type === 'textarea') {
      var tag = function (key, x, ph) { return f.type === 'text' ? '<input type="text" data-f="' + key + '" value="' + esc(x) + '"' + (ph ? ' placeholder="' + ph + '"' : '') + '>' : '<textarea data-f="' + key + '" rows="' + (f.rows || 3) + '"' + (ph ? ' placeholder="' + ph + '"' : '') + '>' + esc(x) + '</textarea>'; };
      if (S.langMode === 'bn') h += tag(f.k + '_bn', val(d, f.k + '_bn') || val(d, f.k));
      else { h += tag(f.k, val(d, f.k)); if (bilingual()) h += '<span class="bnl">বাংলা</span>' + tag(f.k + '_bn', val(d, f.k + '_bn'), 'বাংলায় লিখুন'); }
    } else if (f.type === 'url') h += '<input type="text" data-f="' + f.k + '" value="' + esc(v || '') + '" placeholder="/shop, /contact, tel:, https://…" list="links">';
    else if (f.type === 'number') h += '<input type="number" data-f="' + f.k + '" value="' + esc(v == null ? '' : v) + '" min="' + f.min + '" max="' + f.max + '">';
    else if (f.type === 'select') h += '<select data-f="' + f.k + '">' + f.opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(v == null ? f.opts[0][0] : v) === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
    else if (f.type === 'toggle') return '<div class="ff" data-k="' + k + '"><label class="tg"><input type="checkbox" data-f="' + f.k + '"' + (v ? ' checked' : '') + '><i></i>' + esc(f.l) + '</label></div>';
    else if (f.type === 'icon') h += '<div class="icsel"><span class="cur"><i class="ico i-' + esc(v || 'sparkles') + '"></i></span><button type="button" class="eb light sm" data-icp="' + f.k + '">Change icon</button></div>';
    else if (f.type === 'image') h += '<div class="im"><span class="th" style="background-image:url(\'' + esc(img(v)) + '\')"></span><button type="button" class="eb light sm" data-up="' + f.k + '">Upload</button><button type="button" class="eb light sm" data-lib="' + f.k + '">Library</button>' + (v ? '<button type="button" class="eb red sm" data-rm="' + f.k + '">×</button>' : '') + '</div>';
    else if (f.type === 'images') h += '<div class="ims">' + (v || []).map(function (u, i) { return '<div style="background-image:url(\'' + esc(img(u)) + '\')"><button type="button" data-rmi="' + f.k + '" data-i="' + i + '">×</button></div>'; }).join('') + '</div><button type="button" class="eb light sm" data-up="' + f.k + '" data-multi="1">Add photos</button> <button type="button" class="eb light sm" data-lib="' + f.k + '" data-multi="1">Library</button>';
    else if (f.type === 'items') {
      h += '<div class="its">' + (v || []).map(function (it, i) {
        var lbl = it.title || it.name || it.q || it.label || it.value || it.caption || ('Item ' + (i + 1));
        return '<details class="it" data-i="' + i + '"><summary><span>' + esc(lbl) + '</span><button type="button" class="sl-btn" data-it="up" title="Up"><i class="ico i-arrow-up"></i></button><button type="button" class="sl-btn" data-it="down" title="Down"><i class="ico i-arrow-down"></i></button><button type="button" class="sl-btn" data-it="del" title="Remove"><i class="ico i-trash-2"></i></button></summary><div class="itb">' + fields(f.fields, it, '') + '</div></details>';
      }).join('') + '</div><button type="button" class="eb light sm" data-add-it style="margin-top:8px"><i class="ico i-plus"></i> Add</button>';
    }
    return h + '</div>';
  }
  function img(u) { u = String(u || ''); var m = u.match(/^pexels:(\d+)$/); if (m) return '/px/' + m[1] + '/300.webp'; m = u.match(/^https:\/\/images\.pexels\.com\/photos\/(\d+)\//); return m ? '/px/' + m[1] + '/300.webp' : u; }
  function bindFields(root, fs, d, b) {
    // direct children only (repeaters bind their own)
    fs.forEach(function (f) {
      var box = $$('.ff', root).find(function (x) { return x.parentNode === root && x.dataset.k.split('.').pop() === f.k; }) || $$(':scope > .ff[data-k$="' + f.k + '"]', root)[0];
      if (!box) return;
      if (f.type === 'items') {
        var arr = d[f.k] = d[f.k] || [];
        $$(':scope > .its > .it', box).forEach(function (det) {
          var i = +det.dataset.i;
          bindFields($('.itb', det), f.fields, arr[i], b);
          $$(':scope > summary [data-it]', det).forEach(function (x) { x.onclick = function (e) { e.preventDefault(); snapshot(); var a = x.dataset.it; if (a === 'del') arr.splice(i, 1); if (a === 'up' && i > 0) arr.splice(i - 1, 0, arr.splice(i, 1)[0]); if (a === 'down' && i < arr.length - 1) arr.splice(i + 1, 0, arr.splice(i, 1)[0]); changed(); draw(); }; });
        });
        var addb = $(':scope > [data-add-it]', box);
        if (addb) addb.onclick = function () { if (arr.length >= (f.max || 24)) return; snapshot(); var n = {}; f.fields.forEach(function (x) { if (x.type === 'icon') n[x.k] = 'sparkles'; if (x.type === 'number' && x.k === 'rating') n[x.k] = 5; }); var first = f.fields.find(function (x) { return x.type === 'text'; }); if (first) n[first.k] = 'New'; arr.push(n); changed(); draw(); setTimeout(function () { var l = $$('.it', panel).pop(); if (l) l.open = true; }, 30); };
        return;
      }
      $$('[data-f]', box).forEach(function (el) {
        if (el.closest('.ff') !== box) return;
        var key = el.dataset.f, ev = el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', first = true;
        el.addEventListener(ev, function () {
          if (first) { snapshot(); first = false; }
          var x = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? undefined : +el.value) : el.value;
          if (x === undefined) delete d[key]; else d[key] = x;
          var isText = f.type === 'text' || f.type === 'textarea';
          if (isText && root === $('#fFields')) post({ t: 'text', id: b.id, path: key.replace(/_bn$/, ''), value: x });
          changed({ text: isText });
        });
        el.addEventListener('blur', function () { first = true; });
      });
      var ic = $('[data-icp]', box);
      if (ic && ic.closest('.ff') === box) ic.onclick = function () { iconPicker(box, function (name) { snapshot(); d[f.k] = name; changed(); draw(); }); };
      var upb = $('[data-up]', box);
      if (upb && upb.closest('.ff') === box) upb.onclick = function () { upload(!!upb.dataset.multi, function (urls) { snapshot(); if (f.type === 'images') d[f.k] = (d[f.k] || []).concat(urls); else d[f.k] = urls[0]; changed({ fast: true }); draw(); }); };
      var lb = $('[data-lib]', box);
      if (lb && lb.closest('.ff') === box) lb.onclick = function () { mediaPick(function (u) { snapshot(); if (f.type === 'images') d[f.k] = (d[f.k] || []).concat([u]); else d[f.k] = u; changed({ fast: true }); draw(); }); };
      var rm = $('[data-rm]', box);
      if (rm && rm.closest('.ff') === box) rm.onclick = function () { snapshot(); d[f.k] = ''; changed(); draw(); };
      $$('[data-rmi]', box).forEach(function (x) { x.onclick = function () { snapshot(); d[f.k].splice(+x.dataset.i, 1); changed(); draw(); }; });
    });
  }
  function iconPicker(box, cb) {
    var old = $('.icp', box); if (old) { old.remove(); return; }
    var p = document.createElement('div'); p.className = 'icp';
    p.innerHTML = S.icons.map(function (n) { return '<button type="button" title="' + n + '" data-n="' + n + '"><i class="ico i-' + n + '"></i></button>'; }).join('');
    box.appendChild(p); p.onclick = function (e) { var x = e.target.closest('[data-n]'); if (x) cb(x.dataset.n); };
  }
  function upload(multi, cb) {
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; if (multi) inp.multiple = true;
    inp.onchange = function () {
      var picked = Array.prototype.slice.call(inp.files).slice(0, 20); if (!picked.length) return;
      // one photo: let the owner frame it first (drag / zoom), like a profile photo
      if (!multi && window.kpCrop && /^image\/(jpe?g|png|webp)$/.test(picked[0].type)) {
        window.kpCrop.open(picked[0], { crop: 'free', w: 2000, previews: [], title: 'Adjust photo' }).then(function (r) { if (!r.cancel) send([r.file]); }).catch(function () { send(picked); });
      } else send(picked);
    };
    function send(files) {
      var out = [], failed = 0;
      var total = files.reduce(function (a, f) { return a + f.size; }, 0), doneBytes = 0;
      var bar = document.getElementById('edUp') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'edUp', className: 'ed-up' }));
      bar.innerHTML = '<div class="ed-up-t"><span class="kp-spin"></span><b>Uploading ' + files.length + ' photo' + (files.length > 1 ? 's' : '') + '</b><em>0%</em></div><div class="ed-up-bar"><i></i></div>';
      bar.className = 'ed-up in';
      var pct = function (p) { bar.querySelector('em').textContent = Math.round(p * 100) + '%'; bar.querySelector('i').style.width = (p * 100) + '%'; };
      status('Uploading ' + files.length + ' photo(s)…');
      (function next(i) {
        if (i >= files.length) {
          bar.className = 'ed-up in ' + (failed ? 'bad' : 'ok'); pct(1);
          bar.querySelector('.ed-up-t').innerHTML = failed ? '<b>' + failed + ' of ' + files.length + ' could not be uploaded</b>' : '<b>✓ ' + files.length + ' photo' + (files.length > 1 ? 's' : '') + ' uploaded</b>';
          setTimeout(function () { bar.className = 'ed-up'; }, 1800);
          status(failed ? 'Some photos failed' : 'Uploaded'); if (out.length) cb(out); return;
        }
        var fd = new FormData(); fd.append('file', files[i]); fd.append('_csrf', CSRF);
        var x = new XMLHttpRequest(); x.open('POST', A + '/upload'); x.setRequestHeader('x-csrf-token', CSRF); x.setRequestHeader('Accept', 'application/json');
        x.upload.onprogress = function (e) { if (e.lengthComputable) pct((doneBytes + e.loaded / e.total * files[i].size) / total); };
        x.onload = function () {
          var j = {}; try { j = JSON.parse(x.responseText); } catch (_) {}
          if (j.ok) out.push(j.url); else { failed++; if (window.kpToast) kpToast((files[i].name + ': ' + (j.error || 'upload failed')), 'err'); }
          doneBytes += files[i].size; next(i + 1);
        };
        x.onerror = function () { failed++; if (window.kpToast) kpToast(files[i].name + ': no connection', 'err'); doneBytes += files[i].size; next(i + 1); };
        x.send(fd);
      })(0);
    }
    inp.click();
  }
  function mediaPick(cb) {
    $('#edMTitle').textContent = 'Choose a photo'; $('#edMBody').innerHTML = '<p class="ed-hint">Loading…</p>'; $('#edModal').hidden = false;
    api('/media').then(function (j) {
      var items = (j.items || []).concat(themePhotos());
      $('#edMBody').innerHTML = items.length ? '<div class="media-pick">' + items.map(function (u) { return '<button type="button" data-u="' + esc(u) + '" style="background-image:url(\'' + esc(img(u)) + '\')"></button>'; }).join('') + '</div>' : '<p class="ed-hint">No photos yet — use Upload.</p>';
      $$('[data-u]', $('#edMBody')).forEach(function (b) { b.onclick = function () { closeModal(); cb(b.dataset.u); }; });
    });
  }
  function themePhotos() { var s = {}; (S.defaults || []).forEach(function (b) { JSON.stringify(b.d).replace(/pexels:\d+/g, function (m) { s[m] = 1; }); }); return Object.keys(s); }

  // ---------------- style + menu ----------------
  function style() {
    var c = D.colors || {}, f = D.fonts || {};
    var h = '<div class="grp-t" style="margin-top:0">Colours</div><div class="colors">' + [['primary', 'Main colour'], ['accent', 'Accent'], ['bg', 'Background'], ['text', 'Text']].map(function (x) { return '<label><input type="color" data-c="' + x[0] + '" value="' + esc(c[x[0]] || '#000000') + '">' + x[1] + '</label>'; }).join('') + '</div>'
      + '<div class="grp-t">Fonts</div><div class="ff"><label>Headings</label><select data-font="heading">' + S.enFonts.map(function (n) { return '<option' + (f.heading === n ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></div>'
      + '<div class="ff"><label>Body text</label><select data-font="body">' + S.enFonts.map(function (n) { return '<option' + (f.body === n ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></div>'
      + '<div class="ff"><label>বাংলা font</label><select data-font="bn">' + S.bnFonts.map(function (n) { return '<option' + (f.bn === n ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></div>'
      + '<div class="fprev" id="fprev"><div style="font:700 22px \'' + esc(f.heading) + '\',\'' + esc(f.bn) + '\'">Your heading · আপনার শিরোনাম</div><div style="font:15px \'' + esc(f.body) + '\',\'' + esc(f.bn) + '\';margin-top:4px">Body text looks like this. লেখা এমন দেখাবে।</div></div>'
      + '<div class="grp-t">Shape</div><div class="ff"><label>Corner roundness: <b id="rv">' + (D.radius == null ? '' : D.radius) + 'px</b></label><input type="range" min="0" max="30" data-radius value="' + (D.radius || 0) + '" style="width:100%"></div>'
      + '<div class="ff"><label>Card style</label><select data-layout>' + [['classic', 'Classic'], ['boutique', 'Boutique'], ['tech', 'Tech'], ['fresh', 'Fresh']].map(function (x) { return '<option value="' + x[0] + '"' + (D.layout === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>'
      + '<p class="ed-hint">Logo, favicon and switching to another theme are in <a href="' + BASE + '/admin/appearance" target="_blank">Themes & design</a>.</p>';
    panel.innerHTML = h;
    var first = true; function once() { if (first) { snapshot(); first = false; } }
    $$('[data-c]', panel).forEach(function (el) { el.oninput = function () { once(); D.colors = D.colors || {}; D.colors[el.dataset.c] = el.value; changed(); }; });
    $$('[data-font]', panel).forEach(function (el) { el.onchange = function () { once(); D.fonts = D.fonts || {}; D.fonts[el.dataset.font] = el.value; changed({ fast: true }); style(); }; });
    $('[data-radius]', panel).oninput = function (e) { once(); D.radius = +e.target.value; $('#rv').textContent = D.radius + 'px'; changed(); };
    $('[data-layout]', panel).onchange = function (e) { once(); D.layout = e.target.value; changed({ fast: true }); };
  }
  // ---------------- menu bar ----------------
  // D.menu = { items: [{k, on, label, label_bn, link}], style: {...} }. Until the owner changes something
  // the store keeps its automatic menu, so we only create D.menu on the first change.
  function menuWork() {
    if (D.menu && D.menu.items) return JSON.parse(JSON.stringify(D.menu));
    var auto = S.menuAuto || [], items;
    if (D.nav && D.nav.length) items = D.nav.map(function (n) { return { k: 'x', on: true, label: n.label, label_bn: n.label_bn, link: n.link }; }).concat(auto.map(function (a) { return { k: a.k, on: false }; }));
    else items = auto.map(function (a) { return { k: a.k, on: a.on }; });
    return { items: items, style: {} };
  }
  function menuRows(M) {
    var auto = S.menuAuto || [], byK = {}; auto.forEach(function (a) { byK[a.k] = a; });
    var seen = {}, rows = [];
    M.items.forEach(function (it, i) { if (it.k === 'x') { rows.push({ it: it, i: i }); return; } if (!byK[it.k] || seen[it.k]) return; seen[it.k] = 1; rows.push({ it: it, i: i, a: byK[it.k] }); });
    auto.forEach(function (a) { if (!seen[a.k]) { M.items.push({ k: a.k, on: a.on }); rows.push({ it: M.items[M.items.length - 1], i: M.items.length - 1, a: a }); } });
    return rows;
  }
  function menuSet(M, opts) { D.menu = M; D.nav = []; changed(opts); }
  function menu() {
    var M = menuWork(), rows = menuRows(M), st = M.style || {}, bi = bilingual() || S.langMode === 'bn';
    var need = { albums: 'shows once you add a gallery album', posts: 'shows once you publish a blog post' };
    var LH = (S.live && S.live.hdr) || {};
    var HD = D.hdr || { search: LH.search !== false, menu_pos: LH.menu_pos || 'below' };
    var centre = LH.header === 'center';
    var h = '<div class="grp-t" style="margin-top:0">Search bar & menu place</div>'
      + '<label class="sw-row"><span><b>Search bar in the header</b><small>Turn off to hide the search box (and the search icon on phones)</small></span><input type="checkbox" class="sw" id="hSearch"' + (HD.search !== false ? ' checked' : '') + '></label>'
      + '<div class="ff" id="hPosBox"' + (HD.search !== false ? ' hidden' : '') + '><label>Where should the menu go?</label><div class="seg2"><button type="button" data-pos="below" class="' + (HD.menu_pos !== 'header' ? 'on' : '') + '">Below the header</button><button type="button" data-pos="header" class="' + (HD.menu_pos === 'header' ? 'on' : '') + '">In the header, where search was</button></div>'
      + '<p class="ed-hint">' + (centre ? 'Your header has a centred logo, so the menu stays below it. Change “Logo position” in Themes & design to put the menu in the header.' : 'On phones and tablets the menu stays below the header so it fits.') + '</p></div>'
      + '<div class="grp-t">Menu items</div>'
      + '<p class="ed-hint" style="margin-top:0">Drag <b>⋮⋮</b> to reorder. The eye shows or hides an item <b>in the menu only</b> — the page and its sections stay on your website.</p><div class="mlist" id="mlist">'
      + rows.map(function (r, n) {
        var it = r.it, a = r.a, lab = it.k === 'x' ? (it.label || it.label_bn || 'Link') : (it.label || a.label);
        var sub = it.k === 'x' ? esc(it.link || '/') : (a.needs && need[a.needs] ? need[a.needs] : (a.cat ? 'Category' : ''));
        return '<details class="mrow' + (it.on === false ? ' off' : '') + '" draggable="true" data-r="' + n + '"><summary><span class="mh" title="Drag">⋮⋮</span><span class="ml"><b>' + esc(lab) + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</span>'
          + '<button type="button" class="sl-btn" data-m="eye" title="' + (it.on === false ? 'Show in menu' : 'Hide from menu') + '"><i class="ico i-' + (it.on === false ? 'eye-off' : 'eye') + '"></i></button>'
          + '<button type="button" class="sl-btn" data-m="up" title="Move up"><i class="ico i-arrow-up"></i></button><button type="button" class="sl-btn" data-m="down" title="Move down"><i class="ico i-arrow-down"></i></button>'
          + (it.k === 'x' ? '<button type="button" class="sl-btn" data-m="del" title="Delete"><i class="ico i-trash-2"></i></button>' : '') + '</summary>'
          + '<div class="itb"><div class="ff"><label>Label' + (it.k === 'x' ? '' : ' <span class="muted">(empty = “' + esc(a.label) + '”)</span>') + '</label><input type="text" data-mk="label" value="' + esc(it.label || '') + '" placeholder="' + esc(a ? a.label : '') + '">'
          + (bi ? '<span class="bnl">বাংলা</span><input type="text" data-mk="label_bn" value="' + esc(it.label_bn || '') + '" placeholder="' + esc(a ? a.label_bn : '') + '">' : '') + '</div>'
          + (it.k === 'x' ? '<div class="ff"><label>Link</label><input type="text" list="links" data-mk="link" value="' + esc(it.link || '/') + '" placeholder="/shop or https://…"></div><label class="chk"><input type="checkbox" data-mk="newtab"' + (it.newtab ? ' checked' : '') + '> Open in a new tab</label>' : '')
          + '</div></details>';
      }).join('') + '</div><button class="eb light sm" id="mAdd" style="margin-top:8px"><i class="ico i-plus"></i> Add a link</button>';
    var C = function (k, l) { return '<label><input type="color" data-ms="' + k + '" value="' + esc(st[k] || '#ffffff') + '"' + (st[k] ? '' : ' data-unset="1"') + '>' + l + (st[k] ? ' <a href="#" data-clr="' + k + '" title="Back to theme colour">✕</a>' : ' <span class="muted">theme</span>') + '</label>'; };
    var R = function (k, l, min, max, def, unit) { var v = st[k] != null ? st[k] : def; return '<div class="ff"><label>' + l + ': <b data-v="' + k + '">' + v + (unit || 'px') + '</b></label><input type="range" min="' + min + '" max="' + max + '" value="' + v + '" data-ms="' + k + '" style="width:100%"></div>'; };
    var SEL = function (k, l, opts, def) { return '<div class="ff"><label>' + l + '</label><select data-ms="' + k + '">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + ((st[k] == null ? def : st[k]) == o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>'; };
    h += '<div class="grp-t">Menu bar style</div>'
      + '<label class="chk"><input type="checkbox" data-ms="hide"' + (st.hide ? ' checked' : '') + '> Hide the whole menu bar</label>'
      + '<div class="colors">' + C('bg', 'Bar background') + C('border_color', 'Bar line') + '</div>'
      + SEL('border', 'Bar line position', [['top', 'Top'], ['bottom', 'Bottom'], ['both', 'Top and bottom'], ['none', 'No line']], 'top')
      + SEL('align', 'Item position', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['spread', 'Spread across']], 'left')
      + '<div class="grp-t">Menu items</div><div class="colors">' + C('color', 'Text') + C('item_bg', 'Background') + C('item_border', 'Border') + '</div>'
      + R('size', 'Text size', 11, 22, 14) + SEL('weight', 'Text weight', [[400, 'Regular'], [500, 'Medium'], [600, 'Semi-bold'], [700, 'Bold'], [800, 'Extra bold']], 500)
      + '<label class="chk"><input type="checkbox" data-ms="upper"' + (st.upper ? ' checked' : '') + '> CAPITAL LETTERS</label>'
      + R('height', 'Height (top & bottom space)', 6, 26, 12) + R('pad', 'Side space', 4, 30, 14) + R('gap', 'Gap between items', 0, 30, 0)
      + R('item_border_w', 'Border width', 0, 4, 0) + R('radius', 'Corner roundness', 0, 30, 0)
      + '<div class="grp-t">Mouse over (hover)</div>' + SEL('effect', 'Hover effect', [['color', 'Colour change'], ['underline', 'Underline'], ['pill', 'Pill'], ['box', 'Box outline'], ['lift', 'Lift up']], 'color')
      + '<div class="colors">' + C('hover_color', 'Hover text') + C('hover_bg', 'Hover background') + C('hover_border', 'Hover border') + '</div>'
      + '<div class="grp-t">Current page</div><div class="colors">' + C('active_color', 'Text') + C('active_bg', 'Background') + '</div>'
      + '<p style="margin-top:14px"><button class="eb light sm" id="mStyleReset">Reset style</button> <button class="eb light sm" id="mReset">Back to the automatic menu</button></p>';
    panel.innerHTML = h;
    var hs = $('#hSearch');
    hs.onchange = function () { snapshot(); D.hdr = Object.assign({}, HD, { search: hs.checked }); $('#hPosBox').hidden = hs.checked; changed(); };
    $$('[data-pos]', panel).forEach(function (b) { b.onclick = function () { snapshot(); D.hdr = Object.assign({}, HD, { search: hs.checked, menu_pos: b.dataset.pos }); $$('[data-pos]', panel).forEach(function (x) { x.classList.toggle('on', x === b); }); changed(); }; });
    var list = $('#mlist'), dragN = null;
    function move(from, to) { var ri = rows[from].i, rj = rows[to].i; var it = M.items.splice(ri, 1)[0]; M.items.splice(rj, 0, it); }
    $$('.mrow', list).forEach(function (det) {
      var n = +det.dataset.r, it = rows[n].it;
      $$('[data-mk]', det).forEach(function (el) {
        el.onfocus = snapshot;
        el[el.type === 'checkbox' ? 'onchange' : 'oninput'] = function () { it[el.dataset.mk] = el.type === 'checkbox' ? el.checked : el.value; menuSet(M, { text: true }); };
      });
      $$('[data-m]', det).forEach(function (b) { b.onclick = function (e) {
        e.preventDefault(); e.stopPropagation(); snapshot(); var a = b.dataset.m;
        if (a === 'eye') it.on = it.on === false;
        if (a === 'del') M.items.splice(rows[n].i, 1);
        if (a === 'up' && n > 0) move(n, n - 1);
        if (a === 'down' && n < rows.length - 1) move(n, n + 1);
        menuSet(M); menu();
      }; });
      det.addEventListener('dragstart', function (e) { dragN = n; det.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(n)); } catch (_) {} });
      det.addEventListener('dragend', function () { det.classList.remove('drag'); });
      det.addEventListener('dragover', function (e) { e.preventDefault(); det.classList.add('over'); });
      det.addEventListener('dragleave', function () { det.classList.remove('over'); });
      det.addEventListener('drop', function (e) { e.preventDefault(); det.classList.remove('over'); if (dragN == null || dragN === n) return; snapshot(); move(dragN, n); dragN = null; menuSet(M); menu(); });
    });
    $('#mAdd').onclick = function () { snapshot(); M.items.push({ k: 'x', on: true, label: 'New link', link: '/' }); menuSet(M); menu(); var last = $$('.mrow', list); };
    var once = true;
    $$('[data-ms]', panel).forEach(function (el) {
      var k = el.dataset.ms, ev = el.type === 'checkbox' || el.tagName === 'SELECT' ? 'onchange' : 'oninput';
      el[ev] = function () {
        if (once) { snapshot(); once = false; }
        M.style = M.style || {};
        var v = el.type === 'checkbox' ? el.checked : (el.type === 'range' || k === 'weight' ? +el.value : el.value);
        if (el.type === 'checkbox' && !v) delete M.style[k]; else M.style[k] = v;
        var lab = $('[data-v="' + k + '"]', panel); if (lab) lab.textContent = v + 'px';
        if (el.type === 'color' && el.dataset.unset) { el.removeAttribute('data-unset'); }
        menuSet(M, { fast: true });
      };
      if (el.type === 'color' || el.type === 'range') el.onchange = function () { menu(); };
    });
    $$('[data-clr]', panel).forEach(function (a) { a.onclick = function (e) { e.preventDefault(); snapshot(); delete M.style[a.dataset.clr]; menuSet(M); menu(); }; });
    $('#mStyleReset').onclick = function () { snapshot(); M.style = {}; menuSet(M); menu(); };
    $('#mReset').onclick = function () { if (!confirm('Use the automatic menu again? Your menu order, hidden items, own links and menu style will be removed.')) return; snapshot(); D.menu = { reset: true }; D.nav = []; changed(); menu(); };
  }

  // ---------------- top bar ----------------
  $$('.ed-tabs button').forEach(function (b) { b.onclick = function () { tab = b.dataset.tab; tabs(); draw(); }; });
  $$('[data-dev]').forEach(function (b) { b.onclick = function () { $$('[data-dev]').forEach(function (x) { x.classList.toggle('on', x === b); }); $('#edFrameWrap').className = 'ed-frame dev-' + b.dataset.dev; }; });
  $$('[data-lang]').forEach(function (b) { b.onclick = function () { lang = b.dataset.lang; $$('[data-lang]').forEach(function (x) { x.classList.toggle('on', x === b); }); frame.dataset.lang = ''; reload(); }; });
  $('#edUndo').onclick = function () { if (!hist.length) return; D = JSON.parse(hist.pop()); $('#edUndo').disabled = !hist.length; changed({ fast: true }); draw(); };
  document.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('#edUndo').click(); } });
  $('#edPublish').onclick = function () {
    var b = this; b.disabled = true; status('Publishing…');
    var go = function () { api('/publish', {}).then(function (j) { if (j.ok) { hasDraft = false; $('#edDiscard').hidden = true; status('Published ✓ — your website is updated'); b.disabled = false; if (window.kpToast) kpToast('Your website is updated and live.', 'ok', { title: 'Published' }); } else { b.disabled = false; status('Could not publish'); if (window.kpToast) kpToast(j.error || 'Please try again.', 'err', { title: 'Could not publish' }); } }).catch(function () { b.disabled = false; status('Offline — not published'); if (window.kpToast) kpToast('No connection. Your changes are kept as a draft.', 'err', { title: 'Could not publish' }); }); };
    if (saveT || saving) { clearTimeout(saveT); saveT = null; api('/save', { draft: D }).then(go); } else go();
  };
  $('#edDiscard').onclick = function () { if (!confirm('Throw away all changes since you last published?')) return; api('/discard', {}).then(function () { start(); }); };
  window.addEventListener('beforeunload', function (e) { if (saveT || saving) { e.preventDefault(); e.returnValue = ''; } });

  // links datalist for URL fields
  var dl = document.createElement('datalist'); dl.id = 'links';
  ['/', '/shop', '/contact', '/portfolio', '/blog', '/track', '/page/about', '#packages', '#contact', 'tel:'].forEach(function (u) { var o = document.createElement('option'); o.value = u; dl.appendChild(o); });
  document.body.appendChild(dl);

  function start() {
    status('Loading…');
    api('/state').then(function (j) {
      S = j; D = clone(j.draft || j.live); hist = []; $('#edUndo').disabled = true; sel = null;
      hasDraft = j.hasDraft; $('#edPublish').disabled = !hasDraft; $('#edDiscard').hidden = !hasDraft;
      status(hasDraft ? 'Unpublished draft' : 'Live — edits are saved as a draft first');
      if (bilingual()) $('#edLang').hidden = false;
      if (j.langMode === 'bn') lang = 'bn';
      draw(); reload();
    }).catch(function () { status('Could not load the editor'); });
  }
  // clear saveT once the save request has been sent (keeps reload logic simple)
  var _api = api; api = function (p, b, r) { if (p === '/save') saveT = null; return _api(p, b, r); };
  start();
})();
