// Online bookings for service businesses (v2.0).
// A store is a 'shop' (products + cart + courier), a 'service' business (bookings) or 'both'.
// Five booking styles cover almost every service business:
//   package     — pick a date (and optionally a shift/time): photographers, decorators, caterers, halls, movers, tours
//   appointment — pick a date and a free time slot: doctors, salons, clinics, repair, consultants
//   stay        — pick check-in and check-out dates: resorts, guest houses, rent-a-car
//   enroll      — pick a batch / class time: coaching, courses, yoga, driving school
//   inquiry     — ask for a quote or a visit, no payment: agencies, interior, real estate
const { dhakaToday } = require('../util');

const MODES = {
  package: { label: 'Package booking (choose a date)', label_bn: 'প্যাকেজ বুকিং (তারিখ বাছাই)', cta: 'Book now', cta_bn: 'বুক করুন', icon: 'i-calendar-check' },
  appointment: { label: 'Appointments (date + time slot)', label_bn: 'অ্যাপয়েন্টমেন্ট (তারিখ + সময়)', cta: 'Book an appointment', cta_bn: 'অ্যাপয়েন্টমেন্ট নিন', icon: 'i-calendar-clock' },
  stay: { label: 'Stays & rentals (check-in / check-out)', label_bn: 'থাকা ও ভাড়া (চেক-ইন / চেক-আউট)', cta: 'Check availability', cta_bn: 'বুকিং দিন', icon: 'i-bed-double' },
  enroll: { label: 'Courses & classes (choose a batch)', label_bn: 'কোর্স ও ক্লাস (ব্যাচ বাছাই)', cta: 'Enroll now', cta_bn: 'ভর্তি হোন', icon: 'i-graduation-cap' },
  inquiry: { label: 'Quote requests (no online payment)', label_bn: 'কোটেশন অনুরোধ (অনলাইন পেমেন্ট নেই)', cta: 'Get a quote', cta_bn: 'কোটেশন নিন', icon: 'i-message-square' }
};

// Price units shown after the price ("৳1,200 / per session")
const UNITS = {
  '': ['', ''], event: ['per event', 'প্রতি ইভেন্ট'], person: ['per person', 'জনপ্রতি'], month: ['per month', 'প্রতি মাস'], night: ['per night', 'প্রতি রাত'],
  day: ['per day', 'প্রতি দিন'], session: ['per session', 'প্রতি সেশন'], visit: ['per visit', 'প্রতি ভিজিট'], test: ['per test', 'প্রতি টেস্ট'],
  course: ['full course', 'পুরো কোর্স'], package: ['package', 'প্যাকেজ'], from: ['starting from', 'শুরু'], sqft: ['per sq ft', 'প্রতি বর্গফুট'],
  kg: ['per kg', 'প্রতি কেজি'], piece: ['per piece', 'প্রতি পিস'], trip: ['per trip', 'প্রতি ট্রিপ'], shift: ['per shift', 'প্রতি শিফট'],
  service: ['per service', 'প্রতি সার্ভিস'], unit: ['per unit', 'প্রতি ইউনিট'], table: ['per table', 'প্রতি টেবিল'], dose: ['per dose', 'প্রতি ডোজ'], hour: ['per hour', 'প্রতি ঘণ্টা']
};

const DEFAULTS = {
  mode: 'package',
  open: '10:00', close: '20:00', slot_minutes: 30, days: [0, 1, 2, 3, 4, 5, 6], per_slot: 1, per_day: 3,
  min_notice_hours: 2, max_days: 180, closed_dates: [],
  time_options: [], time_options_bn: [], time_required: false,
  checkin: '', checkout: '',
  advance_type: 'percent', advance_value: 0, // 0 = no advance needed
  pay_later: true, // customer may pay at the venue / after the service
  ask_address: false, at_home: false, ask_email: false,
  qty_label: '', qty_label_bn: '', date_label: '', date_label_bn: '',
  fields: [], // [{label, label_bn, type: text|textarea|number|select|date, options, required}]
  note_label: '', note_label_bn: '',
  confirm_msg: '', confirm_msg_bn: '', terms: '', terms_bn: '',
  show_prices: true, auto_confirm: false, sms_on_booking: false
};

// Business profile of a store: what it sells and which tools it needs
function biz(settings = {}, theme = {}) {
  const type = ['shop', 'service', 'both'].includes(settings.biz_type) ? settings.biz_type : (theme.kind === 'service' ? 'service' : 'shop');
  const cfg = config(settings, theme);
  const courier = settings.courier_enabled != null ? !!settings.courier_enabled : type !== 'service';
  return { type, shop: type !== 'service', service: type !== 'shop', courier, cart: type !== 'service', mode: cfg.mode, cfg, M: MODES[cfg.mode] || MODES.package };
}

function config(settings = {}, theme = {}) {
  const own = settings.booking || {};
  const c = { ...DEFAULTS, ...(theme.booking || {}), ...own };
  c.mode = MODES[own.mode] ? own.mode : (MODES[theme.mode] ? theme.mode : (MODES[c.mode] ? c.mode : 'package'));
  c.days = Array.isArray(c.days) && c.days.length ? c.days.map(Number) : DEFAULTS.days;
  c.slot_minutes = Math.min(480, Math.max(10, Number(c.slot_minutes) || 30));
  c.per_slot = Math.max(1, Number(c.per_slot) || 1);
  c.per_day = Math.max(1, Number(c.per_day) || 1);
  return c;
}

const itemMode = (item, cfg) => (item && item.booking && MODES[item.booking.mode] ? item.booking.mode : cfg.mode);
const unitLabel = (item, lang) => {
  const b = (item && item.booking) || {};
  if (lang === 'bn' && b.unit_bn) return b.unit_bn;
  if (b.unit_label) return b.unit_label;
  const u = UNITS[b.unit] || UNITS[''];
  return lang === 'bn' ? u[1] : u[0];
};

const toMin = (hhmm) => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const fromMin = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
function label12(hhmm, lang) {
  const n = toMin(hhmm); let h = Math.floor(n / 60); const m = n % 60;
  const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  const s = `${h}:${String(m).padStart(2, '0')} ${ap}`;
  if (lang !== 'bn') return s;
  const part = n < 12 * 60 ? 'সকাল' : n < 15 * 60 ? 'দুপুর' : n < 18 * 60 ? 'বিকাল' : n < 20 * 60 ? 'সন্ধ্যা' : 'রাত';
  return `${part} ${require('../i18n').toBn(`${h}:${String(m).padStart(2, '0')}`)}`;
}
const weekday = (dateStr) => new Date(dateStr + 'T00:00:00Z').getUTCDay();
const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(new Date(s + 'T00:00:00Z').getTime());
// DATE columns come back from pg as local-midnight Date objects: read them by local parts, never via toISOString
const ymd = (d) => { if (!d) return ''; if (d instanceof Date) return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); return String(d).slice(0, 10); };
const addDays = (s, n) => new Date(new Date(s + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
const nowDhakaMin = () => { const d = new Date(Date.now() + 6 * 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

// Is the business taking bookings on this date at all?
function dateOpen(cfg, dateStr) {
  if (!validDate(dateStr)) return { ok: false, why: 'bad' };
  const today = dhakaToday();
  if (dateStr < today) return { ok: false, why: 'past' };
  if (daysBetween(today, dateStr) > (Number(cfg.max_days) || 180)) return { ok: false, why: 'far' };
  if ((cfg.closed_dates || []).includes(dateStr)) return { ok: false, why: 'closed' };
  if (!cfg.days.includes(weekday(dateStr))) return { ok: false, why: 'closed' };
  return { ok: true };
}

const LIVE = "status NOT IN ('cancelled','returned')";

// Free time slots on a date (appointment mode)
async function slots(tdb, tid, cfg, dateStr, lang) {
  const d = dateOpen(cfg, dateStr);
  if (!d.ok) return { open: false, why: d.why, slots: [] };
  const taken = new Map((await tdb.q(`SELECT booking_time t, count(*)::int n FROM orders WHERE tenant_id=$1 AND kind='booking' AND booking_date=$2 AND ${LIVE} GROUP BY booking_time`, [tid, dateStr])).rows.map((r) => [r.t, r.n]));
  const out = [];
  const step = cfg.slot_minutes, open = toMin(cfg.open), close = toMin(cfg.close);
  const earliest = dateStr === dhakaToday() ? nowDhakaMin() + (Number(cfg.min_notice_hours) || 0) * 60 : -1;
  for (let m = open; m + step <= close || (m === open && m < close); m += step) {
    const t = fromMin(m);
    const left = cfg.per_slot - (taken.get(t) || 0);
    out.push({ t, label: label12(t, lang), left: Math.max(0, left), off: left <= 0 || m < earliest });
    if (out.length > 200) break;
  }
  return { open: true, slots: out };
}

// Bookings left on a date (package mode): per item if the item has its own capacity, else for the whole business
async function dayLeft(tdb, tid, cfg, item, dateStr, timeOpt) {
  const d = dateOpen(cfg, dateStr);
  if (!d.ok) return { open: false, why: d.why, left: 0 };
  const cap = item && item.booking && Number(item.booking.capacity) > 0 ? Number(item.booking.capacity) : cfg.per_day;
  const params = [tid, dateStr];
  let where = `tenant_id=$1 AND kind='booking' AND booking_date=$2 AND ${LIVE}`;
  if (item && item.booking && Number(item.booking.capacity) > 0) { params.push(item.id); where += ` AND (booking->>'item_id')::int = $${params.length}`; }
  if (timeOpt && (cfg.time_options || []).length && item && item.booking && Number(item.booking.capacity) > 0) { params.push(timeOpt); where += ` AND booking_time = $${params.length}`; }
  const n = (await tdb.one(`SELECT count(*)::int n FROM orders WHERE ${where}`, params)).n;
  return { open: true, left: Math.max(0, cap - n), cap };
}

// Units of an item free for a date range (stay mode). Check-out day is free again.
async function rangeLeft(tdb, tid, item, from, to) {
  const cap = item && item.booking && Number(item.booking.capacity) > 0 ? Number(item.booking.capacity) : 1;
  const n = (await tdb.one(`SELECT count(*)::int n FROM orders WHERE tenant_id=$1 AND kind='booking' AND ${LIVE} AND (booking->>'item_id')::int=$2
      AND booking_date < $4::date AND COALESCE(booking_end, booking_date + 1) > $3::date`, [tid, item.id, from, to])).n;
  return { left: Math.max(0, cap - n), cap };
}

const unitPrice = (p) => (p.sale_price != null && Number(p.sale_price) > 0 && Number(p.sale_price) < Number(p.price) ? Number(p.sale_price) : Number(p.price));

// Price of a booking: price x quantity (per person / per unit) x nights (stays)
function quote(item, cfg, { qty = 1, nights = 1 } = {}) {
  const b = item.booking || {};
  const mode = itemMode(item, cfg);
  const price = b.por ? 0 : unitPrice(item);
  const q = b.qty ? Math.max(Number(b.min_qty) || 1, Math.min(10000, Number(qty) || 1)) : 1;
  const n = mode === 'stay' ? Math.max(1, Math.min(60, Number(nights) || 1)) : 1;
  const subtotal = mode === 'inquiry' ? 0 : price * q * n;
  let advance = 0;
  const v = Number(cfg.advance_value) || 0;
  if (subtotal > 0 && v > 0) advance = cfg.advance_type === 'fixed' ? Math.min(subtotal, v) : Math.round(subtotal * Math.min(100, v) / 100);
  return { mode, price, qty: q, nights: n, subtotal, advance, due: subtotal - advance };
}

module.exports = { ymd, MODES, UNITS, DEFAULTS, biz, config, itemMode, unitLabel, label12, slots, dayLeft, rangeLeft, quote, dateOpen, validDate, addDays, daysBetween, weekday, unitPrice, toMin, fromMin };
