// Page builder: every home page is a list of blocks (sections). Each block type declares its editable
// fields here; the visual editor builds its forms from this list and the server cleans every save with it.
// Text fields are bilingual: "title" (English) and "title_bn" (Bangla) are both kept.
const crypto = require('crypto');

const ICONS = ['sparkles', 'star', 'badge-check', 'shield-check', 'heart', 'clock', 'calendar-check', 'calendar-days', 'phone', 'map-pin', 'truck', 'banknote', 'wallet', 'gift', 'camera', 'video', 'film', 'aperture', 'images', 'users', 'user-check', 'award', 'trophy', 'medal', 'crown', 'gem', 'flower-2', 'party-popper', 'cake', 'chef-hat', 'utensils', 'coffee', 'music', 'mic', 'stethoscope', 'heart-pulse', 'activity', 'syringe', 'pill', 'microscope', 'hospital', 'ambulance', 'smile', 'brain', 'bone', 'paw-print', 'dumbbell', 'scissors', 'brush', 'spray-can', 'droplets', 'sun', 'moon', 'leaf', 'flower', 'graduation-cap', 'book-open', 'notebook-pen', 'presentation', 'school', 'languages', 'car', 'car-front', 'route', 'fuel', 'plane', 'luggage', 'compass', 'mountain', 'tree-palm', 'tent', 'bus', 'ship', 'landmark', 'hotel', 'bed-double', 'bath', 'wifi', 'waves', 'snowflake', 'tv', 'circle-parking', 'wind', 'fan', 'plug', 'thermometer', 'wrench', 'hammer', 'paintbrush', 'paint-roller', 'bug', 'recycle', 'washing-machine', 'shirt', 'box', 'boxes', 'laptop', 'smartphone', 'cpu', 'monitor', 'scale', 'gavel', 'file-check', 'file-signature', 'scroll-text', 'calculator', 'badge-dollar-sign', 'chart-pie', 'trending-up', 'briefcase', 'building', 'building-2', 'house', 'key', 'ruler', 'sofa', 'lamp', 'armchair', 'palette', 'pen-tool', 'lightbulb', 'rocket', 'target', 'handshake', 'globe', 'layout-grid', 'megaphone', 'zap', 'lock', 'headset', 'message-circle', 'whatsapp', 'thumbs-up', 'hand-heart', 'timer', 'package', 'tag', 'percent', 'rotate-ccw', 'store'];

// field helpers: t=text, ta=textarea, img=image, imgs=images, url=link, sel=select, on=toggle, n=number, items=repeater
const t = (k, l, o = {}) => ({ k, l, type: 'text', ...o });
const ta = (k, l, o = {}) => ({ k, l, type: 'textarea', ...o });
const img = (k, l, o = {}) => ({ k, l, type: 'image', ...o });
const imgs = (k, l, o = {}) => ({ k, l, type: 'images', ...o });
const url = (k, l, o = {}) => ({ k, l, type: 'url', ...o });
const sel = (k, l, opts, o = {}) => ({ k, l, type: 'select', opts, ...o });
const on = (k, l, o = {}) => ({ k, l, type: 'toggle', ...o });
const n = (k, l, min, max, o = {}) => ({ k, l, type: 'number', min, max, ...o });
const icon = (k = 'icon', l = 'Icon') => ({ k, l, type: 'icon' });
const items = (k, l, fields, o = {}) => ({ k, l, type: 'items', fields, max: 24, ...o });
const head = [t('eyebrow', 'Small label above the title'), t('title', 'Title'), ta('subtitle', 'Subtitle', { rows: 2 })];
const BG = sel('bg', 'Background', [['', 'Page colour'], ['soft', 'Soft tint'], ['dark', 'Dark'], ['brand', 'Brand colour']]);

// kinds: which stores can add it ('shop', 'service' or both)
const TYPES = {
  hero: { name: 'Hero banner', icon: 'panels-top-left', group: 'Top', variants: [['split', 'Text + photo'], ['full', 'Full-width photo'], ['center', 'Centred text'], ['slider', 'Slider (Banners)'], ['video', 'Background video']],
    fields: [t('eyebrow', 'Small label'), t('title', 'Title'), ta('subtitle', 'Subtitle', { rows: 3 }), t('btn', 'Button text'), url('btn_link', 'Button link'), t('btn2', 'Second button text'), url('btn2_link', 'Second button link'),
      img('image', 'Photo'), img('image2', 'Second photo (split)'), url('video', 'Video (mp4 link or YouTube)'), sel('height', 'Height', [['md', 'Medium'], ['lg', 'Tall'], ['sm', 'Short'], ['screen', 'Full screen']]),
      n('overlay', 'Photo darkness (%)', 0, 85), sel('align', 'Text position', [['left', 'Left'], ['center', 'Centre']]), on('rating', 'Show rating badge'), on('search', 'Show search / quick booking box')] },
  trust: { name: 'Trust badges', icon: 'shield-check', group: 'Trust', fields: [items('items', 'Badges', [icon(), t('title', 'Title'), t('text', 'Text')], { max: 6 }), BG] },
  stats: { name: 'Numbers', icon: 'trending-up', group: 'Trust', fields: [...head, items('items', 'Numbers', [t('value', 'Number (e.g. 1,200+)'), t('label', 'Label')], { max: 6 }), sel('bg', 'Background', [['dark', 'Dark'], ['brand', 'Brand colour'], ['soft', 'Soft tint'], ['', 'Page colour']])] },
  categories: { name: 'Categories', icon: 'layout-grid', group: 'Catalog', fields: [...head, sel('style', 'Style', [['tiles', 'Photo tiles'], ['circles', 'Circles'], ['cards', 'Large cards']]), n('limit', 'How many', 2, 24)] },
  products: { name: 'Products / services', icon: 'shopping-bag', group: 'Catalog', fields: [...head, sel('source', 'Show', [['featured', 'Featured'], ['newest', 'Newest'], ['popular', 'Best selling'], ['sale', 'On sale'], ['category', 'One category']]), t('category', 'Category (slug, when "One category")'), n('limit', 'How many', 2, 24), sel('layout', 'Layout', [['grid', 'Grid'], ['carousel', 'Slider']]), t('link_text', 'Link text')] },
  packages: { name: 'Packages with filters', icon: 'list-checks', group: 'Catalog', kinds: ['service'],
    fields: [...head, on('tabs', 'Filter tabs by category'), on('series', 'Filter by series / group'), sel('style', 'Style', [['cards', 'Cards'], ['list', 'List with details'], ['compare', 'Comparison table']]), n('limit', 'How many', 2, 48), t('category', 'Only this category (slug, optional)')] },
  flash: { name: 'Flash sale', icon: 'zap', group: 'Catalog', kinds: ['shop'], fields: [t('title', 'Title')] },
  promo: { name: 'Promo banners', icon: 'megaphone', group: 'Catalog', fields: [t('title', 'Title (optional)')] },
  slider: { name: 'Wide banner slider', icon: 'gallery-horizontal', group: 'Catalog', fields: [t('title', 'Title (optional)')] },
  catrows: { name: 'Category rows', icon: 'layers', group: 'Catalog', kinds: ['shop'], fields: [n('count', 'How many categories', 1, 8)] },
  compare: { name: 'Pricing table', icon: 'badge-dollar-sign', group: 'Catalog', fields: [...head, items('items', 'Plans', [t('name', 'Name'), t('price', 'Price (e.g. ৳14,999)'), t('period', 'Per (e.g. per event)'), ta('features', 'What is included (one per line)', { rows: 4 }), on('highlight', 'Highlight'), t('btn', 'Button text'), url('link', 'Button link')], { max: 6 }), BG] },
  gallery: { name: 'Gallery / portfolio', icon: 'images', group: 'Media', fields: [...head, sel('source', 'Photos from', [['albums', 'Portfolio albums'], ['manual', 'Photos below'], ['products', 'Product photos']]), imgs('images', 'Photos'), sel('layout', 'Layout', [['masonry', 'Masonry'], ['grid', 'Even grid'], ['carousel', 'Slider']]), on('filter', 'Filter tabs by album type'), n('limit', 'How many', 3, 30), t('link_text', 'Link text (to the full portfolio)')] },
  videos: { name: 'Videos', icon: 'circle-play', group: 'Media', fields: [...head, items('items', 'Videos', [url('url', 'YouTube / Facebook / mp4 link'), t('title', 'Title')], { max: 12 }), BG] },
  beforeafter: { name: 'Before / after', icon: 'sliders-horizontal', group: 'Media', fields: [...head, items('items', 'Pairs', [img('before', 'Before'), img('after', 'After'), t('caption', 'Caption')], { max: 6 })] },
  logos: { name: 'Clients / partners', icon: 'handshake', group: 'Trust', fields: [t('title', 'Title'), imgs('images', 'Logos'), items('names', 'Or names (text)', [t('name', 'Name')], { max: 16 })] },
  about: { name: 'About / story', icon: 'book-open', group: 'Content', variants: [['left', 'Photo left'], ['right', 'Photo right'], ['wide', 'Wide']],
    fields: [t('eyebrow', 'Small label'), t('title', 'Title'), ta('text', 'Text', { rows: 6 }), ta('points', 'Points (one per line)', { rows: 4 }), img('image', 'Photo'), img('image2', 'Small photo'), t('badge', 'Badge (e.g. 10+ years)'), t('btn', 'Button text'), url('link', 'Button link'), t('sign', 'Name under the text'), t('sign_role', 'Their role'), BG] },
  features: { name: 'Features / why us', icon: 'sparkles', group: 'Content', fields: [...head, items('items', 'Features', [icon(), t('title', 'Title'), ta('text', 'Text', { rows: 2 })], { max: 12 }), sel('cols', 'Columns', [['3', '3'], ['4', '4'], ['2', '2']]), sel('style', 'Style', [['cards', 'Cards'], ['plain', 'Plain'], ['icons', 'Big icons']]), BG] },
  steps: { name: 'How it works', icon: 'list-ordered', group: 'Content', fields: [...head, items('items', 'Steps', [icon(), t('title', 'Title'), ta('text', 'Text', { rows: 2 })], { max: 6 }), BG] },
  team: { name: 'Team / experts', icon: 'users', group: 'Content', fields: [...head, items('items', 'People', [img('photo', 'Photo'), t('name', 'Name'), t('role', 'Role'), ta('text', 'Short bio / qualifications', { rows: 3 })], { max: 16 }), BG] },
  testimonials: { name: 'Reviews', icon: 'quote', group: 'Trust', fields: [...head, sel('source', 'Show', [['both', 'Customer reviews + the ones below'], ['manual', 'Only the ones below'], ['reviews', 'Only customer reviews']]), items('items', 'Reviews', [t('name', 'Name'), t('role', 'Place / event'), ta('text', 'Review', { rows: 3 }), n('rating', 'Stars', 1, 5), img('photo', 'Photo')], { max: 12 }), BG] },
  faq: { name: 'FAQ', icon: 'circle-help', group: 'Content', fields: [...head, items('items', 'Questions', [t('q', 'Question'), ta('a', 'Answer', { rows: 3 })], { max: 20 }), BG] },
  cta: { name: 'Call to action', icon: 'megaphone', group: 'Content', fields: [t('title', 'Title'), ta('text', 'Text', { rows: 2 }), t('btn', 'Button text'), url('link', 'Button link'), on('whatsapp', 'Show WhatsApp button'), img('image', 'Background photo'), sel('bg', 'Background', [['brand', 'Brand colour'], ['dark', 'Dark'], ['soft', 'Soft tint']])] },
  offer: { name: 'Offer with countdown', icon: 'timer', group: 'Content', fields: [t('eyebrow', 'Small label'), t('title', 'Title'), ta('text', 'Text', { rows: 2 }), t('ends', 'Ends at (YYYY-MM-DD HH:MM)'), t('btn', 'Button text'), url('link', 'Button link'), img('image', 'Photo')] },
  contact: { name: 'Contact & map', icon: 'map-pin', group: 'Content', fields: [...head, on('form', 'Show message form'), on('map', 'Show Google map'), t('map_query', 'Map location (address or place name)'), ta('hours', 'Opening hours (one per line)', { rows: 4 }), BG] },
  blog: { name: 'Latest blog posts', icon: 'notebook-pen', group: 'Content', fields: [...head, n('limit', 'How many', 2, 9)] },
  text: { name: 'Text block', icon: 'type', group: 'Content', fields: [t('title', 'Title'), ta('text', 'Text', { rows: 8 }), sel('align', 'Align', [['left', 'Left'], ['center', 'Centre']]), BG] }
};
const ORDER = Object.keys(TYPES);

const uid = () => 'b' + crypto.randomBytes(4).toString('hex');

// ---------------- cleaning ----------------
const str = (v, max = 300) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max).trim();
const okUrl = (v) => { const s = str(v, 500); if (!s) return ''; if (/^(https?:\/\/|\/|#|tel:|mailto:)/i.test(s) && !/^javascript:/i.test(s)) return s; return ''; };
const okImg = (v) => { const s = str(v, 500); if (!s) return ''; if (/^pexels:\d{3,10}$/.test(s) || /^\/(uploads|public|ph|px)\//.test(s) || /^https:\/\/images\.pexels\.com\//.test(s)) return s; return ''; };
function cleanField(f, v) {
  switch (f.type) {
    case 'textarea': return str(v, 4000);
    case 'url': return okUrl(v);
    case 'image': return okImg(v);
    case 'images': return (Array.isArray(v) ? v : []).map(okImg).filter(Boolean).slice(0, 60);
    case 'select': return f.opts.some(([k]) => k === String(v)) ? String(v) : f.opts[0][0];
    case 'toggle': return v === true || v === 'true' || v === '1' || v === 1;
    case 'number': { const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.min(f.max, Math.max(f.min, x)) : undefined; }
    case 'icon': return ICONS.includes(String(v)) ? String(v) : 'sparkles';
    default: return str(v, 300);
  }
}
const BI = ['text', 'textarea'];
function cleanData(fields, d) {
  const o = {};
  d = d && typeof d === 'object' ? d : {};
  for (const f of fields) {
    if (f.type === 'items') {
      o[f.k] = (Array.isArray(d[f.k]) ? d[f.k] : []).slice(0, f.max).map((it) => cleanData(f.fields, it));
      continue;
    }
    if (d[f.k] !== undefined) { const v = cleanField(f, d[f.k]); if (v !== undefined) o[f.k] = v; }
    if (BI.includes(f.type) && d[f.k + '_bn'] !== undefined) o[f.k + '_bn'] = cleanField(f, d[f.k + '_bn']);
  }
  return o;
}
function clean(blocks) {
  return (Array.isArray(blocks) ? blocks : []).slice(0, 40).map((b) => {
    const T = TYPES[b && b.type];
    if (!T) return null;
    const v = T.variants ? (T.variants.some(([k]) => k === b.v) ? b.v : T.variants[0][0]) : undefined;
    return { id: /^b[a-z0-9]{4,12}$/.test(b.id || '') ? b.id : uid(), type: b.type, on: b.on !== false, ...(v ? { v } : {}), d: cleanData(T.fields, b.d) };
  }).filter(Boolean);
}

// The store's old section switches (before the page builder) become blocks, so nothing changes for existing stores.
function fromLegacy(theme, svc) {
  const sec = theme.sections || {}, order = (theme.opts && theme.opts.order) || [];
  const map = { hero: 'hero', categories: 'categories', flash: 'flash', featured: 'products', promo: 'promo', newest: 'products', reviews: 'testimonials', steps: 'steps', gallery: 'gallery', trust: 'trust', middle: 'slider', catrows: 'catrows' };
  return order.filter((k) => map[k]).map((k) => {
    const b = { id: 'b' + k.slice(0, 10).replace(/[^a-z]/g, '') + 'x', type: map[k], on: k === 'hero' ? true : !!sec[k], d: {} };
    if (k === 'hero') b.v = 'slider';
    if (k === 'featured') b.d = { source: 'featured', limit: 8 };
    if (k === 'newest') b.d = { source: 'newest', limit: 8 };
    if (k === 'reviews') b.d = { source: 'reviews' };
    if (k === 'gallery') b.d = { source: 'products', layout: 'masonry', limit: 8 };
    if (svc && k === 'featured') { b.type = 'packages'; b.d = { tabs: true, limit: 8 }; }
    return b;
  });
}

module.exports = { TYPES, ORDER, ICONS, clean, cleanData, uid, fromLegacy, okImg };
