// Store admin: bookings for service businesses (list, calendar, detail, manual booking, reschedule, payments).
// Bookings are rows in `orders` with kind='booking', so dashboard sales, customers and reports keep working.
const mw = require('../middleware');
const bookingSvc = require('../services/booking');

// Status names used for bookings (stored with the same values as orders)
const BOOKING_STATUS = { pending: 'Requested', confirmed: 'Confirmed', delivered: 'Completed', cancelled: 'Cancelled', returned: 'No-show' };

module.exports = function mount(r, { T, log, changeStatus, U }) {
  const dateOf = bookingSvc.ymd;

  r.get('/bookings', mw.perm('orders'), async (req, res, next) => {
    try {
      const tid = T(req), q = req.query, today = U.dhakaToday();
      const view = ['upcoming', 'today', 'pending', 'past', 'all', 'requests'].includes(q.view) ? q.view : 'upcoming';
      const params = [tid]; const where = ['tenant_id=$1', "kind='booking'"];
      if (view === 'upcoming') where.push(`(booking_date >= '${today}' OR booking_date IS NULL OR '${today}' <= ANY(booking_days)) AND status IN ('pending','confirmed')`);
      if (view === 'today') where.push(`(booking_date = '${today}' OR '${today}' = ANY(booking_days))`);
      if (view === 'pending') where.push(`status='pending'`);
      if (view === 'past') where.push(`booking_date < '${today}'`);
      if (view === 'requests') where.push(`booking->>'mode'='inquiry'`);
      if (q.date && bookingSvc.validDate(q.date)) { params.push(q.date); where.push(`(booking_date=$${params.length} OR $${params.length}::date = ANY(booking_days) OR (booking_end IS NOT NULL AND booking_date <= $${params.length} AND booking_end > $${params.length}))`); }
      if (q.item) { params.push(U.int(q.item)); where.push(`((booking->>'item_id')::int=$${params.length} OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN booking ? 'lines' THEN booking->'lines' ELSE '[]'::jsonb END) l WHERE (l->>'item_id')::int=$${params.length}))`); }
      if (q.status && BOOKING_STATUS[q.status]) { params.push(q.status); where.push(`status=$${params.length}`); }
      if (q.q) { params.push('%' + String(q.q).slice(0, 60) + '%'); where.push(`(order_no ILIKE $${params.length} OR phone ILIKE $${params.length} OR name ILIKE $${params.length})`); }
      const order = view === 'past' || view === 'all' ? 'booking_date DESC NULLS LAST, id DESC' : 'booking_date NULLS LAST, booking_time NULLS FIRST, id';
      const { page, limit, offset } = U.paginate(req, 50);
      const total = (await req.tdb.one(`SELECT count(*)::int n FROM orders WHERE ${where.join(' AND ')}`, params)).n;
      if (q.export) {
        const rows = (await req.tdb.q(`SELECT order_no, booking_date, booking_time, booking_end, booking->>'item_name' item, booking->>'batch' batch, name, phone, email, address, total, advance_paid, payment_trx, status, note, created_at FROM orders WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 20000`, params)).rows;
        const keys = Object.keys(rows[0] || { order_no: 1 });
        const csv = [keys.join(',')].concat(rows.map((x) => keys.map((k) => '"' + String(x[k] == null ? '' : (x[k] instanceof Date ? (k.startsWith('booking_') ? dateOf(x[k]) : x[k].toISOString()) : x[k])).replace(/"/g, '""') + '"').join(','))).join('\n');
        return res.type('text/csv').attachment('bookings.csv').send('\ufeff' + csv);
      }
      const rows = (await req.tdb.q(`SELECT * FROM orders WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, params)).rows;
      const counts = await req.tdb.one(`SELECT count(*) FILTER (WHERE (booking_date >= $2 OR booking_date IS NULL OR $2::date <= ANY(booking_days)) AND status IN ('pending','confirmed'))::int upcoming,
          count(*) FILTER (WHERE booking_date = $2 OR $2::date = ANY(booking_days))::int today, count(*) FILTER (WHERE status='pending')::int pending, count(*) FILTER (WHERE booking->>'mode'='inquiry')::int requests
        FROM orders WHERE tenant_id=$1 AND kind='booking'`, [tid, today]);
      const items = (await req.tdb.q(`SELECT id, name FROM products WHERE tenant_id=$1 AND item_type='service' ORDER BY name`, [tid])).rows;
      // month calendar
      const m = /^\d{4}-\d{2}$/.test(String(q.m || '')) ? q.m : today.slice(0, 7);
      const first = m + '-01';
      const last = bookingSvc.addDays(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1)).toISOString().slice(0, 10), -1);
      // every day of a several-day booking shows on its own day
      const cal = (await req.tdb.q(`SELECT d, count(*)::int n, count(*) FILTER (WHERE status='pending')::int p,
          string_agg(COALESCE(t,'') || ' ' || name, ' · ' ORDER BY t) names
        FROM (SELECT booking_date d, booking_time t, name, status FROM orders WHERE tenant_id=$1 AND kind='booking' AND status NOT IN ('cancelled') AND booking_days IS NULL AND booking_date BETWEEN $2 AND $3
              UNION ALL
              SELECT x, booking_time, name, status FROM orders, unnest(booking_days) x WHERE tenant_id=$1 AND kind='booking' AND status NOT IN ('cancelled') AND booking_days IS NOT NULL AND x BETWEEN $2 AND $3) u
        GROUP BY d`, [tid, first, last])).rows;
      res.render('admin/bookings', { title: 'Bookings', rows, total, page, pages: Math.ceil(total / limit), query: q, view, counts, items, STATUS: BOOKING_STATUS, today,
        cal: Object.fromEntries(cal.map((x) => [dateOf(x.d), x])), month: m, first, last, dateOf, cfg: req.ctx.biz.cfg });
    } catch (e) { next(e); }
  });

  r.get('/bookings/new', mw.perm('orders'), async (req, res, next) => {
    try {
      const items = (await req.tdb.q(`SELECT id, name, price, sale_price, booking FROM products WHERE tenant_id=$1 AND item_type='service' AND status='active' ORDER BY name`, [T(req)])).rows;
      res.render('admin/booking-new', { title: 'New booking', items, form: { date: req.query.date || U.dhakaToday(), item: U.int(req.query.item) || (items[0] && items[0].id) }, error: null, cfg: req.ctx.biz.cfg, MODES: bookingSvc.MODES });
    } catch (e) { next(e); }
  });

  r.post('/bookings/new', mw.perm('orders'), async (req, res, next) => {
    const tid = T(req), b = req.body, cfg = req.ctx.biz.cfg;
    const items = (await req.tdb.q(`SELECT * FROM products WHERE tenant_id=$1 AND item_type='service' AND status='active' ORDER BY name`, [tid])).rows;
    const form = { item: U.int(b.item), date: String(b.date || ''), end: String(b.end || ''), time: String(b.time || '').slice(0, 80), batch: String(b.batch || '').slice(0, 120),
      qty: Math.max(1, U.int(b.qty, 1)), name: String(b.name || '').trim().slice(0, 80), phone: U.normPhone(b.phone), address: String(b.address || '').trim().slice(0, 400),
      note: String(b.note || '').trim().slice(0, 1000), price: b.price === '' || b.price == null ? null : U.num(b.price), paid: U.num(b.paid), status: b.status === 'confirmed' ? 'confirmed' : 'pending' };
    const back = (error) => res.render('admin/booking-new', { title: 'New booking', items, form, error, cfg, MODES: bookingSvc.MODES });
    try {
      const p = items.find((x) => x.id === form.item);
      if (!p) return back('Choose a service.');
      if (form.name.length < 2) return back('Enter the customer name.');
      if (!U.validPhone(form.phone)) return back('Enter a valid mobile number.');
      const mode = bookingSvc.itemMode(p, cfg);
      if (mode !== 'inquiry' && mode !== 'enroll' && !bookingSvc.validDate(form.date)) return back('Choose a date.');
      if (mode === 'stay' && (!bookingSvc.validDate(form.end) || form.end <= form.date)) return back('Choose the check-out date.');
      const nights = mode === 'stay' ? bookingSvc.daysBetween(form.date, form.end) : 1;
      const qt = bookingSvc.quote(p, cfg, { qty: form.qty, nights });
      const total = form.price != null ? form.price : qt.subtotal;
      const timeLabel = mode === 'appointment' && /^\d{2}:\d{2}$/.test(form.time) ? bookingSvc.label12(form.time, 'en') : form.time;
      const o = await req.tdb.tx(async (c) => {
        await c.query('SELECT pg_advisory_xact_lock($1)', [tid]);
        const n = (await c.query('SELECT count(*)::int n FROM orders WHERE tenant_id=$1', [tid])).rows[0].n;
        const orderNo = String(100001 + n);
        let cust = (await c.query('SELECT id FROM customers WHERE tenant_id=$1 AND phone=$2', [tid, form.phone])).rows[0];
        if (cust) await c.query('UPDATE customers SET order_count=order_count+1, total_spent=total_spent+$1, last_order_at=now() WHERE tenant_id=$2 AND id=$3', [total, tid, cust.id]);
        else cust = (await c.query(`INSERT INTO customers(tenant_id,name,phone,address,order_count,total_spent,referral_code) VALUES ($1,$2,$3,$4,1,$5,$6) RETURNING id`, [tid, form.name, form.phone, form.address, total, U.token(3).toUpperCase()])).rows[0];
        const booking = { item_id: p.id, item_name: p.name, item_name_bn: p.name_bn || null, mode, date: form.date || null, end: mode === 'stay' ? form.end : null, nights: mode === 'stay' ? nights : null,
          time: form.time || null, time_label: timeLabel || null, batch: form.batch || null, qty: qt.qty, unit: (p.booking || {}).unit || '', fields: {}, price: qt.price, advance: 0, due: total - form.paid, pay: 'later', manual: true };
        const row = (await c.query(`INSERT INTO orders(tenant_id,order_no,customer_id,name,phone,address,zone,note,subtotal,discount,delivery_charge,total,cost_total,payment_method,payment_status,advance_paid,status,source,kind,booking,booking_date,booking_end,booking_time,handled_by)
          VALUES ($1,$2,$3,$4,$5,$6,'inside',$7,$8,0,0,$8,0,'later',$9,$10,$11,'phone','booking',$12,$13,$14,$15,$16) RETURNING *`,
        [tid, orderNo, cust.id, form.name, form.phone, form.address || '-', form.note || null, total, form.paid >= total && total > 0 ? 'paid' : form.paid > 0 ? 'partial' : 'unpaid', form.paid, form.status,
          JSON.stringify(booking), bookingSvc.validDate(form.date) ? form.date : null, mode === 'stay' ? form.end : null, form.time || null, req.user.id])).rows[0];
        await c.query('INSERT INTO order_items(tenant_id,order_id,product_id,name,variant_name,price,cost,qty) VALUES ($1,$2,$3,$4,$5,$6,0,$7)', [tid, row.id, p.id, p.name, [timeLabel, form.batch].filter(Boolean).join(' · ') || null, total / Math.max(1, qt.qty), qt.qty]);
        await c.query('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [tid, row.id, form.status, 'Manual booking', req.user.name]);
        return row;
      });
      await log(req, 'booking.create', '#' + o.order_no);
      req.flash('ok', `Booking #${o.order_no} saved.`);
      res.go('/admin/bookings/' + o.id);
    } catch (e) { next(e); }
  });

  r.get('/bookings/:id(\\d+)', mw.perm('orders'), async (req, res, next) => {
    try {
      const tid = T(req);
      const o = await req.tdb.one(`SELECT * FROM orders WHERE tenant_id=$1 AND id=$2 AND kind='booking'`, [tid, req.params.id]);
      if (!o) return res.go('/admin/bookings');
      const [items, events, history, item] = await Promise.all([
        req.tdb.q('SELECT * FROM order_items WHERE tenant_id=$1 AND order_id=$2', [tid, o.id]),
        req.tdb.q('SELECT * FROM order_events WHERE tenant_id=$1 AND order_id=$2 ORDER BY id', [tid, o.id]),
        req.tdb.one(`SELECT count(*)::int total, count(*) FILTER (WHERE status='delivered')::int done, count(*) FILTER (WHERE status IN ('cancelled','returned'))::int bad FROM orders WHERE tenant_id=$1 AND phone=$2`, [tid, o.phone]),
        (o.booking || {}).item_id ? req.tdb.one('SELECT id, name, slug, booking FROM products WHERE tenant_id=$1 AND id=$2', [tid, o.booking.item_id]) : null
      ]);
      res.render('admin/booking', { title: 'Booking #' + o.order_no, o, items: items.rows, events: events.rows, history, item, STATUS: BOOKING_STATUS, dateOf, cfg: req.ctx.biz.cfg, MODES: bookingSvc.MODES });
    } catch (e) { next(e); }
  });

  r.post('/bookings/:id(\\d+)/status', mw.perm('orders'), async (req, res, next) => {
    try {
      const o = await req.tdb.one(`SELECT * FROM orders WHERE tenant_id=$1 AND id=$2 AND kind='booking'`, [T(req), req.params.id]);
      if (o && BOOKING_STATUS[req.body.status]) await changeStatus(req, o, req.body.status, String(req.body.note || '').slice(0, 300) || BOOKING_STATUS[req.body.status]);
      res.go('/admin/bookings/' + req.params.id);
    } catch (e) { next(e); }
  });

  r.post('/bookings/:id(\\d+)/payment', mw.perm('orders'), async (req, res, next) => {
    try {
      const o = await req.tdb.one(`SELECT * FROM orders WHERE tenant_id=$1 AND id=$2 AND kind='booking'`, [T(req), req.params.id]);
      if (!o) return res.go('/admin/bookings');
      const paid = Math.max(0, U.num(req.body.paid));
      const st = paid <= 0 ? 'unpaid' : paid >= Number(o.total) ? 'paid' : 'partial';
      const B = { ...(o.booking || {}), due: Math.max(0, Number(o.total) - paid) };
      await req.tdb.q(`UPDATE orders SET advance_paid=$1, payment_status=$2, payment_trx=COALESCE(NULLIF($3,''),payment_trx), booking=$4, updated_at=now() WHERE tenant_id=$5 AND id=$6`,
        [paid, st, String(req.body.trx || '').trim().slice(0, 40), JSON.stringify(B), T(req), o.id]);
      await req.tdb.q('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [T(req), o.id, o.status, `Payment received: ${U.money(paid)} (${st})`, req.user.name]);
      await log(req, 'booking.payment', `#${o.order_no} ${paid}`);
      req.flash('ok', 'Payment saved.');
      res.go('/admin/bookings/' + o.id);
    } catch (e) { next(e); }
  });

  // v2.5: move one day of a booking with several days / services
  r.post('/bookings/:id(\\d+)/line/:i(\\d+)', mw.perm('orders'), async (req, res, next) => {
    try {
      const o = await req.tdb.one(`SELECT * FROM orders WHERE tenant_id=$1 AND id=$2 AND kind='booking'`, [T(req), req.params.id]);
      if (!o || !Array.isArray((o.booking || {}).lines)) return res.go('/admin/bookings');
      const B = { ...o.booking, lines: o.booking.lines.map((l) => ({ ...l })) }, i = U.int(req.params.i, -1), l = B.lines[i];
      const date = String(req.body.date || ''), time = String(req.body.time || '').slice(0, 80);
      if (!l || !bookingSvc.validDate(date)) { req.flash('err', 'Choose a valid date.'); return res.go('/admin/bookings/' + o.id); }
      const was = [l.date, l.time_label].filter(Boolean).join(' ');
      l.date = date;
      if (req.body.time !== undefined) { l.time = time; l.time_label = l.mode === 'appointment' && /^\d{2}:\d{2}$/.test(time) ? bookingSvc.label12(time, 'en') : time; }
      B.lines.sort((a, x) => (a.date + (a.time || '')).localeCompare(x.date + (x.time || '')));
      const days = [...new Set(B.lines.map((x) => x.date))];
      B.date = B.lines[0].date; B.time = B.lines[0].time || null; B.time_label = B.lines[0].time_label || null; B.days = days.length;
      await req.tdb.q('UPDATE orders SET booking=$1, booking_date=$2, booking_time=$3, booking_days=$4, updated_at=now() WHERE tenant_id=$5 AND id=$6',
        [JSON.stringify(B), B.date, B.time, days, T(req), o.id]);
      await req.tdb.q('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [T(req), o.id, o.status, `${l.item_name}: ${was} → ${[date, l.time_label].filter(Boolean).join(' ')}`, req.user.name]);
      await log(req, 'booking.reschedule', `#${o.order_no} line ${i + 1}`);
      req.flash('ok', 'Day moved.');
      res.go('/admin/bookings/' + o.id);
    } catch (e) { next(e); }
  });

  r.post('/bookings/:id(\\d+)/reschedule', mw.perm('orders'), async (req, res, next) => {
    try {
      const o = await req.tdb.one(`SELECT * FROM orders WHERE tenant_id=$1 AND id=$2 AND kind='booking'`, [T(req), req.params.id]);
      if (!o) return res.go('/admin/bookings');
      const date = String(req.body.date || ''), end = String(req.body.end || ''), time = String(req.body.time || '').slice(0, 80), batch = String(req.body.batch || '').slice(0, 120);
      const B = { ...(o.booking || {}) };
      if (date && !bookingSvc.validDate(date)) { req.flash('err', 'Choose a valid date.'); return res.go('/admin/bookings/' + o.id); }
      B.date = date || null; B.time = time || null; B.time_label = B.mode === 'appointment' && /^\d{2}:\d{2}$/.test(time) ? bookingSvc.label12(time, 'en') : (time || null);
      if (batch) B.batch = batch;
      if (B.mode === 'stay' && bookingSvc.validDate(end) && end > date) { B.end = end; B.nights = bookingSvc.daysBetween(date, end); }
      await req.tdb.q('UPDATE orders SET booking=$1, booking_date=$2, booking_time=$3, booking_end=$4, updated_at=now() WHERE tenant_id=$5 AND id=$6',
        [JSON.stringify(B), date || null, time || null, B.mode === 'stay' ? B.end : null, T(req), o.id]);
      await req.tdb.q('INSERT INTO order_events(tenant_id,order_id,status,note,by_user) VALUES ($1,$2,$3,$4,$5)', [T(req), o.id, o.status, `Rescheduled to ${[date, B.time_label, batch].filter(Boolean).join(' ')}`, req.user.name]);
      await log(req, 'booking.reschedule', `#${o.order_no}`);
      req.flash('ok', 'Booking moved.');
      res.go('/admin/bookings/' + o.id);
    } catch (e) { next(e); }
  });

  r.post('/bookings/:id(\\d+)/note', mw.perm('orders'), async (req, res, next) => {
    try {
      await req.tdb.q('UPDATE orders SET admin_note=$1, updated_at=now() WHERE tenant_id=$2 AND id=$3 AND kind=\'booking\'', [String(req.body.admin_note || '').slice(0, 2000), T(req), req.params.id]);
      req.flash('ok', 'Note saved.');
      res.go('/admin/bookings/' + req.params.id);
    } catch (e) { next(e); }
  });
};
module.exports.BOOKING_STATUS = BOOKING_STATUS;
