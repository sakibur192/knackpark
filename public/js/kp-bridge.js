// Runs inside the editor's preview frame: select sections, edit text in place, talk to the editor.
(function () {
  if (window.parent === window) return;
  var P = window.parent, sel = null, bar = null, tag = null;
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function send(m) { m.kp = 1; P.postMessage(m, location.origin); }
  function wrap(id) { return document.querySelector('[data-kbw="' + id + '"]'); }
  function select(id, scroll) {
    if (sel) sel.classList.remove('kp-sel');
    if (bar) bar.remove(); if (tag) tag.remove();
    sel = id ? wrap(id) : null;
    if (!sel) return;
    sel.classList.add('kp-sel');
    tag = document.createElement('div'); tag.className = 'kp-tag'; tag.textContent = sel.dataset.name || sel.dataset.type; sel.appendChild(tag);
    bar = document.createElement('div'); bar.className = 'kp-bar';
    [['up', 'arrow-up', 'Move up'], ['down', 'arrow-down', 'Move down'], ['dup', 'copy', 'Duplicate'], ['hide', sel.classList.contains('kbw-off') ? 'eye' : 'eye-off', sel.classList.contains('kbw-off') ? 'Show' : 'Hide'], ['del', 'trash-2', 'Delete']].forEach(function (a) {
      var b = document.createElement('button'); b.type = 'button'; b.title = a[2]; b.innerHTML = '<i class="ico i-' + a[1] + '"></i>';
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); send({ t: 'act', act: a[0], id: id }); }); bar.appendChild(b);
    });
    sel.appendChild(bar);
    if (scroll) { var r = sel.getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight - 80) window.scrollTo({ top: scrollY + r.top - 60, behavior: 'smooth' }); }
  }
  // stop the page from navigating or submitting while editing
  document.addEventListener('click', function (e) {
    if (e.target.closest('.kp-bar')) return;
    var kf = e.target.closest('[data-kf]'), w = e.target.closest('[data-kbw]');
    var a = e.target.closest('a,button,summary,input,select,textarea,label');
    if (a && !a.closest('.kp-bar') && !(kf && kf.isContentEditable)) {
      // allow tabs/filters/details to work for previewing; block links and forms
      if (a.tagName === 'A' || (a.tagName === 'BUTTON' && (a.type === 'submit' || a.closest('form')))) e.preventDefault();
    }
    if (!w && e.target.closest('[data-kp-menu]')) { e.preventDefault(); send({ t: 'menu' }); return; }
    if (!w) return;
    if (!w.classList.contains('kp-sel')) { select(w.dataset.kbw); send({ t: 'select', id: w.dataset.kbw }); }
    if (kf && w.contains(kf) && w.classList.contains('kp-sel')) startEdit(kf, w.dataset.kbw);
  }, true);
  document.addEventListener('submit', function (e) { e.preventDefault(); }, true);
  function startEdit(el, id) {
    if (el.isContentEditable) return;
    el.setAttribute('contenteditable', 'true'); el.setAttribute('spellcheck', 'false'); el.focus();
    var orig = el.innerText;
    function done() {
      el.removeAttribute('contenteditable'); el.removeEventListener('blur', done); el.removeEventListener('keydown', key);
      var v = el.innerText.replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (v !== orig.trim()) send({ t: 'text', id: id, path: el.dataset.kf, value: v });
    }
    function key(e) {
      if (e.key === 'Escape') { el.innerText = orig; el.blur(); }
      if (e.key === 'Enter' && !e.shiftKey && el.tagName !== 'DIV' && el.tagName !== 'BLOCKQUOTE' && el.tagName !== 'P') { e.preventDefault(); el.blur(); }
    }
    el.addEventListener('blur', done); el.addEventListener('keydown', key);
    // paste as plain text
    el.addEventListener('paste', function (e) { e.preventDefault(); var t = (e.clipboardData || window.clipboardData).getData('text'); document.execCommand('insertText', false, t); }, { once: true });
  }
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data || !e.data.kp) return;
    var m = e.data;
    if (m.t === 'select') select(m.id, true);
    if (m.t === 'scrollTo') window.scrollTo(0, m.y || 0);
    if (m.t === 'text') { var w = wrap(m.id); if (w) $$('[data-kf="' + m.path + '"]', w).forEach(function (el) { if (!el.isContentEditable) el.textContent = m.value; }); }
    if (m.t === 'names') $$('[data-kbw]').forEach(function (w) { w.dataset.name = m.names[w.dataset.kbw] || w.dataset.type; });
  });
  var st; window.addEventListener('scroll', function () { clearTimeout(st); st = setTimeout(function () { send({ t: 'scroll', y: scrollY }); }, 150); });
  send({ t: 'ready', path: location.pathname });
})();
