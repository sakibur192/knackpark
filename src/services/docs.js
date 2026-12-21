// Invoices and money receipts for orders and bookings.
// One data model, several designs, any paper size (A4, A5, Letter, 80 mm and 58 mm thermal rolls).
const crypto = require('crypto');
const config = require('../../config');

const DESIGNS = {
  classic: 'Classic', modern: 'Modern', minimal: 'Minimal', bold: 'Bold', elegant: 'Elegant', compact: 'Compact'
};
const PAPERS = {
  a4: { name: 'A4 (standard printer)', w: 210, h: 297 },
  a5: { name: 'A5 (half page)', w: 148, h: 210 },
  letter: { name: 'Letter', w: 216, h: 279 },
  '80mm': { name: '80 mm thermal / POS printer', w: 80, roll: true },
  '58mm': { name: '58 mm mini thermal printer', w: 58, roll: true }
};
const DEFAULTS = {
  design: 'classic', paper: 'a4', color: '', lang: 'auto', prefix: '', show_logo: true, show_address: true, show_qr: true,
  show_payment: true, show_words: true, show_signature: true, show_note: true, signature_label: 'Authorised signature', signature_label_bn: 'অনুমোদিত স্বাক্ষর',
  title: '', title_bn: '', receipt_title: '', receipt_title_bn: '', note: '', note_bn: '', terms: '', terms_bn: '',
  wa_msg: 'Dear {name}, here is your {doc} #{no} from {store}.\nTotal: {total}\nPaid: {paid}\nDue: {due}\n\nView / download: {link}\n\nThank you!',
  wa_msg_bn: 'প্রিয় {name}, {store} থেকে আপনার {doc} #{no}।\nমোট: {total}\nপরিশোধ: {paid}\nবাকি: {due}\n\nদেখুন / ডাউনলোড করুন: {link}\n\nধন্যবাদ!'
};

const T = {
  en: {
    invoice: 'INVOICE', receipt: 'MONEY RECEIPT', booking_invoice: 'BOOKING INVOICE', no: 'No.', date: 'Date', order: 'Order', booking: 'Booking', bill_to: 'Bill to', from: 'From',
    item: 'Item / service', qty: 'Qty', price: 'Price', amount: 'Amount', subtotal: 'Subtotal', discount: 'Discount', delivery: 'Delivery', total: 'Total', paid: 'Paid', due: 'Due',
    status: 'Status', st_paid: 'PAID', st_partial: 'PARTLY PAID', st_unpaid: 'UNPAID', st_cancelled: 'CANCELLED', method: 'Payment method', trx: 'Transaction ID', words: 'In words',
    received_from: 'Received with thanks from', the_sum: 'the sum of', for_: 'for', balance: 'Balance due', event_date: 'Date', time: 'Time', to: 'to', note: 'Note', terms: 'Terms',
    phone: 'Phone', thanks: 'Thank you for choosing us!', scan: 'Scan to view online', cod: 'Cash on delivery', cash: 'Cash', bank: 'Bank', online_copy: 'Online copy', courier: 'Courier'
  },
  bn: {
    invoice: 'ইনভয়েস', receipt: 'মানি রিসিট', booking_invoice: 'বুকিং ইনভয়েস', no: 'নং', date: 'তারিখ', order: 'অর্ডার', booking: 'বুকিং', bill_to: 'গ্রাহক', from: 'প্রতিষ্ঠান',
    item: 'পণ্য / সার্ভিস', qty: 'পরিমাণ', price: 'দাম', amount: 'মোট', subtotal: 'সাবটোটাল', discount: 'ছাড়', delivery: 'ডেলিভারি চার্জ', total: 'সর্বমোট', paid: 'পরিশোধ', due: 'বাকি',
    status: 'অবস্থা', st_paid: 'পরিশোধিত', st_partial: 'আংশিক পরিশোধিত', st_unpaid: 'অপরিশোধিত', st_cancelled: 'বাতিল', method: 'পেমেন্ট মাধ্যম', trx: 'ট্রানজেকশন আইডি', words: 'কথায়',
    received_from: 'ধন্যবাদের সাথে গ্রহণ করা হলো', the_sum: 'এর কাছ থেকে', for_: 'বাবদ', balance: 'বাকি টাকা', event_date: 'তারিখ', time: 'সময়', to: 'থেকে', note: 'নোট', terms: 'শর্তাবলি',
    phone: 'ফোন', thanks: 'আমাদের সাথে থাকার জন্য ধন্যবাদ!', scan: 'অনলাইনে দেখতে স্ক্যান করুন', cod: 'ক্যাশ অন ডেলিভারি', cash: 'নগদ', bank: 'ব্যাংক', online_copy: 'অনলাইন কপি', courier: 'কুরিয়ার'
  }
};

const BN_DIG = '০১২৩৪৫৬৭৮৯';
const toBn = (s) => String(s).replace(/\d/g, (d) => BN_DIG[d]);

// ---- amount in words (Bangladeshi system: thousand, lakh, crore) ----
const EN1 = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const EN10 = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const BN99 = ['', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়', 'দশ', 'এগারো', 'বারো', 'তেরো', 'চৌদ্দ', 'পনেরো', 'ষোলো', 'সতেরো', 'আঠারো', 'উনিশ', 'বিশ',
  'একুশ', 'বাইশ', 'তেইশ', 'চব্বিশ', 'পঁচিশ', 'ছাব্বিশ', 'সাতাশ', 'আঠাশ', 'ঊনত্রিশ', 'ত্রিশ', 'একত্রিশ', 'বত্রিশ', 'তেত্রিশ', 'চৌত্রিশ', 'পঁয়ত্রিশ', 'ছত্রিশ', 'সাঁইত্রিশ', 'আটত্রিশ', 'ঊনচল্লিশ', 'চল্লিশ',
  'একচল্লিশ', 'বিয়াল্লিশ', 'তেতাল্লিশ', 'চুয়াল্লিশ', 'পঁয়তাল্লিশ', 'ছেচল্লিশ', 'সাতচল্লিশ', 'আটচল্লিশ', 'ঊনপঞ্চাশ', 'পঞ্চাশ', 'একান্ন', 'বায়ান্ন', 'তিপ্পান্ন', 'চুয়ান্ন', 'পঞ্চান্ন', 'ছাপ্পান্ন', 'সাতান্ন', 'আটান্ন', 'ঊনষাট', 'ষাট',
  'একষট্টি', 'বাষট্টি', 'তেষট্টি', 'চৌষট্টি', 'পঁয়ষট্টি', 'ছেষট্টি', 'সাতষট্টি', 'আটষট্টি', 'ঊনসত্তর', 'সত্তর', 'একাত্তর', 'বাহাত্তর', 'তিয়াত্তর', 'চুয়াত্তর', 'পঁচাত্তর', 'ছিয়াত্তর', 'সাতাত্তর', 'আটাত্তর', 'ঊনআশি', 'আশি',
  'একাশি', 'বিরাশি', 'তিরাশি', 'চুরাশি', 'পঁচাশি', 'ছিয়াশি', 'সাতাশি', 'অষ্টাশি', 'ঊননব্বই', 'নব্বই', 'একানব্বই', 'বিরানব্বই', 'তিরানব্বই', 'চুরানব্বই', 'পঁচানব্বই', 'ছিয়ানব্বই', 'সাতানব্বই', 'আটানব্বই', 'নিরানব্বই'];
function en99(n) { return n < 20 ? EN1[n] : EN10[Math.floor(n / 10)] + (n % 10 ? '-' + EN1[n % 10] : ''); }
function en999(n) { const h = Math.floor(n / 100), r = n % 100; return [h ? EN1[h] + ' Hundred' : '', r ? en99(r) : ''].filter(Boolean).join(' '); }
function wordsEn(n) {
  n = Math.floor(Math.abs(n)); if (!n) return 'Zero';
  const parts = [], cr = Math.floor(n / 1e7), lk = Math.floor((n % 1e7) / 1e5), th = Math.floor((n % 1e5) / 1000), rest = n % 1000;
  if (cr) parts.push((cr > 999 ? wordsEn(cr) : en999(cr)) + ' Crore');
  if (lk) parts.push(en99(lk) + ' Lakh'); if (th) parts.push(en99(th) + ' Thousand'); if (rest) parts.push(en999(rest));
  return parts.join(' ');
}
function wordsBn(n) {
  n = Math.floor(Math.abs(n)); if (!n) return 'শূন্য';
  const parts = [], cr = Math.floor(n / 1e7), lk = Math.floor((n % 1e7) / 1e5), th = Math.floor((n % 1e5) / 1000), h = Math.floor((n % 1000) / 100), r = n % 100;
  if (cr) parts.push((cr > 99 ? wordsBn(cr) : BN99[cr]) + ' কোটি');
  if (lk) parts.push(BN99[lk] + ' লক্ষ'); if (th) parts.push(BN99[th] + ' হাজার'); if (h) parts.push(BN99[h] + 'শত'); if (r) parts.push(BN99[r]);
  return parts.join(' ');
}
function amountWords(v, lang) {
  const n = Math.round(Number(v) * 100), tk = Math.floor(n / 100), ps = n % 100;
  if (lang === 'bn') return wordsBn(tk) + ' টাকা' + (ps ? ' ' + wordsBn(ps) + ' পয়সা' : '') + ' মাত্র';
  return wordsEn(tk) + ' Taka' + (ps ? ' and ' + wordsEn(ps) + ' Paisa' : '') + ' Only';
}

function settingsOf(storeSettings) { return { ...DEFAULTS, ...((storeSettings && storeSettings.inv) || {}) }; }

// signed public link, no login needed: /receipt/<id>.<sig>
const secret = () => String(config.sessionSecret || config.secret || config.platformDomain || 'kp');
function sign(tenantId, orderId) { return crypto.createHmac('sha256', secret()).update('doc:' + tenantId + ':' + orderId).digest('base64url').slice(0, 18); }
function code(tenantId, orderId) { return orderId + '.' + sign(tenantId, orderId); }
function verify(tenantId, c) {
  const m = /^(\d+)\.([A-Za-z0-9_-]{18})$/.exec(String(c || '')); if (!m) return null;
  const a = Buffer.from(sign(tenantId, m[1])), b = Buffer.from(m[2]);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? Number(m[1]) : null;
}

const ymd = (d) => { if (!d) return ''; if (typeof d === 'string') return d.slice(0, 10); const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
function fmtDate(d, lang) {
  if (!d) return '';
  const s = ymd(d); const [y, m, dd] = s.split('-').map(Number);
  const MEN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MBN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  return lang === 'bn' ? toBn(dd) + ' ' + MBN[m - 1] + ' ' + toBn(y) : String(dd).padStart(2, '0') + ' ' + MEN[m - 1] + ' ' + y;
}

function methodLabel(m, t) {
  const k = String(m || '').toLowerCase();
  if (!k) return '';
  if (k === 'cod') return t.cod; if (k === 'cash') return t.cash; if (k === 'bank') return t.bank;
  return { bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', upay: 'Upay' }[k] || k.charAt(0).toUpperCase() + k.slice(1);
}

// Build everything a design needs from an order or booking row
function build({ o, items, store, theme, tenant, type, lang, opt, link }) {
  const S = store || {};
  const L = lang === 'bn' ? 'bn' : 'en';
  const t = T[L];
  const isBooking = o.kind === 'booking';
  const total = Number(o.total) || 0;
  const paid = o.payment_status === 'paid' || o.cod_received ? total : Math.min(total, Number(o.advance_paid) || 0);
  const due = Math.max(0, Math.round((total - paid) * 100) / 100);
  const cancelled = ['cancelled', 'returned'].includes(o.status);
  const stKey = cancelled ? 'st_cancelled' : (due <= 0 ? 'st_paid' : paid > 0 ? 'st_partial' : 'st_unpaid');
  const pick = (en, bn) => (L === 'bn' ? (bn || en) : (en || bn));
  const money = (v) => { const s = '৳' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); return L === 'bn' ? toBn(s) : s; };
  const num = (v) => (L === 'bn' ? toBn(v) : String(v));
  const B = o.booking || {};
  const addr = [o.address, o.area, o.thana, o.district].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
  const docTitle = type === 'receipt' ? (pick(opt.receipt_title, opt.receipt_title_bn) || t.receipt) : (pick(opt.title, opt.title_bn) || (isBooking ? t.booking_invoice : t.invoice));
  return {
    type, lang: L, t, isBooking, money, num,
    title: docTitle,
    no: (opt.prefix || '') + o.order_no,
    orderNo: o.order_no,
    date: fmtDate(o.created_at, L),
    printed: fmtDate(new Date(), L),
    color: /^#[0-9a-f]{6}$/i.test(opt.color || '') ? opt.color : ((theme && theme.colors && theme.colors.primary) || '#111827'),
    store: {
      name: pick(S.store_name, S.store_name_bn) || (tenant && tenant.name) || '', logo: opt.show_logo !== false && theme && theme.logo ? theme.logo : null,
      address: opt.show_address !== false ? pick(S.address, S.address_bn) : '', phone: S.phone || '', email: S.email || '', web: link ? link.replace(/^(https?:\/\/[^/]+).*$/, '$1').replace(/^https?:\/\//, '') : ''
    },
    customer: { name: o.name, phone: o.phone, email: o.email || '', address: addr },
    items: (items || []).map((i) => ({ name: i.name, variant: i.variant_name || '', qty: Number(i.qty) || 1, price: Number(i.price) || 0, total: (Number(i.price) || 0) * (Number(i.qty) || 1) })),
    booking: isBooking ? { date: o.booking_date ? fmtDate(o.booking_date, L) : '', end: o.booking_end ? fmtDate(o.booking_end, L) : (Array.isArray(o.booking_days) && o.booking_days.length > 1 ? fmtDate(o.booking_days[o.booking_days.length - 1], L) + ' (' + o.booking_days.length + ')' : ''), time: B.time_label || o.booking_time || '', item: B.item_name || '' } : null,
    subtotal: Number(o.subtotal) || 0, discount: Number(o.discount) || 0, delivery: Number(o.delivery_charge) || 0, total, paid, due,
    status: t[stKey], statusKey: stKey,
    payment: { method: methodLabel(o.payment_method, t), trx: o.payment_trx || '' },
    courier: o.tracking_code ? { name: o.courier || '', code: o.tracking_code } : null,
    words: amountWords(type === 'receipt' ? paid : total, L),
    note: opt.show_note !== false ? pick(opt.note, opt.note_bn) : '',
    terms: pick(opt.terms, opt.terms_bn),
    signature: opt.show_signature !== false ? pick(opt.signature_label, opt.signature_label_bn) : '',
    opt, link
  };
}

// The text for WhatsApp / e-mail
function message(d, opt) {
  const tpl = d.lang === 'bn' ? (opt.wa_msg_bn || DEFAULTS.wa_msg_bn) : (opt.wa_msg || DEFAULTS.wa_msg);
  const docName = d.type === 'receipt' ? (d.lang === 'bn' ? 'মানি রিসিট' : 'money receipt') : (d.lang === 'bn' ? 'ইনভয়েস' : 'invoice');
  return tpl.replace(/\{name\}/g, d.customer.name || '').replace(/\{doc\}/g, docName).replace(/\{no\}/g, d.no).replace(/\{store\}/g, d.store.name)
    .replace(/\{total\}/g, d.money(d.total)).replace(/\{paid\}/g, d.money(d.paid)).replace(/\{due\}/g, d.money(d.due)).replace(/\{link\}/g, d.link || '');
}

// A made-up order for the settings preview
function sample(store) {
  return {
    o: { id: 0, kind: 'order', order_no: '10245', created_at: new Date(), name: 'Nusrat Jahan', phone: '01712345678', email: 'nusrat@example.com', address: 'House 12, Road 5, Dhanmondi', thana: 'Dhanmondi', district: 'Dhaka',
      subtotal: 4350, discount: 200, delivery_charge: 70, total: 4220, advance_paid: 1000, payment_status: 'partial', payment_method: 'bkash', payment_trx: 'BK7X2M9Q1A', status: 'confirmed', booking: {} },
    items: [{ name: 'Jamdani Saree — Royal Blue', variant_name: '', qty: 1, price: 3200 }, { name: 'Cotton Kurti', variant_name: 'M / Red', qty: 2, price: 575 }]
  };
}

function normPhoneWa(p) { const d = String(p || '').replace(/\D/g, ''); if (/^01\d{9}$/.test(d)) return '88' + d; if (/^8801\d{9}$/.test(d)) return d; return d; }

module.exports = { DESIGNS, PAPERS, DEFAULTS, settingsOf, build, message, sample, code, verify, amountWords, normPhoneWa, toBn };
