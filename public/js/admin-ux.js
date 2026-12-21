/* KnackPark admin: popup notifications, photo picker with instant preview, upload progress,
   button loading states and small animations. Works on top of the normal forms: without
   JavaScript everything still submits the old way. CSP-safe (no inline handlers). */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var body = document.body;
  var MAX_IMG_MB = +(body.dataset.maxMb || 8);
  var MAX_VID_MB = +(body.dataset.maxVideoMb || 50);
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function size(b) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }

  // ---------------------------------------------------------------- toasts
  var stack = el('div', 'kt-stack'); stack.setAttribute('aria-live', 'polite'); body.appendChild(stack);
  var ICON = {
    ok: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path class="kt-draw" d="M7 12.5l3.2 3.2L17 9"/></svg>',
    err: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path class="kt-draw" d="M9 9l6 6M15 9l-6 6"/></svg>',
    warn: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path class="kt-draw" d="M12 7v6M12 16.5v.5"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path class="kt-draw" d="M12 11v6M12 7.5v.5"/></svg>'
  };
  var TITLE = { ok: 'Done', err: 'Something went wrong', warn: 'Please check', info: 'Note' };
  function toast(msg, type, opts) {
    type = ICON[type] ? type : 'info'; opts = opts || {};
    var ms = opts.ms || (type === 'err' ? 9000 : type === 'warn' ? 7000 : 4500);
    var t = el('div', 'kt kt-' + type, '<div class="kt-ic">' + ICON[type] + '</div><div class="kt-tx"><b>' + esc(opts.title || TITLE[type]) + '</b><span>' + esc(msg) + '</span></div><button type="button" class="kt-x" aria-label="Close">×</button><i class="kt-bar" style="animation-duration:' + ms + 'ms"></i>');
    t.setAttribute('role', type === 'err' ? 'alert' : 'status');
    stack.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('in'); });
    var gone = false, timer;
    function close() { if (gone) return; gone = true; t.classList.remove('in'); t.classList.add('out'); setTimeout(function () { t.remove(); }, 320); }
    function arm() { timer = setTimeout(close, ms); }
    t.addEventListener('mouseenter', function () { clearTimeout(timer); t.classList.add('hold'); });
    t.addEventListener('mouseleave', function () { t.classList.remove('hold'); arm(); });
    $('.kt-x', t).addEventListener('click', close);
    arm();
    return { close: close };
  }
  window.kpToast = toast;
  // server messages (req.flash) become popups; the original box stays in the page for screen readers / no-JS
  $$('.main .flash, main .flash, .wrap > .flash').forEach(function (f) {
    var type = f.classList.contains('err') ? 'err' : f.classList.contains('warn') ? 'warn' : f.classList.contains('ok') ? 'ok' : 'info';
    toast(f.textContent.trim(), type);
    f.classList.add('kt-src');
  });

  // ---------------------------------------------------------------- buttons: loading state
  function busy(btn, on, text) {
    if (!btn) return;
    if (on) {
      if (btn.classList.contains('is-busy')) return;
      btn.classList.add('is-busy'); btn.setAttribute('aria-busy', 'true');
      clearTimeout(btn._kpT); btn._kpT = setTimeout(function () { busy(btn, false); }, 12000); // e.g. a download that doesn't leave the page
      if (text && btn.tagName === 'BUTTON') { btn.dataset.kpLabel = btn.innerHTML; btn.innerHTML = '<span class="kp-spin"></span>' + esc(text); }
      else if (btn.tagName === 'BUTTON') btn.insertAdjacentHTML('afterbegin', '<span class="kp-spin"></span>');
    } else {
      btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy');
      if (btn.dataset.kpLabel) { btn.innerHTML = btn.dataset.kpLabel; delete btn.dataset.kpLabel; }
      var s = $('.kp-spin', btn); if (s) s.remove();
    }
  }
  var lastSubmitter = null;
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button, input[type=submit]'); if (b && b.form) lastSubmitter = b; }, true);
  window.addEventListener('pageshow', function () { $$('.is-busy').forEach(function (b) { busy(b, false); }); });

  // ---------------------------------------------------------------- photo / file picker
  var IMG_RE = /^image\//, VID_RE = /^video\//;
  function enhance(input) {
    if (input.dataset.kup || input.closest('.kup') || input.hasAttribute('data-plain')) return;
    var accept = input.getAttribute('accept') || '';
    if (/\.csv/.test(accept)) return; // the CSV import keeps its compact look
    input.dataset.kup = '1';
    var multi = input.multiple, isVideo = /video/.test(accept) && !/image/.test(accept);
    var hasLimit = input.hasAttribute('data-max-files'), limit = +(input.dataset.maxFiles || 0);
    var maxMb = +(input.dataset.maxMb || (isVideo ? MAX_VID_MB : MAX_IMG_MB));
    var wrap = el('div', 'kup' + (multi ? ' multi' : ' single'));
    var kind = isVideo ? (multi ? 'videos' : 'a video') : /image/.test(accept) ? (multi ? 'photos' : 'a photo') : (multi ? 'files' : 'a file');
    var types = isVideo ? 'MP4 or WebM' : /image/.test(accept) ? 'JPG, PNG or WebP' : (accept || 'any file');
    var drop = el('div', 'kup-drop', '<span class="kup-ic">' + (isVideo ? '<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="14" height="14" rx="3"/><path d="M16.5 10l5-3v10l-5-3z"/></svg>' : '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-5-5L5 21"/></svg>') + '</span>'
      + '<span class="kup-t"><b>Choose ' + kind + '</b> <span class="kup-or">or drag ' + (multi ? 'them' : 'it') + ' here</span><small>' + types + ' · up to ' + maxMb + ' MB each' + (hasLimit ? (limit ? ' · ' + limit + ' more allowed' : ' · your plan allows no more here') : '') + '</small></span>');
    var list = el('div', 'kup-list');
    var note = el('div', 'kup-note');
    input.parentNode.insertBefore(wrap, input);
    drop.appendChild(input);
    wrap.appendChild(drop); wrap.appendChild(list); wrap.appendChild(note);
    var urls = [];
    function setFiles(files) {
      try { var dt = new DataTransfer(); files.forEach(function (f) { dt.items.add(f); }); input.files = dt.files; } catch (_) {}
      render();
    }
    function render() {
      urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = [];
      var files = Array.prototype.slice.call(input.files || []);
      list.innerHTML = ''; note.textContent = ''; note.className = 'kup-note';
      wrap.classList.toggle('has', files.length > 0);
      var bad = 0, total = 0;
      files.forEach(function (f, i) {
        total += f.size;
        var big = f.size > maxMb * 1048576, wrong = (isVideo && !VID_RE.test(f.type)) || (/image/.test(accept) && !isVideo && !IMG_RE.test(f.type) && f.type);
        var over = hasLimit && i >= limit;
        if (big || wrong || over) bad++;
        var card = el('div', 'kup-item' + (big || wrong || over ? ' bad' : ''));
        card.style.animationDelay = Math.min(i * 40, 400) + 'ms';
        var u = URL.createObjectURL(f); urls.push(u);
        var cropR = window.kpCrop ? window.kpCrop.spec(input).crop : input.dataset.crop;
        var heic = /hei[cf]/i.test(f.type) || /\.(heic|heif)$/i.test(f.name); // most browsers cannot draw iPhone HEIC photos; the server converts them
        var framed = cropR && cropR !== 'free' && IMG_RE.test(f.type) && !heic;
        var media = heic ? '<span class="kup-doc">iPhone photo<br><small style="font-weight:400">converted when saved</small></span>' : IMG_RE.test(f.type) ? '<img src="' + u + '" alt="">' : VID_RE.test(f.type) ? '<video src="' + u + '#t=0.5" muted preload="metadata"></video><span class="kup-play">▶</span>' : '<span class="kup-doc">' + esc((f.name.split('.').pop() || 'file').toUpperCase()) + '</span>';
        card.innerHTML = '<div class="kup-m"' + (framed ? ' style="aspect-ratio:' + cropR.replace(':', '/') + '"' : '') + '>' + media + (window.kpCrop && window.kpCrop.framed(f) ? '<span class="kup-ok" title="Framed">✓</span>' : '') + '</div><div class="kup-meta"><span title="' + esc(f.name) + '">' + esc(f.name) + '</span><small>' + size(f.size) + (big ? ' · too big' : wrong ? ' · wrong type' : over ? ' · over the limit' : '') + '</small></div>'
          + '<button type="button" class="kup-rm" aria-label="Remove ' + esc(f.name) + '">×</button>'
          + (input.dataset.crop && IMG_RE.test(f.type) && !heic && window.kpCrop ? '<button type="button" class="kup-adj">✂ Adjust</button>' : '');
        $('.kup-rm', card).addEventListener('click', function (e) {
          e.preventDefault(); card.classList.add('leave');
          setTimeout(function () { var cur = Array.prototype.slice.call(input.files); cur.splice(i, 1); setFiles(cur); }, 180);
        });
        var adj = $('.kup-adj', card);
        if (adj) adj.addEventListener('click', function (e) {
          e.preventDefault();
          window.kpCrop.open(f, window.kpCrop.spec(input)).then(function (r) { if (r.cancel) return; var cur = Array.prototype.slice.call(input.files); cur[i] = r.file; setFiles(cur); });
        });
        list.appendChild(card);
      });
      if (files.length) {
        note.innerHTML = '<span>' + files.length + ' ' + (files.length === 1 ? 'file' : 'files') + ' · ' + size(total) + ' — uploads when you save</span>' + (files.length > 1 || !multi ? '<button type="button" class="kup-clear">Clear</button>' : '');
        var c = $('.kup-clear', note); if (c) c.addEventListener('click', function () { setFiles([]); });
        if (bad) { note.classList.add('bad'); note.insertAdjacentHTML('beforeend', '<em>' + bad + ' marked in red ' + (bad === 1 ? 'is' : 'are') + ' too big, the wrong type or over the limit — remove ' + (bad === 1 ? 'it' : 'them') + ' before saving.</em>'); }
      }
      input.dispatchEvent(new CustomEvent('kup:change', { bubbles: true }));
    }
    function frameNew(all, idx) {
      if (!input.dataset.crop || input.dataset.cropAuto === '0' || !window.kpCrop || !idx.length) { setFiles(all); return; }
      setFiles(all);
      window.kpCrop.queue(input, all, idx).then(function (out) { setFiles(out); }).catch(function (e) { if (window.kpToast) kpToast(e.message, 'err'); });
    }
    if (input.dataset.cropFrom && input.form) { var sel = input.form.querySelector('[name="' + input.dataset.cropFrom + '"]'); if (sel) sel.addEventListener('change', render); }
    input.addEventListener('change', function () {
      if (input._kpSetting) return render();
      var all = Array.prototype.slice.call(input.files || []);
      frameNew(all, all.map(function (_, i) { return i; }));
    });
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'dragend', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function () { drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) {
      e.preventDefault();
      var add = Array.prototype.slice.call(e.dataTransfer.files || []);
      if (!add.length) return;
      var cur = multi ? Array.prototype.slice.call(input.files || []) : [];
      var all = cur.concat(multi ? add : add.slice(0, 1));
      frameNew(all, all.map(function (_, i) { return i; }).slice(cur.length));
    });
    if (input.files && input.files.length) render(); // browser restored a selection (back button)
  }
  $$('input[type=file]').forEach(enhance);
  window.kpEnhanceFile = enhance;

  // ---------------------------------------------------------------- forms: upload with progress
  function hasFiles(f) { return $$('input[type=file]', f).some(function (i) { return i.files && i.files.length; }); }
  function badFiles(f) { return $$('.kup-item.bad', f).length; }
  var modal = null;
  function showModal(f, files) {
    modal = el('div', 'kup-modal', '<div class="kup-box"><div class="kup-ring"><svg viewBox="0 0 64 64"><circle class="bg" cx="32" cy="32" r="28"/><circle class="fg" cx="32" cy="32" r="28"/><path class="ok" d="M20 33l8 8 16-17"/></svg><b class="kup-pc">0%</b></div>'
      + '<h3 class="kup-h">Uploading ' + files.n + ' ' + (files.n === 1 ? 'file' : 'files') + '…</h3><p class="kup-sub">0 of ' + size(files.bytes) + '</p>'
      + '<div class="kup-track"><i></i></div><button type="button" class="kup-cancel">Cancel</button></div>');
    body.appendChild(modal);
    requestAnimationFrame(function () { modal.classList.add('in'); });
    return modal;
  }
  function closeModal() { if (!modal) return; var m = modal; modal = null; m.classList.remove('in'); setTimeout(function () { m.remove(); }, 250); }
  function setProgress(p, loaded, total) {
    if (!modal) return;
    var c = 2 * Math.PI * 28, fg = $('.fg', modal);
    fg.style.strokeDasharray = c; fg.style.strokeDashoffset = c * (1 - p);
    $('.kup-pc', modal).textContent = Math.round(p * 100) + '%';
    $('.kup-track i', modal).style.width = (p * 100) + '%';
    $('.kup-sub', modal).textContent = size(loaded) + ' of ' + size(total);
  }
  function processing() {
    if (!modal) return;
    modal.classList.add('proc');
    $('.kup-h', modal).textContent = 'Processing…';
    $('.kup-sub', modal).textContent = 'Making your photos small and fast for the website';
    $('.kup-cancel', modal).hidden = true;
  }
  function done(cb) {
    if (!modal) return cb();
    modal.classList.remove('proc'); modal.classList.add('done');
    $('.kup-h', modal).textContent = 'Uploaded'; $('.kup-sub', modal).textContent = 'Saving…'; $('.kup-pc', modal).textContent = '';
    setTimeout(cb, 550);
  }
  function errorText(xhr) {
    var t = '';
    try { var d = new DOMParser().parseFromString(xhr.responseText || '', 'text/html'); t = ((d.querySelector('.flash.err, h1, p') || {}).textContent || d.body.textContent || '').trim(); } catch (_) {}
    if (xhr.status === 413) return 'The files are too big for one upload. Try fewer or smaller files.';
    if (xhr.status === 403) return 'Your session expired or you are not allowed to do this. Reload the page and try again.';
    return (t || 'The server said ' + xhr.status).slice(0, 220);
  }

  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (e.defaultPrevented || !f || f.tagName !== 'FORM') return;
    var sub = e.submitter || (lastSubmitter && lastSubmitter.form === f ? lastSubmitter : null) || $('button[type=submit], button:not([type]), input[type=submit]', f);
    var method = (f.getAttribute('method') || 'get').toLowerCase();
    if (method !== 'post' || f.target === '_blank' || f.hasAttribute('data-noajax')) { if (method === 'post' && f.target !== '_blank') busy(sub, true); return; }
    var enc = (sub && sub.getAttribute('formenctype')) || f.getAttribute('enctype') || '';
    var multipart = enc.indexOf('multipart') >= 0;
    if (!multipart || !hasFiles(f) || !window.FormData || !window.XMLHttpRequest) { busy(sub, true); return; }
    if (badFiles(f)) { e.preventDefault(); toast('Remove the files marked in red first — they are too big, the wrong type or over the limit.', 'warn'); var b1 = $('.kup-item.bad', f); if (b1) b1.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    e.preventDefault();
    var fd;
    try { fd = new FormData(f, sub && sub.name ? sub : undefined); } catch (_) { fd = new FormData(f); if (sub && sub.name) fd.append(sub.name, sub.value); }
    var files = { n: 0, bytes: 0 };
    $$('input[type=file]', f).forEach(function (i) { Array.prototype.forEach.call(i.files || [], function (x) { files.n++; files.bytes += x.size; }); });
    busy(sub, true, 'Uploading…');
    showModal(f, files);
    var xhr = new XMLHttpRequest();
    var action = (sub && sub.getAttribute('formaction')) || f.getAttribute('action') || location.href;
    xhr.open('POST', action);
    xhr.setRequestHeader('X-KP-Upload', '1');
    xhr.upload.addEventListener('progress', function (ev) { if (ev.lengthComputable) { setProgress(ev.loaded / ev.total, ev.loaded, ev.total); if (ev.loaded >= ev.total) processing(); } });
    xhr.upload.addEventListener('load', processing);
    $('.kup-cancel', modal).addEventListener('click', function () { xhr.abort(); });
    xhr.onload = function () {
      var to = xhr.responseURL || '';
      var redirected = xhr.getResponseHeader('X-KP-Followed') === '1' || (to && to.split('#')[0] !== new URL(action, location.href).href.split('#')[0]);
      if (xhr.status >= 400) { closeModal(); busy(sub, false); toast(errorText(xhr), 'err', { title: 'Upload failed' }); return; }
      if (redirected) { done(function () { location.href = to; }); return; }
      // the server answered with a page instead of a redirect: show it
      done(function () {
        try {
          var d = new DOMParser().parseFromString(xhr.responseText, 'text/html');
          document.title = d.title; document.body.innerHTML = d.body.innerHTML; window.scrollTo(0, 0);
          var fl = $('.flash'); if (fl) toast(fl.textContent.trim(), fl.classList.contains('err') ? 'err' : 'ok');
        } catch (_) { location.reload(); }
      });
    };
    xhr.onerror = function () { closeModal(); busy(sub, false); toast('Could not reach the server. Check your internet connection and press save again — your files are still selected.', 'err', { title: 'Upload failed' }); };
    xhr.onabort = function () { closeModal(); busy(sub, false); toast('Upload cancelled. Nothing was saved.', 'info'); };
    xhr.send(fd);
  });

  // ---------------------------------------------------------------- small niceties
  // unsaved changes: gentle highlight on the form's save button
  $$('form[method=post]').forEach(function (f) {
    if (f.closest('.kup-modal')) return;
    var save = $('button.btn:not(.gray):not(.red)[type=submit], button.btn:not(.gray):not(.red):not([type])', f);
    if (!save || f.dataset.noDirty !== undefined) return;
    var mark = function () { save.classList.add('dirty'); };
    f.addEventListener('input', mark); f.addEventListener('kup:change', mark);
  });
  // copy buttons: popup feedback
  document.addEventListener('click', function (e) { var c = e.target.closest && e.target.closest('[data-act=copy]'); if (c) toast('Copied', 'ok', { ms: 1800 }); });
  // stagger the cards in on page load
  $$('.main > .card, .main > .stats, .main > .grid2 > .card, .main > .top + *').slice(0, 12).forEach(function (c, i) { c.style.setProperty('--kd', (i * 45) + 'ms'); c.classList.add('kp-in'); });
})();
