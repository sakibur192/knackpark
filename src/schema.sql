-- KnackPark schema. Safe to run on every boot (IF NOT EXISTS everywhere).

CREATE TABLE IF NOT EXISTS plans (
  id SERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  price NUMERIC(12,2) NOT NULL DEFAULT 0,
  period_days INT NOT NULL DEFAULT 30,
  max_products INT NOT NULL DEFAULT 1,
  storage_mb INT NOT NULL DEFAULT 500,
  max_orders_month INT NOT NULL DEFAULT 1000,
  max_staff INT NOT NULL DEFAULT 1,
  sms_credits INT NOT NULL DEFAULT 0,
  max_domains INT NOT NULL DEFAULT 1,
  single_product BOOLEAN NOT NULL DEFAULT false,
  features JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_public BOOLEAN NOT NULL DEFAULT true,
  sort INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS themes (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  sort INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tenants (
  id SERIAL PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  owner_name TEXT,
  owner_phone TEXT,
  owner_email TEXT,
  plan_id INT REFERENCES plans(id),
  theme_key TEXT,
  niche TEXT,
  status TEXT NOT NULL DEFAULT 'trial', -- trial | active | suspended | expired
  expires_at TIMESTAMPTZ,
  quota_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  feature_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  sms_used INT NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tenant_domains (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  domain TEXT UNIQUE NOT NULL,
  verify_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | verified | active | failed
  is_primary BOOLEAN NOT NULL DEFAULT false,
  last_check TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS super_admins (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner', -- owner | support | billing
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS platform_payments (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id INT REFERENCES plans(id),
  amount NUMERIC(12,2) NOT NULL,
  method TEXT NOT NULL,
  sender TEXT,
  trx_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  note TEXT,
  reviewed_by INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_trx ON platform_payments(trx_id) WHERE trx_id IS NOT NULL AND status <> 'rejected';

CREATE TABLE IF NOT EXISTS announcements (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT,
  level TEXT NOT NULL DEFAULT 'info',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS login_tokens (
  token TEXT PRIMARY KEY,
  user_id INT NOT NULL,
  tenant_id INT NOT NULL,
  impersonated_by INT,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS otp_codes (
  phone TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT,
  actor_type TEXT NOT NULL, -- super | tenant | system
  actor_id INT,
  actor_name TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_audit_tenant ON audit_logs(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGSERIAL PRIMARY KEY,
  scope TEXT NOT NULL,
  identifier TEXT NOT NULL,
  ip TEXT,
  success BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_login_attempts ON login_attempts(scope, identifier, created_at DESC);

-- ================= Tenant-owned tables (all carry tenant_id) =================

CREATE TABLE IF NOT EXISTS tenant_users (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff', -- owner | staff
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT true,
  last_login TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);

CREATE TABLE IF NOT EXISTS store_settings (
  tenant_id INT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  theme JSONB NOT NULL DEFAULT '{}'::jsonb,
  secrets TEXT -- encrypted JSON (courier keys, CAPI token)
);

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  parent_id INT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  image TEXT,
  sort INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (tenant_id, slug)
);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  category_id INT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  sku TEXT,
  short_desc TEXT,
  description TEXT,
  price NUMERIC(12,2) NOT NULL DEFAULT 0,
  sale_price NUMERIC(12,2),
  cost_price NUMERIC(12,2),
  stock INT NOT NULL DEFAULT 0,
  track_stock BOOLEAN NOT NULL DEFAULT true,
  low_stock_at INT NOT NULL DEFAULT 5,
  allow_preorder BOOLEAN NOT NULL DEFAULT false,
  featured BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active', -- active | hidden
  flash_ends_at TIMESTAMPTZ,
  images JSONB NOT NULL DEFAULT '[]'::jsonb,
  sold_count INT NOT NULL DEFAULT 0,
  is_sample BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug)
);
CREATE INDEX IF NOT EXISTS ix_products_tenant ON products(tenant_id, status);

CREATE TABLE IF NOT EXISTS product_variants (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price NUMERIC(12,2),
  stock INT NOT NULL DEFAULT 0,
  sku TEXT
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id INT NOT NULL,
  variant_id INT,
  change INT NOT NULL,
  reason TEXT NOT NULL,
  ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT,
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT,
  password_hash TEXT,
  points INT NOT NULL DEFAULT 0,
  referral_code TEXT,
  referred_by INT,
  birthday DATE,
  blacklisted BOOLEAN NOT NULL DEFAULT false,
  blacklist_reason TEXT,
  order_count INT NOT NULL DEFAULT 0,
  total_spent NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, phone)
);

CREATE TABLE IF NOT EXISTS coupons (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'percent', -- percent | fixed | cashback
  value NUMERIC(12,2) NOT NULL,
  min_order NUMERIC(12,2) NOT NULL DEFAULT 0,
  max_discount NUMERIC(12,2),
  max_uses INT,
  per_customer INT NOT NULL DEFAULT 1,
  used INT NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_no TEXT NOT NULL,
  customer_id INT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT NOT NULL,
  zone TEXT NOT NULL DEFAULT 'inside',
  note TEXT,
  subtotal NUMERIC(12,2) NOT NULL,
  discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  delivery_charge NUMERIC(12,2) NOT NULL DEFAULT 0,
  total NUMERIC(12,2) NOT NULL,
  cost_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  coupon_code TEXT,
  cashback NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cod',
  payment_status TEXT NOT NULL DEFAULT 'unpaid', -- unpaid | partial | paid
  payment_trx TEXT,
  advance_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', -- pending confirmed processing shipped delivered cancelled returned
  risk_score INT NOT NULL DEFAULT 0,
  risk_notes TEXT,
  courier TEXT,
  tracking_code TEXT,
  consignment_id TEXT,
  handled_by INT,
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, order_no)
);
CREATE INDEX IF NOT EXISTS ix_orders_tenant ON orders(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_orders_phone ON orders(tenant_id, phone);

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INT,
  variant_id INT,
  name TEXT NOT NULL,
  variant_name TEXT,
  price NUMERIC(12,2) NOT NULL,
  cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  qty INT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT,
  by_user TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS abandoned_carts (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  session_key TEXT NOT NULL,
  name TEXT,
  phone TEXT,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total NUMERIC(12,2) NOT NULL DEFAULT 0,
  recovered BOOLEAN NOT NULL DEFAULT false,
  contacted BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, session_key)
);

CREATE TABLE IF NOT EXISTS reviews (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT,
  rating INT NOT NULL,
  body TEXT,
  image TEXT,
  approved BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS banners (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title TEXT,
  subtitle TEXT,
  image TEXT,
  link TEXT,
  position TEXT NOT NULL DEFAULT 'hero', -- hero | promo
  sort INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS pages (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  body TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (tenant_id, slug)
);

CREATE TABLE IF NOT EXISTS media_files (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  bytes BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sms_logs (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT,
  phone TEXT,
  message TEXT,
  ok BOOLEAN,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ticket_messages (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ticket_id INT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  from_super BOOLEAN NOT NULL DEFAULT false,
  author TEXT,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS session (
  sid VARCHAR NOT NULL PRIMARY KEY,
  sess JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_session_expire ON session(expire);

-- ===== v1.1: billing periods, trial per plan, media limits, videos, lock page =====
ALTER TABLE plans ADD COLUMN IF NOT EXISTS price_quarterly NUMERIC(12,2);
ALTER TABLE plans ADD COLUMN IF NOT EXISTS price_yearly NUMERIC(12,2);
ALTER TABLE plans ADD COLUMN IF NOT EXISTS monthly_enabled BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS trial_days INT;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS max_images_per_product INT NOT NULL DEFAULT 8;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS max_videos_per_product INT NOT NULL DEFAULT 1;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS max_videos_total INT NOT NULL DEFAULT 20;
ALTER TABLE plans ADD COLUMN IF NOT EXISTS video_max_mb INT NOT NULL DEFAULT 30;
ALTER TABLE products ADD COLUMN IF NOT EXISTS videos JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS period TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS lock_design TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS lock_title TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS lock_message TEXT;

-- ===== v1.2: Bangla / English / both =====
ALTER TABLE products ADD COLUMN IF NOT EXISTS name_bn TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS short_desc_bn TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS description_bn TEXT;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS name_bn TEXT;
ALTER TABLE banners ADD COLUMN IF NOT EXISTS title_bn TEXT;
ALTER TABLE banners ADD COLUMN IF NOT EXISTS subtitle_bn TEXT;
ALTER TABLE pages ADD COLUMN IF NOT EXISTS title_bn TEXT;
ALTER TABLE pages ADD COLUMN IF NOT EXISTS body_bn TEXT;

-- ===== v1.3: built-in analytics =====
CREATE TABLE IF NOT EXISTS analytics_daily (
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  views INT NOT NULL DEFAULT 0,
  visitors INT NOT NULL DEFAULT 0,
  product_views INT NOT NULL DEFAULT 0,
  add_to_cart INT NOT NULL DEFAULT 0,
  checkouts INT NOT NULL DEFAULT 0,
  orders INT NOT NULL DEFAULT 0,
  revenue NUMERIC(14,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, day)
);
CREATE TABLE IF NOT EXISTS analytics_keys (
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  count INT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, day, kind, key)
);
CREATE TABLE IF NOT EXISTS analytics_visitors (
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  vhash TEXT NOT NULL,
  PRIMARY KEY (tenant_id, day, vhash)
);
ALTER TABLE banners ADD COLUMN IF NOT EXISTS category_id INT;
ALTER TABLE tenant_users ADD COLUMN IF NOT EXISTS totp_secret TEXT;
ALTER TABLE super_admins ADD COLUMN IF NOT EXISTS totp_secret TEXT;
CREATE INDEX IF NOT EXISTS ix_categories_tenant ON categories(tenant_id, active);
CREATE INDEX IF NOT EXISTS ix_banners_tenant ON banners(tenant_id, active, position);
CREATE INDEX IF NOT EXISTS ix_reviews_product ON reviews(tenant_id, product_id, approved);

-- ===================== v1.4 =====================
ALTER TABLE media_files ADD COLUMN IF NOT EXISTS credit TEXT;
CREATE TABLE IF NOT EXISTS stock_searches (
  query TEXT PRIMARY KEY,
  results JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE banners ADD COLUMN IF NOT EXISTS is_sample BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_sample BOOLEAN NOT NULL DEFAULT false;

-- ===================== v1.6: payments, branding, couriers, business tools =====================
CREATE TABLE IF NOT EXISTS platform_pay_methods (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'mobile',        -- mobile | bank | other
  action TEXT NOT NULL DEFAULT 'send_money',  -- send_money | cash_out | payment | bank_transfer | other
  account_type TEXT,                          -- Personal | Agent | Merchant
  number TEXT,
  account_name TEXT,
  bank_name TEXT,
  branch TEXT,
  routing TEXT,
  fee_percent NUMERIC(6,2) NOT NULL DEFAULT 0,
  color TEXT,
  logo TEXT,
  qr TEXT,
  steps_en TEXT,
  steps_bn TEXT,
  note_en TEXT,
  note_bn TEXT,
  require_screenshot BOOLEAN NOT NULL DEFAULT false,
  require_sender BOOLEAN NOT NULL DEFAULT true,
  enabled BOOLEAN NOT NULL DEFAULT true,
  sort INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS platform_coupons (
  id SERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  type TEXT NOT NULL DEFAULT 'percent',       -- percent | fixed | days
  value NUMERIC(12,2) NOT NULL DEFAULT 0,
  plan_ids INT[],
  periods TEXT[],
  max_uses INT,
  used INT NOT NULL DEFAULT 0,
  per_tenant INT NOT NULL DEFAULT 1,
  first_payment_only BOOLEAN NOT NULL DEFAULT false,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  note TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS method_id INT;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS screenshot TEXT;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS discount NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS fee NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS bonus_days INT NOT NULL DEFAULT 0;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS invoice_no TEXT;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS qty INT NOT NULL DEFAULT 1;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS ip TEXT;
ALTER TABLE platform_payments ADD COLUMN IF NOT EXISTS admin_note TEXT;
CREATE INDEX IF NOT EXISTS ix_platform_payments_tenant ON platform_payments(tenant_id, created_at DESC);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS start_choice TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS tags TEXT;

CREATE TABLE IF NOT EXISTS courier_cache (
  courier TEXT NOT NULL,
  key TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '[]'::jsonb,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (courier, key)
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS district TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS thana TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS area TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'website';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tags TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS courier_status TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS courier_meta JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS courier_charge NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cod_received BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS device_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS assigned_to INT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS call_status TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS admin_note TEXT;
CREATE INDEX IF NOT EXISTS ix_orders_status ON orders(tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_orders_phone_all ON orders(phone);

ALTER TABLE customers ADD COLUMN IF NOT EXISTS note TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS tags TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS district TEXT;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS last_order_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS blocklist (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,          -- phone | ip | device
  value TEXT NOT NULL,
  reason TEXT,
  hits INT NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, value)
);

ALTER TABLE abandoned_carts ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'new';
ALTER TABLE abandoned_carts ADD COLUMN IF NOT EXISTS note TEXT;
ALTER TABLE abandoned_carts ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE abandoned_carts ADD COLUMN IF NOT EXISTS ip TEXT;
ALTER TABLE abandoned_carts ADD COLUMN IF NOT EXISTS order_id INT;
ALTER TABLE abandoned_carts ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE abandoned_carts ADD COLUMN IF NOT EXISTS contacted_at TIMESTAMPTZ;
ALTER TABLE abandoned_carts ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day DATE NOT NULL DEFAULT CURRENT_DATE,
  category TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  method TEXT,
  note TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_expenses_tenant ON expenses(tenant_id, day DESC);
CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS purchases (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  supplier_id INT,
  ref TEXT,
  day DATE NOT NULL DEFAULT CURRENT_DATE,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total NUMERIC(12,2) NOT NULL DEFAULT 0,
  paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  note TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS supplier_payments (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  supplier_id INT NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  day DATE NOT NULL DEFAULT CURRENT_DATE,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===================== v1.7: platform marketing & self analytics (knackpark.com only) =====================
CREATE TABLE IF NOT EXISTS pa_hits (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  vid TEXT NOT NULL,
  sid TEXT,
  kind TEXT NOT NULL DEFAULT 'pageview',   -- pageview | lead | signup | trial | checkout | purchase | click
  path TEXT,
  title TEXT,
  ref_host TEXT,
  source TEXT,
  medium TEXT,
  campaign TEXT,
  content TEXT,
  term TEXT,
  device TEXT,
  browser TEXT,
  os TEXT,
  country TEXT,
  is_new BOOLEAN NOT NULL DEFAULT false,
  value NUMERIC(12,2) NOT NULL DEFAULT 0,
  tenant_id INT
);
CREATE INDEX IF NOT EXISTS ix_pa_hits_at ON pa_hits(at);
CREATE INDEX IF NOT EXISTS ix_pa_hits_vid ON pa_hits(vid, at);
CREATE INDEX IF NOT EXISTS ix_pa_hits_kind ON pa_hits(kind, at);
CREATE TABLE IF NOT EXISTS pa_event_log (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  channel TEXT NOT NULL,     -- meta | tiktok | pinterest | ga4
  event TEXT NOT NULL,
  ok BOOLEAN NOT NULL,
  status INT,
  message TEXT,
  tenant_id INT
);
CREATE INDEX IF NOT EXISTS ix_pa_event_log_at ON pa_event_log(at DESC);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS attribution JSONB NOT NULL DEFAULT '{}'::jsonb;

-- ===== v2.0: service businesses & bookings =====
-- products.item_type: 'product' (sold through the cart, delivered by courier) or 'service' (booked online)
ALTER TABLE products ADD COLUMN IF NOT EXISTS item_type TEXT NOT NULL DEFAULT 'product';
-- booking details of a service: {mode, unit, unit_bn, unit_label, minutes, includes[], includes_bn[], batches[], capacity, qty, min_qty, por, at_home}
ALTER TABLE products ADD COLUMN IF NOT EXISTS booking JSONB NOT NULL DEFAULT '{}'::jsonb;
-- orders.kind: 'order' (cart checkout) or 'booking' (service booking)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'order';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS booking JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS booking_date DATE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS booking_end DATE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS booking_time TEXT;
CREATE INDEX IF NOT EXISTS ix_orders_booking ON orders(tenant_id, kind, booking_date);

-- ===== v2.1: page builder, portfolio, blog, contact inbox, richer analytics =====
CREATE TABLE IF NOT EXISTS albums (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  title_bn TEXT,
  slug TEXT NOT NULL,
  kind TEXT,            -- album type used by the filter tabs, e.g. Photography / Cinematography
  kind_bn TEXT,
  description TEXT,
  description_bn TEXT,
  images JSONB NOT NULL DEFAULT '[]'::jsonb,
  videos JSONB NOT NULL DEFAULT '[]'::jsonb,
  event_date DATE,
  location TEXT,
  featured BOOLEAN NOT NULL DEFAULT false,
  sort INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  is_sample BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug)
);
CREATE TABLE IF NOT EXISTS posts (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  title_bn TEXT,
  slug TEXT NOT NULL,
  excerpt TEXT,
  excerpt_bn TEXT,
  body TEXT,
  body_bn TEXT,
  cover TEXT,
  tags TEXT,
  meta_title TEXT,
  meta_description TEXT,
  status TEXT NOT NULL DEFAULT 'published', -- published | draft
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  views INT NOT NULL DEFAULT 0,
  is_sample BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug)
);
CREATE INDEX IF NOT EXISTS ix_posts_pub ON posts(tenant_id, status, published_at DESC);
CREATE TABLE IF NOT EXISTS contact_messages (
  id SERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  subject TEXT,
  message TEXT NOT NULL,
  page TEXT,
  source TEXT,
  status TEXT NOT NULL DEFAULT 'new', -- new | read | replied | spam
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_contact_messages ON contact_messages(tenant_id, status, created_at DESC);
ALTER TABLE products ADD COLUMN IF NOT EXISTS meta_title TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS meta_description TEXT;
ALTER TABLE analytics_daily ADD COLUMN IF NOT EXISTS bookings INT NOT NULL DEFAULT 0;
ALTER TABLE analytics_daily ADD COLUMN IF NOT EXISTS booking_starts INT NOT NULL DEFAULT 0;
ALTER TABLE analytics_daily ADD COLUMN IF NOT EXISTS leads INT NOT NULL DEFAULT 0;
ALTER TABLE analytics_daily ADD COLUMN IF NOT EXISTS whatsapp_clicks INT NOT NULL DEFAULT 0;
ALTER TABLE analytics_daily ADD COLUMN IF NOT EXISTS call_clicks INT NOT NULL DEFAULT 0;
ALTER TABLE analytics_daily ADD COLUMN IF NOT EXISTS messages INT NOT NULL DEFAULT 0;

-- plans are offered to online shops, service & booking websites, or both
ALTER TABLE plans ADD COLUMN IF NOT EXISTS for_kind TEXT NOT NULL DEFAULT 'shop';

-- v2.2: customer OTP is decided by the super admin (NULL = platform setting)
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS customer_otp TEXT;

-- ===== v2.5: several days / services in one booking =====
-- all booked days of a booking with lines (booking->'lines'); NULL for normal one-day bookings
ALTER TABLE orders ADD COLUMN IF NOT EXISTS booking_days DATE[];
CREATE INDEX IF NOT EXISTS orders_booking_days_idx ON orders USING GIN (booking_days) WHERE booking_days IS NOT NULL;
