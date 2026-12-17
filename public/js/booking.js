// Booking form on a service page: free dates/times, nights, price, advance and payment steps.
(function () {
  var f = document.getElementById('bookForm'); if (!f) return;
  var K = window.KP_BOOK || {}, T = K.t || {};
  var mode = f.dataset.mode, item = f.dataset.item, price = +f.dataset.price || 0;
  var advType = f.dataset.advType, advVal = +f.dataset.adv || 0;
  var $ = function (s) { return f.querySelector(s); }, $$ = function (s) { return f.querySelectorAll(s); };
  var avail = $('[data-avail]'), submit = $('[data-submit]');
  var money = K.money || function (n) { return '৳' + Math.round(n).toLocaleString('en-IN'); };
  var bn = function (s) { return K.bn ? String(s).replace(/\d/g, function (d) { return '০১২৩৪৫৬৭৮৯'[d]; }) : String(s); };
  function show(msg, ok) { if (!avail) return; avail.textContent = msg || ''; avail.className = 'bk-avail' + (msg ? (ok ? ' ok' : ' bad') : ''); }
  function get(url) { return fetch(url, { headers: { accept: 'application/json' }, credentials: 'same-origin' }).then(function (r) { return r.json(); }); }
  var api = K.base + '/api/availability?item=' + encodeURIComponent(item);

  // ---------- price summary ----------
  function qty() { var q = $('input[name=qty]'); return q ? Math.max(+f.dataset.minQty || 1, parseInt(q.value, 10) || 1) : 1; }
  function nights() {
    var a = $('[data-in]'), b = $('[data-out]');
    if (!a || !b || !a.value || !b.value) return 1;
    var n = Math.round((new Date(b.value) - new Date(a.value)) / 86400000);
    return n > 0 ? n : 1;
  }
  function recalc() {
    if (!$('[data-sum]')) return;
    var q = qty(), n = mode === 'stay' ? nights() : 1, total = price * q * n;
    var adv = 0; if (total > 0 && advVal > 0) adv = advType === 'fixed' ? Math.min(total, advVal) : Math.round(total * Math.min(100, advVal) / 100);
    var line = money(price) + (q > 1 ? ' × ' + bn(q) : '') + (mode === 'stay' ? ' × ' + (T.nights || '{n} night(s)').replace('{n}', bn(n)) : '');
    $('[data-sum-line]').textContent = line;
    $('[data-total]').textContent = money(total);
    var ar = $('[data-adv-row]'), dr = $('[data-due-row]');
    if (ar) { ar.hidden = !(adv > 0); $('[data-advance]').textContent = money(adv); }
    if (dr) { dr.hidden = !(adv > 0); $('[data-due]').textContent = money(total - adv); }
    payNote(adv);
  }
  function payNote(adv) {
    var el = $('[data-pay-note]'), m = $('input[name=method]:checked');
    if (!el || !m) return;
    el.textContent = (T.send || '').replace('{a}', money(adv)).replace('{m}', m.dataset.name).replace('{n}', m.dataset.no);
  }
  function payMode() {
    var p = $('input[name=pay]:checked'), box = $('[data-trx]');
    if (box) box.style.display = !p || p.value === 'advance' || p.type === 'hidden' ? '' : 'none';
  }
  $$('input[name=pay]').forEach(function (r) { r.addEventListener('change', payMode); });
  $$('input[name=method]').forEach(function (r) { r.addEventListener('change', recalc); });
  payMode();

  // quantity buttons
  $$('.bk-qty [data-q]').forEach(function (b) {
    b.addEventListener('click', function () { var i = $('input[name=qty]'); i.value = Math.max(+f.dataset.minQty || 1, (parseInt(i.value, 10) || 1) + (+b.dataset.q)); recalc(); });
  });
  var qi = $('input[name=qty]'); if (qi) qi.addEventListener('input', recalc);

  // ---------- appointment: date pills + time slots ----------
  if (mode === 'appointment') {
    var slotBox = $('[data-slots]'), tIn = $('[data-time]'), other = $('[data-other-date]');
    var loadSlots = function (date) {
      slotBox.innerHTML = '<span class="muted">' + (T.loading || '…') + '</span>'; show('');
      get(api + '&date=' + date).then(function (d) {
        slotBox.innerHTML = '';
        if (!d.slots || !d.slots.length) { show(d.msg || T.noSlots, false); return; }
        var keep = tIn.value, picked = false;
        d.slots.forEach(function (s) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'bk-slot'; b.textContent = s.label; b.dataset.t = s.t;
          if (s.off) { b.disabled = true; }
          if (!s.off && s.t === keep) { b.classList.add('on'); picked = true; }
          b.addEventListener('click', function () { slotBox.querySelectorAll('.on').forEach(function (x) { x.classList.remove('on'); }); b.classList.add('on'); tIn.value = s.t; show(''); });
          slotBox.appendChild(b);
        });
        if (!picked) tIn.value = '';
        if (!d.ok) show(d.msg || T.noSlots, false);
      }).catch(function () { slotBox.innerHTML = ''; });
    };
    $$('input[name=date]').forEach(function (r) { r.addEventListener('change', function () { if (other) other.value = ''; loadSlots(r.value); }); });
    if (other) other.addEventListener('change', function () {
      if (!other.value) return;
      $$('input[name=date]').forEach(function (r) { r.checked = false; });
      var h = $('input[type=hidden][name=date]'); if (!h) { h = document.createElement('input'); h.type = 'hidden'; h.name = 'date'; f.appendChild(h); }
      h.value = other.value; loadSlots(other.value);
    });
    var first = $('input[name=date]:checked'); if (first) loadSlots(first.value);
  }

  // ---------- package: is the date (and shift) still free? ----------
  if (mode === 'package') {
    var pd = $('[data-pkg-date]');
    var check = function () {
      if (!pd.value) return show('');
      var tm = $('input[name=time]:checked');
      get(api + '&date=' + pd.value + (tm ? '&time=' + encodeURIComponent(tm.value) : '')).then(function (d) {
        if (d.ok) show((T.left || '{n} left').replace('{n}', bn(d.left)), true); else show(d.msg || '', false);
      }).catch(function () {});
    };
    pd.addEventListener('change', check); $$('input[name=time]').forEach(function (r) { r.addEventListener('change', check); });
    if (pd.value) check();
  }

  // ---------- stay: check-in / check-out ----------
  if (mode === 'stay') {
    var di = $('[data-in]'), dout = $('[data-out]');
    var stay = function () {
      if (di.value) { var next = new Date(new Date(di.value).getTime() + 86400000).toISOString().slice(0, 10); dout.min = next; if (dout.value && dout.value <= di.value) dout.value = next; }
      recalc();
      if (!di.value || !dout.value) return show('');
      get(api + '&date=' + di.value + '&to=' + dout.value + '&qty=' + qty()).then(function (d) {
        if (d.ok) show((T.nights || '{n}').replace('{n}', bn(nights())) + ' · ' + (T.left || '{n} left').replace('{n}', bn(d.left)), true); else show(d.msg || '', false);
      }).catch(function () {});
    };
    di.addEventListener('change', stay); dout.addEventListener('change', stay); stay();
  }

  recalc();
  f.addEventListener('submit', function (e) {
    if (f.dataset.preview) { e.preventDefault(); show(K.bn ? 'এটি থিমের প্রিভিউ — আপনার নিজের ওয়েবসাইটে বুকিং সংরক্ষণ হবে।' : 'This is a theme preview — on your own website the booking is saved and you get it in your dashboard.', true); return; }
    if (mode === 'appointment' && !$('[data-time]').value) { e.preventDefault(); show(T.chooseTime || 'Choose a time', false); avail.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    var bad = Array.prototype.find.call(f.querySelectorAll('[required]'), function (x) { return !x.value; });
    if (bad) { e.preventDefault(); bad.focus(); bad.classList.add('bk-miss'); return; }
    submit.disabled = true; setTimeout(function () { submit.disabled = false; }, 8000);
    if (window.fbq && mode !== 'inquiry') fbq('track', 'InitiateCheckout', { value: price * qty(), currency: 'BDT' });
    if (window.gtag) gtag('event', mode === 'inquiry' ? 'generate_lead' : 'begin_checkout', { value: price * qty(), currency: 'BDT' });
    if (window.ttq) ttq.track(mode === 'inquiry' ? 'SubmitForm' : 'InitiateCheckout', { value: price * qty(), currency: 'BDT' });
  });
  // first touch on the booking form = "started booking" in the store's own analytics
  var started = false;
  function start() { if (started || f.dataset.preview) return; started = true; if (window.KP_EV) window.KP_EV('book_start'); if (window.fbq) fbq('trackCustom', 'BookingStarted'); }
  f.addEventListener('focusin', start); f.addEventListener('click', start);
  f.addEventListener('input', function (e) { if (e.target.classList) e.target.classList.remove('bk-miss'); });
})();
