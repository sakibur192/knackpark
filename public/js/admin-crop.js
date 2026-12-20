/* Photo framing at upload time, like a profile photo: a fixed frame in the shape the website uses,
   drag the photo to move it, zoom with the slider, mouse wheel or two fingers, and live previews of
   how it will look on a computer, tablet and phone. Fields opt in with data-crop="W:H" (or "free").
   The framed photo replaces the chosen file before upload, so the server side is unchanged. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var loading = null;
  var FRAMED = new Set(); // photos already framed (shown with a ✓)
  function loadLib() {
    if (window.Cropper) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise(function (ok, bad) {
      var v = (document.querySelector('script[src*="admin-ux.js"]') || {}).src || ''; v = (v.split('?')[1] || '');
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/public/vendor/cropper.min.css?' + v; document.head.appendChild(l);
      var s = document.createElement('script'); s.src = '/public/vendor/cropper.min.js?' + v; s.onload = ok; s.onerror = function () { loading = null; bad(new Error('Could not load the photo tool')); }; document.head.appendChild(s);
    });
    return loading;
  }
  function ratioOf(r) { if (!r || r === 'free') return NaN; var p = String(r).split(':'); return (+p[0]) / (+p[1]); }
  // which frame / previews this input uses right now (banners depend on "Where to show")
  function spec(input) {
    var d = input.dataset, s = { crop: d.crop, w: +(d.cropW || 1600), previews: [], title: d.cropTitle || 'Adjust photo' };
    try { s.previews = JSON.parse(d.cropPreviews || '[]'); } catch (_) {}
    if (d.cropFrom) {
      var sel = input.form && input.form.querySelector('[name="' + d.cropFrom + '"]');
      var map = {}; try { map = JSON.parse(d.cropMap || '{}'); } catch (_) {}
      var m = map[sel ? sel.value : ''] || map._default;
      if (m) { s.crop = m.crop; s.w = m.w || s.w; s.previews = m.previews || []; s.title = m.title || s.title; }
    }
    return s;
  }

  function open(file, sp, step) {
    return loadLib().then(function () {
      return new Promise(function (resolve) {
        var url = URL.createObjectURL(file), ar = ratioOf(sp.crop), free = isNaN(ar);
        var keepAlpha = /png|webp|gif/.test(file.type);
        var m = document.createElement('div'); m.className = 'kc-modal';
        m.innerHTML = '<div class="kc-box" role="dialog" aria-modal="true" aria-label="' + esc(sp.title) + '">'
          + '<div class="kc-head"><b>' + esc(sp.title) + '</b>' + (step ? '<span class="kc-step">' + step.i + ' of ' + step.n + '</span>' : '') + '<button type="button" class="kc-x" data-k="cancel" aria-label="Close">×</button></div>'
          + '<p class="kc-help">' + (free ? 'Drag the corners to choose the part you want.' : 'Drag the photo to move it. Zoom with the slider, the mouse wheel or two fingers. Only what is inside the frame shows on your website.') + '</p>'
          + '<div class="kc-stage"><img alt=""></div>'
          + '<div class="kc-tools"><button type="button" class="kc-t" data-k="out" aria-label="Zoom out">−</button><input type="range" class="kc-zoom" min="0" max="100" step="1" value="0" aria-label="Zoom"><button type="button" class="kc-t" data-k="in" aria-label="Zoom in">+</button>'
          + '<button type="button" class="kc-chip" data-k="fill">Fill frame</button><button type="button" class="kc-chip" data-k="fit">Whole photo</button><button type="button" class="kc-chip" data-k="rot" aria-label="Rotate">⟳ Rotate</button></div>'
          + (sp.previews.length ? '<div class="kc-prev"><span class="kc-pl">How it will look</span><div class="kc-pr">' + sp.previews.map(function (p, i) {
              return '<figure><div class="kc-pv' + (p.round ? ' round' : '') + '" data-pv="' + i + '" style="aspect-ratio:' + String(p.r).replace(':', '/') + ';--pos:' + (p.pos || '50% 50%') + '"></div><figcaption>' + esc(p.label) + '</figcaption></figure>'; }).join('') + '</div></div>' : '')
          + '<div class="kc-foot"><button type="button" class="kc-b ghost" data-k="orig">Use as it is</button>' + (step && step.n > 1 ? '<button type="button" class="kc-b ghost" data-k="skipall">Use all as they are</button>' : '') + '<button type="button" class="kc-b" data-k="ok">' + (step && step.i < step.n ? 'Save & next →' : 'Use this photo') + '</button></div></div>';
        document.body.appendChild(m); document.documentElement.classList.add('kc-lock');
        requestAnimationFrame(function () { m.classList.add('in'); });
        var img = $('.kc-stage img', m), zoom = $('.kc-zoom', m), cr, base = 1, syncing = false, pvT;
        img.src = url;
        function fitRatio(cover) {
          var c = cr.getContainerData(), b = cr.getCropBoxData(), i = cr.getImageData();
          var nw = i.naturalWidth, nh = i.naturalHeight; if ((cr.getData().rotate || 0) % 180) { var t = nw; nw = nh; nh = t; }
          var bw = b.width || c.width, bh = b.height || c.height;
          return cover ? Math.max(bw / nw, bh / nh) : Math.min(bw / nw, bh / nh);
        }
        function center() {
          var b = cr.getCropBoxData(), cv = cr.getCanvasData();
          cr.setCanvasData({ left: b.left + (b.width - cv.width) / 2, top: b.top + (b.height - cv.height) / 2 });
        }
        function zoomTo(r) { cr.zoomTo(r); }
        function toSlider(r) { var s = Math.round(Math.log(r / base) / Math.log(4) * 100); syncing = true; zoom.value = Math.max(0, Math.min(100, s)); syncing = false; }
        function previews() {
          clearTimeout(pvT); pvT = setTimeout(function () {
            var pv = $$('[data-pv]', m); if (!pv.length) return;
            var c = cr.getCroppedCanvas({ width: 560, fillColor: keepAlpha ? undefined : '#fff' }); if (!c) return;
            var u = c.toDataURL('image/jpeg', .8); pv.forEach(function (d) { d.style.backgroundImage = 'url(' + u + ')'; });
          }, 60);
        }
        cr = new Cropper(img, {
          aspectRatio: free ? NaN : ar, viewMode: free ? 1 : 0, dragMode: 'move', autoCropArea: free ? 1 : 0.86,
          cropBoxMovable: free, cropBoxResizable: free, toggleDragModeOnDblclick: false, background: true, guides: !free, center: true,
          zoomOnWheel: true, wheelZoomRatio: 0.08, zoomOnTouch: true, responsive: true, restore: false,
          ready: function () { if (!free) { base = fitRatio(false) || 1; zoomTo(fitRatio(true)); center(); toSlider(fitRatio(true)); } previews(); },
          crop: previews,
          zoom: function (e) { if (!free) { if (e.detail.ratio < base * 0.98) { e.preventDefault(); zoomTo(base); return; } toSlider(e.detail.ratio); } }
        });
        zoom.addEventListener('input', function () { if (syncing || free) return; zoomTo(base * Math.pow(4, zoom.value / 100)); });
        function finish(result) {
          clearTimeout(pvT); m.classList.remove('in'); document.documentElement.classList.remove('kc-lock');
          setTimeout(function () { try { cr.destroy(); } catch (_) {} m.remove(); URL.revokeObjectURL(url); }, 220);
          resolve(result);
        }
        function done() {
          var d = cr.getData(true), w = sp.w;
          var outW = free ? Math.min(d.width, w) : w, outH = free ? Math.round(d.height * outW / d.width) : Math.round(w / ar);
          var c = cr.getCroppedCanvas({ width: outW, height: outH, fillColor: keepAlpha ? undefined : '#fff', imageSmoothingEnabled: true, imageSmoothingQuality: 'high' });
          var type = keepAlpha ? 'image/png' : 'image/jpeg';
          c.toBlob(function (blob) {
            var name = file.name.replace(/\.[^.]+$/, '') + (keepAlpha ? '.png' : '.jpg');
            var f = new File([blob], name, { type: type, lastModified: Date.now() });
            FRAMED.add(f.name + '|' + f.size);
            finish({ file: f });
          }, type, 0.92);
        }
        m.addEventListener('click', function (e) {
          var k = e.target.closest('[data-k]'); if (!k) { if (e.target === m) finish({ cancel: true }); return; }
          k = k.dataset.k;
          if (k === 'cancel') finish({ cancel: true });
          else if (k === 'orig') finish({ file: file });
          else if (k === 'skipall') finish({ file: file, skipAll: true });
          else if (k === 'ok') done();
          else if (k === 'in') zoomTo(cr.getImageData().width / cr.getImageData().naturalWidth * 1.15);
          else if (k === 'out') zoomTo(Math.max(base, cr.getImageData().width / cr.getImageData().naturalWidth / 1.15));
          else if (k === 'fill') { zoomTo(fitRatio(true)); center(); }
          else if (k === 'fit') { zoomTo(fitRatio(false)); center(); }
          else if (k === 'rot') { cr.rotate(90); base = fitRatio(false); zoomTo(fitRatio(true)); center(); }
        });
        document.addEventListener('keydown', function onKey(e) { if (!document.body.contains(m)) { document.removeEventListener('keydown', onKey); return; } if (e.key === 'Escape') finish({ cancel: true }); if (e.key === 'Enter' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) done(); });
      });
    });
  }

  // run the chosen files through the frame one after another
  function queue(input, files, indexes) {
    var sp = spec(input), out = files.slice(), i = 0, skip = false;
    if (!sp.crop) return Promise.resolve(out);
    function next() {
      if (i >= indexes.length || skip) return Promise.resolve(out);
      var idx = indexes[i], f = out[idx];
      if (!/^image\/(jpe?g|png|webp)$/.test(f.type)) { i++; return next(); }
      return open(f, sp, indexes.length > 1 ? { i: i + 1, n: indexes.length } : null).then(function (r) {
        if (r.cancel) { out.splice(idx, 1); indexes = indexes.map(function (x) { return x > idx ? x - 1 : x; }); indexes.splice(i, 1); return next(); }
        out[idx] = r.file; if (r.skipAll) skip = true; i++; return next();
      });
    }
    return next();
  }
  window.kpCrop = { open: open, queue: queue, spec: spec, ratioOf: ratioOf, framed: function (f) { return FRAMED.has(f.name + '|' + f.size); } };
})();
