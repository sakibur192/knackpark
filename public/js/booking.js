// Booking form on a service page: free dates/times, nights, price, advance and payment steps.
(function () {
  var f = document.getElementById('bookForm'); if (!f) return;
  var K = window.KP_BOOK || {}, T = K.t || {};
  var mode = f.dataset.mode, item = f.dataset.item, price = +f.dataset.price || 0;
  var advType = f.dataset.advType, advVal = +f.dataset.adv || 0;
  var $ = function (s) { return f.querySelector(s); }, $$ = function (s) { return f.querySelectorAll(s); };
  var avail = $('[data-avail]'), submit = $('[data-submit]');
  var daysTxt = function (n) { return n === 1 && !K.bn ? '1 day' : (T.days || '{n}').replace('{n}', bn(n)); };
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
  var picked = []; // v2.5 several days (package)
  var others = (function () { var x = $('[data-others]'); return x ? +x.dataset.others || 0 : 0; })();
  function recalc() {
    if (!$('[data-sum]')) return;
    var q = qty(), n = mode === 'stay' ? nights() : (f.dataset.multi ? Math.max(1, picked.length) : 1), total = price * q * n;
    var dd = +f.dataset.discDays || 0, dp = +f.dataset.discPct || 0, disc = 0;
    if (f.dataset.multi && dd > 1 && dp > 0 && picked.length >= dd) disc = Math.round(total * Math.min(90, dp) / 100);
    var dr0 = $('[data-disc-row]');
    if (dr0) { dr0.hidden = !disc; if (disc) { $('[data-disc]').textContent = '−' + money(disc); $('[data-disc-label]').textContent = (T.disc || '{n}+').replace('{n}', bn(dd)) + ' (' + bn(dp) + '%)'; } }
    total = total - disc + others;
    var adv = 0; if (total > 0 && advVal > 0) adv = advType === 'fixed' ? Math.min(total, advVal) : Math.round(total * Math.min(100, advVal) / 100);
    var line = money(price) + (q > 1 ? ' × ' + bn(q) : '') + (mode === 'stay' ? ' × ' + (T.nights || '{n} night(s)').replace('{n}', bn(n)) : '') + (f.dataset.multi && n > 1 ? ' × ' + daysTxt(n) : '') + (others ? ' + …' : '');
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
  if (mode === 'package' && $('[data-pkg-date]')) {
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

  // ---------- package, several days: month calendar (v2.5) ----------
  var cal = $('[data-cal]');
  if (cal) {
    var dIn = $('[data-dates]'), first = $('[data-first]'), chips = $('[data-picked]');
    var minD = +cal.dataset.min || 1, maxD = +cal.dataset.max || 7, today = cal.dataset.today, maxDays = +cal.dataset.maxdays || 180;
    var WK = K.bn ? ['র', 'সো', 'ম', 'বু', 'বৃ', 'শু', 'শ'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
    var MO = K.bn ? ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'] : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var MS = K.bn ? ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রি', 'মে', 'জুন', 'জুলা', 'আগ', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'] : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    picked = (dIn.value || '').split(',').filter(Boolean);
    var lastDay = new Date(new Date(today + 'T00:00:00Z').getTime() + maxDays * 86400000).toISOString().slice(0, 10);
    var cur = (picked[0] || today).slice(0, 7), cache = {};
    var ym = function (y, m) { return y + '-' + ('0' + m).slice(-2); };
    var shift = function (m, k) { var y = +m.slice(0, 4), mm = +m.slice(5, 7) + k; while (mm < 1) { mm += 12; y--; } while (mm > 12) { mm -= 12; y++; } return ym(y, mm); };
    var nice = function (d) { return bn(+d.slice(8, 10)) + ' ' + MS[+d.slice(5, 7) - 1]; };
    var sync = function () {
      picked.sort(); dIn.value = picked.join(','); first.value = picked[0] || '';
      chips.innerHTML = '';
      picked.forEach(function (d) {
        var c = document.createElement('button'); c.type = 'button'; c.className = 'bk-pk'; c.innerHTML = '<span></span><i class="ico i-x"></i>'; c.firstChild.textContent = nice(d);
        c.setAttribute('aria-label', (T.remove || 'Remove') + ' ' + nice(d));
        c.addEventListener('click', function () { picked = picked.filter(function (x) { return x !== d; }); sync(); draw(); });
        chips.appendChild(c);
      });
      if (picked.length) show(daysTxt(picked.length), true); else show('');
      recalc();
    };
    var draw = function () {
      var y = +cur.slice(0, 4), m = +cur.slice(5, 7), firstW = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), nd = new Date(Date.UTC(y, m, 0)).getUTCDate();
      var data = cache[cur + '|' + tm()] || null;
      var h = '<div class="bc-head"><button type="button" class="bc-nav" data-k="-1" aria-label="‹"' + (cur <= today.slice(0, 7) ? ' disabled' : '') + '>‹</button><b>' + MO[m - 1] + ' ' + bn(y) + '</b><button type="button" class="bc-nav" data-k="1" aria-label="›"' + (cur >= lastDay.slice(0, 7) ? ' disabled' : '') + '>›</button></div><div class="bc-grid">';
      WK.forEach(function (w) { h += '<span class="bc-w">' + w + '</span>'; });
      for (var i = 0; i < firstW; i++) h += '<span></span>';
      for (var d = 1; d <= nd; d++) {
        var ds = ym(y, m) + '-' + ('0' + d).slice(-2), left = data ? data[ds] : null;
        var off = ds < today || ds > lastDay || (data && (left == null || left <= 0)), on = picked.indexOf(ds) >= 0;
        var sub = !data ? '' : ds < today || ds > lastDay ? '' : left < 0 ? (T.closed || '–') : left === 0 ? (T.full || 'Full') : '';
        h += '<button type="button" class="bc-d' + (on ? ' on' : '') + (off && !on ? ' off' : '') + (ds === today ? ' today' : '') + '" data-d="' + ds + '"' + (off && !on ? ' disabled' : '') + ' aria-pressed="' + on + '"><b>' + bn(d) + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</button>';
      }
      cal.innerHTML = h + '</div>';
      if (!data) load();
    };
    var tm = function () { var x = $('input[name=time]:checked'); return x ? x.value : ''; };
    var load = function () {
      var key = cur + '|' + tm(), want = cur;
      get(api.replace('/api/availability?', '/api/availability/month?') + '&m=' + want + '&time=' + encodeURIComponent(tm())).then(function (d) {
        if (!d.ok) return; cache[key] = d.days;
        // a chosen day that is no longer free is dropped
        picked = picked.filter(function (x) { return x.slice(0, 7) !== want || (d.days[x] > 0); });
        if (cur === want) { draw(); sync(); }
      }).catch(function () {});
    };
    cal.addEventListener('click', function (e) {
      var nav = e.target.closest('.bc-nav'); if (nav) { cur = shift(cur, +nav.dataset.k); draw(); return; }
      var b = e.target.closest('.bc-d'); if (!b || b.disabled) return;
      var ds = b.dataset.d, i = picked.indexOf(ds);
      if (i >= 0) picked.splice(i, 1);
      else { if (picked.length >= maxD) { show((T.dmax || '{n}').replace('{n}', bn(maxD)), false); return; } picked.push(ds); }
      draw(); sync();
    });
    $$('input[name=time]').forEach(function (r) { r.addEventListener('change', function () { draw(); }); });
    draw(); sync();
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
    var by = e.submitter;
    if (by && by.formAction && /booking-list\/remove/.test(by.formAction)) return; // removing a service from the list
    if (cal && picked.length < Math.max(1, +cal.dataset.min || 1)) { e.preventDefault(); show(picked.length ? (T.dmin || '{n}').replace('{n}', bn(+cal.dataset.min)) : (T.chooseDays || 'Choose your days'), false); cal.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (by && by.dataset.add !== undefined) {
      if (f.dataset.preview) { e.preventDefault(); show(K.bn ? 'এটি থিমের প্রিভিউ।' : 'This is a theme preview.', true); return; }
      if (mode === 'appointment' && !$('[data-time]').value) { e.preventDefault(); show(T.chooseTime || 'Choose a time', false); return; }
      by.disabled = true; setTimeout(function () { by.disabled = false; }, 8000);
      var h = document.createElement('input'); h.type = 'hidden'; h.name = 'add'; h.value = '1'; f.appendChild(h); // disabled buttons are not sent
      return;
    }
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
