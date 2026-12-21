// 56 store themes = 7 master categories x 8 niches.
// Each theme defines colors, fonts, layout style, hero copy and a sample catalog
// that is loaded into a new store (the owner can clear it with one click).

const FONTS = {
  elegant: { heading: 'Playfair Display', body: 'Lato' },
  modern: { heading: 'Poppins', body: 'Poppins' },
  tech: { heading: 'Inter', body: 'Inter' },
  friendly: { heading: 'Nunito', body: 'Nunito' },
  bold: { heading: 'Montserrat', body: 'Open Sans' },
  serif: { heading: 'Cormorant Garamond', body: 'Manrope' },
  clean: { heading: 'Plus Jakarta Sans', body: 'Plus Jakarta Sans' },
  warm: { heading: 'Fraunces', body: 'Work Sans' }
};
// Bangla font that goes with each font pair (store owners can pick any other in Appearance)
const BN_FONT = { elegant: 'Noto Serif Bengali', modern: 'Hind Siliguri', tech: 'Hind Siliguri', friendly: 'Baloo Da 2', bold: 'Anek Bangla', serif: 'Noto Serif Bengali', clean: 'Hind Siliguri', warm: 'Anek Bangla' };
// Every font a store can choose (all self-hosted in /public/fonts — no Google Fonts request)
const EN_FONTS = ['Inter', 'Poppins', 'Plus Jakarta Sans', 'Manrope', 'DM Sans', 'Work Sans', 'Outfit', 'Sora', 'Jost', 'Space Grotesk', 'Montserrat', 'Raleway', 'Nunito', 'Open Sans', 'Roboto', 'Lato',
  'Playfair Display', 'Cormorant Garamond', 'DM Serif Display', 'Fraunces', 'Lora', 'Libre Baskerville', 'Merriweather', 'Hind Siliguri'];
const BN_FONTS = ['Hind Siliguri', 'Noto Sans Bengali', 'Noto Serif Bengali', 'Anek Bangla', 'Baloo Da 2', 'Tiro Bangla', 'Galada'];

// The 56 themes are the 56 Baybex demo stores (ecom.baybex.com): same names, products, prices,
// categories and real product photos (Pexels, free for commercial use; downloaded by your server).
// layout: classic | boutique | tech | fresh  (header style, hero style, card style)
const DATA = require('./themes_data.json');
const CATEGORIES = DATA.map((m) => ({ key: m.key, name: m.name, layout: m.layout, font: m.font, niches: m.niches }));

// Theme keys used by KnackPark versions before 1.5 -> closest current theme (old stores keep working)
const ALIASES = {
  'mens-fashion': 'fashion', 'womens-fashion': 'threepiece', 'kids-wear': 'kidsfashion', footwear: 'boutique', ethnic: 'salwar', bags: 'handbag',
  cosmetics: 'makeup', skincare: 'korean', perfume: 'imported', herbal: 'organic', grooming: 'tools', 'nail-tools': 'tools', 'organic-beauty': 'organic',
  mobile: 'mobileacc', laptops: 'computer', audio: 'earbuds', camera: 'gadgets', appliances: 'kitchen',
  'organic-food': 'food', grocery: 'food', 'honey-dates': 'dryfruits', 'coconut-juice': 'food', spices: 'pickle', 'dry-fruits': 'dryfruits', 'tea-coffee': 'snacks',
  'home-decor': 'decor', kitchenware: 'kitchen', bedding: 'sofa', plants: 'decor', cleaning: 'kitchen', handicrafts: 'handmade',
  'gold-jewellery': 'jewelry', imitation: 'artificial', watches: 'watch', 'belts-wallets': 'handbag', bridal: 'artificial', silver: 'pearl', 'hair-accessories': 'necklace',
  'moto-parts': 'gadgets', sports: 'gaming', books: 'toys', 'baby-care': 'babycare', pets: 'baby', stationery: 'toys', gifts: 'chocolate'
};
// theme photos are served by our own server (/px/…, see src/services/pximg.js); remotePhotoUrl is the Pexels source
const remotePhotoUrl = (id, w = 1200) => `https://images.pexels.com/photos/${Number(id)}/pexels-photo-${Number(id)}.jpeg?auto=compress&cs=tinysrgb&w=${w}`;
const photoUrl = (id, w = 1200) => require('./services/pximg').local(id, w);

function mix(hex, amt) { // amt -1..1 lighten/darken
  const n = parseInt(hex.slice(1), 16);
  let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const t = amt < 0 ? 0 : 255, p = Math.abs(amt);
  r = Math.round((t - r) * p + r); g = Math.round((t - g) * p + g); b = Math.round((t - b) * p + b);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

const BN = require('./themes_bn');
const THEMES = [];
const THEME_MAP = {};
CATEGORIES.forEach((cat, ci) => {
  cat.niches.forEach((n, ni) => {
    const { key, name, primary, accent, cats } = n;
    const t = {
      key, name, category: cat.key, categoryName: cat.name, sort: ci * 10 + ni,
      kind: 'shop', layout: cat.layout, fonts: { ...FONTS[cat.font], bn: BN_FONT[cat.font] || 'Hind Siliguri' },
      colors: {
        primary, accent,
        bg: cat.layout === 'tech' ? '#f4f7fb' : cat.layout === 'fresh' ? '#fbfdf8' : cat.layout === 'boutique' ? mix(primary, 0.95) : '#ffffff',
        surface: '#ffffff',
        text: '#1d1d1f',
        muted: '#6b7280'
      },
      radius: cat.layout === 'tech' ? 10 : cat.layout === 'fresh' ? 18 : cat.layout === 'boutique' ? 4 : 8,
      hero: {
        title: name,
        subtitle: n.tagline,
        cta: 'Shop now',
        title_bn: BN[name] || name,
        subtitle_bn: `${cats.map((c) => BN[c] || c).join(' · ')} — বিশ্বস্ত মানের পণ্য, সারা বাংলাদেশে হোম ডেলিভারি।`,
        cta_bn: 'এখনই কিনুন'
      },
      // products: [name, price, oldPrice|null, pexelsPhotoId, categoryIndex]
      sample: { categories: cats, catPhotos: n.catPhotos, products: n.products, hero: n.hero, middle: n.middle },
      cover: photoUrl(n.hero[0], 900)
    };
    THEMES.push(t);
    THEME_MAP[key] = t;
  });
});
// ---- service & booking themes (v2.0): 7 categories x 6 businesses ----
const SVC = require('./themes_services.json');
const MODE_CTA = { package: ['Book now', 'বুক করুন'], appointment: ['Book an appointment', 'অ্যাপয়েন্টমেন্ট নিন'], stay: ['Check availability', 'বুকিং দিন'], enroll: ['Enroll now', 'ভর্তি হোন'], inquiry: ['Get a quote', 'কোটেশন নিন'] };
const SVC_CATEGORIES = SVC.map((c) => ({ key: c.key, name: c.name, name_bn: c.name_bn, kind: 'service' }));
SVC.forEach((cat, ci) => {
  cat.niches.forEach((n, ni) => {
    BN[n.name] = n.name_bn;
    n.cats.forEach((c, i) => { if (n.cats_bn[i]) BN[c] = n.cats_bn[i]; });
    n.items.forEach((it) => { BN[it[0]] = it[1]; });
    const cta = MODE_CTA[n.mode] || MODE_CTA.package;
    const t = {
      key: n.key, name: n.name, name_bn: n.name_bn, category: cat.key, categoryName: cat.name, categoryName_bn: cat.name_bn, sort: 1000 + ci * 10 + ni,
      kind: 'service', mode: n.mode, booking: n.bk || {}, layout: cat.layout, fonts: { ...FONTS[cat.font], bn: BN_FONT[cat.font] || 'Hind Siliguri' },
      colors: {
        primary: n.primary, accent: n.accent,
        bg: cat.layout === 'tech' ? '#f6f8fb' : cat.layout === 'fresh' ? '#fbfcfa' : cat.layout === 'boutique' ? mix(n.primary, 0.965) : '#ffffff',
        surface: '#ffffff', text: '#1a1a1a', muted: '#5f6670'
      },
      radius: cat.layout === 'tech' ? 10 : cat.layout === 'fresh' ? 16 : cat.layout === 'boutique' ? 4 : 8,
      hero: { title: n.name, subtitle: n.tagline, cta: cta[0], title_bn: n.name_bn, subtitle_bn: n.tagline_bn, cta_bn: cta[1] },
      // products keep the shop shape [name, price, oldPrice, photoId, categoryIndex]; items hold the service details
      sample: { categories: n.cats, catPhotos: n.catPhotos, products: n.items.map((it) => [it[0], it[2], it[3], it[4], it[5]]), items: n.items, hero: n.hero, middle: n.middle },
      cover: photoUrl(n.hero[0], 900)
    };
    THEMES.push(t);
    THEME_MAP[t.key] = t;
  });
});

Object.entries(ALIASES).forEach(([old, cur]) => { if (!THEME_MAP[old] && THEME_MAP[cur]) Object.defineProperty(THEME_MAP, old, { value: THEME_MAP[cur], enumerable: false }); });
const themeKey = (k) => (THEME_MAP[k] ? THEME_MAP[k].key : null);

const ALL_CATEGORIES = CATEGORIES.map((c) => ({ key: c.key, name: c.name, name_bn: BN[c.name] || c.name, kind: 'shop' })).concat(SVC_CATEGORIES);
module.exports = { ALIASES, photoUrl, remotePhotoUrl, themeKey, BN, THEMES, THEME_MAP, CATEGORIES: ALL_CATEGORIES, FONTS, BN_FONT, EN_FONTS, BN_FONTS, MODE_CTA, mix };
