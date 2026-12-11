// 56 store themes = 7 master categories x 8 niches.
// Each theme defines colors, fonts, layout style, hero copy and a sample catalog
// that is loaded into a new store (the owner can clear it with one click).

const FONTS = {
  elegant: { heading: 'Playfair Display', body: 'Lato' },
  modern: { heading: 'Poppins', body: 'Poppins' },
  tech: { heading: 'Inter', body: 'Inter' },
  friendly: { heading: 'Nunito', body: 'Nunito' },
  bold: { heading: 'Montserrat', body: 'Open Sans' }
};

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
const photoUrl = (id, w = 1200) => `https://images.pexels.com/photos/${Number(id)}/pexels-photo-${Number(id)}.jpeg?auto=compress&cs=tinysrgb&w=${w}`;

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
      layout: cat.layout, fonts: FONTS[cat.font],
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
Object.entries(ALIASES).forEach(([old, cur]) => { if (!THEME_MAP[old] && THEME_MAP[cur]) Object.defineProperty(THEME_MAP, old, { value: THEME_MAP[cur], enumerable: false }); });
const themeKey = (k) => (THEME_MAP[k] ? THEME_MAP[k].key : null);

module.exports = { ALIASES, photoUrl, themeKey, BN, THEMES, THEME_MAP, CATEGORIES: CATEGORIES.map(c => ({ key: c.key, name: c.name })), FONTS, mix };
