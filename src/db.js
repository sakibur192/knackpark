const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const config = require('../config');

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  max: 20
});
pool.on('error', (e) => console.error('[db] idle client error', e.message));

// Tables that belong to a tenant. Row-Level Security is enabled on all of them.
const TENANT_TABLES = [
  'tenant_users', 'store_settings', 'categories', 'products', 'product_variants',
  'inventory_movements', 'customers', 'coupons', 'orders', 'order_items', 'order_events',
  'abandoned_carts', 'reviews', 'banners', 'pages', 'media_files', 'support_tickets', 'ticket_messages',
  'analytics_daily', 'analytics_keys', 'analytics_visitors',
  'blocklist', 'expenses', 'suppliers', 'purchases', 'supplier_payments', 'albums', 'posts', 'contact_messages'
];

async function runInContext(settings, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [k, v] of Object.entries(settings)) {
      await client.query('SELECT set_config($1, $2, true)', [k, String(v)]);
    }
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw e;
  } finally {
    client.release();
  }
}

// Platform query (platform tables only: tenants, plans, themes ...)
const q = (sql, params) => pool.query(sql, params);

// Super-admin query: may read every tenant's rows (RLS bypass flag).
const sq = (sql, params) => runInContext({ 'app.bypass': 'on' }, (c) => c.query(sql, params));
const stx = (fn) => runInContext({ 'app.bypass': 'on' }, fn);

// Tenant-scoped database handle. Every query runs with app.tenant_id set,
// so RLS blocks any row of another tenant even if a query forgets a filter.
function forTenant(tenantId) {
  const tid = parseInt(tenantId, 10);
  if (!tid) throw new Error('tenant id required');
  return {
    tenantId: tid,
    q: (sql, params) => runInContext({ 'app.tenant_id': tid }, (c) => c.query(sql, params)),
    one: async (sql, params) => (await runInContext({ 'app.tenant_id': tid }, (c) => c.query(sql, params))).rows[0] || null,
    tx: (fn) => runInContext({ 'app.tenant_id': tid }, fn)
  };
}

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
  for (const t of TENANT_TABLES) {
    await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
    await pool.query(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`);
    const exists = await pool.query(
      `SELECT 1 FROM pg_policies WHERE tablename=$1 AND policyname='tenant_isolation'`, [t]);
    if (!exists.rowCount) {
      await pool.query(`CREATE POLICY tenant_isolation ON ${t}
        USING (current_setting('app.bypass', true) = 'on'
               OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)
        WITH CHECK (current_setting('app.bypass', true) = 'on'
               OR tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)`);
    }
  }
  const r = await pool.query(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`);
  const role = r.rows[0] || {};
  if (role.rolsuper || role.rolbypassrls) {
    console.warn('[db] WARNING: the database user is a superuser/BYPASSRLS role, so PostgreSQL ignores Row-Level Security.');
    console.warn('[db]          The app still filters every query by tenant_id. For full database-level isolation,');
    console.warn('[db]          connect with a normal role (see README "Hardening").');
  }
}

module.exports = { pool, q, sq, stx, forTenant, migrate, TENANT_TABLES };
