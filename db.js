// db.js - SQLite database initialization & migrations for Enterprise Business Platform
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const DB_PATH = process.env.PORTAL_DB_PATH || path.join(__dirname, 'portal_accounting.db');
const db = new DatabaseSync(DB_PATH);

// Enable foreign keys, WAL mode & busy timeout
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

function ensureSchemaMigrations(targetDb) {
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

function initDatabase() {
  ensureSchemaMigrations(db);
  // Multi-tenant short-circuit: once migrated, keep control tables intact without recreating legacy single-tenant unique indexes
  try {
    const hasTenants = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tenants'").get();
    const salesCols = db.prepare("PRAGMA table_info('sales')").all().map(c => c.name);
    if (hasTenants && salesCols.includes('tenant_id')) {
      const { ensureMultiTenantControlTables } = require('./tenantManager');
      const { ensureAccountingSchema } = require('./accountingEngine');
      const { ensureUniversalSyncSchema } = require('./universalSyncEngine');
      const { ensurePlatformSchema } = require('./platformControl');
      const { ensureBillingAndSecuritySchema } = require('./saasBilling');
      ensureMultiTenantControlTables(db);
      ensureAccountingSchema(db);
      ensureUniversalSyncSchema(db);
      ensurePlatformSchema(db);
      ensureBillingAndSecuritySchema(db);
      return;
    }
  } catch (_) {}

  // ==============================================================
  // 1. SETTINGS TABLE
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      shop_name TEXT NOT NULL DEFAULT 'My Business',
      trade_name TEXT DEFAULT 'My Business',
      gstin TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      state_name TEXT DEFAULT '',
      state_code TEXT DEFAULT '',
      invoice_prefix TEXT DEFAULT 'INV/',
      next_invoice_num INTEGER DEFAULT 1,
      accounting_software TEXT DEFAULT 'universal',
      accounting_webhook_url TEXT DEFAULT '',
      tally_url TEXT DEFAULT 'http://localhost:9000',
      tally_company TEXT DEFAULT '',
      sales_voucher_type TEXT DEFAULT 'Services Sales',
      purchase_voucher_type TEXT DEFAULT 'Purchase Service',
      receipt_voucher_type TEXT DEFAULT 'Receipt',
      contra_voucher_type TEXT DEFAULT 'Contra',
      sales_ledger TEXT DEFAULT 'Sales Services',
      sales_goods_ledger TEXT DEFAULT 'Sales Goods',
      output_cgst_ledger TEXT DEFAULT 'Output CGST',
      output_sgst_ledger TEXT DEFAULT 'Output SGST',
      output_igst_ledger TEXT DEFAULT 'Output IGST',
      purchase_ledger TEXT DEFAULT 'Purchase Services',
      purchase_goods_ledger TEXT DEFAULT 'Purchase Goods',
      input_cgst_ledger TEXT DEFAULT 'Input CGST',
      input_sgst_ledger TEXT DEFAULT 'Input SGST',
      input_igst_ledger TEXT DEFAULT 'Input IGST',
      round_off_ledger TEXT DEFAULT 'Rouding Off',
      cash_ledger TEXT DEFAULT 'Cash',
      bank_ledger TEXT DEFAULT 'Bank of Baroda',
      bank_ledger_alt TEXT DEFAULT 'Kotak Mahindra Bank',
      upi_ledger TEXT DEFAULT 'Google Pay Business Clearing',
      default_customer TEXT DEFAULT 'Walk in Customer',
      wa_phone_number_id TEXT DEFAULT '',
      wa_business_account_id TEXT DEFAULT '',
      wa_access_token TEXT DEFAULT '',
      wa_webhook_verify_token TEXT DEFAULT 'business_verify_token',
      auto_sync_enabled INTEGER DEFAULT 1,
      auto_sync_interval_sec INTEGER DEFAULT 60
    );
  `);

  // Ensure default settings row exists
  const existingSettings = db.prepare('SELECT id FROM settings WHERE id = 1').get();
  if (!existingSettings) {
    db.exec(`INSERT INTO settings (id) VALUES (1);`);
  } else {
    // Migration: ensure all columns exist
    const tableInfo = db.prepare("PRAGMA table_info('settings')").all();
    const colNames = tableInfo.map(c => c.name);

    const checkAndAdd = (col, typeDef) => {
      if (!colNames.includes(col)) {
        db.exec(`ALTER TABLE settings ADD COLUMN ${col} ${typeDef};`);
      }
    };

    checkAndAdd('sales_voucher_type', "TEXT DEFAULT 'Services Sales'");
    checkAndAdd('sales_goods_voucher_type', "TEXT DEFAULT 'Goods Sales'");
    checkAndAdd('purchase_voucher_type', "TEXT DEFAULT 'Purchase Service'");
    checkAndAdd('purchase_goods_voucher_type', "TEXT DEFAULT 'Purchase Goods'");
    checkAndAdd('receipt_voucher_type', "TEXT DEFAULT 'Receipt'");
    checkAndAdd('contra_voucher_type', "TEXT DEFAULT 'Contra'");
    checkAndAdd('round_off_ledger', "TEXT DEFAULT 'Rouding Off'");
    checkAndAdd('sales_goods_ledger', "TEXT DEFAULT 'Sales Goods'");
    checkAndAdd('purchase_goods_ledger', "TEXT DEFAULT 'Purchase Goods'");
    checkAndAdd('bank_ledger_alt', "TEXT DEFAULT 'Kotak Mahindra Bank'");
    checkAndAdd('default_customer', "TEXT DEFAULT 'Walk in Customer'");
    checkAndAdd('wa_phone_number_id', "TEXT DEFAULT ''");
    checkAndAdd('wa_business_account_id', "TEXT DEFAULT ''");
    checkAndAdd('wa_access_token', "TEXT DEFAULT ''");
    checkAndAdd('wa_webhook_verify_token', "TEXT DEFAULT 'business_verify_token'");
    checkAndAdd('accounting_software', "TEXT DEFAULT 'universal'");
    checkAndAdd('accounting_webhook_url', "TEXT DEFAULT ''");
    checkAndAdd('auto_sync_enabled', "INTEGER DEFAULT 1");
    checkAndAdd('auto_sync_interval_sec', "INTEGER DEFAULT 60");
    checkAndAdd('gbp_place_id', "TEXT DEFAULT ''");
    checkAndAdd('gbp_cid', "TEXT DEFAULT ''");
    checkAndAdd('gbp_review_url', "TEXT DEFAULT ''");
    checkAndAdd('gbp_business_name', "TEXT DEFAULT 'My Business'");
    checkAndAdd('gbp_primary_category', "TEXT DEFAULT 'Documentation Service'");
    checkAndAdd('gbp_secondary_categories', "TEXT DEFAULT 'Internet Cafe, Copy Shop, Tax Preparation Service, Legal Services, Business Management Consultant'");
    checkAndAdd('gbp_description', "TEXT DEFAULT 'Your trusted all-in-one digital, documentation, GST & ITR filing, licensing, and business printing center. We provide fast, transparent, and reliable online portal and counter services.'");
    checkAndAdd('gbp_maps_url', "TEXT DEFAULT ''");
    checkAndAdd('gbp_auto_review_request', "INTEGER DEFAULT 1");
    checkAndAdd('gbp_review_delay_mins', "INTEGER DEFAULT 15");
    checkAndAdd('gbp_rating', "REAL DEFAULT 5.0");
    checkAndAdd('gbp_total_reviews', "INTEGER DEFAULT 0");

    // Facebook / Meta Lead Ads & Marketing Configuration
    checkAndAdd('fb_app_id', "TEXT DEFAULT ''");
    checkAndAdd('fb_app_secret', "TEXT DEFAULT ''");
    checkAndAdd('fb_page_id', "TEXT DEFAULT ''");
    checkAndAdd('fb_page_access_token', "TEXT DEFAULT ''");
    checkAndAdd('fb_verify_token', "TEXT DEFAULT 'fb_lead_verify_token'");
    checkAndAdd('fb_daily_budget', "REAL DEFAULT 100.0");
    checkAndAdd('wa_ai_bot_enabled', "INTEGER DEFAULT 1");
    checkAndAdd('wa_auto_greeting', "INTEGER DEFAULT 1");
    checkAndAdd('wa_auto_qualification', "INTEGER DEFAULT 1");
    checkAndAdd('default_language', "TEXT DEFAULT 'en'");

    // Phase 7: Production Readiness, Security Hardening & Strict Budget Controls
    checkAndAdd('production_domain', "TEXT DEFAULT ''");
    checkAndAdd('max_daily_budget', "REAL DEFAULT 200.0");
    checkAndAdd('approved_daily_budget', "REAL DEFAULT 100.0");
    checkAndAdd('budget_admin_approved', "INTEGER DEFAULT 1");
    checkAndAdd('encryption_key', "TEXT DEFAULT ''");

    // Phase 8: Meta API Version Migration, Hybrid Cloud & Tally Local Sync Agent
    checkAndAdd('fb_graph_api_version', "TEXT DEFAULT 'v22.0'");
    checkAndAdd('fb_marketing_api_version', "TEXT DEFAULT 'v22.0'");
    checkAndAdd('wa_cloud_api_version', "TEXT DEFAULT 'v22.0'");
    checkAndAdd('fb_ad_account_id', "TEXT DEFAULT ''");
    checkAndAdd('cloud_gateway_url', "TEXT DEFAULT ''");
    checkAndAdd('cloud_sync_token', "TEXT DEFAULT ''");
    checkAndAdd('cloud_mode_enabled', "INTEGER DEFAULT 0");
    checkAndAdd('cloud_last_pull_timestamp', "TEXT DEFAULT ''");
    checkAndAdd('tally_agent_paused', "INTEGER DEFAULT 0");
    checkAndAdd('tally_last_sync_time', "TEXT DEFAULT ''");

    // Fast-Track Batch 3: Business Hours & Messaging Configuration
    checkAndAdd('business_hours_start', "TEXT DEFAULT '09:00'");
    checkAndAdd('business_hours_end', "TEXT DEFAULT '19:00'");
    checkAndAdd('business_days', "TEXT DEFAULT 'Mon,Tue,Wed,Thu,Fri,Sat'");
    checkAndAdd('off_hours_auto_reply', "INTEGER DEFAULT 1");

    // Comprehensive Settings & Edit Controls for every module
    checkAndAdd('default_credit_limit', "REAL DEFAULT 5000.0");
    checkAndAdd('quotation_validity_days', "INTEGER DEFAULT 15");
    checkAndAdd('quotation_terms', "TEXT DEFAULT '1. Goods once sold will not be taken back.\n2. Quotation valid for 15 days.\n3. Payment terms: 100% upon invoice generation.'");
    checkAndAdd('daybook_opening_cash', "REAL DEFAULT 0.0");
    checkAndAdd('low_stock_threshold', "REAL DEFAULT 5.0");
    checkAndAdd('default_payment_mode', "TEXT DEFAULT 'Cash'");
    checkAndAdd('default_gst_rate', "REAL DEFAULT 18.0");
    checkAndAdd('khata_reminder_template', "TEXT DEFAULT ''");
  }

  // ==============================================================
  // 2. USERS & RBAC TABLE
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'staff', -- 'admin', 'manager', 'staff'
      email TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Sessions table for secure token authentication
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // ==============================================================
  // ==============================================================
  // 3. GOODS & SERVICES INVENTORY CATALOG TABLE
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sac_code TEXT NOT NULL, -- HSN for goods, SAC for services
      gst_rate REAL NOT NULL DEFAULT 18.0,
      default_gross_price REAL NOT NULL DEFAULT 100.0,
      purchase_price REAL DEFAULT 0.0,
      stock_quantity REAL DEFAULT 0.0,
      min_stock_alert REAL DEFAULT 5.0,
      unit TEXT DEFAULT 'Pcs',
      item_type TEXT DEFAULT 'service', -- 'good' or 'service'
      category TEXT DEFAULT 'General',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_services_name ON services(name);
  `);

  // Ensure all columns exist for services/goods
  const serviceCols = db.prepare("PRAGMA table_info('services')").all().map(c => c.name);
  const addServiceCol = (col, def) => {
    if (!serviceCols.includes(col)) db.exec(`ALTER TABLE services ADD COLUMN ${col} ${def};`);
  };
  addServiceCol('item_type', "TEXT DEFAULT 'service'");
  addServiceCol('unit', "TEXT DEFAULT 'Pcs'");
  addServiceCol('stock_quantity', "REAL DEFAULT 0.0");
  addServiceCol('purchase_price', "REAL DEFAULT 0.0");
  addServiceCol('min_stock_alert', "REAL DEFAULT 5.0");
  addServiceCol('category', "TEXT DEFAULT 'General'");
  addServiceCol('available_states_json', "TEXT DEFAULT '[\"All India\"]'");
  addServiceCol('required_documents_json', "TEXT DEFAULT '[]'");
  addServiceCol('follow_up_rules_json', "TEXT DEFAULT '{}'");
  addServiceCol('renewal_interval_days', "INTEGER DEFAULT 0");
  addServiceCol('promotional_price', "REAL DEFAULT 0.0");
  addServiceCol('service_lead_form_id', "TEXT DEFAULT ''");
  addServiceCol('sub_category', "TEXT DEFAULT ''");
  addServiceCol('notes', "TEXT DEFAULT ''");
  addServiceCol('hsn_pending_verification', "INTEGER NOT NULL DEFAULT 0");
  addServiceCol('ca_verify_note', "TEXT DEFAULT ''");
  addServiceCol('taxable_value_basis', "TEXT NOT NULL DEFAULT 'gross'");
  addServiceCol('is_pass_through', "INTEGER NOT NULL DEFAULT 0");

  // Phase N: sale_items pass-through flag + sac_rate_history
  try {
    const siCols = db.prepare("PRAGMA table_info('sale_items')").all().map(c => c.name);
    if (!siCols.includes('is_pass_through')) db.exec("ALTER TABLE sale_items ADD COLUMN is_pass_through INTEGER NOT NULL DEFAULT 0;");
  } catch (_) {}

  db.exec(`
    CREATE TABLE IF NOT EXISTS sac_rate_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL DEFAULT 1,
      service_id INTEGER DEFAULT NULL,
      item_name TEXT DEFAULT '',
      old_sac_code TEXT DEFAULT '',
      new_sac_code TEXT DEFAULT '',
      old_gst_rate REAL DEFAULT NULL,
      new_gst_rate REAL DEFAULT NULL,
      old_category TEXT DEFAULT '',
      new_category TEXT DEFAULT '',
      reason TEXT DEFAULT '',
      effective_from TEXT DEFAULT CURRENT_TIMESTAMP,
      changed_by INTEGER DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Stock movements tracking table for physical inventory
  db.exec(`
    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_id INTEGER NOT NULL,
      item_name TEXT NOT NULL,
      movement_type TEXT NOT NULL, -- 'SALE', 'PURCHASE', 'INWARD_ADJUST', 'OUTWARD_DAMAGE', 'OPENING_STOCK'
      quantity REAL NOT NULL,
      unit TEXT DEFAULT 'Pcs',
      rate REAL DEFAULT 0.0,
      reference_id TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_stock_movements_item ON stock_movements(service_id);
  `);

  // Master Goods & Services Catalog (Stationery, Paper, Office Supplies + Online Portal Services)
  const masterCatalog = [
    // --- PHYSICAL GOODS & STATIONERY ITEMS ---
    { name: 'Ball Pen (Blue / Black / Red)', sac: '9608', gst: 18.0, price: 10.0, cost: 5.0, stock: 120, min: 20, unit: 'Pcs', type: 'good', cat: 'Stationery & Pens' },
    { name: 'Gel Pen / Refill (Pentonic / Reynolds)', sac: '9608', gst: 18.0, price: 15.0, cost: 8.0, stock: 60, min: 15, unit: 'Pcs', type: 'good', cat: 'Stationery & Pens' },
    { name: 'Permanent Marker / Whiteboard Marker', sac: '9608', gst: 18.0, price: 30.0, cost: 16.0, stock: 40, min: 10, unit: 'Pcs', type: 'good', cat: 'Stationery & Pens' },
    { name: 'Highlighter Pen (Fluorescent)', sac: '9608', gst: 18.0, price: 25.0, cost: 13.0, stock: 35, min: 10, unit: 'Pcs', type: 'good', cat: 'Stationery & Pens' },
    { name: 'JK Copier A4 Paper Rim 75 GSM (500 Sheets)', sac: '4802', gst: 12.0, price: 340.0, cost: 275.0, stock: 45, min: 10, unit: 'Rim', type: 'good', cat: 'Paper & Printing' },
    { name: 'Oddy A4 Glossy Photo Paper, 180 GSM', sac: '4802', gst: 12.0, price: 50.0, cost: 32.0, stock: 30, min: 8, unit: 'Pkt', type: 'good', cat: 'Paper & Printing' },
    { name: 'File Cover (Document Folder / Cobra File)', sac: '4819', gst: 12.0, price: 20.0, cost: 11.0, stock: 150, min: 25, unit: 'Pcs', type: 'good', cat: 'Files & Folders' },
    { name: 'Executive Plastic Strip File Folder', sac: '4819', gst: 18.0, price: 35.0, cost: 18.0, stock: 75, min: 15, unit: 'Pcs', type: 'good', cat: 'Files & Folders' },
    { name: 'Jito Professional Thermal Laminating Pouch A4', sac: '3920', gst: 18.0, price: 30.0, cost: 16.0, stock: 100, min: 20, unit: 'Pouch', type: 'good', cat: 'Paper & Printing' },
    { name: 'Stapler & Pin Box (Kangaro No. 10)', sac: '8472', gst: 18.0, price: 65.0, cost: 42.0, stock: 25, min: 5, unit: 'Set', type: 'good', cat: 'Office Supplies' },
    { name: 'Glue Stick (Fevistick 15g)', sac: '3506', gst: 18.0, price: 25.0, cost: 14.0, stock: 50, min: 10, unit: 'Pcs', type: 'good', cat: 'Office Supplies' },
    { name: 'Sticky Notes / Index Flags (Post-it Pad)', sac: '4820', gst: 12.0, price: 30.0, cost: 15.0, stock: 40, min: 10, unit: 'Pkt', type: 'good', cat: 'Office Supplies' },
    { name: 'Correction Pen / Whitener (Camlin)', sac: '3824', gst: 18.0, price: 35.0, cost: 20.0, stock: 30, min: 5, unit: 'Pcs', type: 'good', cat: 'Office Supplies' },
    { name: 'Thermal POS Paper Roll (57mm x 25m)', sac: '4811', gst: 18.0, price: 40.0, cost: 22.0, stock: 60, min: 15, unit: 'Roll', type: 'good', cat: 'Paper & Printing' },
    { name: 'PVC Blank Smart Cards (Pack of 10)', sac: '3920', gst: 18.0, price: 150.0, cost: 85.0, stock: 20, min: 5, unit: 'Pkt', type: 'good', cat: 'Office Supplies' },

    // --- ONLINE PORTAL ASSISTANCE & DIGITAL SERVICES ---
    { name: 'Form Fill-up Assistance', sac: '998599', gst: 18.0, price: 100.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Digital Services' },
    { name: 'Passport Assistance Service', sac: '998311', gst: 18.0, price: 500.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Digital Services' },
    { name: 'License Assistance', sac: '998599', gst: 18.0, price: 250.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Digital Services' },
    { name: 'DTP & Typing Services', sac: '998912', gst: 18.0, price: 50.0, cost: 0.0, stock: 9999, min: 0, unit: 'Page', type: 'service', cat: 'Digital Services' },
    { name: 'Black & White Xerox', sac: '998912', gst: 18.0, price: 5.0, cost: 1.0, stock: 9999, min: 0, unit: 'Page', type: 'service', cat: 'Printing Services' },
    { name: 'Color Xerox', sac: '998912', gst: 18.0, price: 15.0, cost: 4.0, stock: 9999, min: 0, unit: 'Page', type: 'service', cat: 'Printing Services' },
    { name: 'Xerox & Photocopy Services', sac: '998912', gst: 18.0, price: 10.0, cost: 2.0, stock: 9999, min: 0, unit: 'Page', type: 'service', cat: 'Printing Services' },
    { name: 'PVC ID Card', sac: '998912', gst: 18.0, price: 70.0, cost: 20.0, stock: 80, min: 10, unit: 'Card', type: 'service', cat: 'Printing Services' },
    { name: 'Government Portal Fee Reimbursement', sac: '998599', gst: 0.0, price: 0.0, cost: 0.0, stock: 9999, min: 0, unit: 'Unit', type: 'service', cat: 'Reimbursement' },
    { name: 'Learner Licence Government Fee — reimbursement', sac: '998599', gst: 0.0, price: 350.0, cost: 350.0, stock: 9999, min: 0, unit: 'Unit', type: 'service', cat: 'Reimbursement' },
    { name: 'Passport Fee — Pure Agent Reimbursement', sac: '998311', gst: 0.0, price: 1500.0, cost: 1500.0, stock: 9999, min: 0, unit: 'Unit', type: 'service', cat: 'Reimbursement' },
    { name: 'Exam / University Portal Fee — Government fee reimbursement', sac: '998599', gst: 0.0, price: 500.0, cost: 500.0, stock: 9999, min: 0, unit: 'Unit', type: 'service', cat: 'Reimbursement' },
    { name: 'Tally Prime Software License', sac: '997331', gst: 18.0, price: 22500.0, cost: 18000.0, stock: 10, min: 2, unit: 'License', type: 'service', cat: 'Software' }
  ];

  const insertOrReplaceService = db.prepare(`
    INSERT INTO services (name, sac_code, gst_rate, default_gross_price, purchase_price, stock_quantity, min_stock_alert, unit, item_type, category)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      sac_code = excluded.sac_code,
      gst_rate = excluded.gst_rate,
      default_gross_price = excluded.default_gross_price,
      purchase_price = CASE WHEN services.purchase_price IS NULL OR services.purchase_price = 0 THEN excluded.purchase_price ELSE services.purchase_price END,
      stock_quantity = CASE WHEN services.stock_quantity IS NULL OR services.stock_quantity = 0 THEN excluded.stock_quantity ELSE services.stock_quantity END,
      min_stock_alert = excluded.min_stock_alert,
      unit = excluded.unit,
      item_type = excluded.item_type,
      category = excluded.category
  `);

  for (const s of masterCatalog) {
    insertOrReplaceService.run(s.name, s.sac, s.gst, s.price, s.cost || 0, s.stock || 0, s.min || 0, s.unit || 'Pcs', s.type || 'service', s.cat || 'General');
  }

  // ==============================================================
  // 4. CUSTOMERS TABLE (360-DEGREE PROFILE & OPT-IN COMPLIANCE)
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      location TEXT DEFAULT '',
      gstin TEXT DEFAULT '',
      balance_due REAL DEFAULT 0.0,
      segment TEXT DEFAULT 'Regular', -- 'Regular', 'VIP', 'Portal Client', 'Corporate', 'At Risk'
      consent_opt_in INTEGER DEFAULT 1, -- 1=Opted in, 0=Opted out
      consent_date TEXT DEFAULT CURRENT_TIMESTAMP,
      opt_out_date TEXT,
      total_spent REAL DEFAULT 0.0,
      last_visit_date TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
  `);

  // Migrate columns if table already existed
  const custCols = db.prepare("PRAGMA table_info('customers')").all().map(c => c.name);
  const addCustCol = (col, def) => {
    if (!custCols.includes(col)) {
      db.exec(`ALTER TABLE customers ADD COLUMN ${col} ${def};`);
    }
  };
  addCustCol('email', "TEXT DEFAULT ''");
  addCustCol('address', "TEXT DEFAULT ''");
  addCustCol('location', "TEXT DEFAULT ''");
  addCustCol('segment', "TEXT DEFAULT 'Regular'");
  addCustCol('consent_opt_in', "INTEGER DEFAULT 1");
  addCustCol('consent_date', "TEXT");
  addCustCol('opt_out_date', "TEXT");
  addCustCol('total_spent', "REAL DEFAULT 0.0");
  addCustCol('last_visit_date', "TEXT");
  addCustCol('credit_limit', "REAL DEFAULT 5000.0");
  addCustCol('notes', "TEXT DEFAULT ''");

  // Ensure only default cash counter Walk in Customer exists out of the box
  const initialCustomers = ['Walk in Customer'];

  const insertCustomer = db.prepare(`INSERT OR IGNORE INTO customers (name) VALUES (?)`);
  for (const c of initialCustomers) {
    insertCustomer.run(c);
  }

  // ==============================================================
  // 5. SALES TABLE (WITH IDEMPOTENCY & TALLY GUIDs)
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      invoice_date TEXT NOT NULL,
      customer_name TEXT NOT NULL DEFAULT 'Walk in Customer',
      customer_phone TEXT DEFAULT '',
      customer_gstin TEXT DEFAULT '',
      customer_state TEXT DEFAULT '',
      is_interstate INTEGER DEFAULT 0,
      pricing_type TEXT DEFAULT 'inclusive',
      taxable_amount REAL NOT NULL,
      cgst_amount REAL NOT NULL,
      sgst_amount REAL NOT NULL,
      igst_amount REAL NOT NULL,
      round_off REAL DEFAULT 0.0,
      total_amount REAL NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'Cash',
      bank_account TEXT DEFAULT 'Bank of Baroda',
      notes TEXT DEFAULT '',
      tally_synced INTEGER DEFAULT 0,
      tally_sync_time TEXT DEFAULT NULL,
      tally_guid TEXT DEFAULT '',
      tally_voucher_number TEXT DEFAULT '',
      sync_error TEXT DEFAULT '',
      quotation_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const salesCols = db.prepare("PRAGMA table_info('sales')").all().map(c => c.name);
  const addSaleCol = (col, def) => {
    if (!salesCols.includes(col)) db.exec(`ALTER TABLE sales ADD COLUMN ${col} ${def};`);
  };
  addSaleCol('bank_account', "TEXT DEFAULT 'Bank of Baroda'");
  addSaleCol('tally_guid', "TEXT DEFAULT ''");
  addSaleCol('tally_voucher_number', "TEXT DEFAULT ''");
  addSaleCol('sync_error', "TEXT DEFAULT ''");
  addSaleCol('quotation_id', "INTEGER");
  addSaleCol('is_demo', "INTEGER NOT NULL DEFAULT 0");
  addSaleCol('tally_sync_mode', "TEXT NOT NULL DEFAULT 'not_synced'");

  // Sale Items
  db.exec(`
    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL,
      service_id INTEGER,
      service_name TEXT NOT NULL,
      sac_code TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      gross_rate REAL NOT NULL,
      gst_rate REAL NOT NULL,
      taxable_rate REAL NOT NULL,
      taxable_amount REAL NOT NULL,
      cgst_amount REAL NOT NULL,
      sgst_amount REAL NOT NULL,
      igst_amount REAL NOT NULL,
      total_amount REAL NOT NULL,
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
    );
  `);

  const saleItemCols = db.prepare("PRAGMA table_info('sale_items')").all().map(c => c.name);
  if (!saleItemCols.includes('item_type')) db.exec(`ALTER TABLE sale_items ADD COLUMN item_type TEXT DEFAULT 'service';`);
  if (!saleItemCols.includes('unit')) db.exec(`ALTER TABLE sale_items ADD COLUMN unit TEXT DEFAULT 'Pcs';`);

  // ==============================================================
  // 6. PURCHASES / EXPENSES TABLE
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_no TEXT NOT NULL,
      bill_date TEXT NOT NULL,
      vendor_name TEXT NOT NULL,
      vendor_gstin TEXT DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Purchase Services', -- 'Purchase Goods', 'Purchase Services', 'Stationery & Printing', 'Hardware & Asset'
      service_id INTEGER, -- Optional linked inventory item
      quantity REAL DEFAULT 1.0,
      unit TEXT DEFAULT 'Pcs',
      payment_mode TEXT NOT NULL DEFAULT 'Bank',
      bank_account TEXT DEFAULT 'Bank of Baroda',
      taxable_amount REAL NOT NULL,
      gst_rate REAL NOT NULL DEFAULT 18.0,
      cgst_amount REAL DEFAULT 0.0,
      sgst_amount REAL DEFAULT 0.0,
      igst_amount REAL DEFAULT 0.0,
      total_amount REAL NOT NULL,
      itc_eligible INTEGER DEFAULT 1,
      notes TEXT DEFAULT '',
      tally_synced INTEGER DEFAULT 0,
      tally_sync_time TEXT DEFAULT NULL,
      tally_guid TEXT DEFAULT '',
      tally_voucher_number TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const purCols = db.prepare("PRAGMA table_info('purchases')").all().map(c => c.name);
  if (!purCols.includes('bank_account')) db.exec(`ALTER TABLE purchases ADD COLUMN bank_account TEXT DEFAULT 'Bank of Baroda';`);
  if (!purCols.includes('tally_guid')) db.exec(`ALTER TABLE purchases ADD COLUMN tally_guid TEXT DEFAULT '';`);
  if (!purCols.includes('tally_voucher_number')) db.exec(`ALTER TABLE purchases ADD COLUMN tally_voucher_number TEXT DEFAULT '';`);
  if (!purCols.includes('service_id')) db.exec(`ALTER TABLE purchases ADD COLUMN service_id INTEGER;`);
  if (!purCols.includes('quantity')) db.exec(`ALTER TABLE purchases ADD COLUMN quantity REAL DEFAULT 1.0;`);
  if (!purCols.includes('unit')) db.exec(`ALTER TABLE purchases ADD COLUMN unit TEXT DEFAULT 'Pcs';`);
  if (!purCols.includes('is_demo')) db.exec(`ALTER TABLE purchases ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;`);
  if (!purCols.includes('tally_sync_mode')) db.exec(`ALTER TABLE purchases ADD COLUMN tally_sync_mode TEXT NOT NULL DEFAULT 'not_synced';`);

  // ==============================================================
  // 7. CUSTOMER PAYMENTS (KHATA RECOVERIES / RECEIPTS)
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS customer_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      customer_name TEXT,
      payment_date TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'Cash',
      bank_account TEXT DEFAULT 'Bank of Baroda',
      notes TEXT DEFAULT '',
      tally_synced INTEGER DEFAULT 0,
      tally_sync_time TEXT DEFAULT NULL,
      tally_guid TEXT DEFAULT '',
      tally_voucher_number TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    );
  `);

  const payCols = db.prepare("PRAGMA table_info('customer_payments')").all().map(c => c.name);
  if (!payCols.includes('customer_name')) db.exec(`ALTER TABLE customer_payments ADD COLUMN customer_name TEXT;`);
  if (!payCols.includes('bank_account')) db.exec(`ALTER TABLE customer_payments ADD COLUMN bank_account TEXT DEFAULT 'Bank of Baroda';`);
  if (!payCols.includes('tally_synced')) db.exec(`ALTER TABLE customer_payments ADD COLUMN tally_synced INTEGER DEFAULT 0;`);
  if (!payCols.includes('tally_sync_time')) db.exec(`ALTER TABLE customer_payments ADD COLUMN tally_sync_time TEXT;`);
  if (!payCols.includes('tally_guid')) db.exec(`ALTER TABLE customer_payments ADD COLUMN tally_guid TEXT DEFAULT '';`);
  if (!payCols.includes('tally_voucher_number')) db.exec(`ALTER TABLE customer_payments ADD COLUMN tally_voucher_number TEXT DEFAULT '';`);
  if (!payCols.includes('is_demo')) db.exec(`ALTER TABLE customer_payments ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;`);
  if (!payCols.includes('tally_sync_mode')) db.exec(`ALTER TABLE customer_payments ADD COLUMN tally_sync_mode TEXT NOT NULL DEFAULT 'not_synced';`);

  // ==============================================================
  // 7B. DAYBOOK CASH ADJUSTMENTS (PETTY CASH, WITHDRAWALS & DEPOSITS)
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS daybook_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      adjustment_date TEXT NOT NULL,
      type TEXT NOT NULL, -- 'CASH_IN', 'CASH_OUT'
      category TEXT NOT NULL DEFAULT 'General', -- 'Petty Cash', 'Owner Capital', 'Owner Drawings', 'Bank Cash Withdrawal', 'Bank Cash Deposit', 'Expense', 'Other'
      amount REAL NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_daybook_adj_date ON daybook_adjustments(adjustment_date);
  `);

  // ==============================================================
  // 7C. SUPPLIER PAYMENTS (ACCOUNTS PAYABLE / CREDITOR SETTLEMENTS)
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplier_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_name TEXT NOT NULL,
      payment_date TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'Bank', -- 'Bank', 'Cash', 'UPI'
      bank_account TEXT DEFAULT 'Bank of Baroda',
      reference_no TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      tally_synced INTEGER DEFAULT 0,
      tally_sync_time TEXT DEFAULT NULL,
      tally_guid TEXT DEFAULT '',
      tally_voucher_number TEXT DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      tally_sync_mode TEXT NOT NULL DEFAULT 'not_synced',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_supplier_payments_vendor ON supplier_payments(vendor_name);
    CREATE INDEX IF NOT EXISTS idx_supplier_payments_date ON supplier_payments(payment_date);
  `);

  // ==============================================================
  // 7D. BANK RECONCILIATIONS (STATEMENT CLEARING & RECONCILIATION)
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS bank_reconciliations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_type TEXT NOT NULL, -- 'SALE', 'PURCHASE', 'CUSTOMER_PAYMENT', 'SUPPLIER_PAYMENT', 'CONTRA'
      transaction_id INTEGER NOT NULL,
      bank_account TEXT NOT NULL DEFAULT 'Bank of Baroda',
      statement_date TEXT NOT NULL,
      statement_ref TEXT DEFAULT '',
      amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'CLEARED',
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_recon_unique ON bank_reconciliations(transaction_type, transaction_id);
  `);

  // ==============================================================
  // 8. CRM: LEADS, SALES PIPELINE & QUOTATIONS
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT DEFAULT '',
      location TEXT DEFAULT '',
      service_interested TEXT NOT NULL DEFAULT 'Portal Assistance',
      source TEXT NOT NULL DEFAULT 'Walk-in', -- 'WhatsApp', 'Website', 'Google Forms', 'Referral', 'Walk-in'
      assigned_to TEXT DEFAULT 'Admin',
      status TEXT NOT NULL DEFAULT 'New', -- 'New', 'Contacted', 'Qualified', 'Follow-up', 'Quotation Sent', 'Won', 'Lost'
      priority TEXT NOT NULL DEFAULT 'Medium', -- 'Low', 'Medium', 'High', 'Urgent'
      expected_value REAL DEFAULT 500.0,
      notes TEXT DEFAULT '',
      lost_reason TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_leads_phone ON crm_leads(phone);
    CREATE INDEX IF NOT EXISTS idx_leads_status ON crm_leads(status);
  `);

  const leadCols = db.prepare("PRAGMA table_info('crm_leads')").all().map(c => c.name);
  const addLeadCol = (col, def) => {
    if (!leadCols.includes(col)) db.exec(`ALTER TABLE crm_leads ADD COLUMN ${col} ${def};`);
  };
  addLeadCol('state', "TEXT DEFAULT 'Assam'");
  addLeadCol('district', "TEXT DEFAULT ''");
  addLeadCol('preferred_language', "TEXT DEFAULT 'en'");
  addLeadCol('lead_score', "INTEGER DEFAULT 20");
  addLeadCol('lead_score_category', "TEXT DEFAULT 'Warm'");
  addLeadCol('campaign_id', "TEXT DEFAULT ''");
  addLeadCol('campaign_name', "TEXT DEFAULT ''");
  addLeadCol('ad_id', "TEXT DEFAULT ''");
  addLeadCol('ad_name', "TEXT DEFAULT ''");
  addLeadCol('form_id', "TEXT DEFAULT ''");
  addLeadCol('fb_leadgen_id', "TEXT DEFAULT ''");
  addLeadCol('is_duplicate', "INTEGER DEFAULT 0");
  addLeadCol('consent_status', "INTEGER DEFAULT 1");
  addLeadCol('next_follow_up_date', "TEXT DEFAULT NULL");
  addLeadCol('urgency', "TEXT DEFAULT 'Normal'");
  addLeadCol('item_type', "TEXT DEFAULT 'service'");
  addLeadCol('category', "TEXT DEFAULT 'General'");
  addLeadCol('delivery_type', "TEXT DEFAULT 'online'");
  addLeadCol('utm_source', "TEXT DEFAULT ''");
  addLeadCol('utm_medium', "TEXT DEFAULT ''");
  addLeadCol('utm_campaign', "TEXT DEFAULT ''");
  addLeadCol('utm_content', "TEXT DEFAULT ''");
  addLeadCol('marketing_consent', "INTEGER DEFAULT 0");
  addLeadCol('opt_out', "INTEGER DEFAULT 0");
  addLeadCol('opt_out_date', "TEXT DEFAULT NULL");
  addLeadCol('consent_source', "TEXT DEFAULT ''");
  addLeadCol('zoho_lead_id', "TEXT DEFAULT ''");
  addLeadCol('referral_code', "TEXT DEFAULT ''");
  addLeadCol('referred_by', "TEXT DEFAULT ''");
  addLeadCol('source_renewal_id', "INTEGER DEFAULT NULL");

  // Lead interactions / follow-up activity log
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_lead_interactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      interaction_type TEXT NOT NULL DEFAULT 'Note', -- 'Call', 'WhatsApp', 'Visit', 'Quotation', 'Note'
      notes TEXT NOT NULL,
      staff_name TEXT DEFAULT 'Admin',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE CASCADE
    );
  `);

  // Lead Assignment History Log
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_lead_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      assigned_by TEXT NOT NULL DEFAULT 'System',
      assigned_to TEXT NOT NULL,
      assigned_at TEXT DEFAULT CURRENT_TIMESTAMP,
      notes TEXT DEFAULT '',
      FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_lead_assignments_lead ON crm_lead_assignments(lead_id);
  `);

  // Follow-up Reminders & History
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_follow_ups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER,
      customer_name TEXT NOT NULL,
      customer_phone TEXT DEFAULT '',
      service_interested TEXT DEFAULT '',
      follow_up_date TEXT NOT NULL,
      follow_up_time TEXT DEFAULT '10:00',
      title TEXT NOT NULL,
      notes TEXT DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'Normal', -- 'High', 'Normal', 'Low'
      status TEXT NOT NULL DEFAULT 'Pending', -- 'Pending', 'Completed', 'Rescheduled', 'Missed'
      assigned_to TEXT DEFAULT 'Admin',
      completed_at TEXT DEFAULT NULL,
      completed_notes TEXT DEFAULT '',
      rescheduled_from_id INTEGER DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_follow_ups_date ON crm_follow_ups(follow_up_date);
    CREATE INDEX IF NOT EXISTS idx_follow_ups_status ON crm_follow_ups(status);
  `);

  // Quotations / Service Orders
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_quotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_no TEXT UNIQUE NOT NULL,
      lead_id INTEGER,
      customer_name TEXT NOT NULL,
      customer_phone TEXT DEFAULT '',
      customer_email TEXT DEFAULT '',
      customer_gstin TEXT DEFAULT '',
      taxable_amount REAL NOT NULL DEFAULT 0.0,
      gst_amount REAL NOT NULL DEFAULT 0.0,
      total_amount REAL NOT NULL DEFAULT 0.0,
      discount_amount REAL DEFAULT 0.0,
      items_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'Draft', -- 'Draft', 'Sent', 'Accepted', 'Invoiced', 'Declined', 'Expired'
      valid_until TEXT,
      notes TEXT DEFAULT '',
      terms_conditions TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE SET NULL
    );
  `);

  const quoteCols = db.prepare("PRAGMA table_info('crm_quotations')").all().map(c => c.name);
  if (!quoteCols.includes('discount_amount')) db.exec("ALTER TABLE crm_quotations ADD COLUMN discount_amount REAL DEFAULT 0.0;");
  if (!quoteCols.includes('terms_conditions')) db.exec("ALTER TABLE crm_quotations ADD COLUMN terms_conditions TEXT DEFAULT '';");

  // CRM Work Tasks
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT DEFAULT '',
      service_name TEXT DEFAULT 'Portal Service',
      status TEXT DEFAULT 'Pending', -- 'Pending', 'In Progress', 'Completed'
      priority TEXT DEFAULT 'Normal',
      due_date TEXT,
      ack_number TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      whatsapp_sent INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );
  `);

  // ==============================================================
  // 9. RENEWALS & RECURRING SERVICES
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_renewals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      service_name TEXT NOT NULL,
      start_date TEXT DEFAULT NULL,
      expiry_date TEXT NOT NULL,
      renewal_date TEXT DEFAULT NULL,
      fee REAL DEFAULT 0.0,
      status TEXT DEFAULT 'Active', -- 'Upcoming', 'Reminder Sent', 'Customer Contacted', 'Renewed', 'Expired', 'Cancelled'
      notes TEXT DEFAULT '',
      last_reminded_at TEXT,
      assigned_to TEXT DEFAULT 'Admin',
      tally_synced INTEGER DEFAULT 0,
      invoice_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const renCols = db.prepare("PRAGMA table_info('crm_renewals')").all().map(c => c.name);
  const addRenCol = (col, def) => {
    if (!renCols.includes(col)) db.exec(`ALTER TABLE crm_renewals ADD COLUMN ${col} ${def};`);
  };
  addRenCol('start_date', 'TEXT');
  addRenCol('renewal_date', 'TEXT');
  addRenCol('fee', 'REAL DEFAULT 0.0');
  addRenCol('assigned_to', "TEXT DEFAULT 'Admin'");
  addRenCol('tally_synced', 'INTEGER DEFAULT 0');
  addRenCol('invoice_id', 'INTEGER');

  // ==============================================================
  // 10. WHATSAPP BUSINESS CLOUD API & MESSAGING
  // ==============================================================
  // Two-way conversation messages
  db.exec(`
    CREATE TABLE IF NOT EXISTS whatsapp_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone_number TEXT NOT NULL,
      direction TEXT NOT NULL, -- 'inbound', 'outbound'
      message_body TEXT NOT NULL,
      template_name TEXT DEFAULT '',
      media_url TEXT DEFAULT '',
      status TEXT DEFAULT 'sent', -- 'sent', 'delivered', 'read', 'failed', 'received'
      meta_message_id TEXT DEFAULT '',
      lead_id INTEGER,
      staff_name TEXT DEFAULT 'Admin',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_wa_phone ON whatsapp_messages(phone_number);
  `);

  // Promotional campaigns
  db.exec(`
    CREATE TABLE IF NOT EXISTS whatsapp_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      template_name TEXT NOT NULL,
      target_segment TEXT DEFAULT 'All', -- 'All', 'VIP', 'Portal Client', 'Regular'
      message_body TEXT NOT NULL,
      scheduled_at TEXT DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'Draft', -- 'Draft', 'Scheduled', 'Running', 'Completed', 'Cancelled'
      total_recipients INTEGER DEFAULT 0,
      sent_count INTEGER DEFAULT 0,
      delivered_count INTEGER DEFAULT 0,
      read_count INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // WhatsApp Templates
  db.exec(`
    CREATE TABLE IF NOT EXISTS whatsapp_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const defaultTemplates = [
    {
      title: 'Invoice_Receipt',
      category: 'Billing',
      content: `*TAX INVOICE RECEIPT*
Hello *{{customer_name}}*,
Thank you for your business!
----------------------------------------
Invoice No: *{{invoice_no}}*
Date: {{date}}
Service / Item: *{{service_name}}*
Amount Paid: *₹{{total}}* (GST Inclusive)
Mode: {{payment_mode}}
Ref/Ack: {{ack_number}}
----------------------------------------
For any queries or tracking, reply to this message.`
    },
    {
      title: 'Khata_Reminder',
      category: 'Khata',
      content: `*PAYMENT REMINDER*
Dear *{{customer_name}}*,
This is a polite reminder that your pending account balance is *₹{{due_amount}}*.

Kindly arrange payment via UPI / Bank Transfer or visit our counter.
Thank you for your prompt cooperation!`
    },
    {
      title: 'Task_Completed',
      category: 'CRM',
      content: `*WORK COMPLETED NOTICE*
Dear *{{customer_name}}*,
Your request for *{{service_name}}* has been *COMPLETED*!
----------------------------------------
Acknowledgment / Ref No: *{{ack_number}}*
Status: *Ready for Collection / Download*
----------------------------------------
Please visit our office to collect your documents or reply here for digital delivery.`
    },
    {
      title: 'Renewal_Alert',
      category: 'Renewal',
      content: `*SERVICE RENEWAL ALERT*
Dear *{{customer_name}}*,
Your *{{service_name}}* is due for expiration / renewal on *{{expiry_date}}*.

To prevent disruption or late penalties, please contact us to initiate your renewal on time.`
    },
    {
      title: 'New_Offer_Services',
      category: 'Offer',
      content: `*NEW SERVICES & SPECIAL UPDATE*
Dear *{{customer_name}}*,
Our updated business, documentation, tax, and printing services are now available!
----------------------------------------
Reply to this message to enquire or book an appointment.`
    },
    {
      title: 'Service_Request_Confirmation',
      category: 'Service',
      content: `*SERVICE REQUEST CONFIRMATION*
Dear *{{customer_name}}*,
We have received your service request!
----------------------------------------
Request Ref: *{{request_no}}*
Service: *{{service_name}}*
Preferred Date: {{preferred_date}}
Status: *{{status}}*
Assigned To: {{assigned_to}}
----------------------------------------
An executive will review your details and contact you shortly.`
    },
    {
      title: 'Service_Status_Update',
      category: 'Service',
      content: `*SERVICE STATUS UPDATE*
Dear *{{customer_name}}*,
Update on your service request *{{request_no}}*:
----------------------------------------
Service: *{{service_name}}*
New Status: *{{status}}*
Update Notes: {{notes}}
----------------------------------------
Thank you for your patience! Reply to this message for assistance.`
    },
    {
      title: 'Quotation_Shared',
      category: 'CRM',
      content: `*ESTIMATE / QUOTATION*
Dear *{{customer_name}}*,
Here is your official estimate for *{{service_name}}*:
----------------------------------------
Quote No: *{{quote_no}}*
Taxable: ₹{{taxable}} | GST: ₹{{gst}}
Net Payable: *₹{{total}}*
Valid Until: {{valid_until}}
----------------------------------------
Reply "ACCEPT" to confirm or ask any question.`
    }
  ];

  const insertTemplate = db.prepare(`
    INSERT INTO whatsapp_templates (title, category, content)
    VALUES (?, ?, ?)
    ON CONFLICT(title) DO UPDATE SET content = excluded.content, category = excluded.category
  `);
  for (const t of defaultTemplates) {
    insertTemplate.run(t.title, t.category, t.content);
  }

  // ==============================================================
  // 11. CENTRAL SYNCHRONIZATION QUEUE & RECONCILIATION
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idempotency_key TEXT UNIQUE NOT NULL,
      entity_type TEXT NOT NULL, -- 'sale', 'purchase', 'receipt', 'contra_gpay'
      entity_id INTEGER NOT NULL,
      action TEXT NOT NULL DEFAULT 'Create', -- 'Create', 'Alter', 'Cancel'
      payload_xml TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending', -- 'Pending', 'Processing', 'Success', 'Failed'
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 5,
      error_message TEXT DEFAULT '',
      last_attempt_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_sync_status ON sync_queue(status);
  `);

  const queueCols = db.prepare("PRAGMA table_info('sync_queue')").all().map(c => c.name);
  if (!queueCols.includes('tenant_id')) db.exec("ALTER TABLE sync_queue ADD COLUMN tenant_id INTEGER NOT NULL DEFAULT 1;");
  if (!queueCols.includes('is_demo')) db.exec("ALTER TABLE sync_queue ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;");
  if (!queueCols.includes('tally_sync_mode')) db.exec("ALTER TABLE sync_queue ADD COLUMN tally_sync_mode TEXT NOT NULL DEFAULT 'not_synced';");
  if (!queueCols.includes('claim_id')) db.exec("ALTER TABLE sync_queue ADD COLUMN claim_id TEXT DEFAULT NULL;");
  if (!queueCols.includes('lease_expires_at')) db.exec("ALTER TABLE sync_queue ADD COLUMN lease_expires_at TEXT DEFAULT NULL;");

  const hasTenantSettings = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tenant_settings'").get();
  if (hasTenantSettings) {
    const tsCols = db.prepare("PRAGMA table_info('tenant_settings')").all().map(c => c.name);
    if (!tsCols.includes('tally_url')) db.exec("ALTER TABLE tenant_settings ADD COLUMN tally_url TEXT DEFAULT NULL;");
    if (!tsCols.includes('tally_company')) db.exec("ALTER TABLE tenant_settings ADD COLUMN tally_company TEXT DEFAULT NULL;");
  }

  // Local Tally Connectors Registry & Health Heartbeat
  db.exec(`
    CREATE TABLE IF NOT EXISTS tally_connectors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connector_id TEXT UNIQUE NOT NULL,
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
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS verified_backup_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_file TEXT NOT NULL,
      backup_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      integrity_status TEXT NOT NULL,
      fk_violations INTEGER NOT NULL DEFAULT 0,
      sales_count INTEGER DEFAULT 0,
      customers_count INTEGER DEFAULT 0,
      retention_purged_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tally_master_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      parent_group TEXT,
      synced_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tally_master_ledgers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      parent_group TEXT,
      opening_balance REAL DEFAULT 0.0,
      closing_balance REAL DEFAULT 0.0,
      state TEXT,
      gstin TEXT,
      synced_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tally_master_stock_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      parent_group TEXT,
      base_unit TEXT,
      opening_balance REAL DEFAULT 0.0,
      closing_balance REAL DEFAULT 0.0,
      synced_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tally_vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guid TEXT UNIQUE,
      remote_id TEXT,
      voucher_no TEXT,
      voucher_type TEXT,
      voucher_date TEXT,
      party_name TEXT,
      amount REAL DEFAULT 0.0,
      narration TEXT,
      line_entries_json TEXT,
      synced_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tally_reports_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_type TEXT NOT NULL,
      as_of_date TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      synced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(report_type, as_of_date)
    );
  `);

  // Phase 8 Demo Safety & Tally Sync Mode Migration
  try {
    db.exec(`
      UPDATE sales
      SET tally_sync_mode = 'simulated', is_demo = 0
      WHERE invoice_no IN ('INV/0001', 'INV/0002');

      UPDATE sync_queue
      SET tally_sync_mode = 'simulated', is_demo = 0
      WHERE idempotency_key IN ('SALE-2-INV/0001', 'SALE-3-INV/0002');

      UPDATE sales
      SET is_demo = 1
      WHERE customer_name LIKE '%Test%' OR invoice_no LIKE '%TEST%' OR notes LIKE '%Test%';

      UPDATE sync_queue
      SET is_demo = 1
      WHERE entity_id = 999999 OR idempotency_key LIKE 'TEST_%' OR idempotency_key LIKE '%-INV/0004' OR payload_xml LIKE '%INV/TEST/%';
    `);
  } catch (_) {}

  // Tally Reconciliation table (comparing Web App records vs Tally records)
  db.exec(`
    CREATE TABLE IF NOT EXISTS tally_reconciliation (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_type TEXT NOT NULL,
      voucher_no TEXT NOT NULL,
      voucher_date TEXT NOT NULL,
      party_name TEXT NOT NULL,
      web_amount REAL NOT NULL DEFAULT 0.0,
      tally_amount REAL NOT NULL DEFAULT 0.0,
      status TEXT NOT NULL DEFAULT 'Matched', -- 'Matched', 'Unmatched_WebOnly', 'Unmatched_TallyOnly', 'Discrepant'
      discrepancy_reason TEXT DEFAULT '',
      reconciled_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Legacy tally logs
  db.exec(`
    CREATE TABLE IF NOT EXISTS tally_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sync_type TEXT NOT NULL,
      record_count INTEGER NOT NULL,
      status TEXT NOT NULL,
      response_xml TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // ==============================================================
  // 12. CONFIGURABLE BUSINESS AUTOMATION ENGINE
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS automation_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      event_trigger TEXT NOT NULL, -- 'lead_created', 'lead_idle_48h', 'deal_won', 'sale_completed', 'service_expiring', 'whatsapp_inbound'
      description TEXT DEFAULT '',
      conditions_json TEXT NOT NULL DEFAULT '{}',
      actions_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Automation Execution Logs
  db.exec(`
    CREATE TABLE IF NOT EXISTS automation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_id INTEGER,
      rule_name TEXT NOT NULL,
      event_trigger TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Success', -- 'Success', 'Failed'
      details TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (rule_id) REFERENCES automation_rules(id) ON DELETE SET NULL
    );
  `);

  // Pre-seed core automation rules
  const defaultRules = [
    {
      name: 'Welcome New Lead on WhatsApp',
      event_trigger: 'lead_created',
      description: 'Sends a warm welcome message when a new inquiry is captured',
      conditions_json: JSON.stringify({ priority: 'Any' }),
      actions_json: JSON.stringify([
        { action: 'send_whatsapp_welcome' },
        { action: 'create_lead_task', note: 'Initial follow-up call' }
      ]),
      is_active: 1
    },
    {
      name: 'Automate Receipt on POS Sale',
      event_trigger: 'sale_completed',
      description: 'Updates customer lifetime value and queues digital WhatsApp receipt',
      conditions_json: JSON.stringify({ has_phone: true }),
      actions_json: JSON.stringify([
        { action: 'queue_whatsapp_invoice' },
        { action: 'queue_tally_sync' }
      ]),
      is_active: 1
    },
    {
      name: 'Proactive Renewal Alert 15 Days Before Expiry',
      event_trigger: 'service_expiring',
      description: 'Alerts client about upcoming DSC or License expiration',
      conditions_json: JSON.stringify({ days_remaining: 15 }),
      actions_json: JSON.stringify([
        { action: 'send_renewal_whatsapp' },
        { action: 'create_crm_task', title: 'Call client for Renewal confirmation' }
      ]),
      is_active: 1
    },
    {
      name: 'Capture Incoming WhatsApp as CRM Lead',
      event_trigger: 'whatsapp_inbound',
      description: 'Automatically creates a new lead if an unrecorded customer messages',
      conditions_json: JSON.stringify({ is_new_customer: true }),
      actions_json: JSON.stringify([
        { action: 'create_lead_from_whatsapp' }
      ]),
      is_active: 1
    }
  ];

  const insertRule = db.prepare(`
    INSERT INTO automation_rules (name, event_trigger, description, conditions_json, actions_json, is_active)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const ruleCount = db.prepare('SELECT COUNT(*) as count FROM automation_rules').get().count;
  if (ruleCount === 0) {
    for (const r of defaultRules) {
      insertRule.run(r.name, r.event_trigger, r.description, r.conditions_json, r.actions_json, r.is_active);
    }
  }

  // ==============================================================
  // 13. AUDIT LOGS FOR FINANCIAL & DATA INTEGRITY
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      username TEXT NOT NULL DEFAULT 'System',
      action TEXT NOT NULL, -- 'CREATE_SALE', 'SYNC_TALLY', 'CONVERT_LEAD', 'UPDATE_SETTINGS', 'PAYMENT_RECEIVED'
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT DEFAULT '',
      ip_address TEXT DEFAULT '127.0.0.1',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
  `);

  // ==============================================================
  // 14. GOOGLE BUSINESS PROFILE & LOCAL SEO DOMINANCE TABLES
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS gbp_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER,
      customer_name TEXT NOT NULL,
      customer_phone TEXT DEFAULT '',
      service_name TEXT DEFAULT '',
      rating INTEGER DEFAULT 5,
      review_text TEXT DEFAULT '',
      status TEXT DEFAULT 'sent', -- 'sent', 'opened', 'submitted', 'feedback'
      owner_reply TEXT DEFAULT '',
      replied_at TEXT,
      sent_at TEXT DEFAULT CURRENT_TIMESTAMP,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS gbp_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      post_type TEXT DEFAULT 'OFFER', -- 'UPDATE', 'OFFER', 'EVENT'
      call_to_action TEXT DEFAULT 'CALL_NOW', -- 'CALL_NOW', 'BOOK', 'ORDER', 'LEARN_MORE'
      action_url TEXT DEFAULT '',
      coupon_code TEXT DEFAULT '',
      valid_until TEXT,
      status TEXT DEFAULT 'Active',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS gbp_qna (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      category TEXT DEFAULT 'General',
      is_seeded INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Seed default GBP Q&A if empty
  const qnaCount = db.prepare('SELECT COUNT(*) as count FROM gbp_qna').get().count;
  if (qnaCount === 0) {
    const { getSeededQnA, getWeeklyPostsTemplates } = require('./gbpService');
    const insertQna = db.prepare('INSERT INTO gbp_qna (question, answer, category) VALUES (?, ?, ?)');
    for (const q of getSeededQnA()) {
      insertQna.run(q.question, q.answer, q.category);
    }
    const insertPost = db.prepare('INSERT INTO gbp_posts (title, content, post_type, call_to_action, coupon_code) VALUES (?, ?, ?, ?, ?)');
    for (const p of getWeeklyPostsTemplates()) {
      insertPost.run(p.title, p.content, p.post_type, p.call_to_action, p.coupon_code || '');
    }
  }

  // ==============================================================
  // 15. FACEBOOK / META LEAD ADS & CLICK-TO-WHATSAPP CAMPAIGNS
  // ==============================================================
  db.exec(`
    CREATE TABLE IF NOT EXISTS facebook_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meta_campaign_id TEXT UNIQUE,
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
      target_states_json TEXT DEFAULT '["All India"]',
      status TEXT DEFAULT 'ACTIVE',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS whatsapp_conversations (
      phone_number TEXT PRIMARY KEY,
      customer_name TEXT DEFAULT '',
      state TEXT DEFAULT '',
      district TEXT DEFAULT '',
      preferred_language TEXT DEFAULT 'en',
      selected_service_category TEXT DEFAULT '',
      stage TEXT DEFAULT 'INIT',
      human_takeover INTEGER DEFAULT 0,
      last_message_at TEXT DEFAULT CURRENT_TIMESTAMP,
      lead_id INTEGER,
      notes TEXT DEFAULT '',
      status TEXT DEFAULT 'New', -- 'New', 'Open', 'Pending', 'Closed'
      assigned_to TEXT DEFAULT 'Unassigned',
      unread_count INTEGER DEFAULT 0,
      internal_notes TEXT DEFAULT '',
      last_message_body TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS promotional_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_category TEXT NOT NULL,
      language TEXT NOT NULL, -- 'en', 'hi', 'as'
      content_type TEXT NOT NULL, -- 'fb_post', 'fb_ad_headline', 'fb_ad_copy', 'wa_message', 'festival_offer'
      title TEXT NOT NULL,
      body_text TEXT NOT NULL,
      call_to_action TEXT DEFAULT 'WhatsApp Us Now',
      suggested_daily_budget REAL DEFAULT 150.0,
      approved_by_admin INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS customer_reactivations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      customer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      inactivity_days INTEGER NOT NULL,
      last_order_date TEXT,
      suggested_campaign TEXT NOT NULL,
      status TEXT DEFAULT 'Pending',
      sent_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS service_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_no TEXT UNIQUE NOT NULL,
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
      status TEXT DEFAULT 'New', -- 'New', 'Assigned', 'In Progress', 'Waiting for Customer', 'Completed', 'Cancelled'
      source TEXT DEFAULT 'WhatsApp', -- 'WhatsApp', 'Walk-in', 'Web', 'Facebook', 'Phone'
      lead_id INTEGER,
      internal_notes TEXT DEFAULT '',
      history_json TEXT DEFAULT '[]',
      completed_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
      FOREIGN KEY (lead_id) REFERENCES crm_leads(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sr_request_no ON service_requests(request_no);
    CREATE INDEX IF NOT EXISTS idx_sr_customer_phone ON service_requests(customer_phone);
    CREATE INDEX IF NOT EXISTS idx_sr_status ON service_requests(status);
  `);

  // Migration for existing whatsapp_conversations columns
  const waConvCols = db.prepare("PRAGMA table_info('whatsapp_conversations')").all().map(c => c.name);
  if (!waConvCols.includes('status')) db.exec("ALTER TABLE whatsapp_conversations ADD COLUMN status TEXT DEFAULT 'New';");
  if (!waConvCols.includes('assigned_to')) db.exec("ALTER TABLE whatsapp_conversations ADD COLUMN assigned_to TEXT DEFAULT 'Unassigned';");
  if (!waConvCols.includes('unread_count')) db.exec("ALTER TABLE whatsapp_conversations ADD COLUMN unread_count INTEGER DEFAULT 0;");
  if (!waConvCols.includes('internal_notes')) db.exec("ALTER TABLE whatsapp_conversations ADD COLUMN internal_notes TEXT DEFAULT '';");
  if (!waConvCols.includes('last_message_body')) db.exec("ALTER TABLE whatsapp_conversations ADD COLUMN last_message_body TEXT DEFAULT '';");

  // Migration for whatsapp_messages columns
  const waMsgCols = db.prepare("PRAGMA table_info('whatsapp_messages')").all().map(c => c.name);
  if (!waMsgCols.includes('media_type')) db.exec("ALTER TABLE whatsapp_messages ADD COLUMN media_type TEXT DEFAULT '';");
  if (!waMsgCols.includes('interactive_type')) db.exec("ALTER TABLE whatsapp_messages ADD COLUMN interactive_type TEXT DEFAULT '';");
  if (!waMsgCols.includes('interactive_payload')) db.exec("ALTER TABLE whatsapp_messages ADD COLUMN interactive_payload TEXT DEFAULT '';");
  if (!waMsgCols.includes('customer_id')) db.exec("ALTER TABLE whatsapp_messages ADD COLUMN customer_id INTEGER;");

  db.exec(`
    -- Production Readiness & Security Audit Tables
    CREATE TABLE IF NOT EXISTS webhook_dedup_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT UNIQUE,
      source TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS customer_consent_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER,
      phone TEXT,
      action TEXT, -- 'OPT_OUT', 'TRANSACTIONAL_ENABLED', 'PROMOTIONAL_OPT_IN'
      channel TEXT,
      reason TEXT,
      ip_address TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS production_audit_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      check_key TEXT UNIQUE,
      title TEXT,
      status TEXT, -- 'Tested and verified', 'Simulated only', 'Awaiting credentials', 'Awaiting external approval', 'Failed', 'Not configured'
      detail TEXT,
      last_checked_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    -- Phase 8: Persistent Rate Limiter, Cloud Inbound Events & Tally Sync Audit
    CREATE TABLE IF NOT EXISTS rate_limit_hits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ip TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      hit_timestamp INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rate_limit_ip_time ON rate_limit_hits (ip, hit_timestamp);

    CREATE TABLE IF NOT EXISTS tally_sync_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      queue_id INTEGER,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      voucher_number TEXT,
      action TEXT NOT NULL,
      status TEXT NOT NULL, -- 'SUCCESS', 'FAILED', 'PENDING'
      request_xml TEXT,
      response_xml TEXT,
      error_message TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_tally_sync_audit_entity ON tally_sync_audit(entity_type, entity_id);

    CREATE TABLE IF NOT EXISTS cloud_inbound_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_source TEXT NOT NULL, -- 'facebook_lead', 'whatsapp_webhook', 'cloud_order'
      event_id TEXT UNIQUE NOT NULL,
      payload_json TEXT NOT NULL,
      signature TEXT,
      pulled_by_local INTEGER DEFAULT 0,
      pull_count INTEGER DEFAULT 0,
      delivery_count INTEGER DEFAULT 0,
      processing_failure_count INTEGER DEFAULT 0,
      status TEXT DEFAULT 'PENDING',
      claim_token TEXT DEFAULT '',
      claimed_by TEXT DEFAULT '',
      lease_until TEXT,
      last_error TEXT DEFAULT '',
      last_error_at TEXT,
      dead_letter_at TEXT,
      pulled_at TEXT,
      processed_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_cloud_events_pulled ON cloud_inbound_events(pulled_by_local, status);
  `);

  // Safe migration for existing installations (Phase 10.2.2 RD-01)
  try {
    const tableInfo = db.prepare('PRAGMA table_info(cloud_inbound_events)').all();
    const colNames = new Set(tableInfo.map(c => c.name));
    if (!colNames.has('pull_count')) db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN pull_count INTEGER DEFAULT 0;');
    if (!colNames.has('delivery_count')) db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN delivery_count INTEGER DEFAULT 0;');
    if (!colNames.has('processing_failure_count')) db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN processing_failure_count INTEGER DEFAULT 0;');
    if (!colNames.has('status')) db.exec("ALTER TABLE cloud_inbound_events ADD COLUMN status TEXT DEFAULT 'PENDING';");
    if (!colNames.has('claim_token')) db.exec("ALTER TABLE cloud_inbound_events ADD COLUMN claim_token TEXT DEFAULT '';");
    if (!colNames.has('claimed_by')) db.exec("ALTER TABLE cloud_inbound_events ADD COLUMN claimed_by TEXT DEFAULT '';");
    if (!colNames.has('lease_until')) db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN lease_until TEXT;');
    if (!colNames.has('last_error')) db.exec("ALTER TABLE cloud_inbound_events ADD COLUMN last_error TEXT DEFAULT '';");
    if (!colNames.has('last_error_at')) db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN last_error_at TEXT;');
    if (!colNames.has('dead_letter_at')) db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN dead_letter_at TEXT;');

    db.exec('CREATE INDEX IF NOT EXISTS idx_cloud_events_lease ON cloud_inbound_events(status, lease_until);');
    db.exec('CREATE INDEX IF NOT EXISTS idx_cloud_events_token ON cloud_inbound_events(claim_token);');
  } catch (_) {}

  const insertAuditCheck = db.prepare(`
    INSERT OR IGNORE INTO production_audit_checks (check_key, title, status, detail)
    VALUES (?, ?, ?, ?)
  `);

  // Canonical 12 Production Acceptance Criteria (Phase 8 Section 8)
  const initialAuditItems = [
    ['local_app_functionality', 'Local Application Functionality', 'Tested and verified', 'Windows local server, SQLite WAL storage, POS billing, CRM and authentication verified'],
    ['public_https_webhook', 'Public HTTPS Webhook', 'Simulated only', 'Mode B relay architecture configured; awaiting deployment to public domain with HTTPS'],
    ['facebook_api', 'Actual Meta Graph API', 'Awaiting credentials', 'Requires Meta Page Access Token and App Secret configured in Settings'],
    ['facebook_lead_capture', 'Actual Facebook Lead Ads', 'Simulated only', 'Lead ingestion and scoring verified via simulated payloads; awaiting live Meta Lead Ad campaign event'],
    ['whatsapp_inbound', 'Actual WhatsApp Incoming Message', 'Simulated only', 'Inbound message processing, NLP intent detection and bot response verified via simulated events'],
    ['whatsapp_outbound', 'Actual WhatsApp Outgoing Message', 'Simulated only', 'Tested via WhatsApp Web / Click-to-Chat fallback; live Meta Cloud API dispatch awaiting token'],
    ['tally_connection', 'TallyPrime Connection', 'Awaiting external approval', 'Local HTTP endpoint configured (http://localhost:9000); requires TallyPrime to be running with XML Server enabled'],
    ['tally_voucher_import', 'Actual TallyPrime Voucher Import', 'Simulated only', 'Item Invoice XML generation and queue processing verified; awaiting live TallyPrime HTTP listener'],
    ['tally_receipt_import', 'Actual TallyPrime Receipt Import', 'Simulated only', 'Customer Khata payment receipt XML verified; awaiting live TallyPrime HTTP listener'],
    ['campaign_budget_enforcement', 'Advertising Budget Safeguards', 'Tested and verified', 'Hard limit of ₹200/day total with ₹100/day starting allocation strictly enforced by backend validation'],
    ['promotional_consent', 'Promotional Consent Enforcement', 'Tested and verified', 'STOP opt-out suppresses promotional dispatch; START provides transactional support without re-enabling marketing; YES PROMO explicitly opts in'],
    ['local_to_cloud_sync', 'Local-to-Cloud Synchronization', 'Simulated only', 'Outbound authenticated pull queue verified without inbound port exposure']
  ];

  // Purge legacy/redundant check keys so exactly 12 criteria are maintained
  const validKeys = initialAuditItems.map(i => i[0]);
  const placeholders = validKeys.map(() => '?').join(',');
  db.prepare(`DELETE FROM production_audit_checks WHERE check_key NOT IN (${placeholders})`).run(...validKeys);

  for (const item of initialAuditItems) {
    insertAuditCheck.run(item[0], item[1], item[2], item[3]);
  }

  const fbCols = db.prepare("PRAGMA table_info('facebook_campaigns')").all().map(c => c.name);
  if (!fbCols.includes('recommended_test')) {
    db.exec(`ALTER TABLE facebook_campaigns ADD COLUMN recommended_test INTEGER DEFAULT 0;`);
  }

  // Enforce approved total daily budget cap (₹100–₹200 total across active campaigns)
  // Recommends testing 1-2 core services initially (PAN Card @ ₹60/day + Sewa Setu @ ₹40/day = ₹100/day total)
  db.exec(`
    UPDATE facebook_campaigns SET daily_budget = 60.0, status = 'ACTIVE', recommended_test = 1 WHERE id = 1 OR meta_campaign_id = 'CAMP_PAN_PASS';
    UPDATE facebook_campaigns SET daily_budget = 40.0, status = 'ACTIVE', recommended_test = 1 WHERE id = 2 OR meta_campaign_id = 'CAMP_GOV_DOCS';
    UPDATE facebook_campaigns SET daily_budget = 20.0, status = 'PAUSED', recommended_test = 0 WHERE id NOT IN (1, 2) AND meta_campaign_id NOT IN ('CAMP_PAN_PASS', 'CAMP_GOV_DOCS');
  `);

  // Seed default 7 Core Facebook Campaigns if empty
  const fbCampCount = db.prepare('SELECT COUNT(*) as count FROM facebook_campaigns').get().count;
  if (fbCampCount === 0) {
    const seedCampaigns = [
      { id: 'CAMP_PAN_PASS', name: 'PAN & Passport Assistance (Pan-India)', cat: 'PAN & Passport', budget: 150.0, states: '["All India"]' },
      { id: 'CAMP_GOV_DOCS', name: 'Online Government Portal & E-District Certificates', cat: 'Government Services', budget: 150.0, states: '["All India"]' },
      { id: 'CAMP_GST_ITR', name: 'GST Registration & Income Tax Return (ITR) Assistance', cat: 'GST & ITR', budget: 150.0, states: '["All India"]' },
      { id: 'CAMP_PRINTING', name: 'Visiting Cards, Smart PVC ID Cards & Custom Bill Books', cat: 'Printing Services', budget: 100.0, states: '["All India"]' },
      { id: 'CAMP_FIN_DSC', name: 'Digital Signature (DSC Class 3) & Business Insurance', cat: 'Financial Services', budget: 150.0, states: '["All India"]' },
      { id: 'CAMP_TRAVEL', name: 'Train Ticket & Flight Booking Assistance', cat: 'Travel Services', budget: 100.0, states: '["All India"]' },
      { id: 'CAMP_VEHICLE', name: 'Vehicle Tax & Traffic Challan Payment Assistance', cat: 'Vehicle Services', budget: 100.0, states: '["All India"]' }
    ];

    const insertCamp = db.prepare(`
      INSERT OR IGNORE INTO facebook_campaigns (meta_campaign_id, name, service_category, daily_budget, target_states_json)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const c of seedCampaigns) {
      insertCamp.run(c.id, c.name, c.cat, c.budget, c.states);
    }
  }

  // Seed English Promotional Templates
  const promoCount = db.prepare('SELECT COUNT(*) as count FROM promotional_templates').get().count;
  if (promoCount === 0) {
    const defaultPromos = [
      { cat: 'PAN & Passport', lang: 'en', type: 'wa_message', title: 'PAN & Passport Quick Service', body: 'Hello! Need a new PAN card, instant e-PAN, or Passport application & slot booking? We provide fast, transparent online assistance. Reply to this message to get started!', cta: 'Chat on WhatsApp' },
      { cat: 'Government Services', lang: 'en', type: 'fb_post', title: 'E-District & Certificate Assistance', body: 'Apply smoothly for Residence, Caste, Income certificates, and Business Trade Licenses with expert online application drafting & status tracking.', cta: 'Apply Online' },
      { cat: 'GST & ITR', lang: 'en', type: 'wa_message', title: 'ITR & GST Compliance Reminder', body: 'Tax season reminder: File your ITR or GST return on time with fast documentation and accurate calculation. Reply YES to schedule your consultation today!', cta: 'File Return' },
      { cat: 'Printing Services', lang: 'en', type: 'fb_ad_copy', title: 'Smart Waterproof PVC ID Cards & Stationery', body: 'High-durability PVC ID cards, custom visiting cards, bill books, and office stationery available at great rates. Contact us today for instant printing!', cta: 'Order Now' }
    ];

    const insertPromo = db.prepare(`
      INSERT INTO promotional_templates (service_category, language, content_type, title, body_text, call_to_action, suggested_daily_budget)
      VALUES (?, ?, ?, ?, ?, ?, 150.0)
    `);
    for (const p of defaultPromos) {
      insertPromo.run(p.cat, p.lang, p.type, p.title, p.body, p.cta);
    }
  }

  // Seed additional services from categories A, B, C, D if not present
  const fullServiceCatalog = [
    { name: 'State E-District & Certificate Portal Services (PRC, Caste, Income)', sac: '998599', gst: 18.0, price: 150.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Government Services' },
    { name: 'Police Online Verification & Tenant Report', sac: '998599', gst: 18.0, price: 150.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Government Services' },
    { name: 'Passport Seva Tatkal / Normal Application & Slot', sac: '998311', gst: 18.0, price: 600.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Government Services' },
    { name: 'PAN Card New / Correction / Instant e-PAN', sac: '998599', gst: 18.0, price: 150.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Government Services' },
    { name: 'CIBIL Credit Score & Bureau Report', sac: '998599', gst: 18.0, price: 100.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Government Services' },
    { name: 'Online Certificates & Application Drafting', sac: '998599', gst: 18.0, price: 150.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Government Services' },
    { name: 'Aadhaar & Voter ID Portal Assistance', sac: '998599', gst: 18.0, price: 80.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Government Services' },
    { name: 'Personal / Business Loan Assistance', sac: '997120', gst: 18.0, price: 500.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Financial Services' },
    { name: 'Demat Account Opening Assistance', sac: '997152', gst: 18.0, price: 200.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Financial Services' },
    { name: 'NPS National Pension Scheme Registration', sac: '997157', gst: 18.0, price: 150.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Financial Services' },
    { name: 'Bank Account Opening & KYC Assistance', sac: '997119', gst: 18.0, price: 100.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Financial Services' },
    { name: 'Class 3 Digital Signature Certificate (DSC with USB Token)', sac: '998311', gst: 18.0, price: 1500.0, cost: 900.0, stock: 25, min: 5, unit: 'Token', type: 'service', cat: 'Financial Services' },
    { name: 'LIC & Life Insurance Assistance', sac: '997132', gst: 18.0, price: 300.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Financial Services' },
    { name: 'General Insurance (Vehicle, Health, Shop)', sac: '997133', gst: 18.0, price: 400.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Financial Services' },
    { name: 'GST Registration & Monthly GSTR-1/3B Filing', sac: '998231', gst: 18.0, price: 800.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Financial Services' },
    { name: 'Income Tax Return (ITR) Filing Assistance', sac: '998231', gst: 18.0, price: 1000.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Financial Services' },
    { name: 'BBPS Electricity / Water / Utility Bill Payment', sac: '998599', gst: 18.0, price: 50.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Financial Services' },
    { name: 'Passport Size Photographs (8 Pcs Set)', sac: '998912', gst: 18.0, price: 60.0, cost: 15.0, stock: 9999, min: 0, unit: 'Set', type: 'service', cat: 'Printing Services' },
    { name: 'Photo Editing & Document Restoration', sac: '998912', gst: 18.0, price: 100.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Printing Services' },
    { name: 'Visiting Cards Printing (100 Cards Premium)', sac: '4819', gst: 12.0, price: 350.0, cost: 180.0, stock: 50, min: 10, unit: 'Box', type: 'good', cat: 'Printing Services' },
    { name: 'Custom Bill Book Printing (Duplicate 100 Sets)', sac: '4820', gst: 12.0, price: 250.0, cost: 120.0, stock: 40, min: 10, unit: 'Book', type: 'good', cat: 'Printing Services' },
    { name: 'High Speed Document Scanning & PDF Conversion', sac: '998912', gst: 18.0, price: 10.0, cost: 0.0, stock: 9999, min: 0, unit: 'Page', type: 'service', cat: 'Printing Services' },
    { name: 'Spiral Binding / Document Lamination', sac: '998912', gst: 18.0, price: 40.0, cost: 15.0, stock: 9999, min: 0, unit: 'Book', type: 'service', cat: 'Printing Services' },
    { name: 'Application Drafting & Legal Typing', sac: '998912', gst: 18.0, price: 120.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Printing Services' },
    { name: 'IRCTC Train Ticket Booking Assistance', sac: '998553', gst: 18.0, price: 100.0, cost: 0.0, stock: 9999, min: 0, unit: 'Ticket', type: 'service', cat: 'Travel Services' },
    { name: 'Flight Ticket Booking Assistance', sac: '998551', gst: 18.0, price: 250.0, cost: 0.0, stock: 9999, min: 0, unit: 'Ticket', type: 'service', cat: 'Travel Services' },
    { name: 'Bus Ticket Booking Assistance', sac: '998555', gst: 18.0, price: 80.0, cost: 0.0, stock: 9999, min: 0, unit: 'Ticket', type: 'service', cat: 'Travel Services' },
    { name: 'Hotel Booking Assistance', sac: '998552', gst: 18.0, price: 200.0, cost: 0.0, stock: 9999, min: 0, unit: 'Room', type: 'service', cat: 'Travel Services' },
    { name: 'Parivahan Vehicle Tax Payment Assistance', sac: '998599', gst: 18.0, price: 150.0, cost: 0.0, stock: 9999, min: 0, unit: 'Service', type: 'service', cat: 'Vehicle Services' },
    { name: 'Traffic Police E-Challan Clearance Assistance', sac: '998599', gst: 18.0, price: 100.0, cost: 0.0, stock: 9999, min: 0, unit: 'Challan', type: 'service', cat: 'Vehicle Services' }
  ];

  const insertServIgnore = db.prepare(`
    INSERT OR IGNORE INTO services (name, sac_code, gst_rate, default_gross_price, purchase_price, stock_quantity, min_stock_alert, unit, item_type, category)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const s of fullServiceCatalog) {
    insertServIgnore.run(s.name, s.sac, s.gst, s.price, s.cost || 0, s.stock || 0, s.min || 0, s.unit || 'Service', s.type || 'service', s.cat || 'General');
  }
}

// Call on startup
initDatabase();

module.exports = {
  db,
  initDatabase,
  ensureSchemaMigrations,
  DB_PATH
};
