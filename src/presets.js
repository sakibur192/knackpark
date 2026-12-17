// Ready-made home pages: the blocks every theme starts with, written for its kind of business.
const { THEME_MAP } = require('./themes');
const DATA = require('./presets_data.json');
const { slugify } = require('./util');

const STEPS = {
  package: [['list-checks', 'Choose a package', 'প্যাকেজ বাছাই করুন', 'Compare what each package includes.', 'প্রতিটি প্যাকেজে কী আছে মিলিয়ে দেখুন।'], ['calendar-days', 'Pick your date', 'তারিখ বাছাই করুন', 'See which dates are still free.', 'কোন তারিখ খালি আছে দেখুন।'], ['wallet', 'Pay a small advance', 'অল্প অগ্রিম দিন', 'bKash or Nagad — or pay later.', 'বিকাশ বা নগদে — অথবা পরে।'], ['badge-check', 'We confirm', 'আমরা নিশ্চিত করি', 'Our team calls you to confirm.', 'আমাদের টিম ফোন করে নিশ্চিত করে।']],
  appointment: [['list-checks', 'Choose a service', 'সেবা বাছাই করুন', 'Pick what you need.', 'যা দরকার বেছে নিন।'], ['calendar-clock', 'Pick a time', 'সময় বাছাই করুন', 'Only free slots are shown.', 'শুধু খালি সময় দেখানো হয়।'], ['message-circle', 'Get an SMS', 'এসএমএস পান', 'Your booking details by SMS.', 'এসএমএসে বুকিংয়ের তথ্য।'], ['smile', 'Come in, no waiting', 'অপেক্ষা ছাড়াই আসুন', 'We are ready at your time.', 'আপনার সময়ে আমরা প্রস্তুত।']],
  stay: [['calendar-days', 'Pick your dates', 'তারিখ বাছাই করুন', 'Check-in and check-out.', 'চেক-ইন ও চেক-আউট।'], ['bed-double', 'Choose a room', 'রুম বাছাই করুন', 'See what is available.', 'কী খালি আছে দেখুন।'], ['wallet', 'Pay the advance', 'অগ্রিম দিন', 'Secure your booking.', 'বুকিং নিশ্চিত করুন।'], ['key', 'Check in & relax', 'চেক-ইন করে আরাম করুন', 'We welcome you on arrival.', 'পৌঁছালেই স্বাগত জানাই।']],
  enroll: [['book-open', 'Choose a course', 'কোর্স বাছাই করুন', 'See the syllabus and fees.', 'সিলেবাস ও ফি দেখুন।'], ['users', 'Pick a batch', 'ব্যাচ বাছাই করুন', 'Days and time that suit you.', 'আপনার সুবিধামতো দিন ও সময়।'], ['wallet', 'Pay the fee', 'ফি দিন', 'bKash, Nagad or cash.', 'বিকাশ, নগদ বা নগদ টাকা।'], ['graduation-cap', 'Start learning', 'শেখা শুরু করুন', 'Join your first class.', 'প্রথম ক্লাসে যোগ দিন।']],
  inquiry: [['message-circle', 'Tell us what you need', 'প্রয়োজন জানান', 'A short form, takes a minute.', 'ছোট ফর্ম, এক মিনিট লাগে।'], ['file-check', 'Get a quote', 'কোটেশন পান', 'Within 24 hours.', '২৪ ঘণ্টার মধ্যে।'], ['handshake', 'Approve the plan', 'পরিকল্পনা অনুমোদন', 'We agree on scope and price.', 'কাজ ও দাম ঠিক করি।'], ['rocket', 'We deliver', 'আমরা কাজ করি', 'On time, as promised.', 'সময়মতো, কথামতো।']]
};
const TRUST = {
  service: [['calendar-check', 'Easy online booking', 'সহজ অনলাইন বুকিং', 'Book in under a minute', 'এক মিনিটেই বুকিং'], ['badge-check', 'Trusted professionals', 'বিশ্বস্ত পেশাদার', 'Experienced and verified', 'অভিজ্ঞ ও যাচাইকৃত'], ['phone', 'Quick confirmation', 'দ্রুত নিশ্চিতকরণ', 'We call you back fast', 'দ্রুত ফোন করি'], ['wallet', 'Pay your way', 'সুবিধামতো পেমেন্ট', 'bKash, Nagad or cash', 'বিকাশ, নগদ বা নগদ টাকা']],
  shop: [['truck', 'Fast delivery', 'দ্রুত ডেলিভারি', 'All over Bangladesh', 'সারা বাংলাদেশে'], ['banknote', 'Cash on delivery', 'ক্যাশ অন ডেলিভারি', 'Pay when you receive', 'পণ্য পেয়ে টাকা দিন'], ['rotate-ccw', 'Easy returns', 'সহজ রিটার্ন', 'If damaged or wrong', 'নষ্ট বা ভুল হলে'], ['lock', 'Secure', 'নিরাপদ', 'Your data is safe', 'আপনার তথ্য নিরাপদ']]
};
const MODE_TITLE = { package: ['Our packages', 'আমাদের প্যাকেজ'], appointment: ['Our services', 'আমাদের সেবা'], stay: ['Rooms & packages', 'রুম ও প্যাকেজ'], enroll: ['Courses', 'কোর্সসমূহ'], inquiry: ['What we offer', 'আমরা যা করি'] };
const VISUAL = ['wedding-photo', 'event-mgmt', 'event-decor', 'bridal-makeup', 'catering', 'hall', 'mehendi', 'parlour', 'barber', 'spa', 'nails', 'resort', 'tours', 'guesthouse', 'interior', 'real-estate', 'portfolio', 'agency', 'gym', 'yoga', 'music', 'vet', 'movers', 'car-rental'];
const LOGOS = ['Chaa Ghor', 'PayFast', 'Mitti Crafts', 'FitLife', 'Saree Bari', 'Kacchi Express', 'TechNest', 'Brew Café'];
const CATS_BN = {};
require('./themes_services.json').forEach((c) => c.niches.forEach((n) => { CATS_BN[n.key] = n.cats_bn || []; }));

const px = (id) => (id ? 'pexels:' + Number(id) : '');
const lines = (a) => (a || []).join('\n');
let seq = 0;
const bid = (key, type) => 'b' + (slugify(key).replace(/-/g, '').slice(0, 5) + type.slice(0, 4) + (seq++ % 1000).toString(36)).replace(/[^a-z0-9]/g, '').slice(0, 11);

// Sample portfolio albums of a theme: [{title, title_bn, kind, kind_bn, images: ['pexels:..']}]
function albumsFor(key) {
  const t = THEME_MAP[key];
  if (!t || t.kind !== 'service') return [];
  const D = DATA.service[key] || {};
  if (Array.isArray(D.albums)) return D.albums.map(([title, title_bn, kind, kind_bn, ids]) => ({ title, title_bn, kind, kind_bn, images: ids.map(px) }));
  if (D.albums !== 'own') return [];
  const S = t.sample;
  return S.categories.map((c, i) => {
    const ids = [S.catPhotos[i], ...S.items.filter((it) => it[5] === i).map((it) => it[4]), S.hero[i % S.hero.length], S.middle[i % (S.middle.length || 1)]].filter(Boolean);
    return { title: c, title_bn: CATS_BN[key][i] || c, kind: c, kind_bn: CATS_BN[key][i] || c, images: [...new Set(ids)].map(px) };
  }).filter((a) => a.images.length >= 3);
}

function postsFor(key) {
  const t = THEME_MAP[key];
  if (!t) return [];
  const P = DATA.posts[t.kind === 'service' ? t.category : 'shop'] || [];
  const S = t.sample;
  return P.map(([title, title_bn, excerpt, excerpt_bn, body, body_bn], i) => ({ title, title_bn, excerpt, excerpt_bn, body: body.join('\n\n'), body_bn: body_bn.join('\n\n'), cover: px((S.middle || [])[0] || S.hero[(i + 1) % S.hero.length]) }));
}

function serviceBlocks(t) {
  const D = DATA.service[t.key] || {};
  const S = t.sample, mode = t.mode || 'package';
  const k = t.key;
  const hero = S.hero || [];
  const blocks = [];
  const add = (type, d, extra = {}) => blocks.push({ id: bid(k, type), type, on: true, ...extra, d });
  const visual = VISUAL.includes(k) && albumsFor(k).length;
  add('hero', { eyebrow: (t.categoryName || ''), eyebrow_bn: (t.categoryName_bn || ''), title: '', subtitle: t.hero.subtitle, subtitle_bn: t.hero.subtitle_bn, btn: t.hero.cta, btn_bn: t.hero.cta_bn, btn_link: '/shop',
    btn2: visual ? 'See our work' : 'Call us', btn2_bn: visual ? 'আমাদের কাজ দেখুন' : 'ফোন করুন', btn2_link: visual ? '/portfolio' : 'tel:', image: px(hero[0]), image2: px(hero[1]),
    height: D.hv === 'full' ? 'lg' : 'md', overlay: 45, align: D.hv === 'split' ? 'left' : (D.hv === 'center' ? 'center' : 'left'), rating: true }, { v: D.hv || 'split' });
  add('trust', { items: TRUST.service.map(([icon, title, title_bn, text, text_bn]) => ({ icon, title, title_bn, text, text_bn })) });
  const mt = MODE_TITLE[mode];
  add('packages', { eyebrow: 'Prices', eyebrow_bn: 'দাম', title: mt[0], title_bn: mt[1], subtitle: 'Clear prices. No hidden charges.', subtitle_bn: 'স্পষ্ট দাম, কোনো লুকানো খরচ নেই।', tabs: true, series: !!D.series, style: 'cards', limit: 12 });
  if (D.about) {
    const [title, title_bn, text, text_bn, pts, pts_bn] = D.about;
    const st = (D.stats || [])[1] || (D.stats || [])[0];
    add('about', { eyebrow: 'About us', eyebrow_bn: 'আমাদের কথা', title, title_bn, text, text_bn, points: lines(pts), points_bn: lines(pts_bn), image: px(hero[1] || hero[0]), image2: px((S.middle || [])[0] || S.catPhotos[0]),
      badge: st ? st[0] + ' ' + st[1] : '', badge_bn: st ? st[0] + ' ' + st[2] : '', btn: t.hero.cta, btn_bn: t.hero.cta_bn, link: '/shop' }, { v: 'left' });
  }
  if (visual) add('gallery', { eyebrow: 'Portfolio', eyebrow_bn: 'পোর্টফোলিও', title: 'Our recent work', title_bn: 'আমাদের সাম্প্রতিক কাজ', source: 'albums', layout: 'masonry', filter: true, limit: 9, link_text: 'View full portfolio', link_text_bn: 'পুরো পোর্টফোলিও দেখুন' });
  if (D.videos) add('videos', { eyebrow: 'Films', eyebrow_bn: 'ফিল্ম', title: 'Watch our films', title_bn: 'আমাদের ফিল্ম দেখুন', items: [] });
  if (D.feat) { const [title, title_bn, its] = D.feat; add('features', { title, title_bn, items: its.map(([icon, ti, ti_bn, x, x_bn]) => ({ icon, title: ti, title_bn: ti_bn, text: x, text_bn: x_bn })), cols: its.length > 4 ? '3' : '4', style: 'cards' }); }
  if (D.stats) add('stats', { items: D.stats.map(([value, label, label_bn]) => ({ value, label, label_bn })), bg: 'dark' });
  add('steps', { eyebrow: 'Simple process', eyebrow_bn: 'সহজ প্রক্রিয়া', title: 'How it works', title_bn: 'কীভাবে কাজ করে', items: STEPS[mode].map(([icon, ti, ti_bn, x, x_bn]) => ({ icon, title: ti, title_bn: ti_bn, text: x, text_bn: x_bn })), bg: 'soft' });
  if (D.team) add('team', { eyebrow: 'Our team', eyebrow_bn: 'আমাদের টিম', title: D.team.length === 1 ? 'Meet your doctor' : 'The people behind the work', title_bn: D.team.length === 1 ? 'আপনার চিকিৎসক' : 'যাঁরা কাজটি করেন',
    items: D.team.map(([photo, name, role, role_bn, text, text_bn]) => ({ photo: px(photo), name, name_bn: name, role, role_bn, text, text_bn })) });
  if (D.logos) add('logos', { title: 'Trusted by', title_bn: 'যাঁরা আমাদের ওপর ভরসা রাখেন', names: LOGOS.map((name) => ({ name })) });
  if (D.rev) add('testimonials', { eyebrow: 'Reviews', eyebrow_bn: 'রিভিউ', title: 'What our clients say', title_bn: 'গ্রাহকরা যা বলেন', source: 'both', items: D.rev.map(([name, role, role_bn, text, text_bn]) => ({ name, name_bn: name, role, role_bn, text, text_bn, rating: 5 })), bg: 'soft' });
  if (D.faq) add('faq', { eyebrow: 'FAQ', eyebrow_bn: 'প্রশ্নোত্তর', title: 'Frequently asked questions', title_bn: 'সচরাচর জিজ্ঞাসা', items: D.faq.map(([q, q_bn, a, a_bn]) => ({ q, q_bn, a, a_bn })) });
  add('cta', { title: mode === 'inquiry' ? "Let's talk about your project" : 'Ready to book?', title_bn: mode === 'inquiry' ? 'আপনার প্রজেক্ট নিয়ে কথা বলি' : 'বুক করতে প্রস্তুত?', text: 'Booking takes less than a minute. We call you to confirm.', text_bn: 'বুকিং করতে এক মিনিটও লাগে না। আমরা ফোন করে নিশ্চিত করি।', btn: t.hero.cta, btn_bn: t.hero.cta_bn, link: '/shop', whatsapp: true, image: px((S.middle || [])[0] || hero[2]), bg: 'brand' });
  add('contact', { eyebrow: 'Contact', eyebrow_bn: 'যোগাযোগ', title: 'Visit or message us', title_bn: 'আসুন বা মেসেজ দিন', form: true, map: true, map_query: '', hours: '' });
  add('blog', { title: 'Tips & news', title_bn: 'টিপস ও খবর', limit: 3 });
  return blocks;
}

function shopBlocks(t) {
  const C = DATA.shop[t.category] || DATA.shop.fashion;
  const k = t.key;
  const blocks = [];
  const add = (type, d, extra = {}) => blocks.push({ id: bid(k, type), type, on: true, ...extra, d });
  add('hero', { title: '', subtitle: t.hero.subtitle, subtitle_bn: t.hero.subtitle_bn, btn: t.hero.cta, btn_bn: t.hero.cta_bn, btn_link: '/shop', image: px(t.sample.hero[0]), image2: px(t.sample.hero[1]), height: 'md', overlay: 35 }, { v: 'slider' });
  add('trust', { items: TRUST.shop.map(([icon, title, title_bn, text, text_bn]) => ({ icon, title, title_bn, text, text_bn })) });
  add('categories', { title: 'Shop by category', title_bn: 'ক্যাটাগরি অনুযায়ী কিনুন', style: 'tiles', limit: 12 });
  add('flash', { title: '' });
  add('products', { title: 'Best picks', title_bn: 'সেরা বাছাই', source: 'featured', limit: 8, layout: 'grid' });
  add('promo', {});
  add('products', { title: 'New arrivals', title_bn: 'নতুন এসেছে', source: 'newest', limit: 8, layout: 'grid' });
  add('slider', {});
  add('catrows', { count: 4 });
  const [title, title_bn, text, text_bn, pts, pts_bn] = C.about;
  add('about', { eyebrow: 'Our story', eyebrow_bn: 'আমাদের গল্প', title, title_bn, text, text_bn, points: lines(pts), points_bn: lines(pts_bn), image: px(t.sample.hero[1] || t.sample.hero[0]), image2: px((t.sample.middle || [])[0]), btn: 'Shop now', btn_bn: 'এখনই কিনুন', link: '/shop' }, { v: 'left' });
  add('testimonials', { title: 'Customers say', title_bn: 'ক্রেতারা বলেন', source: 'both', items: C.rev.map(([name, role, role_bn, txt, txt_bn]) => ({ name, name_bn: name, role, role_bn, text: txt, text_bn: txt_bn, rating: 5 })), bg: 'soft' });
  add('faq', { title: 'Frequently asked questions', title_bn: 'সচরাচর জিজ্ঞাসা', items: [...DATA.shop_faq, C.faq].map(([q, q_bn, a, a_bn]) => ({ q, q_bn, a, a_bn })) });
  add('blog', { title: 'From our blog', title_bn: 'আমাদের ব্লগ থেকে', limit: 3 });
  return blocks;
}

function blocksFor(key) {
  const t = THEME_MAP[key] || THEME_MAP.saree;
  seq = 0;
  return t.kind === 'service' ? serviceBlocks(t) : shopBlocks(t);
}
module.exports = { blocksFor, albumsFor, postsFor, VISUAL, DATA };
