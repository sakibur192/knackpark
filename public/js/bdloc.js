/* District -> thana -> area dropdowns from the built-in Bangladesh list (no API needed). Also used on checkout. */
(function () {
  var boxes = document.querySelectorAll('[data-bdloc]'); if (!boxes.length) return;
  var src = (document.currentScript && document.currentScript.src) || '/public/js/bdloc.js';
  fetch(src.replace(/bdloc\.js.*$/, 'bd_locations.json'), { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (D) {
    boxes.forEach(function (box) {
      var d = box.querySelector('[data-lv=district]'), t = box.querySelector('[data-lv=thana]'), a = box.querySelector('[data-lv=area]');
      var bn = box.dataset.lang === 'bn';
      var opt = function (sel, list, cur) { var first = sel.options[0] ? sel.options[0].outerHTML : '<option value="">—</option>'; sel.innerHTML = first + list.map(function (x) { var v = x[0], l = bn && x[1] ? x[1] + ' (' + x[0] + ')' : x[0]; return '<option value="' + v.replace(/"/g, '&quot;') + '"' + (v === cur ? ' selected' : '') + '>' + l + '</option>'; }).join(''); };
      var curD = d.dataset.cur || '', curT = t ? t.dataset.cur || '' : '', curA = a ? a.dataset.cur || '' : '';
      opt(d, D.districts, curD);
      var fillT = function () { if (!t) return; opt(t, D.thanas[d.value] || [], curT); curT = ''; fillA(); };
      var fillA = function () { if (!a) return; opt(a, (D.areas[d.value + '|' + t.value] || []).map(function (x) { return [x, '']; }), curA); curA = ''; };
      d.addEventListener('change', function () { fillT(); box.dispatchEvent(new CustomEvent('bdloc', { bubbles: true, detail: { district: d.value } })); });
      if (t) t.addEventListener('change', fillA);
      fillT();
    });
  }).catch(function () {});
})();
