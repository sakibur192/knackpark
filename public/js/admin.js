/* KnackPark admin/super shared behaviour (no inline handlers, CSP-safe) */
(function () {
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  document.addEventListener('submit', function (e) { var f = e.target; if (f.dataset && f.dataset.confirm && !confirm(f.dataset.confirm)) e.preventDefault(); }, true);
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button[data-confirm]'); if (b && !confirm(b.dataset.confirm)) e.preventDefault(); }, true);
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-act]') : null; if (!t) return;
    var a = t.dataset.act;
    if (a === 'side') document.getElementById('side').classList.toggle('open');
    else if (a === 'print') window.print();
    else if (a === 'remove-parent') t.parentNode.remove();
    else if (a === 'remove-row') { var rw = t.closest('[data-row]'); if (rw) rw.remove(); }
    else if (a === 'addrow') { var tpl = document.getElementById(t.dataset.tpl); if (tpl) document.getElementById(t.dataset.target).appendChild(tpl.content.cloneNode(true)); }
    else if (a === 'select') t.select();
    else if (a === 'clone') { var l = document.getElementById(t.dataset.target); var c = l.firstElementChild.cloneNode(true); $$('input', c).forEach(function (i) { if (i.type !== 'hidden') i.value = i.defaultValue || ''; }); l.appendChild(c); }
    else if (a === 'up' || a === 'down') { var li = t.closest('li'), ol = li.parentNode; if (a === 'up' && li.previousElementSibling) ol.insertBefore(li, li.previousElementSibling); if (a === 'down' && li.nextElementSibling) ol.insertBefore(li.nextElementSibling, li); document.getElementById(ol.dataset.sortInto).value = $$('li', ol).map(function (x) { return x.dataset.k; }).join(','); }
    else if (a === 'copy') { navigator.clipboard && navigator.clipboard.writeText(t.dataset.copy); t.classList.add('done'); setTimeout(function () { t.classList.remove('done'); }, 1200); }
  });
  $$('[data-checkall]').forEach(function (c) { c.addEventListener('change', function () { $$('input[name=ids]').forEach(function (x) { x.checked = c.checked; }); }); });
  $$('[data-autosubmit]').forEach(function (el) { el.addEventListener('change', function () { el.form.submit(); }); });
  document.addEventListener('error', function (e) { var i = e.target; if (i.tagName === 'IMG' && i.dataset.fallback && i.src.indexOf(i.dataset.fallback) < 0) i.src = i.dataset.fallback; }, true);
  if (document.body.dataset.autoprint) window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 300); });
  // banner position -> category select
  $$('select[name=position]').forEach(function (s) { var f = function () { $$('[data-poscat]', s.form).forEach(function (x) { x.style.display = (s.value === 'category' || s.value === 'product') ? '' : 'none'; }); }; s.addEventListener('change', f); f(); });
})();
