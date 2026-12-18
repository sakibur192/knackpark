// Invoice / money receipt page: print, PDF, image, WhatsApp, Gmail, share.
(function () {
  var body = document.body, doc = document.getElementById('doc');
  var W = +body.dataset.w, H = +body.dataset.h, ROLL = body.dataset.roll === '1', FILE = body.dataset.file || 'Invoice';
  function $(s) { return document.querySelector(s); }
  function $$(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }
  function msg(t, bad) { var m = $('#tbMsg'); if (!m) return; m.textContent = t; m.style.color = bad ? '#fca5a5' : '#86efac'; clearTimeout(msg.t); msg.t = setTimeout(function () { m.textContent = ''; }, 4000); }
  var pxPerMm = 96 / 25.4;

  // the selects reload the page with the new design / paper / language
  $$('[data-auto]').forEach(function (s) { s.addEventListener('change', function () { $('#docForm').submit(); }); });
  $$('[data-open]').forEach(function (b) { b.addEventListener('click', function () { var p = $('#p-' + b.dataset.open); var open = p.hidden; $$('.panel').forEach(function (x) { x.hidden = true; }); p.hidden = !open; }); });
  $$('[data-num]').forEach(function (b) { b.addEventListener('click', function () { $('#waNum').value = b.dataset.num; }); });

  function rollPage() {
    // thermal paper: the page is as long as the receipt
    var hmm = Math.ceil(doc.getBoundingClientRect().height / pxPerMm) + 2;
    var st = document.getElementById('pgsz') || document.head.appendChild(Object.assign(document.createElement('style'), { id: 'pgsz' }));
    st.textContent = '@page{size:' + W + 'mm ' + hmm + 'mm;margin:0}';
  }
  function print() { unfit(); if (ROLL) rollPage(); window.print(); }

  function capture() {
    if (!window.html2canvas) return Promise.reject(new Error('Still loading, try again in a second'));
    var sh = doc.style.boxShadow; doc.style.boxShadow = 'none'; unfit();
    return (document.fonts ? document.fonts.ready : Promise.resolve()).then(function () {
      return html2canvas(doc, { scale: ROLL ? 3 : 2, useCORS: true, backgroundColor: '#ffffff', logging: false, windowWidth: document.documentElement.scrollWidth });
    }).then(function (c) { doc.style.boxShadow = sh; fit(); return c; }, function (e) { doc.style.boxShadow = sh; fit(); throw e; });
  }
  function makePdf() {
    return capture().then(function (canvas) {
      var J = window.jspdf && window.jspdf.jsPDF; if (!J) throw new Error('Still loading, try again in a second');
      var mmPerPx = W / canvas.width, totalH = canvas.height * mmPerPx;
      if (ROLL) {
        var p1 = new J({ unit: 'mm', format: [W, Math.max(totalH, 40)], orientation: 'portrait' });
        p1.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, W, totalH);
        return p1;
      }
      var pdf = new J({ unit: 'mm', format: [W, H], orientation: W > H ? 'landscape' : 'portrait' });
      var pageHpx = Math.floor(H / mmPerPx), y = 0, first = true;
      while (y < canvas.height - 2) {
        var h = Math.min(pageHpx, canvas.height - y);
        var part = document.createElement('canvas'); part.width = canvas.width; part.height = h;
        var g = part.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, part.width, h); g.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
        if (!first) pdf.addPage([W, H], W > H ? 'landscape' : 'portrait');
        pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, W, h * mmPerPx);
        first = false; y += pageHpx;
      }
      return pdf;
    });
  }
  function busy(b, on) { if (b) b.disabled = on; }
  function save(blob, name) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }

  var A = {
    print: function () { print(); },
    pdf: function (b) { busy(b, true); msg('Making PDF…'); makePdf().then(function (p) { p.save(FILE + '.pdf'); msg('PDF downloaded'); }).catch(function (e) { msg(e.message, true); }).then(function () { busy(b, false); }); },
    img: function (b) { busy(b, true); capture().then(function (c) { c.toBlob(function (bl) { save(bl, FILE + '.png'); msg('Image downloaded'); busy(b, false); }, 'image/png'); }).catch(function (e) { msg(e.message, true); busy(b, false); }); },
    copy: function (b) { var l = b.dataset.link; (navigator.clipboard ? navigator.clipboard.writeText(l) : Promise.reject()).then(function () { msg('Link copied'); }, function () { prompt('Copy this link', l); }); },
    wa: function () {
      var n = String($('#waNum').value || '').replace(/\D/g, '');
      if (/^01\d{9}$/.test(n)) n = '88' + n;
      if (n.length < 10) { msg('Enter a WhatsApp number', true); $('#waNum').focus(); return; }
      window.open('https://wa.me/' + n + '?text=' + encodeURIComponent($('#waMsg').value), '_blank', 'noopener');
    },
    gmail: function () {
      var to = $('#gmTo').value.trim();
      window.open('https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(to) + '&su=' + encodeURIComponent($('#gmSub').value) + '&body=' + encodeURIComponent($('#gmMsg').value), '_blank', 'noopener');
    },
    mailto: function () { location.href = 'mailto:' + encodeURIComponent($('#gmTo').value.trim()) + '?subject=' + encodeURIComponent($('#gmSub').value) + '&body=' + encodeURIComponent($('#gmMsg').value); },
    share: function (b) {
      busy(b, true); msg('Preparing file…');
      makePdf().then(function (p) {
        var file = new File([p.output('blob')], FILE + '.pdf', { type: 'application/pdf' });
        var m = $('#waMsg') ? $('#waMsg').value : '';
        return navigator.share({ files: [file], title: FILE, text: m });
      }).then(function () { msg('Shared'); }, function (e) { if (e && e.name !== 'AbortError') msg(e.message || 'Could not share', true); }).then(function () { busy(b, false); });
    }
  };
  $$('[data-act]').forEach(function (b) { b.addEventListener('click', function () { A[b.dataset.act](b); }); });

  // "Share file" (sends the PDF itself to WhatsApp, Gmail…) only where the phone supports it
  try { var probe = new File(['x'], 'x.pdf', { type: 'application/pdf' }); var sb = $('[data-act=share]'); if (sb && navigator.canShare && navigator.canShare({ files: [probe] })) sb.hidden = false; } catch (_) {}

  // on a phone (or the small settings preview) shrink the sheet on screen to fit; print and PDF stay full size
  var fit = function () { doc.style.zoom = ''; var sc = (window.innerWidth - 24) / doc.offsetWidth; if (sc < 1) doc.style.zoom = sc.toFixed(3); };
  var unfit = function () { doc.style.zoom = ''; };
  fit(); window.addEventListener('resize', fit);
  window.addEventListener('beforeprint', unfit); window.addEventListener('afterprint', fit);
  if (body.dataset.autoprint === '1') window.addEventListener('load', function () { setTimeout(print, 400); });
})();
