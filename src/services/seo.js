// Structured data (schema.org JSON-LD) so Google understands every store: what kind of business it is,
// its products / services with prices, FAQs, breadcrumbs, blog posts and galleries.
const { THEME_MAP } = require('../themes');
const { photoUrl } = require('../themes');

const TYPE = {
  'wedding-photo': 'ProfessionalService', 'event-mgmt': 'LocalBusiness', 'event-decor': 'LocalBusiness', 'bridal-makeup': 'BeautySalon', catering: 'FoodEstablishment', hall: 'EventVenue',
  doctor: 'Physician', dental: 'Dentist', diagnostic: 'DiagnosticLab', physio: 'Physiotherapy', vet: 'VeterinaryCare', gym: 'ExerciseGym',
  parlour: 'BeautySalon', barber: 'HairSalon', spa: 'DaySpa', nails: 'NailSalon', mehendi: 'BeautySalon', yoga: 'SportsActivityLocation',
  coaching: 'EducationalOrganization', skills: 'EducationalOrganization', ielts: 'EducationalOrganization', quran: 'EducationalOrganization', driving: 'DrivingSchool', music: 'EducationalOrganization',
  resort: 'Resort', tours: 'TravelAgency', hajj: 'TravelAgency', 'car-rental': 'AutoRental', 'study-abroad': 'ProfessionalService', guesthouse: 'Hotel',
  'ac-service': 'HVACBusiness', cleaning: 'HomeAndConstructionBusiness', pest: 'HomeAndConstructionBusiness', movers: 'MovingCompany', 'device-repair': 'LocalBusiness', laundry: 'DryCleaningOrLaundry',
  portfolio: 'ProfessionalService', agency: 'ProfessionalService', lawyer: 'LegalService', tax: 'AccountingService', interior: 'HomeAndConstructionBusiness', 'real-estate': 'RealEstateAgent'
};
const typeOf = (key) => TYPE[key] || (THEME_MAP[key] && THEME_MAP[key].kind === 'service' ? 'LocalBusiness' : 'Store');
const abs = (req, u) => { if (!u) return undefined; const m = String(u).match(/^pexels:(\d+)$/); if (m) return photoUrl(m[1], 1200); return /^https?:/.test(u) ? u : req.protocol + '://' + req.get('host') + u; };
const origin = (req, res) => req.protocol + '://' + req.get('host') + (res.locals.base || '');
const clean = (o) => JSON.parse(JSON.stringify(o)); // drops undefined

function business(req, res) {
  const S = req.ctx.settings, th = res.locals.theme || req.ctx.theme, L = res.locals.L;
  const same = ['facebook', 'instagram', 'youtube', 'tiktok', 'linkedin'].map((k) => S[k]).filter((u) => /^https?:\/\//.test(u || ''));
  const o = {
    '@type': typeOf(th.key), '@id': origin(req, res) + '/#business', name: L(S, 'store_name') || S.store_name, url: origin(req, res) + '/',
    description: L(S, 'meta_description') || L(th.hero, 'subtitle'), telephone: S.phone || undefined, email: S.email || undefined,
    image: abs(req, th.logo) || undefined, logo: abs(req, th.logo) || undefined, sameAs: same.length ? same : undefined,
    address: S.address ? { '@type': 'PostalAddress', streetAddress: S.address, addressLocality: S.inside_city || 'Dhaka', addressCountry: 'BD' } : undefined,
    priceRange: '৳৳', currenciesAccepted: 'BDT', paymentAccepted: ['Cash', S.bkash ? 'bKash' : null, S.nagad ? 'Nagad' : null].filter(Boolean).join(', ')
  };
  const biz = req.ctx.biz;
  if (biz && biz.service && biz.cfg && biz.cfg.open && biz.cfg.close && Array.isArray(biz.cfg.days)) {
    const D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    o.openingHoursSpecification = [{ '@type': 'OpeningHoursSpecification', dayOfWeek: biz.cfg.days.map((d) => D[d]), opens: biz.cfg.open, closes: biz.cfg.close }];
  }
  return o;
}

function faqLd(blocks, tx) {
  const items = [];
  (blocks || []).filter((b) => b.on !== false && b.type === 'faq').forEach((b) => (b.d.items || []).forEach((it) => { const q = tx(it, 'q'), a = tx(it, 'a'); if (q && a) items.push({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } }); }));
  return items.length ? { '@type': 'FAQPage', mainEntity: items.slice(0, 30) } : null;
}

function home(req, res, blocks) {
  const o = origin(req, res);
  const graph = [business(req, res), { '@type': 'WebSite', '@id': o + '/#website', url: o + '/', name: res.locals.L(req.ctx.settings, 'store_name'), publisher: { '@id': o + '/#business' }, inLanguage: res.locals.lang === 'bn' ? 'bn-BD' : 'en',
    potentialAction: { '@type': 'SearchAction', target: o + '/shop?q={search_term_string}', 'query-input': 'required name=search_term_string' } }];
  const f = faqLd(blocks, res.locals.tx); if (f) graph.push(f);
  return clean({ '@context': 'https://schema.org', '@graph': graph });
}

function crumbs(req, res, list) {
  const o = origin(req, res);
  return { '@type': 'BreadcrumbList', itemListElement: [[res.locals.t('home'), '/'], ...list].map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: o + path })) };
}

function item(req, res, p, { reviews = [], avg = 0, cat = null } = {}) {
  const L = res.locals.L, o = origin(req, res), url = o + '/product/' + p.slug;
  const price = res.locals.finalPrice(p);
  const svc = p.item_type === 'service';
  const imgs = (p.images || []).map((u) => abs(req, u)).slice(0, 6);
  const node = svc ? {
    '@type': 'Service', name: L(p, 'name'), url, image: imgs, description: L(p, 'short_desc') || undefined, provider: { '@id': o + '/#business' }, areaServed: 'BD',
    serviceType: cat ? L(cat, 'name') : undefined,
    offers: Number(p.price) ? { '@type': 'Offer', price: price, priceCurrency: 'BDT', availability: 'https://schema.org/InStock', url } : undefined
  } : {
    '@type': 'Product', name: L(p, 'name'), url, image: imgs, sku: p.sku || String(p.id), description: (L(p, 'short_desc') || L(p, 'description') || '').replace(/<[^>]+>/g, ' ').slice(0, 300) || undefined,
    brand: { '@type': 'Brand', name: L(req.ctx.settings, 'store_name') }, category: cat ? L(cat, 'name') : undefined,
    offers: { '@type': 'Offer', price, priceCurrency: 'BDT', url, itemCondition: 'https://schema.org/NewCondition', availability: res.locals.inStock(p) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', seller: { '@id': o + '/#business' } }
  };
  if (!svc && reviews.length) {
    node.aggregateRating = { '@type': 'AggregateRating', ratingValue: Number(avg || 0).toFixed(1), reviewCount: reviews.length };
    node.review = reviews.slice(0, 5).map((r) => ({ '@type': 'Review', author: { '@type': 'Person', name: r.name }, reviewRating: { '@type': 'Rating', ratingValue: r.rating }, reviewBody: r.body }));
  }
  const list = cat ? [[L(cat, 'name'), '/category/' + cat.slug], [L(p, 'name'), '/product/' + p.slug]] : [[L(p, 'name'), '/product/' + p.slug]];
  return clean({ '@context': 'https://schema.org', '@graph': [node, crumbs(req, res, list)] });
}

function post(req, res, p) {
  const tx = res.locals.tx, o = origin(req, res);
  return clean({ '@context': 'https://schema.org', '@graph': [{ '@type': 'BlogPosting', headline: tx(p, 'title'), description: tx(p, 'excerpt') || undefined, image: abs(req, p.cover), datePublished: new Date(p.published_at).toISOString(),
    dateModified: new Date(p.published_at).toISOString(), author: { '@id': o + '/#business' }, publisher: { '@id': o + '/#business' }, mainEntityOfPage: o + '/blog/' + p.slug }, business(req, res),
    crumbs(req, res, [[res.locals.lang === 'bn' ? 'ব্লগ' : 'Blog', '/blog'], [tx(p, 'title'), '/blog/' + p.slug]])] });
}

function album(req, res, a) {
  const tx = res.locals.tx, o = origin(req, res);
  return clean({ '@context': 'https://schema.org', '@graph': [{ '@type': 'ImageGallery', name: tx(a, 'title'), description: tx(a, 'description') || undefined, url: o + '/portfolio/' + a.slug,
    image: (a.images || []).slice(0, 20).map((u) => abs(req, u)), author: { '@id': o + '/#business' } }, business(req, res), crumbs(req, res, [[res.locals.lang === 'bn' ? 'পোর্টফোলিও' : 'Portfolio', '/portfolio'], [tx(a, 'title'), '/portfolio/' + a.slug]])] });
}

function listing(req, res, name, path) {
  return clean({ '@context': 'https://schema.org', '@graph': [business(req, res), crumbs(req, res, [[name, path]])] });
}

module.exports = { home, item, post, album, listing, business, typeOf, abs };
