// =====================================================================
//  KnackPark configuration — the ONLY file you need to edit.
//  No .env, no .yml. Keep this repository PRIVATE because it holds secrets.
// =====================================================================
module.exports = {
  // 1) Your PostgreSQL connection link (Coolify > your Postgres > "Postgres URL (internal)")
  databaseUrl: 'postgres://postgres:VuWsp3Q4P5CBQFujks9Jyv4QFSGaqFRgcPT13UYG3vyK09PVFffua9nPXH2W59uv@nlstp28ccchwuq4y7qjfprix:5432/postgres',
  databaseSsl: false, // true only if your Postgres requires SSL

  // 2) Port the app listens on (set the same number in Coolify > "Ports Exposes")
  port: 3000,

  // 3) Your main platform domain (without https://). Stores get <name>.knackpark.com
  platformDomain: 'knackpark.com',
  platformName: 'KnackPark',
  // true  = each store opens at https://<store>.knackpark.com (needs wildcard DNS *.knackpark.com)
  // false = each store opens at https://knackpark.com/s/<store> (works with no extra DNS)
  useSubdomains: true,
  // Extra addresses that should open the main site + /superadmin (e.g. the link Coolify generated).
  // Coolify *.sslip.io links already work automatically. Example: ['abc123.your-server.com']
  platformHosts: [],

  // 4) Long random strings. Change them once before going live and never again
  //    (changing encryptionKey makes saved courier/pixel keys unreadable).
  sessionSecret: 'CHANGE_ME_to_a_long_random_string_64_chars_min_xxxxxxxxxxxxxxxxxxxx',
  encryptionKey: 'CHANGE_ME_to_another_long_random_string_32+',

  // 5) First super admin (created on first boot only; change password after login)
  superAdmin: { name: 'Super Admin', email: 'admin@knackpark.com', password: 'ChangeMe@123' },

  // 6) Custom domain connection
  domains: {
    serverIp: '0.0.0.0',               // your VPS public IP — tenants point an A record here
    cnameTarget: 'connect.knackpark.com', // tenants can CNAME here instead (point it to serverIp)
    // How a verified domain is activated:
    //  'coolify' -> the app adds the domain to your Coolify application by API and redeploys
    //  'manual'  -> super admin copies the domain list into Coolify by hand
    mode: 'manual',
    coolify: {
      url: 'https://coolify.your-server.com', // your Coolify dashboard URL
      token: '',                              // Coolify > Keys & Tokens > API tokens (write permission)
      appUuid: ''                             // the KnackPark application's UUID (from its URL in Coolify)
    },
    autoVerifyMinutes: 10 // background re-check of pending domains
  },

  // 7) Optional SMS gateway for OTP and order SMS. Use {number} and {message} placeholders.
  //    Example (BulkSMSBD): 'http://bulksmsbd.net/api/smsapi?api_key=KEY&type=text&number={number}&senderid=SENDER&message={message}'
  sms: { enabled: false, urlTemplate: '' },

  // 8) Optional SMTP is not required; emails are not sent in this version.

  uploadsDir: __dirname + '/uploads',
  maxUploadMb: 8,         // max size of one image upload
  maxVideoMbHard: 200,    // absolute max for one video (each plan has its own lower limit, set by super admin)
  // Two public demo stores (full store + landing page) with read-only demo dashboards,
  // linked from knackpark.com/demo. Login: demo@knackpark.com / demo1234 (changes are switched off).
  demoStores: true,
  trustProxy: true,       // true behind Coolify/Traefik
  devMode: false          // true = show OTP codes on screen when SMS is disabled (testing only)
};
