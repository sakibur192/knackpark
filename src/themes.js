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

// layout: classic | boutique | tech | fresh  (header style, hero style, card style)
const CATEGORIES = [
  { key: 'fashion', name: 'Fashion & Clothing', layout: 'boutique', font: 'elegant', niches: [
    ['saree', 'Saree House', '#8b1e3f', '#d4a017', ['Jamdani', 'Katan', 'Cotton Saree'], [['Dhakai Jamdani Saree', 6500], ['Banarasi Katan Saree', 8900], ['Tangail Cotton Saree', 1850], ['Silk Half-Silk Saree', 3200]]],
    ['mens-fashion', 'Gentleman', '#1f2a44', '#c8a165', ['Shirts', 'T-Shirts', 'Pants'], [['Oxford Cotton Shirt', 1450], ['Premium Polo T-Shirt', 690], ['Slim Fit Chino', 1350], ['Denim Jacket', 2400]]],
    ['womens-fashion', 'Her Closet', '#c2185b', '#f8bbd0', ['Kurti', 'Three-Piece', 'Tops'], [['Embroidered Kurti', 1290], ['Lawn Three-Piece', 2450], ['Georgette Top', 890], ['Party Gown', 3900]]],
    ['kids-wear', 'Little Stars', '#ff7043', '#29b6f6', ['Baby', 'Boys', 'Girls'], [['Cotton Romper Set', 650], ['Boys Panjabi', 990], ['Girls Frock', 1100], ['Kids Hoodie', 850]]],
    ['hijab', 'Modest Grace', '#5d4037', '#a1887f', ['Hijab', 'Abaya', 'Niqab'], [['Jersey Hijab', 420], ['Dubai Abaya', 2800], ['Chiffon Hijab', 380], ['Prayer Set', 1250]]],
    ['footwear', 'Step Up', '#263238', '#ff5722', ['Sneakers', 'Formal', 'Sandals'], [['Running Sneakers', 2650], ['Leather Loafer', 3200], ['Casual Sandal', 990], ['Ladies Heel', 1750]]],
    ['ethnic', 'Panjabi Ghor', '#004d40', '#ffb300', ['Panjabi', 'Kabli', 'Koti'], [['Eid Premium Panjabi', 2200], ['Cotton Kabli Set', 1900], ['Embroidered Koti', 1450], ['Pajama Set', 750]]],
    ['bags', 'Carry On', '#3e2723', '#d7a86e', ['Handbags', 'Backpacks', 'Wallets'], [['Leather Tote Bag', 2900], ['Laptop Backpack', 1850], ['Mini Crossbody', 1290], ['Travel Duffel', 2400]]]
  ]},
  { key: 'beauty', name: 'Beauty & Personal Care', layout: 'boutique', font: 'modern', niches: [
    ['cosmetics', 'Glow Studio', '#d81b60', '#f48fb1', ['Makeup', 'Lips', 'Eyes'], [['Matte Lipstick', 650], ['HD Foundation', 1450], ['Waterproof Mascara', 780], ['Eyeshadow Palette', 1650]]],
    ['skincare', 'Pure Skin', '#00897b', '#b2dfdb', ['Cleanser', 'Serum', 'Sunscreen'], [['Vitamin C Serum', 1250], ['Gentle Foam Cleanser', 690], ['SPF 50 Sunscreen', 890], ['Night Repair Cream', 1450]]],
    ['perfume', 'Scent Lab', '#311b92', '#b39ddb', ['Attar', 'Men', 'Women'], [['Oud Attar 12ml', 1500], ['Aqua Men EDP', 2900], ['Rose Women EDP', 2700], ['Body Mist', 750]]],
    ['haircare', 'Hair Rituals', '#6d4c41', '#ffcc80', ['Oil', 'Shampoo', 'Treatment'], [['Onion Hair Oil', 550], ['Keratin Shampoo', 780], ['Hair Mask', 690], ['Argan Serum', 990]]],
    ['herbal', 'Herbal Roots', '#33691e', '#c5e1a5', ['Herbal', 'Ayurvedic', 'Natural'], [['Neem Face Pack', 390], ['Aloe Vera Gel', 450], ['Multani Mati', 250], ['Herbal Soap Set', 520]]],
    ['grooming', 'Sharp Man', '#212121', '#90a4ae', ['Beard', 'Shaving', 'Face'], [['Beard Oil', 650], ['Trimmer Pro', 2450], ['Charcoal Face Wash', 450], ['Aftershave Balm', 590]]],
    ['nail-tools', 'Polish Bar', '#ad1457', '#ffab91', ['Nail Polish', 'Brushes', 'Tools'], [['Gel Nail Polish', 350], ['Makeup Brush Set', 1150], ['Beauty Blender', 290], ['Nail Art Kit', 890]]],
    ['organic-beauty', 'Organic Bloom', '#558b2f', '#f0f4c3', ['Face', 'Body', 'Bath'], [['Organic Rose Water', 420], ['Shea Body Butter', 790], ['Coffee Scrub', 590], ['Lip Balm Duo', 350]]]
  ]},
  { key: 'electronics', name: 'Electronics & Gadgets', layout: 'tech', font: 'tech', niches: [
    ['mobile', 'Phone Point', '#1565c0', '#00e5ff', ['Smartphones', 'Feature Phones', 'Tablets'], [['Galaxy A55 8/256', 46999], ['Redmi Note 13', 23999], ['iPhone 15 128GB', 112000], ['Tab A9 Plus', 26500]]],
    ['gadgets', 'Gadget Zone', '#0d47a1', '#ffca28', ['Chargers', 'Cables', 'Power Banks'], [['65W GaN Charger', 2450], ['20000mAh Power Bank', 2890], ['Type-C Braided Cable', 450], ['Magnetic Car Mount', 790]]],
    ['laptops', 'Laptop Hub', '#37474f', '#4fc3f7', ['Laptops', 'Monitors', 'Accessories'], [['Core i5 13th Gen Laptop', 78500], ['27" IPS Monitor', 24500], ['Wireless Mouse', 890], ['Laptop Stand', 1450]]],
    ['smartwatch', 'Wrist Tech', '#00695c', '#69f0ae', ['Smartwatch', 'Bands', 'Fitness'], [['AMOLED Smartwatch', 4990], ['Kids GPS Watch', 3450], ['Silicone Strap', 450], ['Fitness Band 8', 2990]]],
    ['audio', 'Sound Box', '#4a148c', '#ea80fc', ['Earbuds', 'Headphones', 'Speakers'], [['ANC Earbuds', 3990], ['Over-Ear Headphone', 5490], ['Bluetooth Speaker', 2750], ['Neckband Pro', 1490]]],
    ['camera', 'Lens Point', '#212121', '#ffab00', ['Cameras', 'Lenses', 'Gear'], [['Mirrorless Camera Kit', 98000], ['50mm f/1.8 Lens', 18500], ['Tripod Stand', 2450], ['Ring Light 18"', 3200]]],
    ['gaming', 'Game Arena', '#b71c1c', '#00e676', ['Consoles', 'Controllers', 'Accessories'], [['Gaming Controller', 3450], ['RGB Gaming Mouse', 1890], ['Mechanical Keyboard', 4590], ['Gaming Headset', 2990]]],
    ['appliances', 'Home Electric', '#01579b', '#ff7043', ['Kitchen', 'Cooling', 'Cleaning'], [['Air Fryer 5L', 8900], ['Rice Cooker 1.8L', 3450], ['Rechargeable Fan', 4200], ['Electric Kettle', 1650]]]
  ]},
  { key: 'food', name: 'Food & Grocery', layout: 'fresh', font: 'friendly', niches: [
    ['organic-food', 'Green Basket', '#2e7d32', '#ffb300', ['Rice & Grains', 'Oil', 'Organic'], [['Organic Chinigura Rice 5kg', 850], ['Mustard Oil 1L', 340], ['Red Lentil 1kg', 160], ['Brown Sugar 1kg', 180]]],
    ['grocery', 'Daily Bazar', '#00838f', '#ff6f00', ['Grocery', 'Snacks', 'Beverages'], [['Premium Atta 2kg', 140], ['Cookies Family Pack', 220], ['Soybean Oil 5L', 890], ['Green Tea 100 bags', 320]]],
    ['honey-dates', 'Honey & Dates', '#bf6c00', '#5d4037', ['Honey', 'Dates', 'Ghee'], [['Sundarban Honey 1kg', 950], ['Ajwa Dates 500g', 1100], ['Pure Ghee 500g', 780], ['Black Seed Honey', 690]]],
    ['coconut-juice', 'Fresh Sip', '#43a047', '#c0ca33', ['Coconut', 'Juice', 'Smoothies'], [['Green Coconut (Dab)', 120], ['Fresh Orange Juice 1L', 280], ['Mango Smoothie', 180], ['Coconut Water Pack 6', 650]]],
    ['bakery', 'Sweet Crumbs', '#8d6e63', '#f06292', ['Cakes', 'Cookies', 'Breads'], [['Chocolate Truffle Cake 1lb', 950], ['Butter Cookies Box', 450], ['Red Velvet Cupcakes 6', 690], ['Sourdough Bread', 320]]],
    ['spices', 'Spice Route', '#c62828', '#ff8f00', ['Whole Spices', 'Powder', 'Masala'], [['Turmeric Powder 500g', 220], ['Kacchi Biryani Masala', 150], ['Cardamom 100g', 420], ['Chili Powder 500g', 260]]],
    ['dry-fruits', 'Nut House', '#6d4c41', '#ffd54f', ['Nuts', 'Dried Fruits', 'Seeds'], [['Cashew Nuts 500g', 950], ['Almonds 500g', 890], ['Chia Seeds 250g', 290], ['Mixed Dry Fruits 1kg', 1650]]],
    ['tea-coffee', 'Brew Corner', '#4e342e', '#a1887f', ['Tea', 'Coffee', 'Accessories'], [['Sylhet Premium Tea 500g', 380], ['Arabica Ground Coffee', 890], ['French Press', 1450], ['Herbal Tea Sampler', 520]]]
  ]},
  { key: 'home', name: 'Home & Living', layout: 'classic', font: 'modern', niches: [
    ['furniture', 'Wood Craft', '#5d4037', '#ffb74d', ['Living', 'Bedroom', 'Office'], [['3-Seater Sofa', 42000], ['Wooden Bed Frame', 38500], ['Study Table', 9800], ['Ergonomic Chair', 12500]]],
    ['home-decor', 'Decor Nest', '#455a64', '#ffab91', ['Wall Art', 'Vases', 'Candles'], [['Canvas Wall Art', 2450], ['Ceramic Vase Set', 1650], ['Scented Candle Trio', 890], ['Decorative Mirror', 3200]]],
    ['kitchenware', 'Kitchen Pro', '#e65100', '#90a4ae', ['Cookware', 'Storage', 'Tools'], [['Non-Stick Fry Pan', 1650], ['Glass Container Set', 1250], ['Knife Set 6pc', 1890], ['Pressure Cooker 5L', 3450]]],
    ['bedding', 'Sleep Well', '#3949ab', '#c5cae9', ['Bedsheets', 'Pillows', 'Comforters'], [['Cotton King Bedsheet', 1850], ['Fiber Pillow Pair', 990], ['Winter Comforter', 3650], ['Mattress Protector', 1450]]],
    ['lighting', 'Bright Home', '#f9a825', '#37474f', ['LED', 'Lamps', 'Decor Lights'], [['Smart LED Bulb', 790], ['Table Lamp', 1650], ['Fairy String Lights', 450], ['Pendant Light', 3200]]],
    ['plants', 'Green Corner', '#2e7d32', '#a5d6a7', ['Indoor Plants', 'Pots', 'Garden Tools'], [['Snake Plant', 650], ['Money Plant', 350], ['Ceramic Pot Set', 1250], ['Garden Tool Kit', 990]]],
    ['cleaning', 'Clean House', '#0277bd', '#80deea', ['Cleaners', 'Mops', 'Laundry'], [['Spin Mop Set', 1850], ['Floor Cleaner 2L', 420], ['Laundry Basket', 690], ['Microfiber Cloth Pack', 350]]],
    ['handicrafts', 'Deshi Craft', '#795548', '#ff7043', ['Nakshi Kantha', 'Bamboo', 'Pottery'], [['Nakshi Kantha', 4500], ['Bamboo Basket Set', 890], ['Terracotta Pot', 650], ['Jute Wall Hanging', 750]]]
  ]},
  { key: 'jewellery', name: 'Jewellery & Accessories', layout: 'boutique', font: 'elegant', niches: [
    ['gold-jewellery', 'Golden Touch', '#a67c00', '#3e2723', ['Rings', 'Necklaces', 'Earrings'], [['22K Gold Ring', 28500], ['Gold Chain 18"', 65000], ['Gold Jhumka', 42000], ['Gold Bangle', 89000]]],
    ['imitation', 'Glam Jewels', '#880e4f', '#ffd54f', ['Necklace Sets', 'Earrings', 'Bangles'], [['Kundan Necklace Set', 1650], ['Oxidized Jhumka', 450], ['Bridal Tikli', 690], ['Stone Bangle Pair', 790]]],
    ['watches', 'Time Piece', '#212121', '#bfa36f', ['Men', 'Women', 'Couple'], [['Chronograph Men', 6500], ['Rose Gold Ladies', 4900], ['Couple Watch Set', 7800], ['Minimal Leather', 3200]]],
    ['sunglasses', 'Shade Up', '#263238', '#ffca28', ['Aviator', 'Wayfarer', 'Sports'], [['Polarized Aviator', 1890], ['Classic Wayfarer', 1450], ['Sports Shield', 1650], ['Kids Sunglasses', 650]]],
    ['belts-wallets', 'Leather Line', '#4e342e', '#bcaaa4', ['Belts', 'Wallets', 'Card Holders'], [['Genuine Leather Belt', 1250], ['Bifold Wallet', 990], ['Card Holder', 590], ['Gift Combo Box', 2200]]],
    ['bridal', 'Bridal Bliss', '#b71c1c', '#ffd700', ['Bridal Sets', 'Nath', 'Tikka'], [['Full Bridal Set', 8900], ['Bridal Nath', 1250], ['Maang Tikka', 890], ['Haathphool', 1150]]],
    ['silver', 'Silver Story', '#546e7a', '#cfd8dc', ['Rings', 'Anklets', 'Pendants'], [['925 Silver Ring', 1850], ['Silver Anklet Pair', 2200], ['Silver Pendant', 1650], ['Silver Bracelet', 2450]]],
    ['hair-accessories', 'Hair Charm', '#ec407a', '#ce93d8', ['Clips', 'Bands', 'Scrunchies'], [['Pearl Hair Clip Set', 350], ['Satin Scrunchie Pack', 290], ['Bridal Hair Pin', 650], ['Velvet Headband', 320]]]
  ]},
  { key: 'lifestyle', name: 'Lifestyle & More', layout: 'classic', font: 'bold', niches: [
    ['moto-parts', 'Moto Gear', '#d32f2f', '#212121', ['Helmets', 'Parts', 'Riding Gear'], [['Full Face Helmet', 4500], ['Riding Gloves', 890], ['LED Fog Light', 1650], ['Chain Lube', 450]]],
    ['sports', 'Fit Zone', '#1b5e20', '#ffeb3b', ['Fitness', 'Cricket', 'Football'], [['Adjustable Dumbbell', 3200], ['English Willow Bat', 6500], ['Match Football', 1650], ['Yoga Mat', 990]]],
    ['books', 'Boi Ghor', '#3e2723', '#ffcc80', ['Novels', 'Academic', 'Islamic'], [['Bestseller Novel', 380], ['HSC Physics Guide', 450], ['Islamic Book Set', 1250], ['Kids Story Pack', 650]]],
    ['toys', 'Toy Land', '#f57c00', '#7e57c2', ['Educational', 'RC Toys', 'Dolls'], [['Building Blocks 200pc', 1250], ['RC Racing Car', 2450], ['Talking Doll', 1650], ['Puzzle Set', 450]]],
    ['baby-care', 'Baby Bloom', '#4fc3f7', '#f8bbd0', ['Diapers', 'Feeding', 'Bath'], [['Baby Diaper Pack 50', 1250], ['Feeding Bottle Set', 690], ['Baby Lotion', 390], ['Baby Carrier', 2200]]],
    ['pets', 'Pet Paradise', '#00796b', '#ffb74d', ['Cat', 'Dog', 'Bird'], [['Cat Food 1.2kg', 950], ['Dog Leash', 650], ['Bird Cage Medium', 2450], ['Pet Shampoo', 450]]],
    ['stationery', 'Desk Mate', '#1976d2', '#ffc107', ['Notebooks', 'Pens', 'Art'], [['Premium Notebook Set', 450], ['Gel Pen Pack 12', 180], ['Watercolor Set', 650], ['Desk Organizer', 890]]],
    ['gifts', 'Gift Box', '#c2185b', '#ffd54f', ['Gift Boxes', 'Flowers', 'Personalized'], [['Surprise Gift Box', 1950], ['Rose Bouquet', 1250], ['Custom Name Mug', 450], ['Couple Photo Frame', 790]]]
  ]}
];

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
    const [key, name, primary, accent, cats, products] = n;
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
        subtitle: `${cats.join(' · ')} — quality you can trust, delivered across Bangladesh.`,
        cta: 'Shop now',
        title_bn: name,
        subtitle_bn: `${cats.map((c) => BN[c] || c).join(' · ')} — বিশ্বস্ত মানের পণ্য, সারা বাংলাদেশে হোম ডেলিভারি।`,
        cta_bn: 'এখনই কিনুন'
      },
      sample: { categories: cats, products }
    };
    THEMES.push(t);
    THEME_MAP[key] = t;
  });
});

module.exports = { BN, THEMES, THEME_MAP, CATEGORIES: CATEGORIES.map(c => ({ key: c.key, name: c.name })), FONTS, mix };
