// migrations/phase2_multitenant_migration.js
// Transactional migration upgrading all 52 single-tenant tables into a strict multi-tenant SaaS schema.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { ensureMultiTenantControlTables, MODULE_CATALOG } = require('../tenantManager');
const { BRANCH_TABLES } = require('../tenantDb');
const { performBackup } = require('../backup_db');

// 22 tables whose global UNIQUE / PRIMARY KEY constraints must become tenant-scoped
const REBUILD_SPECS = {
  users: `CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER,
    default_branch_id INTEGER DEFAULT NULL,
    platform_role TEXT NOT NULL DEFAULT 'none',
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'staff',
    email TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    failed_login_count INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT DEFAULT NULL,
    last_login_at TEXT DEFAULT NULL,
    UNIQUE(tenant_id, username)
  )`,
  customers: `CREATE TABLE customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    phone TEXT DEFAULT '',
    gstin TEXT DEFAULT '',
    balance_due REAL DEFAULT 0.0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    email TEXT DEFAULT '',
    address TEXT DEFAULT '',
    location TEXT DEFAULT 'Assam',
    segment TEXT DEFAULT 'Regular',
    consent_opt_in INTEGER DEFAULT 1,
    consent_date TEXT,
    opt_out_date TEXT,
    total_spent REAL DEFAULT 0.0,
    last_visit_date TEXT,
    credit_limit REAL DEFAULT 5000.0,
    notes TEXT DEFAULT '',
    whatsapp_number TEXT DEFAULT '',
    state TEXT DEFAULT 'Assam',
    category TEXT DEFAULT 'Regular',
    source TEXT DEFAULT 'Walk-in',
    next_follow_up_date TEXT DEFAULT NULL,
    consent_source TEXT DEFAULT 'Direct Counter',
    marketing_consent INTEGER DEFAULT 1,
    UNIQUE(tenant_id, name)
  )`,
  services: `CREATE TABLE services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    sac_code TEXT NOT NULL,
    gst_rate REAL NOT NULL DEFAULT 18.0,
    default_gross_price REAL NOT NULL DEFAULT 150.0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    item_type TEXT DEFAULT 'service',
    unit TEXT DEFAULT 'Pcs',
    stock_quantity REAL DEFAULT 0.0,
    purchase_price REAL DEFAULT 0.0,
    min_stock_alert REAL DEFAULT 5.0,
    category TEXT DEFAULT 'General',
    available_states_json TEXT DEFAULT '["All India"]',
    required_documents_json TEXT DEFAULT '[]',
    follow_up_rules_json TEXT DEFAULT '{}',
    renewal_interval_days INTEGER DEFAULT 0,
    promotional_price REAL DEFAULT 0.0,
    service_lead_form_id TEXT DEFAULT '',
    code TEXT,
    description TEXT,
    hsn_sac_code TEXT,
    UNIQUE(tenant_id, name)
  )`,
  sales: `CREATE TABLE sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    branch_id INTEGER DEFAULT 1,
    invoice_no TEXT NOT NULL,
    invoice_date TEXT NOT NULL,
    customer_name TEXT NOT NULL DEFAULT 'Counter Customer',
    customer_phone TEXT DEFAULT '',
    customer_gstin TEXT DEFAULT '',
    customer_state TEXT DEFAULT 'Assam',
    is_interstate INTEGER DEFAULT 0,
    pricing_type TEXT DEFAULT 'inclusive',
    taxable_amount REAL NOT NULL,
    cgst_amount REAL NOT NULL,
    sgst_amount REAL NOT NULL,
    igst_amount REAL NOT NULL,
    round_off REAL DEFAULT 0.0,
    total_amount REAL NOT NULL,
    payment_mode TEXT NOT NULL DEFAULT 'Cash',
    notes TEXT DEFAULT '',
    tally_synced INTEGER DEFAULT 0,
    tally_sync_time TEXT DEFAULT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    bank_account TEXT DEFAULT 'Bank Account',
    tally_guid TEXT DEFAULT '',
    tally_voucher_number TEXT DEFAULT '',
    sync_error TEXT DEFAULT '',
    quotation_id INTEGER,
    is_demo INTEGER NOT NULL DEFAULT 0,
    tally_sync_mode TEXT NOT NULL DEFAULT 'not_synced',
    customer_id INTEGER REFERENCES customers(id),
    invoice_type TEXT DEFAULT 'Tax Invoice',
    amount_received REAL DEFAULT 0.0,
    balance_due REAL DEFAULT 0.0,
    payment_status TEXT DEFAULT 'Paid',
    place_of_supply TEXT,
    pdf_path TEXT,
    pdf_generated_at DATETIME,
    UNIQUE(tenant_id, invoice_no)
  )`,
  crm_quotations: `CREATE TABLE crm_quotations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    branch_id INTEGER DEFAULT 1,
    quote_no TEXT NOT NULL,
    lead_id INTEGER,
    customer_name TEXT NOT NULL,
    customer_phone TEXT DEFAULT '',
    customer_email TEXT DEFAULT '',
    customer_gstin TEXT DEFAULT '',
    taxable_amount REAL NOT NULL DEFAULT 0.0,
    gst_amount REAL NOT NULL DEFAULT 0.0,
    total_amount REAL NOT NULL DEFAULT 0.0,
    items_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'Draft',
    valid_until TEXT,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    discount_amount REAL DEFAULT 0.0,
    terms_conditions TEXT DEFAULT '',
    customer_id INTEGER REFERENCES customers(id),
    is_walkin INTEGER DEFAULT 0,
    pricing_type TEXT DEFAULT 'exclusive',
    customer_state TEXT DEFAULT 'Assam',
    is_interstate INTEGER DEFAULT 0,
    cgst_amount REAL DEFAULT 0.0,
    sgst_amount REAL DEFAULT 0.0,
    igst_amount REAL DEFAULT 0.0,
    round_off REAL DEFAULT 0.0,
    payment_terms TEXT,
    converted_invoice_id INTEGER REFERENCES sales(id),
    converted_at DATETIME,
    UNIQUE(tenant_id, quote_no),
    FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE SET NULL
  )`,
  service_requests: `CREATE TABLE service_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    branch_id INTEGER DEFAULT 1,
    request_no TEXT NOT NULL,
    customer_id INTEGER,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    customer_email TEXT DEFAULT '',
    service_id INTEGER,
    service_name TEXT NOT NULL,
    details TEXT DEFAULT '',
    preferred_date TEXT,
    priority TEXT DEFAULT 'Normal',
    assigned_to TEXT DEFAULT 'Unassigned',
    status TEXT DEFAULT 'New',
    source TEXT DEFAULT 'WhatsApp',
    lead_id INTEGER,
    internal_notes TEXT DEFAULT '',
    history_json TEXT DEFAULT '[]',
    completed_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, request_no),
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
    FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE SET NULL
  )`,
  crm_referrals: `CREATE TABLE crm_referrals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    referrer_type TEXT NOT NULL DEFAULT 'customer',
    referrer_customer_id INTEGER DEFAULT NULL,
    referrer_name TEXT NOT NULL,
    referrer_phone TEXT DEFAULT '',
    referral_code TEXT NOT NULL,
    referred_leads_count INTEGER DEFAULT 0,
    converted_count INTEGER DEFAULT 0,
    reward_notes TEXT DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, referral_code),
    FOREIGN KEY (referrer_customer_id) REFERENCES customers(id) ON DELETE SET NULL
  )`,
  lead_campaigns: `CREATE TABLE lead_campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    campaign_code TEXT NOT NULL,
    name TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'WhatsApp',
    item_type TEXT NOT NULL DEFAULT 'service',
    service_category TEXT DEFAULT 'General',
    delivery_type TEXT DEFAULT 'online',
    target_states_json TEXT DEFAULT '["Assam","Meghalaya","Arunachal Pradesh","Manipur","Mizoram","Nagaland","Tripura","Sikkim"]',
    utm_source TEXT DEFAULT '',
    utm_medium TEXT DEFAULT '',
    utm_campaign TEXT DEFAULT '',
    is_free INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, campaign_code)
  )`,
  facebook_campaigns: `CREATE TABLE facebook_campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    meta_campaign_id TEXT,
    name TEXT NOT NULL,
    service_category TEXT NOT NULL,
    objective TEXT DEFAULT 'LEAD_GENERATION',
    daily_budget REAL DEFAULT 150.0,
    total_spend REAL DEFAULT 0.0,
    impressions INTEGER DEFAULT 0,
    reach INTEGER DEFAULT 0,
    clicks INTEGER DEFAULT 0,
    leads_count INTEGER DEFAULT 0,
    qualified_leads_count INTEGER DEFAULT 0,
    whatsapp_enquiries_count INTEGER DEFAULT 0,
    conversions_count INTEGER DEFAULT 0,
    revenue_generated REAL DEFAULT 0.0,
    target_states_json TEXT DEFAULT '["Assam","All India"]',
    status TEXT DEFAULT 'ACTIVE',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    recommended_test INTEGER DEFAULT 0,
    UNIQUE(tenant_id, meta_campaign_id)
  )`,
  production_audit_checks: `CREATE TABLE production_audit_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    check_key TEXT,
    title TEXT,
    status TEXT,
    detail TEXT,
    last_checked_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, check_key)
  )`,
  sync_queue: `CREATE TABLE sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    idempotency_key TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    action TEXT NOT NULL DEFAULT 'Create',
    payload_xml TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending',
    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 5,
    error_message TEXT DEFAULT '',
    last_attempt_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    is_demo INTEGER NOT NULL DEFAULT 0,
    tally_sync_mode TEXT NOT NULL DEFAULT 'not_synced',
    claim_id TEXT DEFAULT NULL,
    lease_expires_at TEXT DEFAULT NULL,
    UNIQUE(tenant_id, idempotency_key)
  )`,
  tally_connectors: `CREATE TABLE tally_connectors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    connector_id TEXT NOT NULL,
    machine_name TEXT,
    os_platform TEXT,
    tally_url TEXT DEFAULT 'http://127.0.0.1:9000',
    tally_status TEXT DEFAULT 'UNKNOWN',
    tally_company TEXT,
    last_heartbeat_at DATETIME,
    last_sync_at DATETIME,
    version TEXT DEFAULT '2.0.0',
    status TEXT DEFAULT 'ACTIVE',
    ip_address TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, connector_id)
  )`,
  tally_master_groups: `CREATE TABLE tally_master_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    parent_group TEXT,
    synced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, name)
  )`,
  tally_master_ledgers: `CREATE TABLE tally_master_ledgers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    parent_group TEXT,
    opening_balance REAL DEFAULT 0.0,
    closing_balance REAL DEFAULT 0.0,
    gstin TEXT,
    state TEXT,
    address TEXT,
    phone TEXT,
    synced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, name)
  )`,
  tally_master_stock_items: `CREATE TABLE tally_master_stock_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    parent_group TEXT,
    base_unit TEXT,
    standard_rate REAL DEFAULT 0.0,
    synced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, name)
  )`,
  tally_reports_cache: `CREATE TABLE tally_reports_cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    report_type TEXT NOT NULL,
    as_of_date TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    synced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, report_type, as_of_date)
  )`,
  tally_vouchers: `CREATE TABLE tally_vouchers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    guid TEXT,
    remote_id TEXT,
    voucher_no TEXT NOT NULL,
    voucher_type TEXT NOT NULL,
    voucher_date TEXT NOT NULL,
    party_name TEXT,
    amount REAL DEFAULT 0.0,
    narration TEXT,
    line_entries_json TEXT,
    synced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, guid)
  )`,
  whatsapp_conversations: `CREATE TABLE whatsapp_conversations (
    tenant_id INTEGER NOT NULL DEFAULT 1,
    phone_number TEXT NOT NULL,
    customer_name TEXT DEFAULT '',
    state TEXT DEFAULT 'Assam',
    district TEXT DEFAULT '',
    preferred_language TEXT DEFAULT 'en',
    selected_service_category TEXT DEFAULT '',
    stage TEXT DEFAULT 'INIT',
    human_takeover INTEGER DEFAULT 0,
    last_message_at TEXT DEFAULT CURRENT_TIMESTAMP,
    lead_id INTEGER,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'New',
    assigned_to TEXT DEFAULT 'Unassigned',
    unread_count INTEGER DEFAULT 0,
    internal_notes TEXT DEFAULT '',
    last_message_body TEXT DEFAULT '',
    PRIMARY KEY (tenant_id, phone_number)
  )`,
  whatsapp_templates: `CREATE TABLE whatsapp_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    language TEXT DEFAULT 'en',
    UNIQUE(tenant_id, title)
  )`,
  webhook_dedup_events: `CREATE TABLE webhook_dedup_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    event_id TEXT,
    source TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, event_id)
  )`,
  cloud_inbound_events: `CREATE TABLE cloud_inbound_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    event_source TEXT NOT NULL,
    event_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    signature TEXT,
    pulled_by_local INTEGER DEFAULT 0,
    pulled_at TEXT,
    processed_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    pull_count INTEGER DEFAULT 0,
    status TEXT DEFAULT 'PENDING',
    last_error TEXT DEFAULT '',
    dead_letter_at TEXT,
    delivery_count INTEGER DEFAULT 0,
    processing_failure_count INTEGER DEFAULT 0,
    claim_token TEXT DEFAULT '',
    claimed_by TEXT DEFAULT '',
    lease_until TEXT,
    last_error_at TEXT,
    UNIQUE(tenant_id, event_id)
  )`,
  bank_reconciliations: `CREATE TABLE bank_reconciliations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL DEFAULT 1,
    branch_id INTEGER DEFAULT 1,
    transaction_type TEXT NOT NULL,
    transaction_id INTEGER NOT NULL,
    bank_account TEXT NOT NULL DEFAULT 'Bank Account',
    statement_date TEXT NOT NULL,
    statement_ref TEXT DEFAULT '',
    amount REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'CLEARED',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(tenant_id, transaction_type, transaction_id)
  )`
};

const SIMPLE_TENANT_TABLES = [
  'audit_logs',
  'automation_logs',
  'automation_rules',
  'crm_follow_ups',
  'crm_lead_assignments',
  'crm_lead_interactions',
  'crm_leads',
  'crm_renewals',
  'crm_tasks',
  'customer_consent_logs',
  'customer_payments',
  'customer_reactivations',
  'daybook_adjustments',
  'gbp_posts',
  'gbp_qna',
  'gbp_reviews',
  'promotional_templates',
  'purchases',
  'sale_items',
  'sessions',
  'stock_movements',
  'supplier_payments',
  'tally_logs',
  'tally_reconciliation',
  'tally_sync_audit',
  'verified_backup_logs',
  'whatsapp_campaigns',
  'whatsapp_messages'
];

function migrateDatabaseToMultiTenant(targetDbPath, options = {}) {
  if (!fs.existsSync(targetDbPath)) {
    throw new Error(`Database not found: ${targetDbPath}`);
  }

  if (!options.skipBackup) {
    console.log('[Phase 2 Migration] Creating verified backup...');
    const backup = performBackup();
    if (!backup.success) throw new Error('Pre-Phase-2 backup verification failed');
    console.log('[Phase 2 Migration] Verified backup:', backup.backupFile);
  }

  const db = new DatabaseSync(targetDbPath);
  try {
    ensureMultiTenantControlTables(db);

    const existingTenants = db.prepare('SELECT COUNT(*) as c FROM tenants').get().c;
    const salesCols = db.prepare("PRAGMA table_info('sales')").all().map(c => c.name);
    if (existingTenants > 0 && salesCols.includes('tenant_id')) {
      console.log('[Phase 2 Migration] Schema already multi-tenant. Ensuring indexes...');
      return { alreadyMigrated: true, integrity: db.prepare('PRAGMA integrity_check;').get().integrity_check };
    }

    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');

    // 1. Seed baseline Tenant #1 ('starter-template', status='template') from current settings row
    const legacySettings = db.prepare('SELECT * FROM settings WHERE id = 1').get() || {};
    const templateUuid = crypto.randomUUID();
    db.prepare(`
      INSERT INTO tenants (
        id, tenant_uuid, slug, business_name, trade_name, gstin, state_name, state_code,
        tax_regime, accounting_mode, accounting_software, industry_type, onboarding_completed, status
      ) VALUES (1, ?, 'starter-template', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'template')
    `).run(
      templateUuid,
      legacySettings.shop_name || 'Starter Template',
      legacySettings.trade_name || 'Starter Template',
      legacySettings.gstin || '',
      legacySettings.state_name || 'Assam',
      legacySettings.state_code || '18',
      legacySettings.gst_regime || 'regular_gst',
      legacySettings.accounting_mode || 'built_in',
      legacySettings.accounting_software || 'universal',
      legacySettings.industry_type || 'general'
    );

    db.prepare(`
      INSERT INTO tenant_branches (
        id, tenant_id, branch_code, branch_name, state_name, state_code, address, invoice_prefix, next_invoice_num, is_head_office, is_active
      ) VALUES (1, 1, 'HO', 'Head Office', ?, ?, ?, ?, ?, 1, 1)
    `).run(
      legacySettings.state_name || 'Assam',
      legacySettings.state_code || '18',
      legacySettings.address || '',
      legacySettings.invoice_prefix || 'INV/',
      legacySettings.next_invoice_num || 1
    );

    db.prepare(`INSERT INTO tenant_subscriptions (tenant_id, plan_code, status) VALUES (1, 'starter', 'template')`).run();
    for (const mod of MODULE_CATALOG) {
      db.prepare(`INSERT INTO tenant_modules (tenant_id, module_key, is_enabled, configured_by_role) VALUES (1, ?, 1, 'migration')`).run(mod.key);
    }

    // Copy all columns from settings WHERE id=1 into tenant_settings (tenant_id=1)
    const tsCols = db.prepare("PRAGMA table_info('tenant_settings')").all().map(c => c.name);
    const copyCols = tsCols.filter(c => c !== 'tenant_id' && Object.prototype.hasOwnProperty.call(legacySettings, c));
    db.prepare(`
      INSERT INTO tenant_settings (tenant_id, ${copyCols.join(', ')})
      VALUES (1, ${copyCols.map(() => '?').join(', ')})
    `).run(...copyCols.map(c => legacySettings[c]));

    // 2. Rebuild the 22 tables whose unique/PK constraints must become tenant-scoped
    for (const [tbl, createSql] of Object.entries(REBUILD_SPECS)) {
      const existingCols = db.prepare(`PRAGMA table_info("${tbl}")`).all().map(c => c.name);
      const tmpName = `${tbl}__p2_tmp`;
      const createTmpSql = createSql.replace(new RegExp(`^CREATE TABLE ${tbl}\\b`), `CREATE TABLE ${tmpName}`);
      db.exec(createTmpSql);

      const newCols = db.prepare(`PRAGMA table_info("${tmpName}")`).all().map(c => c.name);
      const sharedCols = newCols.filter(c => c !== 'tenant_id' && existingCols.includes(c));
      const selectExprs = [];
      const insertCols = [];

      if (newCols.includes('tenant_id')) {
        insertCols.push('tenant_id');
        selectExprs.push('1');
      }
      if (newCols.includes('branch_id') && !sharedCols.includes('branch_id')) {
        insertCols.push('branch_id');
        selectExprs.push('1');
      }
      for (const c of sharedCols) {
        insertCols.push(c);
        selectExprs.push(`"${c}"`);
      }

      db.exec(`INSERT INTO "${tmpName}" (${insertCols.map(c => `"${c}"`).join(', ')}) SELECT ${selectExprs.join(', ')} FROM "${tbl}";`);
      db.exec(`DROP TABLE "${tbl}";`);
      db.exec(`ALTER TABLE "${tmpName}" RENAME TO "${tbl}";`);
      db.exec(`CREATE INDEX IF NOT EXISTS "idx_${tbl}_tenant" ON "${tbl}"(tenant_id);`);
    }

    // 3. Add tenant_id (+ branch_id) cleanly to the remaining 28 operational tables
    for (const tbl of SIMPLE_TENANT_TABLES) {
      const cols = db.prepare(`PRAGMA table_info("${tbl}")`).all().map(c => c.name);
      if (!cols.includes('tenant_id')) {
        db.exec(`ALTER TABLE "${tbl}" ADD COLUMN tenant_id INTEGER NOT NULL DEFAULT 1;`);
      }
      if (BRANCH_TABLES.has(tbl) && !cols.includes('branch_id')) {
        db.exec(`ALTER TABLE "${tbl}" ADD COLUMN branch_id INTEGER DEFAULT 1;`);
      }
      if (tbl === 'sessions' && !cols.includes('active_branch_id')) {
        db.exec(`ALTER TABLE sessions ADD COLUMN active_branch_id INTEGER DEFAULT NULL;`);
      }
      db.exec(`CREATE INDEX IF NOT EXISTS "idx_${tbl}_tenant" ON "${tbl}"(tenant_id);`);
    }

    // Recreate important non-unique query indexes
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(tenant_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_crm_leads_status ON crm_leads(tenant_id, status);
      CREATE INDEX IF NOT EXISTS idx_crm_leads_phone ON crm_leads(tenant_id, phone);
      CREATE INDEX IF NOT EXISTS idx_crm_followups_date_status ON crm_follow_ups(tenant_id, follow_up_date, status);
      CREATE INDEX IF NOT EXISTS idx_sales_cust_status ON sales(tenant_id, customer_id, payment_status);
      CREATE INDEX IF NOT EXISTS idx_wa_phone ON whatsapp_messages(tenant_id, phone_number);
      CREATE INDEX IF NOT EXISTS idx_sync_status ON sync_queue(tenant_id, status);
    `);

    db.exec('COMMIT;');
    db.exec('PRAGMA foreign_keys = ON;');

    const integrity = db.prepare('PRAGMA integrity_check;').get();
    const fk = db.prepare('PRAGMA foreign_key_check;').all();
    if (integrity.integrity_check !== 'ok' || fk.length > 0) {
      throw new Error(`Post-migration check failed: integrity=${integrity.integrity_check}, fk=${fk.length}`);
    }

    return {
      success: true,
      integrity: integrity.integrity_check,
      fkViolations: fk.length,
      rebuiltTables: Object.keys(REBUILD_SPECS).length,
      alteredTables: SIMPLE_TENANT_TABLES.length
    };
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const dbPath = process.env.PORTAL_DB_PATH || path.join(__dirname, '..', 'portal_accounting.db');
  const res = migrateDatabaseToMultiTenant(dbPath);
  console.log('[Phase 2 Migration Result]', JSON.stringify(res, null, 2));
}

module.exports = { migrateDatabaseToMultiTenant, REBUILD_SPECS, SIMPLE_TENANT_TABLES };
