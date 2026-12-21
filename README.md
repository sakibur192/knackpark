# KnackPark — multi-tenant e-commerce platform

Node.js + Express + PostgreSQL. One app serves the marketing site, every tenant store, every tenant admin dashboard, and your super admin.

- `knackpark.com`: marketing site, 56 theme gallery and live previews, signup, login, password reset
- `knackpark.com/superadmin`: your super admin panel
- `<store>.knackpark.com`, or the tenant's own domain: the storefront
- `<store>.knackpark.com/admin`: the tenant's dashboard
- `knackpark.com/s/<store>`: every store also works at this path, with no DNS setup

## 1. The only file you edit: `config.js`

| Setting | What to put |
|---|---|
| `databaseUrl` | Your PostgreSQL link, e.g. `postgres://user:pass@host:5432/knackpark` |
| `port` | `3000`. Use the same number in Coolify's "Ports Exposes" |
| `platformDomain` | `knackpark.com` |
| `useSubdomains` | `true` once the wildcard DNS is set up; `false` sends stores to `/s/<store>` |
| `sessionSecret`, `encryptionKey` | Two long random strings. Change them before launch and never change `encryptionKey` afterwards |
| `superAdmin` | Your first login. It is created on first boot only; change the password after logging in |
| `domains.serverIp` | Your VPS public IP |
| `domains.cnameTarget` | e.g. `connect.knackpark.com`. Make it an A record to your VPS IP |
| `domains.mode` | `manual` or `coolify` (see section 4) |
| `sms` | Your SMS gateway URL with `{number}` and `{message}` placeholders |
| `devMode` | Keep `false` in production. `true` shows OTP codes on screen for testing |

There is no `.env` and no `.yml`. Keep the Git repository **private**, because `config.js` holds secrets.

Tables, Row-Level Security policies, the two default plans (Single Product ৳499 and Multi Product ৳999), the 98 themes and the super admin are all created automatically on first start.

## 2. Deploy on Coolify

1. Push this folder to a private Git repository.
2. In Coolify, create a **PostgreSQL** database and copy its *internal* URL into `config.js → databaseUrl`.
3. Create an **Application** from the repo:
   - Build pack: **Nixpacks** (or **Dockerfile**; one is included)
   - Ports Exposes: **3000**
   - Start command: `node server.js`
   - Health check path: `/healthz`
4. **Persistent storage:** add a volume mounted at `/app/uploads`. Without it, uploaded images are lost on every redeploy.
5. Set the domains (Application → Domains):
   `https://knackpark.com,https://www.knackpark.com,https://*.knackpark.com`
6. Deploy, then open `https://knackpark.com/superadmin` and log in.

### Wildcard subdomains (`*.knackpark.com`)

- DNS: add `A @ → VPS IP`, `A * → VPS IP` and `A connect → VPS IP`.
- SSL for `*.knackpark.com` needs a DNS challenge in Traefik. In Coolify → Servers → Proxy, add a Cloudflare (or other DNS provider) certificate resolver with your API token. Coolify's documentation calls this "Wildcard SSL certificates".
- Until this is ready, set `useSubdomains: false`. Every store then works at `knackpark.com/s/<store>`.

## 3. Database hardening (recommended)

PostgreSQL ignores Row-Level Security for superusers, and Coolify's default user `postgres` is a superuser. The app always filters by tenant as well, but for database-level isolation connect with a normal role:

```sql
CREATE ROLE knackpark LOGIN PASSWORD 'strong-password';
CREATE DATABASE knackpark OWNER knackpark;
```

Then use `postgres://knackpark:strong-password@<host>:5432/knackpark` in `config.js`. Super admin → Security center shows a green check when this is in place.

## 4. Tenant custom domains

The tenant enters `myshop.com` in **Admin → Domain** and gets the exact records to add:

- `A @ → serverIp` and `CNAME www → cnameTarget` (or a CNAME for a subdomain)
- Optional `TXT _knackpark → token`, for domains behind a proxy

The app checks DNS every few minutes, and the tenant can press **Check now** at any time.

Activation depends on `domains.mode`:

- **`coolify`**: verified domains are added to your Coolify application by API (`PATCH /api/v1/applications/{uuid}`, then a deploy), and Coolify issues SSL automatically. Fill in `domains.coolify.url`, `token` (an API token with write permission) and `appUuid`. Test it once from Super admin → Domains → "Sync all domains to Coolify now".
- **`manual`**: Super admin → Domains shows the full domain list. Paste it into Coolify → Domains, redeploy, then press **Activate**.

## 5. Super admin controls (summary)

- **Plans:** separate prices for monthly, 3-month and yearly billing (leave one empty to hide it), trial days per plan, and every quota: products, storage, orders per month, staff, SMS, custom domains, **images per product, videos per product, videos in the whole store, and max MB per video**. Each feature can be switched on or off per plan.
- **Per-store overrides:** any quota or feature can be changed for one store, along with plan, status and expiry (or "extend by days").
- **Trial:** a platform default (Platform settings) that each plan can override.
- **Expiry:** when a store's plan ends and the grace period passes (Platform settings → grace days; use 0 for an instant lock), the storefront shows the **lock page**. There are 3 designs (Under construction, Maintenance, Minimal), each with your own title and message, and each store can have its own. You can also lock or unlock any store with one button.
- **Payments:** tenants submit bKash/Nagad TrxIDs for the period they choose. You approve them and the store is extended by 30, 90 or 365 days × the number of periods. Cash and bank payments can be recorded manually.

## 6. Languages and product images

- **Store language:** each store owner picks **English**, **বাংলা** or **both** (an EN | বাংলা switch for customers) at signup or in Admin → Settings → Language. All storefront text is translated, and Bangla shows Bangla digits (৳১,২৫০). In "both" mode, products, categories, banners, pages, the hero and store texts get extra Bangla fields; an empty Bangla field shows the English text.
- **Sample catalog:** all 98 themes come with sample products in English and Bangla.
- **Demo images:** every new store gets real WebP files drawn in its theme colors (`src/art.js`): 3 photos per sample product, a picture per category, 3 hero slides, 2 middle slides and a category-page slide. They are ordinary uploads, so owners can edit or replace them. Products without photos show a matching drawn illustration.

## 6b. Speed, media and analytics (v1.3)

- **Images:** every upload becomes WebP in 400 / 800 / up to 1600 px; storefronts use `srcset`, lazy loading and `fetchpriority` on the first slide.
- **Videos:** uploads are converted with ffmpeg (`ffmpeg-static`, installed by npm) to H.264 MP4 (max 1280 px, fast-start) with a WebP cover; they load only on play. YouTube embeds load only when tapped. If ffmpeg cannot run, the original file is kept.
- **Image editor** (Admin → Media library or the crop button on any photo/slide): crop with ratios, rotate, flip, brightness, contrast, saturation, sharpen, plain-background removal, square with padding, resize. Media library shows unused files for cleanup.
- **Sliders:** hero, middle, category-page and product-page sliders (Admin → Banners & sliders), plus a swipeable product row per category. Swipe, arrows, dots, autoplay with pause.
- **Customization:** home section order, hero mode, header layout (left / centered, sticky), announcement colors, card image shape, products per row, quick add button, slide speed.
- **Analytics:** server-side, per day (visitors, views, product views, add to cart, checkouts, orders, revenue, sources incl. utm_source, devices, top pages/products), CSV export, super admin traffic overview. GA4 and GTM IDs in Settings → Marketing send `view_item`, `add_to_cart`, `begin_checkout` and `purchase`.
- **Self-hosted fonts and PNG icons** (`public/fonts`, `public/icons`, used through `<i class="ico i-name">`); no emoji in the UI.
- **Caching:** static files 30 days, uploads 1 year (immutable), gzip, store home data cached 30 s and refreshed instantly on any dashboard save.

## 6c. Version 1.4

- **Real demo photos:** paste a free Pexels API key in Super admin → Platform settings → Stock photos. New stores (in the background, signup stays fast), the demo stores and "Refresh sample pictures" then use real photos matching each product, category and slide; otherwise drawings are used. Stores show "Photos: Pexels" while sample photos are used. Your server must reach api.pexels.com and images.pexels.com.
- **Demo stores:** `demoStores: true` in config.js creates `/s/demo` (full store) and `/s/demo-landing` (landing page with a product video) with read-only dashboards (demo@knackpark.com / demo1234), linked from `/demo`.
- **5 landing page designs** for the Single Product plan (Classic, Bold offer, Story, Minimal, Video first), chosen at signup or in Appearance, with a sticky order bar on phones.
- **Upgrades, downgrades, renewals:** unused paid days convert by value into the new plan; same plan extends from the end date; the owner sees the result before paying; landing page ↔ full store switches automatically with all data kept.
- **Copy / move data between stores** (Super admin): catalog with files, reviews, pages, sliders, coupons, design, customers, orders — one transaction, own file copies, limit checks, audit log.
- **Tested:** 212 functional checks, 72 security/cross-store attack checks, 67 pages at 8 screen sizes including phones turned sideways, CSP console check.

## 6d. Version 1.5 — the 56 Baybex stores as themes, with real photos

- The 56 themes are now exactly the 56 Baybex demo stores from ecom.baybex.com: same store names, products, prices (with old/offer prices), categories, Bangla names, and the same 386 real product photos (Pexels, free for commercial use). Data: `src/themes_data.json`.
- New stores are created instantly; the server then downloads each sample product's own photo plus category and slider photos (WebP, 3 sizes), cached in `uploads/_stock`. **No API key needed.** If a photo can't be downloaded the product gets a drawing.
- Super admin → Platform settings → "Check all theme photos now" tests all 386 photos from your server. A Pexels API key is optional (searches photos for renamed sample products).
- Theme gallery and previews show the real photos straight from the Pexels CDN.
- Stores made with an older theme name are moved to the matching new theme on start (e.g. `cosmetics` → `makeup`).

## 6e. Version 1.6 — payments, full super admin control, couriers and business tools

**Signup and billing**
- At signup, owners choose **Start free trial** or **Pay now**. Pay now creates the store as `unpaid`: the owner can set it up, the storefront stays locked until the payment is approved.
- Plan & billing shows the payment methods as cards with number, account type, Copy button, QR code and step-by-step guides in English and বাংলা, plus coupon codes, method charges, screenshot upload and printable invoices.

**Super admin**
- **Payment methods**: bKash, Nagad, Rocket, Upay, bank (add more), with logo, QR, account type, Send Money / Cash Out / Payment / Bank, extra charge %, steps with `{number}` `{amount}` `{action}` `{reference}`.
- **Plan coupons**: percent, fixed or extra days; plan/period limits, total and per-store uses, dates, first payment only.
- **Payments**: proof screenshots, duplicate TrxID warning, date ranges, method filter, totals per method, CSV, invoices, SMS on approve/reject, reject reasons.
- **Website & branding**: brand name, logo, favicon, colours, SEO and share picture, top announcement bar, contact and social links, full landing page editor (sections on/off, hero, numbers, steps, features, reviews, FAQ), custom terms/privacy/refund pages, trial and "Pay now" switches, renewal reminder SMS days.
- **Open admin** button on every store; overview with any date range (revenue, new stores, orders, GMV, visitors).
- **Courier success check across all stores** (counts only).

**Store owners**
- Date bar everywhere: today, yesterday, this/last week, this/last month, 7/30/90 days, this year, all time, custom; grouped by hour/day/week/month, with comparison to the previous period.
- 14 Bangladeshi couriers: Steadfast, Pathao, RedX, CarryBee (API), Paperfly and eCourier (API, beta), Delivery Tiger, Sundarban, SA Paribahan, Janani, Karatoa, AJR, own rider, other (manual). Area dropdowns like the couriers' own panels (Pathao/CarryBee city→zone→area, RedX district→area, built-in Bangladesh district→thana→post office list for the rest), bulk send, status sync, COD received tracking, invoice/slip/sticker printing in bulk.
- Orders: call/WhatsApp/SMS buttons, WhatsApp templates, call result, source, assignee, tags, private notes, duplicate warning, many filters, CSV.
- Fake orders: block by phone, IP or device; duplicate-order stop; max orders per IP; adjustable risk threshold; auto-block after N returns; district/thana at checkout.
- Abandoned carts: follow-up status, notes, call counts, "Make order" from a cart, recovery stats.
- Customers: segments (repeat, VIP, risky, sleeping), tags, notes, devices and IPs.
- Expenses, suppliers & purchases (stock in, supplier dues), net profit and courier reports.

The Bangladesh location list (`src/data/bd_locations.json`) comes from the MIT-licensed `@bangladeshi/bangladesh-address` package.

## 6f. Version 1.7 — marketing & analytics for knackpark.com

Super admin → **Marketing & analytics** (only for the platform website; stores keep their own tracking):
- **Pixels & tracking:** Meta Pixel + Conversion API, GA4 (+ Measurement Protocol), Google Ads, Google Tag Manager, TikTok Pixel + Events API, Pinterest Tag + Conversions API, Microsoft Clarity. Tokens are encrypted. Browser and server share event IDs.
- **Events:** PageView, ViewContent, Lead, CompleteRegistration, StartTrial, InitiateCheckout, Purchase (with amount, sent when a payment is approved, matched to the ad that brought the store).
- **Own analytics:** visitors, visits, funnel, sources, campaigns (UTM), landing/top pages, devices, browsers, systems, referrers, live visitors, visitor journeys, revenue by source. Tables `pa_hits` and `pa_event_log`; history kept 400 days (adjustable).
- **SEO:** per-page titles and descriptions, verification codes (Google, Bing, Facebook, Pinterest, Yandex), structured data, `/sitemap.xml`, `/robots.txt`, canonical links.
- **Ad link builder** and a **server events log** with a "Send test event" button.

## 6h. Version 2.1 — visual editor, portfolio, blog, SEO and analytics for every store

- **Visual editor (Admin → Edit website):** live preview of the real site (desktop / tablet / mobile, English / বাংলা). Click a section in the preview to edit it, click any text to type directly, drag sections to reorder, hide / duplicate / delete, add new sections from a library of 26 types, change colours, fonts, corner style and the menu. Everything is saved as a draft and goes live only when you press **Publish** (Discard and Undo available).
- **26 section types:** hero (text + photo, full-width photo, centred, slider, background video), trust badges, numbers, categories, products, packages with series + type filters (like a wedding studio's price list), flash sale, promo banners, banner slider, category rows, pricing table, gallery / portfolio with filter tabs and lightbox, videos (YouTube / Facebook / mp4), before / after slider, clients, about, features, how it works, team, reviews, FAQ, call to action, offer with countdown, contact + map + message form, latest blog posts, text.
- **Every theme has its own ready-made home page** written for that business (42 service niches + 7 shop categories): about text, features, numbers, team, FAQ and reviews in English and Bangla, plus sample portfolio albums and a blog post.
- **Portfolio (Admin → Portfolio):** albums with photos, YouTube/Facebook videos, type, location and date → /portfolio and /portfolio/<album>.
- **Blog (Admin → Blog):** posts with cover, summary, SEO title/description, draft or published → /blog and /blog/<post>.
- **Inbox (Admin → Inbox):** messages from the contact form (with spam trap and rate limit); each one is a Lead in analytics and Meta Pixel / Conversions API.
- **SEO for every store:** schema.org JSON-LD for the business type (Physician, Dentist, Resort, LegalService, …), Product / Service with price, reviews, breadcrumbs, FAQ, blog posts and galleries; canonical URL, Open Graph and Twitter tags; sitemap now includes portfolio, blog, pages and contact; per-product Google title / description.
- **Analytics for every store:** booking funnel (service views → started booking → bookings), leads, contact messages, WhatsApp and call clicks, utm_campaign report; Meta Pixel / GA4 / TikTok events for bookings, leads and contact clicks. Pixel, GA4 and TikTok are now included in every plan.
- Theme switch from Super admin now really changes the live site (resets the saved design, optional new samples, clears the cache).


## 6i. Version 2.2 — menu bar, invoices & receipts, customer OTP

**Safe update.** Nothing that runs at start-up changes a store's plan, trial, status, settings, design, products or orders. New database columns are added empty (`tenants.customer_otp` = NULL = platform default). A store keeps its old automatic menu until the owner changes the menu in the editor.

* **Menu bar** — Edit website → Menu (or click the bar in the preview): drag to reorder, eye = hide from the menu only (the page and its home-page sections stay), rename (EN/বাংলা), own links (new tab option), "Back to the automatic menu". Style: bar background and line, alignment (left/centre/right/spread), text colour/size/weight/capitals, item background/border/width/roundness, height and spacing, hover effect (colour, underline, pill, box, lift) with hover text/background/border, current-page colours, hide the whole bar. Saved as `store_settings.theme.menu`; new categories appear automatically after the others.
* **Invoices & money receipts** — every order and booking: `/admin/orders/:id/doc?type=invoice|receipt`. Six designs (Classic, Modern, Minimal, Bold, Elegant, Compact), paper A4 / A5 / Letter / 80 mm / 58 mm thermal, English or বাংলা, paid / due / status stamp, amount in words (English and Bangla, lakh/crore), payment method + TrxID, QR code to the online copy, signature line. Print, PDF, image, WhatsApp (customer number filled in, any number can be typed), Gmail / other mail app, copy link, "Share file" on phones. Signed public link for the customer: `/receipt/<id>.<signature>` (also linked from the thank-you and order-tracking pages). Settings → Invoices & receipts: default design and paper, colour, number prefix, what to show, titles, thank-you note, terms, signature label, WhatsApp/e-mail message — with live preview. Bulk print: Orders → tick → Invoices / Receipts.
* **Customer OTP** — off by default. Super admin → Settings → "Store customers: SMS OTP"; per store on the store's page (platform setting / on / off). When off, customers log in to "My account" with their mobile number and any order or booking number, and checkout never asks for a code (an owner's saved checkout-OTP choice is kept for when it is turned on). Owner sign-up OTP is the separate "Require phone OTP at signup" switch.


## 6j. Version 2.3 — admin polish (uploads, notifications, motion), mobile fixes

**Safe update:** no database changes. Tested by building and customising stores on v2.2, then starting v2.3 on the same database: plans, trials, settings, design, products and orders identical, and every storefront page identical.

* **Photo / video picker** on every upload field (products, categories, banners, logo, hero, gallery albums, blog cover, billing screenshot, super-admin logos): drag & drop, instant thumbnails (video frame for videos), remove one before saving, size / type / plan-limit check before uploading (red = will not be accepted).
* **Upload progress**: forms with files are sent with a progress ring and bar (percent, MB), then a "Processing" step while photos are converted, then a tick. Cancel button. If the connection drops the files stay selected and a clear message says to press save again. The server answers the browser's automatic follow-up request with an empty reply (header `X-KP-Upload`), so the "Saved" message appears on the next page.
* **Popup notifications** for every saved / failed action (top-right; top on phones), with icon animation, auto-close timer (pauses on hover) and close button. Save buttons show a spinner while saving.
* **Visual editor**: photo uploads show a progress bar, Publish shows a popup; on phones the editor now fits the screen (Publish always visible, Sections / Style / Menu tabs fit).
* **Fixes**: service themes' contact map made the page 30 px wider than tablets (768–780 px) → white strip beside coloured bars, e.g. a styled menu bar; Blog table and long staff login link overflowed on phones.
* Checked with an automatic overflow scan: all 98 themes (home, shop, contact, product) at 360/390/768/820/1024 px, all store pages incl. cart, checkout and booking, every admin and super-admin page at 360/390/768/1024 px.

## 6o. Version 2.5 — several days & several services in one booking

- **Several days:** in "Package booking (choose a date)" the date box becomes a month calendar — the customer taps every day (not necessarily in a row), each day shows places left / Full / Closed, chosen days appear as chips. Price = price × days; optional discount per service ("from 3 days 10%"). Each day uses one place of that day.
- **Several services:** "Add another service" puts the service + days into a booking list (header icon with count, `/booking-list` page). One details form → one booking number, one total, one advance. Works for package and appointment bookings.
- **Storage:** one `orders` row (kind='booking') with `booking.lines` [{item, date, time, amount}] and `booking_days DATE[]`; one invoice line per service with its dates. Places are counted per line (`UNITS_SQL` in services/booking.js); older bookings are counted exactly as before.
- **Admin:** Settings → Business & bookings: two switches. Service form: "one day only", fewest / most days, discount. Booking page lists every day with "Change" to move one day; list shows "+ N more days"; calendar shows each day; invoice, receipt and SMS show the date range.
- **Existing stores:** both switches OFF (nothing changes until the owner turns them on). New stores: ON.

## 6n. Version 2.4.3 — tenants' own photos

- **iPhone photos (HEIC/HEIF)** are converted on the server (`heic-convert`, pure JS — run `npm install`; the Dockerfile already does). Before, they were refused with a technical error.
- **Slightly damaged phone / WhatsApp JPEGs** (cut-off end, junk after the image) are accepted instead of refused (`failOn: 'none'`).
- Big phone photos are shrunk before re-encoding: a 12 MP photo is processed in < 1 s.
- **Missing file on disk:** never cached by the browser (`no-store`). A missing small size (-400/-800, used by phones) falls back to the full photo; a missing photo shows a neutral placeholder instead of a broken image. Before, one phone could keep an old cached copy while another phone / desktop mode got a 404 — that is why it looked phone-dependent.
- **Super admin → Overview** shows a red warning when recent uploads are missing on the server (usually: Coolify redeploy without the `/app/uploads` volume) with a link to *Photo check*.
- Upload fields accept `.heic/.heif`; the admin shows an "iPhone photo" tile for them (browsers cannot draw HEIC).

## 6m. Version 2.4.2 — theme photos served from our own server

- **Problem:** section pictures of the themes (hero slider, category tiles, about, portfolio, testimonials…) were loaded straight from `images.pexels.com`. On some phones / mobile networks / data-saver browsers that CDN failed, and desktop mode vs mobile mode asked it for different sizes — so photos showed on one phone and not on another.
- **Fix:** every theme photo is now served from KnackPark itself at `/px/<id>/<width>.webp` (`src/services/pximg.js`). The first request downloads the photo once from Pexels, makes all sizes (200–1920 px WebP) and stores them in `uploads/_px` (the persistent volume); afterwards it is a local file with a 1-year cache, even if Pexels is down. Any Pexels link still in stored content or templates is rewritten to `/px/…` when the page is sent.
- After each deploy a background job prepares the photos the existing stores' sections use, so the first visitors never wait.
- Checked: 98 themes × home / shop / contact / product page × iPhone (DPR 3), Android (DPR 2) and desktop — 0 broken, 0 external, 0 blurry images.

## 6l. Version 2.4.1 — photos no longer disappear

- **Cause 1:** the Media library marked photos used in *Edit website* sections, menu, blog, portfolio etc. as "not used"; deleting "not used" files removed photos the website still showed. Now "used" covers every place a store can show a photo, and used files are never deleted (the owner gets a message).
- **Cause 2:** deleting a product / banner / album (or replacing a logo, blog cover) deleted its files even when the same photo was also used somewhere else (e.g. picked from the library for a website section). Now a file is only removed when nothing in the store uses it any more (`usedUploads` / `deleteImages` in `src/services/uploads.js`).
- **Super admin → Photo check:** lists every store's photos whose file is missing on disk. If *all* are missing, the Coolify volume for `/app/uploads` is not set — add it (Persistent Storage → destination `/app/uploads`) before the next redeploy.

## 6k. Version 2.4 — photo framing, search switch in the editor, mobile width fix

- **Photo framing (like a profile photo):** every image upload in the admin (products, banners/sliders, categories, blog covers, favicon, hero, logo, portfolio, editor uploads, super admin branding) opens a framing window. Drag the photo, zoom with the slider / mouse wheel / pinch, Fill frame, Whole photo, Rotate, or "Use as it is". Live previews show exactly how it will look (product card / product page / phone; banners on computer / tablet / phone). Several photos are framed one by one ("Save & next", "Use all as they are"). Framed thumbnails get a ✓ and an "✂ Adjust" button. Files: `public/js/admin-crop.js`, vendored `public/vendor/cropper*`.
- **Search bar on/off** is now also in *Edit website → Menu* (switch + "menu in header / below" buttons, draft → publish). Same setting as *Themes & design*.
- **Mobile right-side blank strip** on product pages came from pasted description HTML with fixed widths; descriptions are now contained (tables scroll, images shrink) and the page never scrolls sideways.
- Existing stores: no data, plan, trial or style changes — verified by an old-vs-new snapshot (DB rows + 40 storefront pages identical).

## 6g. Version 2.0 — service & booking websites (98 themes)

- **42 new service themes** next to the 56 shop themes (98 in total), each with its own real Pexels photos, colours, fonts, Bangla + English text and sample services:
  Weddings & Events (photographer, event management, decor, bridal makeup, catering, convention hall) · Health & Care (doctor, dental, diagnostic, physio, vet, gym) · Beauty & Wellness (parlour, barber, spa, nails, mehendi, yoga) · Education (coaching, skills, IELTS, Quran, driving, music) · Travel & Stays (resort, tours, Hajj/Umrah, car rental, study abroad, guest house) · Home Services (AC, cleaning, pest control, movers, device repair, laundry) · Professionals (portfolio, agency, lawyer, tax, interior, real estate).
- **Five booking modes:** package (date + shift), appointment (date + time slot), stay (check-in/out with room capacity), enroll (batches) and quote request. Each service can override the store's mode.
- **Booking rules in Admin → Settings → Business & bookings:** open days and hours, slot length, bookings per slot / per day, notice time, closed dates, shifts, advance payment (percent or fixed, bKash/Nagad TrxID) or pay later, address, extra questions, confirmation text, terms, auto-confirm.
- **Admin → Bookings:** upcoming / today / need confirming / quote requests / past, month calendar, confirm, complete, no-show, cancel, record payment, reschedule, manual bookings (phone/walk-in), CSV export. Bookings never mix with shop orders.
- **Shop, service or both:** courier, cart and delivery switch off automatically for a service business and come back when the owner picks a shop theme. Meta Pixel + Conversions API on every theme (Schedule, SubmitApplication, Lead for bookings; Purchase for shop orders).
- **Fonts:** 24 English and 7 Bangla fonts (self-hosted), changeable in Admin → Appearance with a live preview.
- **Signup:** step 1 is "Online shop" or "Service & booking website", then the category and a design with its cover photo and a live preview link.
- Database changes are applied automatically on start (`schema.sql`, safe to run again).

## 7. Security built in

- Tenant isolation: `tenant_id` on every row, with PostgreSQL Row-Level Security (FORCE) on all 21 tenant tables, plus app-level filters
- bcrypt password hashes, login lockout after 5 failures, rate limits on login, signup, checkout and OTP
- CSRF token on every form; HttpOnly, SameSite cookies; HSTS; strict Content-Security-Policy with a per-request nonce and `script-src-attr 'none'` (no inline handlers), Permissions-Policy
- Optional two-factor login (TOTP) for store owners/staff and super admins; idle logout (8 h store, 2 h super admin)
- Server-side input cleaning: unexpected arrays/objects reduced, prototype keys dropped, lengths capped; prices always recomputed on the server, so editing requests in the browser changes nothing
- Honeypot fields on public forms and a global per-IP request limit on dynamic pages
- Store owners can download all their data as JSON (My account)
- Uploads are checked by file signature, images re-encoded to WebP (metadata stripped), videos re-encoded to MP4, stored in per-tenant folders and counted against storage quotas
- Script tags and event handlers are stripped from product and page HTML
- Courier keys and Conversion API tokens are encrypted with AES-256-GCM
- Every admin and super-admin action is written to the audit log
- Stock changes run inside locked transactions, so stock never goes negative from double orders

## 8. Updating

Push to Git and redeploy. The schema uses `CREATE TABLE IF NOT EXISTS`, so data is kept.

## 9. Backups

Turn on scheduled backups for the PostgreSQL resource in Coolify, and back up the `/app/uploads` volume.
