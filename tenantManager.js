// tenantManager.js - SaaS Multi-Tenant Workspace, Branch, Subscription, Module & Webhook Control Plane
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { hashPassword, validatePasswordStrength } = require('./auth');
const { generateSecureToken } = require('./cryptoUtils');
const { ensureTenantAccountingSetup } = require('./accountingEngine');
const { ensureUniversalSyncSchema, ensureDefaultConnectorForTenant } = require('./universalSyncEngine');
const { SUPPORTED_ACCOUNTING_SOFTWARES } = require('./accountingConnectors');

const STORAGE_ROOT = process.env.PORTAL_STORAGE_ROOT
  ? path.resolve(process.env.PORTAL_STORAGE_ROOT)
  : path.join(__dirname, 'storage', 'tenants');

const MODULE_CATALOG = [
  { key: 'core_billing', name: 'POS Billing & Invoices', locked: true, description: 'Sales invoicing, quotations, customer directory & Khata receipts.' },
  { key: 'gst_compliance', name: 'GST Compliance & GSTR-1', locked: false, description: 'GSTIN validation, HSN/SAC tax split (CGST/SGST/IGST) & GST reports.' },
  { key: 'double_entry_ledger', name: 'Built-In Ledger & Daybook', locked: false, description: 'Cash/Bank register, Trial Balance, receivables & payables.' },
  { key: 'inventory_stock', name: 'Inventory & Stock Control', locked: false, description: 'Physical goods catalog, stock movements, purchase inwarding & low-stock alerts.' },
  { key: 'crm_pipeline', name: 'CRM Leads & Follow-ups', locked: false, description: 'Lead pipeline, follow-ups, service requests, statutory renewals & referrals.' },
  { key: 'whatsapp_inbox', name: 'WhatsApp Business Inbox', locked: false, description: 'WhatsApp customer conversations, consent logs, templates & campaigns.' },
  { key: 'growth_marketing', name: 'Growth & Digital Marketing', locked: false, description: 'Google Business Profile, QR enquiries, SEO pack & Meta Lead Ads.' },
  { key: 'accounting_connector', name: 'External Accounting Sync & Exports', locked: false, description: 'TallyPrime XML agent, Zoho/QuickBooks/Xero/BUSY/Marg/Vyapar/ClearTax connectors.' }
];

const INDUSTRY_PRESETS = {
  retail_shop: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 1, accounting_connector: 1 },
    starterItems: [
      { name: 'General Merchandise Item', sac_code: '9999', item_type: 'good', unit: 'Piece', gst_rate: 18, price: 100, category: 'Retail Goods' },
      { name: 'Counter Packaging / Carry Service', sac_code: '998599', item_type: 'service', unit: 'Service', gst_rate: 18, price: 20, category: 'Counter Services' }
    ]
  },
  service_provider: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 0, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 1, accounting_connector: 1 },
    starterItems: [
      { name: 'Standard Consultation / Service Fee', sac_code: '998399', item_type: 'service', unit: 'Service', gst_rate: 18, price: 500, category: 'Professional Services' },
      { name: 'Document Processing & Filing', sac_code: '998599', item_type: 'service', unit: 'Service', gst_rate: 18, price: 250, category: 'Documentation Services' }
    ]
  },
  traders_distributors: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 0, accounting_connector: 1 },
    starterItems: [
      { name: 'Wholesale Supply Lot', sac_code: '9999', item_type: 'good', unit: 'Box', gst_rate: 18, price: 1500, category: 'Wholesale Inventory' },
      { name: 'Freight & Handling Charges', sac_code: '996511', item_type: 'service', unit: 'Service', gst_rate: 18, price: 300, category: 'Logistics' }
    ]
  },
  professional_firm: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 0, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 0, accounting_connector: 1 },
    starterItems: [
      { name: 'Monthly Advisory Retainer', sac_code: '998231', item_type: 'service', unit: 'Service', gst_rate: 18, price: 2500, category: 'Advisory' },
      { name: 'Compliance & Audit Filing', sac_code: '998222', item_type: 'service', unit: 'Service', gst_rate: 18, price: 1500, category: 'Compliance' }
    ]
  },
  agency_marketing: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 0, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 1, accounting_connector: 1 },
    starterItems: [
      { name: 'Campaign Management Retainer', sac_code: '998361', item_type: 'service', unit: 'Service', gst_rate: 18, price: 5000, category: 'Agency Services' },
      { name: 'Creative & Content Package', sac_code: '998391', item_type: 'service', unit: 'Set', gst_rate: 18, price: 2000, category: 'Creative' }
    ]
  },
  general: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 1, accounting_connector: 1 },
    starterItems: [
      { name: 'Standard Business Service', sac_code: '998599', item_type: 'service', unit: 'Service', gst_rate: 18, price: 200, category: 'Services' },
      { name: 'Standard Product Item', sac_code: '9608', item_type: 'good', unit: 'Piece', gst_rate: 18, price: 100, category: 'Goods' }
    ]
  },
  shop: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 0, accounting_connector: 1 },
    starterItems: [
      { name: 'Shop Product Item', sac_code: '9999', item_type: 'good', unit: 'Piece', gst_rate: 18, price: 100, category: 'Shop Goods' },
      { name: 'Counter Service', sac_code: '998599', item_type: 'service', unit: 'Service', gst_rate: 18, price: 50, category: 'Services' }
    ]
  },
  freelancer: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 0, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 0, accounting_connector: 1 },
    starterItems: [
      { name: 'Project Milestone / Hourly Work', sac_code: '998399', item_type: 'service', unit: 'Project', gst_rate: 18, price: 2000, category: 'Freelance Work' },
      { name: 'Design / Technical Retainer', sac_code: '998314', item_type: 'service', unit: 'Service', gst_rate: 18, price: 5000, category: 'Freelance Work' }
    ]
  },
  consultant: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 0, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 0, accounting_connector: 1 },
    starterItems: [
      { name: 'Consultation Session', sac_code: '998311', item_type: 'service', unit: 'Session', gst_rate: 18, price: 1500, category: 'Consulting' },
      { name: 'Advisory Retainer', sac_code: '998231', item_type: 'service', unit: 'Month', gst_rate: 18, price: 5000, category: 'Consulting' }
    ]
  },
  restaurant: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 0, whatsapp_inbox: 1, growth_marketing: 1, accounting_connector: 1 },
    starterItems: [
      { name: 'Meal / Combo Order', sac_code: '996331', item_type: 'service', unit: 'Plate', gst_rate: 5, price: 250, category: 'Restaurant Menu' },
      { name: 'Beverage / Packed Drink', sac_code: '2202', item_type: 'good', unit: 'Bottle', gst_rate: 12, price: 60, category: 'Beverages' }
    ]
  },
  bakery: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 1, accounting_connector: 1 },
    starterItems: [
      { name: 'Custom Cake / Pastry Box', sac_code: '1905', item_type: 'good', unit: 'Box', gst_rate: 5, price: 500, category: 'Bakery Items' },
      { name: 'Bread & Snacks Item', sac_code: '1905', item_type: 'good', unit: 'Pack', gst_rate: 5, price: 80, category: 'Bakery Items' }
    ]
  },
  small_manufacturer: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 1, whatsapp_inbox: 0, growth_marketing: 0, accounting_connector: 1 },
    starterItems: [
      { name: 'Manufactured Finished Product', sac_code: '9999', item_type: 'good', unit: 'Unit', gst_rate: 18, price: 1200, category: 'Finished Goods' },
      { name: 'Job Work / Fabrication Service', sac_code: '9988', item_type: 'service', unit: 'Job', gst_rate: 18, price: 600, category: 'Job Work' }
    ]
  },
  distributor: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 0, accounting_connector: 1 },
    starterItems: [
      { name: 'Distributor Case / Carton', sac_code: '9999', item_type: 'good', unit: 'Case', gst_rate: 18, price: 2000, category: 'Distribution' }
    ]
  },
  wholesaler: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 0, accounting_connector: 1 },
    starterItems: [
      { name: 'Wholesale Bulk Lot', sac_code: '9999', item_type: 'good', unit: 'Lot', gst_rate: 18, price: 5000, category: 'Wholesale' }
    ]
  },
  trading_business: {
    modules: { core_billing: 1, gst_compliance: 1, double_entry_ledger: 1, inventory_stock: 1, crm_pipeline: 1, whatsapp_inbox: 1, growth_marketing: 0, accounting_connector: 1 },
    starterItems: [
      { name: 'Trading Commodity Item', sac_code: '9999', item_type: 'good', unit: 'Piece', gst_rate: 18, price: 500, category: 'Trading Goods' }
    ]
  }
};

function slugify(name) {
  const base = String(name || 'business')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return base || 'business';
}

function makeUniqueSlug(rawDb, baseName) {
  const base = slugify(baseName);
  let candidate = base;
  let counter = 2;
  while (rawDb.prepare('SELECT id FROM tenants WHERE slug = ?').get(candidate)) {
    candidate = `${base}-${counter}`;
    counter++;
  }
  return candidate;
}

function getTenantStoragePath(tenantUuid, subDir = '', filename = '') {
  const safeUuid = String(tenantUuid || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUuid) throw new Error('Invalid tenant UUID for storage path');
  const tenantRoot = path.resolve(STORAGE_ROOT, safeUuid);
  const targetDir = subDir ? path.resolve(tenantRoot, subDir.replace(/[^a-zA-Z0-9_-]/g, '')) : tenantRoot;
  if (!targetDir.startsWith(tenantRoot)) {
    throw new Error('Path traversal blocked in tenant storage');
  }
  fs.mkdirSync(targetDir, { recursive: true });
  if (!filename) return targetDir;
  const safeFile = path.basename(String(filename));
  const resolved = path.resolve(targetDir, safeFile);
  if (!resolved.startsWith(targetDir)) {
    throw new Error('Path traversal blocked in tenant filename');
  }
  return resolved;
}

/**
 * Create Multi-Tenant Control Plane & SaaS tables idempotently
 */
function ensureMultiTenantControlTables(rawDb) {
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_uuid TEXT UNIQUE NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      business_name TEXT NOT NULL,
      trade_name TEXT DEFAULT '',
      legal_type TEXT DEFAULT 'Proprietorship',
      gstin TEXT DEFAULT '',
      pan TEXT DEFAULT '',
      country TEXT DEFAULT 'India',
      state_name TEXT DEFAULT 'Assam',
      state_code TEXT DEFAULT '',
      currency_code TEXT DEFAULT 'INR',
      timezone TEXT DEFAULT 'Asia/Kolkata',
      logo_url TEXT DEFAULT '',
      primary_color TEXT DEFAULT '#4f46e5',
      tax_regime TEXT DEFAULT 'regular_gst',
      accounting_mode TEXT DEFAULT 'built_in',
      accounting_software TEXT DEFAULT 'universal',
      industry_type TEXT DEFAULT 'general',
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active', -- 'active', 'template', 'suspended'
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tenant_branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      branch_code TEXT NOT NULL,
      branch_name TEXT NOT NULL,
      gstin_override TEXT DEFAULT '',
      state_name TEXT DEFAULT 'Assam',
      state_code TEXT DEFAULT '',
      address TEXT DEFAULT '',
      invoice_prefix TEXT DEFAULT 'INV/',
      next_invoice_num INTEGER NOT NULL DEFAULT 1,
      is_head_office INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tenant_id, branch_code),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tenant_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER UNIQUE NOT NULL,
      plan_code TEXT NOT NULL DEFAULT 'growth',
      billing_cycle TEXT NOT NULL DEFAULT 'monthly',
      seat_limit INTEGER NOT NULL DEFAULT 10,
      branch_limit INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'active',
      trial_ends_at TEXT DEFAULT NULL,
      current_period_end TEXT DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tenant_modules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      module_key TEXT NOT NULL,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      configured_by_role TEXT DEFAULT 'system',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tenant_id, module_key),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tenant_support_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      granted_by_user_id INTEGER NOT NULL,
      platform_admin_user_id INTEGER,
      scope TEXT NOT NULL DEFAULT 'read_only',
      reason TEXT NOT NULL DEFAULT '',
      token_hash TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tenant_settings (
      tenant_id INTEGER PRIMARY KEY,
      shop_name TEXT NOT NULL DEFAULT 'My Business',
      trade_name TEXT DEFAULT 'My Business',
      gstin TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      state_name TEXT DEFAULT 'Assam',
      state_code TEXT DEFAULT '',
      invoice_prefix TEXT DEFAULT 'INV/',
      next_invoice_num INTEGER DEFAULT 1,
      tally_url TEXT DEFAULT 'http://localhost:9000',
      tally_company TEXT DEFAULT '',
      sales_ledger TEXT DEFAULT 'Sales Services',
      output_cgst_ledger TEXT DEFAULT 'Output CGST',
      output_sgst_ledger TEXT DEFAULT 'Output SGST',
      output_igst_ledger TEXT DEFAULT 'Output IGST',
      purchase_ledger TEXT DEFAULT 'Purchase Services',
      input_cgst_ledger TEXT DEFAULT 'Input CGST',
      input_sgst_ledger TEXT DEFAULT 'Input SGST',
      input_igst_ledger TEXT DEFAULT 'Input IGST',
      cash_ledger TEXT DEFAULT 'Cash',
      bank_ledger TEXT DEFAULT 'Bank Account',
      upi_ledger TEXT DEFAULT 'UPI Clearing',
      sales_voucher_type TEXT DEFAULT 'Services Sales',
      purchase_voucher_type TEXT DEFAULT 'Purchase Service',
      round_off_ledger TEXT DEFAULT 'Rounding Off',
      sales_goods_ledger TEXT DEFAULT 'Sales Goods',
      purchase_goods_ledger TEXT DEFAULT 'Purchase Goods',
      bank_ledger_alt TEXT DEFAULT 'Secondary Bank',
      default_customer TEXT DEFAULT 'Walk in Customer',
      receipt_voucher_type TEXT DEFAULT 'Receipt',
      contra_voucher_type TEXT DEFAULT 'Contra',
      wa_phone_number_id TEXT DEFAULT '',
      wa_business_account_id TEXT DEFAULT '',
      wa_access_token TEXT DEFAULT '',
      wa_webhook_verify_token TEXT DEFAULT '',
      auto_sync_enabled INTEGER DEFAULT 1,
      auto_sync_interval_sec INTEGER DEFAULT 60,
      gbp_place_id TEXT DEFAULT '',
      gbp_cid TEXT DEFAULT '',
      gbp_review_url TEXT DEFAULT '',
      gbp_business_name TEXT DEFAULT 'My Business',
      gbp_primary_category TEXT DEFAULT 'Business Service',
      gbp_secondary_categories TEXT DEFAULT '',
      gbp_description TEXT DEFAULT '',
      gbp_maps_url TEXT DEFAULT '',
      gbp_auto_review_request INTEGER DEFAULT 1,
      gbp_review_delay_mins INTEGER DEFAULT 15,
      gbp_rating REAL DEFAULT 5.0,
      gbp_total_reviews INTEGER DEFAULT 0,
      sales_goods_voucher_type TEXT DEFAULT 'Goods Sales',
      purchase_goods_voucher_type TEXT DEFAULT 'Purchase Goods',
      fb_app_id TEXT DEFAULT '',
      fb_app_secret TEXT DEFAULT '',
      fb_page_id TEXT DEFAULT '',
      fb_page_access_token TEXT DEFAULT '',
      fb_verify_token TEXT DEFAULT '',
      fb_daily_budget REAL DEFAULT 150.0,
      wa_ai_bot_enabled INTEGER DEFAULT 1,
      wa_auto_greeting INTEGER DEFAULT 1,
      wa_auto_qualification INTEGER DEFAULT 1,
      default_language TEXT DEFAULT 'en',
      production_domain TEXT DEFAULT '',
      max_daily_budget REAL DEFAULT 200.0,
      approved_daily_budget REAL DEFAULT 100.0,
      budget_admin_approved INTEGER DEFAULT 1,
      encryption_key TEXT DEFAULT '',
      fb_graph_api_version TEXT DEFAULT 'v22.0',
      fb_marketing_api_version TEXT DEFAULT 'v22.0',
      wa_cloud_api_version TEXT DEFAULT 'v22.0',
      fb_ad_account_id TEXT DEFAULT '',
      cloud_gateway_url TEXT DEFAULT '',
      cloud_sync_token TEXT DEFAULT '',
      cloud_mode_enabled INTEGER DEFAULT 0,
      cloud_last_pull_timestamp TEXT DEFAULT '',
      tally_agent_paused INTEGER DEFAULT 0,
      tally_last_sync_time TEXT DEFAULT '',
      default_credit_limit REAL DEFAULT 5000.0,
      quotation_validity_days INTEGER DEFAULT 15,
      quotation_terms TEXT DEFAULT '1. Goods once sold will not be taken back.\n2. Quotation valid for 15 days.\n3. Payment terms: 100% upon invoice generation.',
      daybook_opening_cash REAL DEFAULT 0.0,
      low_stock_threshold REAL DEFAULT 5.0,
      default_payment_mode TEXT DEFAULT 'Cash',
      default_gst_rate REAL DEFAULT 18.0,
      khata_reminder_template TEXT DEFAULT '',
      business_hours_start TEXT DEFAULT '09:00',
      business_hours_end TEXT DEFAULT '19:00',
      business_days TEXT DEFAULT 'Mon,Tue,Wed,Thu,Fri,Sat',
      off_hours_auto_reply INTEGER DEFAULT 1,
      accounting_software TEXT DEFAULT 'universal',
      accounting_webhook_url TEXT DEFAULT '',
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      industry_type TEXT DEFAULT 'general',
      gst_regime TEXT DEFAULT 'regular_gst',
      accounting_mode TEXT DEFAULT 'built_in',
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );
  `);
}

function computeInitialModuleMap(industryType, gstRegime, accountingMode) {
  const preset = INDUSTRY_PRESETS[industryType] || INDUSTRY_PRESETS.general;
  const map = { ...preset.modules };
  if (gstRegime === 'unregistered') map.gst_compliance = 0;
  if (accountingMode === 'built_in') {
    map.double_entry_ledger = 1;
    map.accounting_connector = 1; // Keep export packs accessible while defaulting native
  } else if (accountingMode === 'external_sync' || accountingMode === 'hybrid') {
    map.accounting_connector = 1;
  }
  map.core_billing = 1;
  return map;
}

/**
 * Provision a completely independent tenant workspace with its own admin, branch,
 * module configuration, tenant_settings, and neutral industry starter catalog.
 */
function provisionTenant(rawDb, payload) {
  ensureMultiTenantControlTables(rawDb);
  ensureUniversalSyncSchema(rawDb);

  const businessName = String(payload.business_name || '').trim();
  const fullName = String(payload.full_name || '').trim();
  const username = String(payload.username || '').trim();
  const password = String(payload.password || '');
  const email = String(payload.email || '').trim().toLowerCase();
  const phone = String(payload.phone || '').trim();
  const stateName = String(payload.state_name || 'Assam').trim();
  const gstRegime = ['regular_gst', 'composition', 'unregistered'].includes(payload.gst_regime) ? payload.gst_regime : 'regular_gst';
  const gstin = gstRegime === 'unregistered' ? '' : String(payload.gstin || '').trim().toUpperCase();
  const industryType = INDUSTRY_PRESETS[payload.industry_type] ? payload.industry_type : 'general';
  const accountingMode = ['built_in', 'external_sync', 'hybrid'].includes(payload.accounting_mode) ? payload.accounting_mode : 'built_in';
  const validConnectors = SUPPORTED_ACCOUNTING_SOFTWARES.map(c => c.id);
  const accountingSoftware = accountingMode === 'built_in'
    ? 'universal'
    : (validConnectors.includes(payload.accounting_software) ? payload.accounting_software : 'tally');

  if (!businessName || businessName.length < 2) {
    throw new Error('Business name is required (at least 2 characters).');
  }
  if (!fullName || fullName.length < 2) {
    throw new Error('Administrator full name is required.');
  }
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
    throw new Error('Username must be 3-32 characters (letters, numbers, _, ., -).');
  }
  const pwdCheck = validatePasswordStrength(password);
  if (!pwdCheck.valid) {
    throw new Error(pwdCheck.error);
  }
  if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin)) {
    throw new Error('Invalid GSTIN format (15 characters expected).');
  }

  const tenantUuid = crypto.randomUUID();
  const slug = makeUniqueSlug(rawDb, payload.slug || businessName);
  const stateCode = gstin ? gstin.slice(0, 2) : (stateName.toLowerCase() === 'assam' ? '18' : '');
  const { hash, salt } = hashPassword(password);
  const waToken = generateSecureToken(16);
  const fbToken = generateSecureToken(16);
  const moduleMap = computeInitialModuleMap(industryType, gstRegime, accountingMode);
  const preset = INDUSTRY_PRESETS[industryType] || INDUSTRY_PRESETS.general;

  rawDb.exec('BEGIN IMMEDIATE;');
  let tenantId;
  let branchId;
  let userId;
  try {
    const tIns = rawDb.prepare(`
      INSERT INTO tenants (
        tenant_uuid, slug, business_name, trade_name, gstin, state_name, state_code,
        tax_regime, accounting_mode, accounting_software, industry_type, onboarding_completed, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active')
    `).run(tenantUuid, slug, businessName, businessName, gstin, stateName, stateCode, gstRegime, accountingMode, accountingSoftware, industryType);
    tenantId = Number(tIns.lastInsertRowid);

    const bIns = rawDb.prepare(`
      INSERT INTO tenant_branches (
        tenant_id, branch_code, branch_name, state_name, state_code, invoice_prefix, next_invoice_num, is_head_office, is_active
      ) VALUES (?, 'HO', 'Head Office', ?, ?, 'INV/', 1, 1, 1)
    `).run(tenantId, stateName, stateCode);
    branchId = Number(bIns.lastInsertRowid);

    let trialEnabled = 1;
    let trialDays = 14;
    try {
      const cfg = rawDb.prepare('SELECT free_trial_enabled, default_trial_days FROM saas_platform_settings WHERE id = 1').get();
      if (cfg) {
        trialEnabled = Number(cfg.free_trial_enabled || 0);
        trialDays = Math.max(0, parseInt(cfg.default_trial_days || 14, 10));
      }
    } catch (_) {}

    const initialStatus = trialEnabled && trialDays > 0 ? 'trial' : 'past_due';
    const trialEndsAt = initialStatus === 'trial'
      ? new Date(Date.now() + trialDays * 86400000).toISOString()
      : null;
    rawDb.prepare(`
      INSERT INTO tenant_subscriptions (tenant_id, plan_code, billing_cycle, seat_limit, branch_limit, status, trial_ends_at)
      VALUES (?, 'growth', 'monthly', 10, 5, ?, ?)
    `).run(tenantId, initialStatus, trialEndsAt);

    for (const mod of MODULE_CATALOG) {
      const enabled = mod.locked ? 1 : (moduleMap[mod.key] ? 1 : 0);
      rawDb.prepare(`
        INSERT INTO tenant_modules (tenant_id, module_key, is_enabled, configured_by_role)
        VALUES (?, ?, ?, 'onboarding')
      `).run(tenantId, mod.key, enabled);
    }

    rawDb.prepare(`
      INSERT INTO tenant_settings (
        tenant_id, shop_name, trade_name, gstin, phone, email, state_name, state_code,
        gbp_business_name, accounting_software, accounting_mode, industry_type, gst_regime,
        default_gst_rate, wa_webhook_verify_token, fb_verify_token, onboarding_completed
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
      tenantId, businessName, businessName, gstin, phone, email, stateName, stateCode,
      businessName, accountingSoftware, accountingMode, industryType, gstRegime,
      gstRegime === 'unregistered' ? 0 : 18, waToken, fbToken
    );

    const uIns = rawDb.prepare(`
      INSERT INTO users (
        tenant_id, default_branch_id, platform_role, username, password_hash, salt,
        full_name, role, email, phone, is_active, must_change_password
      ) VALUES (?, ?, 'none', ?, ?, ?, ?, 'admin', ?, ?, 1, 0)
    `).run(tenantId, branchId, username, hash, salt, fullName, email, phone);
    userId = Number(uIns.lastInsertRowid);

    // Seed clean Walk-in Customer & neutral industry starter catalog strictly inside this tenant
    rawDb.prepare(`
      INSERT INTO customers (tenant_id, name, phone, gstin, state, location, category, source, balance_due, consent_opt_in)
      VALUES (?, 'Walk in Customer', '', '', ?, ?, 'Walk-in', 'Counter', 0.0, 1)
    `).run(tenantId, stateName, stateName);

    for (const item of preset.starterItems) {
      rawDb.prepare(`
        INSERT INTO services (
          tenant_id, name, sac_code, hsn_sac_code, gst_rate, default_gross_price,
          item_type, unit, category, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `).run(
        tenantId, item.name, item.sac_code, item.sac_code,
        gstRegime === 'unregistered' ? 0 : item.gst_rate,
        item.price, item.item_type, item.unit, item.category
      );
    }

    // Initialize Chart of Accounts & Open Indian Financial Period for this tenant
    ensureTenantAccountingSetup(rawDb, tenantId);

    // Initialize tenant default accounting connector profile from tenant_settings
    ensureDefaultConnectorForTenant(rawDb, tenantId);

    rawDb.exec('COMMIT;');
  } catch (err) {
    try { rawDb.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  }

  // Provision isolated tenant storage folders
  getTenantStoragePath(tenantUuid, 'invoices');
  getTenantStoragePath(tenantUuid, 'logos');
  getTenantStoragePath(tenantUuid, 'exports');

  const user = rawDb.prepare(`
    SELECT id, tenant_id, default_branch_id as active_branch_id, platform_role,
           username, full_name, role, email, phone, is_active, must_change_password
    FROM users WHERE id = ?
  `).get(userId);
  const tenant = rawDb.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);

  return { tenant, branchId, user, modules: moduleMap };
}

function getTenantContext(rawDb, tenantId, activeBranchId = null) {
  const tenant = rawDb.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant) return null;
  const branches = rawDb.prepare('SELECT * FROM tenant_branches WHERE tenant_id = ? AND is_active = 1 ORDER BY is_head_office DESC, id ASC').all(tenantId);
  const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0] || null;
  const modRows = rawDb.prepare('SELECT module_key, is_enabled FROM tenant_modules WHERE tenant_id = ?').all(tenantId);
  const modules = {};
  for (const m of MODULE_CATALOG) {
    const found = modRows.find(r => r.module_key === m.key);
    modules[m.key] = m.locked ? true : (found ? Boolean(found.is_enabled) : true);
  }
  const subscription = rawDb.prepare('SELECT plan_code, billing_cycle, seat_limit, branch_limit, status FROM tenant_subscriptions WHERE tenant_id = ?').get(tenantId);
  return { tenant, activeBranch, branches, modules, subscription, catalog: MODULE_CATALOG };
}

function isModuleEnabled(rawDb, tenantId, moduleKey) {
  const def = MODULE_CATALOG.find(m => m.key === moduleKey);
  if (def?.locked) return true;
  const row = rawDb.prepare('SELECT is_enabled FROM tenant_modules WHERE tenant_id = ? AND module_key = ?').get(tenantId, moduleKey);
  if (!row) return true; // Default enabled if no override exists yet
  return Number(row.is_enabled) === 1;
}

function setModuleEnabled(rawDb, tenantId, moduleKey, isEnabled, actorRole = 'admin') {
  const def = MODULE_CATALOG.find(m => m.key === moduleKey);
  if (!def) throw new Error(`Unknown module key: ${moduleKey}`);
  if (def.locked && !isEnabled) {
    throw new Error(`Module '${moduleKey}' is core infrastructure and cannot be disabled.`);
  }
  rawDb.prepare(`
    INSERT INTO tenant_modules (tenant_id, module_key, is_enabled, configured_by_role, updated_at)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(tenant_id, module_key) DO UPDATE SET
      is_enabled = excluded.is_enabled,
      configured_by_role = excluded.configured_by_role,
      updated_at = CURRENT_TIMESTAMP
  `).run(tenantId, moduleKey, isEnabled ? 1 : 0, actorRole);
  return getTenantContext(rawDb, tenantId);
}

function resolveWebhookTenant(rawDb, channel, identifier) {
  const val = String(identifier || '').trim();
  if (!val) return null;
  if (channel === 'google_forms') {
    const row = rawDb.prepare(`
      SELECT ts.tenant_id FROM tenant_settings ts
      JOIN tenants t ON ts.tenant_id = t.id
      WHERE t.status = 'active' AND ts.wa_webhook_verify_token = ? AND ts.wa_webhook_verify_token != ''
      LIMIT 1
    `).get(val);
    return row?.tenant_id || null;
  }
  if (channel === 'whatsapp_verify') {
    const row = rawDb.prepare(`
      SELECT ts.tenant_id FROM tenant_settings ts
      JOIN tenants t ON ts.tenant_id = t.id
      WHERE t.status = 'active' AND ts.wa_webhook_verify_token = ? AND ts.wa_webhook_verify_token != ''
      LIMIT 1
    `).get(val);
    return row?.tenant_id || null;
  }
  if (channel === 'whatsapp_phone_id') {
    const row = rawDb.prepare(`
      SELECT ts.tenant_id FROM tenant_settings ts
      JOIN tenants t ON ts.tenant_id = t.id
      WHERE t.status = 'active' AND ts.wa_phone_number_id = ? AND ts.wa_phone_number_id != ''
      LIMIT 1
    `).get(val);
    return row?.tenant_id || null;
  }
  if (channel === 'facebook_verify') {
    const row = rawDb.prepare(`
      SELECT ts.tenant_id FROM tenant_settings ts
      JOIN tenants t ON ts.tenant_id = t.id
      WHERE t.status = 'active' AND ts.fb_verify_token = ? AND ts.fb_verify_token != ''
      LIMIT 1
    `).get(val);
    return row?.tenant_id || null;
  }
  if (channel === 'facebook_page_id') {
    const row = rawDb.prepare(`
      SELECT ts.tenant_id FROM tenant_settings ts
      JOIN tenants t ON ts.tenant_id = t.id
      WHERE t.status = 'active' AND ts.fb_page_id = ? AND ts.fb_page_id != ''
      LIMIT 1
    `).get(val);
    return row?.tenant_id || null;
  }
  if (channel === 'tenant_slug') {
    const row = rawDb.prepare(`SELECT id FROM tenants WHERE slug = ? AND status = 'active' LIMIT 1`).get(val);
    return row?.id || null;
  }
  return null;
}

module.exports = {
  STORAGE_ROOT,
  MODULE_CATALOG,
  INDUSTRY_PRESETS,
  ensureMultiTenantControlTables,
  provisionTenant,
  getTenantContext,
  isModuleEnabled,
  setModuleEnabled,
  resolveWebhookTenant,
  getTenantStoragePath,
  makeUniqueSlug
};
