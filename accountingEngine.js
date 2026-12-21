// accountingEngine.js - Universal Multi-Tenant Double-Entry Accounting Engine
// Manages Chart of Accounts, Ledger Groups, Financial Periods, Balanced Journal Postings,
// Immutable Audit Vouchers, Reversals, Credit/Debit Notes, Trial Balance, P&L, Balance Sheet,
// Cash Flow Statement, and Receivables/Payables Aging.

const { round2 } = require('./gstEngine');

const STANDARD_GROUPS = [
  { code: '1000', name: 'Current Assets', nature: 'Asset', order: 10 },
  { code: '1100', name: 'Cash-in-Hand', nature: 'Asset', order: 11 },
  { code: '1200', name: 'Bank Accounts', nature: 'Asset', order: 12 },
  { code: '1300', name: 'Sundry Debtors (Receivables)', nature: 'Asset', order: 13 },
  { code: '1400', name: 'Inventory & Stock-in-Hand', nature: 'Asset', order: 14 },
  { code: '1500', name: 'Input Tax Credit (GST Recoverable)', nature: 'Asset', order: 15 },
  { code: '1600', name: 'Fixed Assets', nature: 'Asset', order: 16 },
  { code: '2000', name: 'Current Liabilities', nature: 'Liability', order: 20 },
  { code: '2100', name: 'Sundry Creditors (Payables)', nature: 'Liability', order: 21 },
  { code: '2200', name: 'Output Tax & Statutory Dues', nature: 'Liability', order: 22 },
  { code: '3000', name: 'Capital & Reserves', nature: 'Equity', order: 30 },
  { code: '4000', name: 'Direct Revenue & Sales', nature: 'Income', order: 40 },
  { code: '4100', name: 'Indirect Income', nature: 'Income', order: 41 },
  { code: '5000', name: 'Direct Costs & Purchases', nature: 'Expense', order: 50 },
  { code: '5100', name: 'Indirect & Operating Expenses', nature: 'Expense', order: 51 }
];

const STANDARD_ACCOUNTS = [
  { code: '1101', name: 'Cash in Hand', group: '1100', nature: 'Asset', subType: 'cash' },
  { code: '1201', name: 'Primary Bank Account', group: '1200', nature: 'Asset', subType: 'bank' },
  { code: '1202', name: 'UPI / Digital Wallet Clearing', group: '1200', nature: 'Asset', subType: 'upi_clearing' },
  { code: '1301', name: 'Sundry Debtors (Trade Receivables)', group: '1300', nature: 'Asset', subType: 'debtor' },
  { code: '1401', name: 'Merchandise Inventory', group: '1400', nature: 'Asset', subType: 'inventory' },
  { code: '1501', name: 'Input CGST (ITC)', group: '1500', nature: 'Asset', subType: 'input_cgst' },
  { code: '1502', name: 'Input SGST (ITC)', group: '1500', nature: 'Asset', subType: 'input_sgst' },
  { code: '1503', name: 'Input IGST (ITC)', group: '1500', nature: 'Asset', subType: 'input_igst' },
  { code: '2101', name: 'Sundry Creditors (Trade Payables)', group: '2100', nature: 'Liability', subType: 'creditor' },
  { code: '2201', name: 'Output CGST Payable', group: '2200', nature: 'Liability', subType: 'output_cgst' },
  { code: '2202', name: 'Output SGST Payable', group: '2200', nature: 'Liability', subType: 'output_sgst' },
  { code: '2203', name: 'Output IGST Payable', group: '2200', nature: 'Liability', subType: 'output_igst' },
  { code: '3001', name: 'Owner Capital Account', group: '3000', nature: 'Equity', subType: 'capital' },
  { code: '3002', name: 'Owner Drawings', group: '3000', nature: 'Equity', subType: 'drawings' },
  { code: '4001', name: 'Sales Revenue — Services', group: '4000', nature: 'Income', subType: 'sales' },
  { code: '4002', name: 'Sales Revenue — Goods', group: '4000', nature: 'Income', subType: 'sales_goods' },
  { code: '4101', name: 'Other Operating Income', group: '4100', nature: 'Income', subType: 'other_income' },
  { code: '4102', name: 'Rounding Off Account', group: '4100', nature: 'Income', subType: 'round_off' },
  { code: '5001', name: 'Purchases & Direct Costs', group: '5000', nature: 'Expense', subType: 'purchase' },
  { code: '5101', name: 'Office & Operating Expenses', group: '5100', nature: 'Expense', subType: 'expense' }
];

function ensureAccountingSchema(rawDb) {
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS ledger_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      primary_nature TEXT NOT NULL CHECK (primary_nature IN ('Asset', 'Liability', 'Equity', 'Income', 'Expense')),
      parent_group_id INTEGER DEFAULT NULL,
      display_order INTEGER NOT NULL DEFAULT 100,
      is_system INTEGER NOT NULL DEFAULT 1,
      UNIQUE(tenant_id, code),
      UNIQUE(tenant_id, name),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chart_of_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      account_code TEXT NOT NULL,
      account_name TEXT NOT NULL,
      group_id INTEGER NOT NULL,
      primary_nature TEXT NOT NULL CHECK (primary_nature IN ('Asset', 'Liability', 'Equity', 'Income', 'Expense')),
      sub_type TEXT NOT NULL DEFAULT 'general',
      opening_balance REAL NOT NULL DEFAULT 0.0,
      opening_dr_cr TEXT NOT NULL DEFAULT 'DR' CHECK (opening_dr_cr IN ('DR', 'CR')),
      linked_customer_id INTEGER DEFAULT NULL,
      linked_vendor_name TEXT DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tenant_id, account_code),
      UNIQUE(tenant_id, account_name),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      FOREIGN KEY (group_id) REFERENCES ledger_groups(id)
    );

    CREATE TABLE IF NOT EXISTS financial_periods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      period_name TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'soft_locked', 'closed')),
      closed_at TEXT DEFAULT NULL,
      closed_by INTEGER DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tenant_id, period_name),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      branch_id INTEGER DEFAULT NULL,
      period_id INTEGER DEFAULT NULL,
      entry_no TEXT NOT NULL,
      entry_date TEXT NOT NULL,
      voucher_type TEXT NOT NULL CHECK (voucher_type IN ('Sales', 'Purchase', 'Receipt', 'Payment', 'Journal', 'Contra', 'CreditNote', 'DebitNote', 'Opening', 'Reversal')),
      source_type TEXT DEFAULT 'manual',
      source_id INTEGER DEFAULT NULL,
      narration TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'reversed')),
      reversed_by_entry_id INTEGER DEFAULT NULL,
      total_debit REAL NOT NULL DEFAULT 0.0,
      total_credit REAL NOT NULL DEFAULT 0.0,
      created_by INTEGER DEFAULT NULL,
      posted_at TEXT DEFAULT CURRENT_TIMESTAMP,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tenant_id, entry_no),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      FOREIGN KEY (period_id) REFERENCES financial_periods(id)
    );

    CREATE TABLE IF NOT EXISTS journal_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      journal_entry_id INTEGER NOT NULL,
      line_no INTEGER NOT NULL DEFAULT 1,
      account_id INTEGER NOT NULL,
      debit_amount REAL NOT NULL DEFAULT 0.0 CHECK (debit_amount >= 0),
      credit_amount REAL NOT NULL DEFAULT 0.0 CHECK (credit_amount >= 0),
      tax_component TEXT DEFAULT 'NONE',
      party_name TEXT DEFAULT '',
      line_narration TEXT DEFAULT '',
      CHECK ((debit_amount > 0 AND credit_amount = 0) OR (credit_amount > 0 AND debit_amount = 0)),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      FOREIGN KEY (journal_entry_id) REFERENCES journal_entries(id) ON DELETE CASCADE,
      FOREIGN KEY (account_id) REFERENCES chart_of_accounts(id)
    );

    CREATE TABLE IF NOT EXISTS credit_debit_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      branch_id INTEGER DEFAULT NULL,
      note_type TEXT NOT NULL CHECK (note_type IN ('credit_note', 'debit_note')),
      note_no TEXT NOT NULL,
      note_date TEXT NOT NULL,
      original_invoice_id INTEGER DEFAULT NULL,
      original_purchase_id INTEGER DEFAULT NULL,
      party_name TEXT NOT NULL,
      taxable_amount REAL NOT NULL DEFAULT 0.0,
      cgst_amount REAL NOT NULL DEFAULT 0.0,
      sgst_amount REAL NOT NULL DEFAULT 0.0,
      igst_amount REAL NOT NULL DEFAULT 0.0,
      total_amount REAL NOT NULL DEFAULT 0.0,
      reason TEXT DEFAULT '',
      journal_entry_id INTEGER DEFAULT NULL,
      created_by INTEGER DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tenant_id, note_no),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      FOREIGN KEY (journal_entry_id) REFERENCES journal_entries(id)
    );

    CREATE INDEX IF NOT EXISTS idx_coa_tenant_sub ON chart_of_accounts(tenant_id, sub_type);
    CREATE INDEX IF NOT EXISTS idx_je_tenant_date ON journal_entries(tenant_id, entry_date, status);
    CREATE INDEX IF NOT EXISTS idx_je_source ON journal_entries(tenant_id, source_type, source_id);
    CREATE INDEX IF NOT EXISTS idx_jl_entry ON journal_lines(tenant_id, journal_entry_id);
    CREATE INDEX IF NOT EXISTS idx_jl_account ON journal_lines(tenant_id, account_id);

    -- Database-level Double-Entry Invariant Triggers:
    -- 1. Any transition to status='posted' requires >=2 lines, positive total, and exact Dr=Cr equality.
    CREATE TRIGGER IF NOT EXISTS trg_je_post_balance_check
    BEFORE UPDATE OF status ON journal_entries
    WHEN NEW.status = 'posted'
    BEGIN
      SELECT CASE
        WHEN (SELECT COUNT(*) FROM journal_lines WHERE journal_entry_id = NEW.id) < 2
          THEN RAISE(ABORT, 'DOUBLE_ENTRY_VIOLATION: Journal entry must contain at least 2 lines')
        WHEN ROUND(COALESCE((SELECT SUM(debit_amount) FROM journal_lines WHERE journal_entry_id = NEW.id), 0), 2) <= 0
          THEN RAISE(ABORT, 'DOUBLE_ENTRY_VIOLATION: Journal entry total must be positive')
        WHEN ABS(
          ROUND(COALESCE((SELECT SUM(debit_amount) FROM journal_lines WHERE journal_entry_id = NEW.id), 0), 2) -
          ROUND(COALESCE((SELECT SUM(credit_amount) FROM journal_lines WHERE journal_entry_id = NEW.id), 0), 2)
        ) >= 0.01
          THEN RAISE(ABORT, 'DOUBLE_ENTRY_VIOLATION: Total debits must equal total credits')
      END;
    END;

    -- 2. Protect posted journal lines from silent tampering/deletion.
    CREATE TRIGGER IF NOT EXISTS trg_jl_immutable_update
    BEFORE UPDATE ON journal_lines
    WHEN (SELECT status FROM journal_entries WHERE id = OLD.journal_entry_id) IN ('posted', 'reversed')
    BEGIN
      SELECT RAISE(ABORT, 'IMMUTABILITY_VIOLATION: Posted journal lines cannot be modified; issue a Reversal or Credit/Debit Note');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_jl_immutable_delete
    BEFORE DELETE ON journal_lines
    WHEN (SELECT status FROM journal_entries WHERE id = OLD.journal_entry_id) IN ('posted', 'reversed')
    BEGIN
      SELECT RAISE(ABORT, 'IMMUTABILITY_VIOLATION: Posted journal lines cannot be deleted; issue a Reversal or Credit/Debit Note');
    END;
  `);

  // Phase K: Tally-aligned Master columns (safe additive migrations)
  try {
    const groupCols = rawDb.prepare("PRAGMA table_info('ledger_groups')").all().map(c => c.name);
    if (!groupCols.includes('tally_parent_name')) {
      rawDb.exec("ALTER TABLE ledger_groups ADD COLUMN tally_parent_name TEXT DEFAULT NULL;");
    }
    if (!groupCols.includes('is_custom')) {
      rawDb.exec("ALTER TABLE ledger_groups ADD COLUMN is_custom INTEGER NOT NULL DEFAULT 0;");
    }
    const coaCols = rawDb.prepare("PRAGMA table_info('chart_of_accounts')").all().map(c => c.name);
    if (!coaCols.includes('tally_ledger_name')) {
      rawDb.exec("ALTER TABLE chart_of_accounts ADD COLUMN tally_ledger_name TEXT DEFAULT NULL;");
    }
    if (!coaCols.includes('tally_synced')) {
      rawDb.exec("ALTER TABLE chart_of_accounts ADD COLUMN tally_synced INTEGER NOT NULL DEFAULT 0;");
    }
    if (!coaCols.includes('tally_last_pushed_at')) {
      rawDb.exec("ALTER TABLE chart_of_accounts ADD COLUMN tally_last_pushed_at TEXT DEFAULT NULL;");
    }
    if (!coaCols.includes('state')) {
      rawDb.exec("ALTER TABLE chart_of_accounts ADD COLUMN state TEXT DEFAULT NULL;");
    }
    if (!coaCols.includes('gstin')) {
      rawDb.exec("ALTER TABLE chart_of_accounts ADD COLUMN gstin TEXT DEFAULT NULL;");
    }
    if (!coaCols.includes('address')) {
      rawDb.exec("ALTER TABLE chart_of_accounts ADD COLUMN address TEXT DEFAULT '';");
    }
    if (!coaCols.includes('phone')) {
      rawDb.exec("ALTER TABLE chart_of_accounts ADD COLUMN phone TEXT DEFAULT '';");
    }
  } catch (migrationErr) {
    console.warn('[AccountingEngine] Phase K schema check warning:', migrationErr.message);
  }
}

const TALLY_STANDARD_PARENT_GROUPS = [
  { name: 'Bank Accounts', parent: 'Current Assets', nature: 'Asset', order: 12 },
  { name: 'Cash-in-Hand', parent: 'Current Assets', nature: 'Asset', order: 11 },
  { name: 'Sundry Debtors', parent: 'Current Assets', nature: 'Asset', order: 13 },
  { name: 'Sundry Creditors', parent: 'Current Liabilities', nature: 'Liability', order: 21 },
  { name: 'Purchase Accounts', parent: '', nature: 'Expense', order: 50 },
  { name: 'Sales Accounts', parent: '', nature: 'Income', order: 40 },
  { name: 'Direct Incomes', parent: '', nature: 'Income', order: 42 },
  { name: 'Indirect Incomes', parent: '', nature: 'Income', order: 41 },
  { name: 'Direct Expenses', parent: '', nature: 'Expense', order: 52 },
  { name: 'Indirect Expenses', parent: '', nature: 'Expense', order: 51 },
  { name: 'Duties & Taxes', parent: 'Current Liabilities', nature: 'Liability', order: 22 },
  { name: 'Current Assets', parent: '', nature: 'Asset', order: 10 },
  { name: 'Current Liabilities', parent: '', nature: 'Liability', order: 20 },
  { name: 'Capital Account', parent: '', nature: 'Equity', order: 30 },
  { name: 'Fixed Assets', parent: '', nature: 'Asset', order: 16 },
  { name: 'Deposits (Asset)', parent: 'Current Assets', nature: 'Asset', order: 17 },
  { name: 'Stock-in-Hand', parent: 'Current Assets', nature: 'Asset', order: 14 },
  { name: 'Reserves & Surplus', parent: 'Capital Account', nature: 'Equity', order: 31 },
  { name: 'Loans & Advances (Asset)', parent: 'Current Assets', nature: 'Asset', order: 18 },
  { name: 'Loans (Liability)', parent: '', nature: 'Liability', order: 24 },
  { name: 'Provisions', parent: 'Current Liabilities', nature: 'Liability', order: 23 }
];

const TALLY_GROUP_NAME_MAP = {
  'Current Assets': 'Current Assets',
  'Cash-in-Hand': 'Cash-in-Hand',
  'Bank Accounts': 'Bank Accounts',
  'Sundry Debtors (Receivables)': 'Sundry Debtors',
  'Sundry Debtors': 'Sundry Debtors',
  'Inventory & Stock-in-Hand': 'Stock-in-Hand',
  'Stock-in-Hand': 'Stock-in-Hand',
  'Input Tax Credit (GST Recoverable)': 'Duties & Taxes',
  'Fixed Assets': 'Fixed Assets',
  'Current Liabilities': 'Current Liabilities',
  'Sundry Creditors (Payables)': 'Sundry Creditors',
  'Sundry Creditors': 'Sundry Creditors',
  'Output Tax & Statutory Dues': 'Duties & Taxes',
  'Duties & Taxes': 'Duties & Taxes',
  'Capital & Reserves': 'Capital Account',
  'Capital Account': 'Capital Account',
  'Direct Revenue & Sales': 'Sales Accounts',
  'Sales Accounts': 'Sales Accounts',
  'Indirect Income': 'Indirect Incomes',
  'Indirect Incomes': 'Indirect Incomes',
  'Direct Costs & Purchases': 'Purchase Accounts',
  'Purchase Accounts': 'Purchase Accounts',
  'Indirect & Operating Expenses': 'Indirect Expenses',
  'Indirect Expenses': 'Indirect Expenses'
};

// Explicit opt-in NITI ENTITY TallyPrime Master Preset (verified against live company on port 9000)
const NITI_TALLY_LEDGER_PRESET = [
  { name: 'Airtel Payment Bank', group: 'Bank Accounts', nature: 'Asset', subType: 'bank' },
  { name: 'Bank of Baroda', group: 'Bank Accounts', nature: 'Asset', subType: 'bank' },
  { name: 'Google Pay Business – Settlement Pending', group: 'Bank Accounts', nature: 'Asset', subType: 'upi_clearing' },
  { name: 'Kotak Mahindra Bank', group: 'Bank Accounts', nature: 'Asset', subType: 'bank' },
  { name: 'Capital Account', group: 'Capital Account', nature: 'Equity', subType: 'capital' },
  { name: "Owner's Drawings", group: 'Capital Account', nature: 'Equity', subType: 'equity' },
  { name: 'Cash', group: 'Cash-in-Hand', nature: 'Asset', subType: 'cash' },
  { name: 'CSC Wallet', group: 'Current Assets', nature: 'Asset', subType: 'portal_wallet' },
  { name: 'Google Pay Business Clearing', group: 'Current Assets', nature: 'Asset', subType: 'upi_clearing' },
  { name: 'Government Fees Recoverable', group: 'Current Assets', nature: 'Asset', subType: 'govt_recoverable' },
  { name: 'IRCTC Clearing Ledger', group: 'Current Assets', nature: 'Asset', subType: 'clearing' },
  { name: 'Learner Licence Government Fee Recoverable', group: 'Current Assets', nature: 'Asset', subType: 'govt_recoverable' },
  { name: 'NEHU PhD Programme Form Fill-up', group: 'Current Assets', nature: 'Asset', subType: 'govt_recoverable' },
  { name: 'CSC Customer Settlement', group: 'Current Liabilities', nature: 'Liability', subType: 'clearing_liability' },
  { name: "Wife's Credit Card Payable", group: 'Current Liabilities', nature: 'Liability', subType: 'general' },
  { name: 'Post Office RD', group: 'Deposits (Asset)', nature: 'Asset', subType: 'deposit' },
  { name: 'CSC Service Charges / Cost', group: 'Direct Expenses', nature: 'Expense', subType: 'direct_expense' },
  { name: 'Input CGST', group: 'Duties & Taxes', nature: 'Asset', subType: 'input_cgst' },
  { name: 'Input IGST', group: 'Duties & Taxes', nature: 'Asset', subType: 'input_igst' },
  { name: 'Input SGST', group: 'Duties & Taxes', nature: 'Asset', subType: 'input_sgst' },
  { name: 'Output CGST', group: 'Duties & Taxes', nature: 'Liability', subType: 'output_cgst' },
  { name: 'Output IGST', group: 'Duties & Taxes', nature: 'Liability', subType: 'output_igst' },
  { name: 'Output SGST', group: 'Duties & Taxes', nature: 'Liability', subType: 'output_sgst' },
  { name: 'TallyPrime Software License', group: 'Fixed Assets', nature: 'Asset', subType: 'fixed_asset' },
  { name: 'Bank Charges', group: 'Indirect Expenses', nature: 'Expense', subType: 'expense_op' },
  { name: 'Credit Card EMI', group: 'Indirect Expenses', nature: 'Expense', subType: 'expense_op' },
  { name: 'Discount', group: 'Indirect Expenses', nature: 'Expense', subType: 'discount' },
  { name: 'Electricity Expenses', group: 'Indirect Expenses', nature: 'Expense', subType: 'expense_op' },
  { name: 'Mobile & Internet', group: 'Indirect Expenses', nature: 'Expense', subType: 'expense_op' },
  { name: 'Payment Gateway Charges', group: 'Indirect Expenses', nature: 'Expense', subType: 'expense_op' },
  { name: 'Rouding Off', group: 'Indirect Expenses', nature: 'Expense', subType: 'round_off' },
  { name: 'Agent Commission Income', group: 'Indirect Incomes', nature: 'Income', subType: 'indirect_income' },
  { name: 'Printing Job Work Purchase', group: 'Purchase Accounts', nature: 'Expense', subType: 'purchase' },
  { name: 'Purchase Goods', group: 'Purchase Accounts', nature: 'Expense', subType: 'purchase' },
  { name: 'Purchase Services', group: 'Purchase Accounts', nature: 'Expense', subType: 'purchase' },
  { name: 'Sales Goods', group: 'Sales Accounts', nature: 'Income', subType: 'sales_goods' },
  { name: 'Sales Services', group: 'Sales Accounts', nature: 'Income', subType: 'sales_service' },
  { name: 'CSC Portal Service Assistance', group: 'Sales Accounts', nature: 'Income', subType: 'sales_service' },
  { name: 'Walk in Customer', group: 'Sundry Debtors', nature: 'Asset', subType: 'debtor' }
];

function inferNatureFromTallyGroup(groupName) {
  const g = String(groupName || '').trim().toLowerCase();
  if (!g) return 'Asset';
  const match = TALLY_STANDARD_PARENT_GROUPS.find(x => x.name.toLowerCase() === g);
  if (match) return match.nature;
  if (g.includes('creditor') || g.includes('liabilit') || g.includes('output') || g.includes('provision') || g.includes('loan')) return 'Liability';
  if (g.includes('capital') || g.includes('reserve')) return 'Equity';
  if (g.includes('sales') || g.includes('income')) return 'Income';
  if (g.includes('purchase') || g.includes('expense')) return 'Expense';
  return 'Asset';
}

function resolveTallyGroupName(groupRow, groupsById = {}) {
  if (!groupRow) return 'Current Assets';
  if (groupRow.tally_parent_name && !groupRow.is_custom) return groupRow.tally_parent_name;
  if (TALLY_GROUP_NAME_MAP[groupRow.name]) return TALLY_GROUP_NAME_MAP[groupRow.name];
  if (groupRow.is_custom) return groupRow.name;
  if (groupRow.parent_group_id && groupsById[groupRow.parent_group_id]) {
    return resolveTallyGroupName(groupsById[groupRow.parent_group_id], groupsById);
  }
  return groupRow.name || 'Current Assets';
}

function inferSubTypeFromGroupName(groupName, explicitSubType = '') {
  if (explicitSubType && explicitSubType !== 'general') return explicitSubType;
  const g = String(groupName || '').toLowerCase();
  if (g.includes('debtor')) return 'debtor';
  if (g.includes('creditor')) return 'creditor';
  if (g.includes('bank')) return 'bank';
  if (g.includes('cash')) return 'cash';
  if (g.includes('sales')) return 'sales_service';
  if (g.includes('purchase')) return 'purchase';
  if (g.includes('duties') || g.includes('tax')) return 'tax';
  return explicitSubType || 'general';
}

function createCustomLedgerGroup(rawDb, tenantId, payload = {}) {
  ensureTenantAccountingSetup(rawDb, tenantId);
  const name = String(payload.name || '').trim();
  if (name.length < 2) {
    const err = new Error('Custom group name must be at least 2 characters.');
    err.statusCode = 400;
    throw err;
  }

  let parentGroup = null;
  if (payload.parent_group_id) {
    parentGroup = rawDb.prepare('SELECT * FROM ledger_groups WHERE id = ? AND tenant_id = ?').get(parseInt(payload.parent_group_id, 10), tenantId);
  }
  const parentNameInput = String(payload.parent_group_name || payload.tally_parent_name || '').trim();
  if (!parentGroup && parentNameInput) {
    parentGroup = rawDb.prepare('SELECT * FROM ledger_groups WHERE tenant_id = ? AND (LOWER(name) = LOWER(?) OR LOWER(tally_parent_name) = LOWER(?)) LIMIT 1')
      .get(tenantId, parentNameInput, parentNameInput);
  }

  const allGroups = rawDb.prepare('SELECT * FROM ledger_groups WHERE tenant_id = ?').all(tenantId);
  const byId = Object.fromEntries(allGroups.map(g => [g.id, g]));
  const resolvedParentTallyName = parentGroup
    ? resolveTallyGroupName(parentGroup, byId)
    : (parentNameInput || 'Primary');
  const nature = ['Asset', 'Liability', 'Equity', 'Income', 'Expense'].includes(payload.primary_nature)
    ? payload.primary_nature
    : (parentGroup ? parentGroup.primary_nature : inferNatureFromTallyGroup(resolvedParentTallyName));

  let code = String(payload.code || '').trim();
  if (!code) {
    const maxRow = rawDb.prepare('SELECT COUNT(*) as cnt FROM ledger_groups WHERE tenant_id = ?').get(tenantId);
    code = `CG-${1500 + (maxRow ? maxRow.cnt : 0) + 1}`;
    while (rawDb.prepare('SELECT 1 FROM ledger_groups WHERE tenant_id = ? AND code = ?').get(tenantId, code)) {
      code = `CG-${Math.floor(1600 + Math.random() * 8000)}`;
    }
  }

  const displayOrder = parentGroup ? parentGroup.display_order : (inferNatureFromTallyGroup(resolvedParentTallyName) === 'Liability' ? 25 : 60);
  try {
    const ins = rawDb.prepare(`
      INSERT INTO ledger_groups (tenant_id, code, name, primary_nature, parent_group_id, display_order, is_system, tally_parent_name, is_custom)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1)
    `).run(tenantId, code, name, nature, parentGroup ? parentGroup.id : null, displayOrder, resolvedParentTallyName);
    return rawDb.prepare('SELECT * FROM ledger_groups WHERE id = ? AND tenant_id = ?').get(ins.lastInsertRowid, tenantId);
  } catch (e) {
    const err = new Error('Group code or name already exists.');
    err.statusCode = 409;
    throw err;
  }
}

function createLedgerAccount(rawDb, tenantId, payload = {}) {
  ensureTenantAccountingSetup(rawDb, tenantId);
  const accountName = String(payload.account_name || payload.name || '').trim();
  if (accountName.length < 2) {
    const err = new Error('Ledger name must be at least 2 characters.');
    err.statusCode = 400;
    throw err;
  }

  let group = null;
  if (payload.group_id) {
    group = rawDb.prepare('SELECT * FROM ledger_groups WHERE id = ? AND tenant_id = ?').get(parseInt(payload.group_id, 10), tenantId);
  }
  const requestedGroupName = String(payload.group_name || payload.parent_group || '').trim();
  if (!group && requestedGroupName) {
    group = rawDb.prepare('SELECT * FROM ledger_groups WHERE tenant_id = ? AND LOWER(name) = LOWER(?) LIMIT 1')
      .get(tenantId, requestedGroupName);
    if (!group) {
      group = rawDb.prepare('SELECT * FROM ledger_groups WHERE tenant_id = ? AND is_custom = 0 AND LOWER(tally_parent_name) = LOWER(?) LIMIT 1')
        .get(tenantId, requestedGroupName);
    }
    if (!group) {
      const mappedInternal = Object.entries(TALLY_GROUP_NAME_MAP).find(([, v]) => v.toLowerCase() === requestedGroupName.toLowerCase());
      if (mappedInternal) {
        group = rawDb.prepare('SELECT * FROM ledger_groups WHERE tenant_id = ? AND LOWER(name) = LOWER(?) LIMIT 1').get(tenantId, mappedInternal[0]);
      }
    }
    if (!group) {
      const stdMatch = TALLY_STANDARD_PARENT_GROUPS.find(g => g.name.toLowerCase() === requestedGroupName.toLowerCase());
      if (stdMatch) {
        group = createCustomLedgerGroup(rawDb, tenantId, {
          name: stdMatch.name,
          primary_nature: stdMatch.nature,
          tally_parent_name: stdMatch.parent || 'Primary'
        });
      }
    }
  }
  if (!group) {
    const err = new Error('Valid ledger group is required.');
    err.statusCode = 400;
    throw err;
  }

  let accountCode = String(payload.account_code || '').trim();
  if (!accountCode) {
    const baseNum = parseInt(String(group.code).replace(/\D/g, ''), 10) || 6000;
    let candidate = baseNum + 50;
    while (rawDb.prepare('SELECT 1 FROM chart_of_accounts WHERE tenant_id = ? AND account_code = ?').get(tenantId, String(candidate))) {
      candidate++;
    }
    accountCode = String(candidate);
  }

  const openBal = Math.max(0, Number.isFinite(Number(payload.opening_balance)) ? Number(payload.opening_balance) : 0);
  const drCr = payload.opening_dr_cr === 'CR' ? 'CR' : 'DR';
  const tallyLedgerName = String(payload.tally_ledger_name || accountName).trim();
  const state = payload.state ? String(payload.state).trim() : null;
  const gstin = payload.gstin ? String(payload.gstin).trim().toUpperCase() : null;
  const address = String(payload.address || '').trim();
  const phone = String(payload.phone || '').trim();
  const subType = inferSubTypeFromGroupName(`${group.name} ${group.tally_parent_name || ''}`, payload.sub_type);

  try {
    const ins = rawDb.prepare(`
      INSERT INTO chart_of_accounts (
        tenant_id, account_code, account_name, group_id, primary_nature, sub_type,
        opening_balance, opening_dr_cr, is_system, is_active,
        tally_ledger_name, tally_synced, state, gstin, address, phone
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, 0, ?, ?, ?, ?)
    `).run(tenantId, accountCode, accountName, group.id, group.primary_nature, subType, openBal, drCr, tallyLedgerName, state, gstin, address, phone);

    return rawDb.prepare(`
      SELECT coa.*, lg.name as group_name, lg.code as group_code, lg.tally_parent_name, lg.is_custom as group_is_custom
      FROM chart_of_accounts coa
      JOIN ledger_groups lg ON coa.group_id = lg.id
      WHERE coa.id = ? AND coa.tenant_id = ?
    `).get(ins.lastInsertRowid, tenantId);
  } catch (e) {
    const err = new Error('Account code or name already exists.');
    err.statusCode = 409;
    throw err;
  }
}

function updateLedgerAccount(rawDb, tenantId, ledgerId, payload = {}) {
  const existing = rawDb.prepare('SELECT * FROM chart_of_accounts WHERE id = ? AND tenant_id = ?').get(ledgerId, tenantId);
  if (!existing) {
    const err = new Error('Ledger not found for this tenant.');
    err.statusCode = 404;
    throw err;
  }

  let group = rawDb.prepare('SELECT * FROM ledger_groups WHERE id = ? AND tenant_id = ?').get(existing.group_id, tenantId);
  if (payload.group_id && parseInt(payload.group_id, 10) !== existing.group_id) {
    const newGroup = rawDb.prepare('SELECT * FROM ledger_groups WHERE id = ? AND tenant_id = ?').get(parseInt(payload.group_id, 10), tenantId);
    if (!newGroup) {
      const err = new Error('Invalid target ledger group.');
      err.statusCode = 400;
      throw err;
    }
    group = newGroup;
  }

  const accountName = payload.account_name !== undefined ? String(payload.account_name).trim() : existing.account_name;
  if (!accountName || accountName.length < 2) {
    const err = new Error('Ledger name must be at least 2 characters.');
    err.statusCode = 400;
    throw err;
  }

  const openBal = payload.opening_balance !== undefined
    ? Math.max(0, Number.isFinite(Number(payload.opening_balance)) ? Number(payload.opening_balance) : existing.opening_balance)
    : existing.opening_balance;
  const drCr = payload.opening_dr_cr ? (payload.opening_dr_cr === 'CR' ? 'CR' : 'DR') : existing.opening_dr_cr;
  const tallyLedgerName = payload.tally_ledger_name !== undefined ? String(payload.tally_ledger_name).trim() : (existing.tally_ledger_name || accountName);
  const state = payload.state !== undefined ? (payload.state ? String(payload.state).trim() : null) : existing.state;
  const gstin = payload.gstin !== undefined ? (payload.gstin ? String(payload.gstin).trim().toUpperCase() : null) : existing.gstin;
  const address = payload.address !== undefined ? String(payload.address || '').trim() : (existing.address || '');
  const phone = payload.phone !== undefined ? String(payload.phone || '').trim() : (existing.phone || '');

  try {
    rawDb.prepare(`
      UPDATE chart_of_accounts
      SET account_name = ?, group_id = ?, primary_nature = ?, opening_balance = ?, opening_dr_cr = ?,
          tally_ledger_name = ?, state = ?, gstin = ?, address = ?, phone = ?
      WHERE id = ? AND tenant_id = ?
    `).run(accountName, group.id, group.primary_nature, openBal, drCr, tallyLedgerName || accountName, state, gstin, address, phone, ledgerId, tenantId);

    return rawDb.prepare(`
      SELECT coa.*, lg.name as group_name, lg.code as group_code, lg.tally_parent_name, lg.is_custom as group_is_custom
      FROM chart_of_accounts coa
      JOIN ledger_groups lg ON coa.group_id = lg.id
      WHERE coa.id = ? AND coa.tenant_id = ?
    `).get(ledgerId, tenantId);
  } catch (e) {
    const err = new Error('Duplicate ledger name.');
    err.statusCode = 409;
    throw err;
  }
}

function markLedgersSyncedToTally(rawDb, tenantId, ledgerIds = null) {
  if (Array.isArray(ledgerIds) && ledgerIds.length > 0) {
    const cleanIds = ledgerIds.map(id => parseInt(id, 10)).filter(n => Number.isFinite(n) && n > 0);
    if (cleanIds.length === 0) return 0;
    const placeholders = cleanIds.map(() => '?').join(',');
    const res = rawDb.prepare(`
      UPDATE chart_of_accounts
      SET tally_synced = 1, tally_last_pushed_at = CURRENT_TIMESTAMP, tally_ledger_name = COALESCE(NULLIF(tally_ledger_name, ''), account_name)
      WHERE tenant_id = ? AND id IN (${placeholders})
    `).run(tenantId, ...cleanIds);
    return res.changes;
  }
  const res = rawDb.prepare(`
    UPDATE chart_of_accounts
    SET tally_synced = 1, tally_last_pushed_at = CURRENT_TIMESTAMP, tally_ledger_name = COALESCE(NULLIF(tally_ledger_name, ''), account_name)
    WHERE tenant_id = ? AND is_active = 1
  `).run(tenantId);
  return res.changes;
}

function seedNitiTallyLedgerPreset(rawDb, tenantId) {
  ensureTenantAccountingSetup(rawDb, tenantId);
  const tallyTopGroups = [
    { code: '1050', name: 'Deposits (Asset)', nature: 'Asset', order: 17, tallyParent: 'Current Assets' },
    { code: '5010', name: 'Purchase Accounts', nature: 'Expense', order: 50, tallyParent: 'Purchase Accounts' },
    { code: '4010', name: 'Sales Accounts', nature: 'Income', order: 40, tallyParent: 'Sales Accounts' },
    { code: '5200', name: 'Direct Expenses', nature: 'Expense', order: 52, tallyParent: 'Direct Expenses' },
    { code: '4110', name: 'Indirect Incomes', nature: 'Income', order: 41, tallyParent: 'Indirect Incomes' },
    { code: '5110', name: 'Indirect Expenses', nature: 'Expense', order: 51, tallyParent: 'Indirect Expenses' },
    { code: '1310', name: 'Sundry Debtors', nature: 'Asset', order: 13, tallyParent: 'Sundry Debtors' },
    { code: '2110', name: 'Sundry Creditors', nature: 'Liability', order: 21, tallyParent: 'Sundry Creditors' },
    { code: '2210', name: 'Duties & Taxes', nature: 'Liability', order: 22, tallyParent: 'Duties & Taxes' },
    { code: '3010', name: 'Capital Account', nature: 'Equity', order: 30, tallyParent: 'Capital Account' }
  ];

  let seededGroups = 0;
  for (const tg of tallyTopGroups) {
    const existing = rawDb.prepare('SELECT id FROM ledger_groups WHERE tenant_id = ? AND (LOWER(name) = LOWER(?) OR LOWER(tally_parent_name) = LOWER(?))').get(tenantId, tg.name, tg.tallyParent);
    if (!existing) {
      rawDb.prepare(`
        INSERT OR IGNORE INTO ledger_groups (tenant_id, code, name, primary_nature, display_order, is_system, tally_parent_name, is_custom)
        VALUES (?, ?, ?, ?, ?, 0, ?, 0)
      `).run(tenantId, tg.code, tg.name, tg.nature, tg.order, tg.tallyParent);
      seededGroups++;
    }
  }

  let seededLedgers = 0;
  let seq = 7001;
  for (const item of NITI_TALLY_LEDGER_PRESET) {
    const exists = rawDb.prepare('SELECT id FROM chart_of_accounts WHERE tenant_id = ? AND LOWER(account_name) = LOWER(?)').get(tenantId, item.name);
    if (exists) continue;
    let grp = rawDb.prepare('SELECT * FROM ledger_groups WHERE tenant_id = ? AND (LOWER(name) = LOWER(?) OR LOWER(tally_parent_name) = LOWER(?)) ORDER BY id ASC LIMIT 1')
      .get(tenantId, item.group, item.group);
    if (!grp) {
      const mapped = Object.entries(TALLY_GROUP_NAME_MAP).find(([, v]) => v.toLowerCase() === item.group.toLowerCase());
      if (mapped) {
        grp = rawDb.prepare('SELECT * FROM ledger_groups WHERE tenant_id = ? AND LOWER(name) = LOWER(?) LIMIT 1').get(tenantId, mapped[0]);
      }
    }
    if (!grp) continue;

    while (rawDb.prepare('SELECT 1 FROM chart_of_accounts WHERE tenant_id = ? AND account_code = ?').get(tenantId, String(seq))) {
      seq++;
    }
    const drCr = (item.nature === 'Asset' || item.nature === 'Expense') ? 'DR' : 'CR';
    rawDb.prepare(`
      INSERT INTO chart_of_accounts (
        tenant_id, account_code, account_name, group_id, primary_nature, sub_type,
        opening_balance, opening_dr_cr, is_system, is_active, tally_ledger_name, tally_synced
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, 1, ?, 0)
    `).run(tenantId, String(seq), item.name, grp.id, grp.primary_nature, item.subType || 'general', drCr, item.name);
    seq++;
    seededLedgers++;
  }

  return { seededGroups, seededLedgers, totalPreset: NITI_TALLY_LEDGER_PRESET.length };
}

function getIndianFiscalYearRange(dateStr) {
  const d = dateStr ? new Date(dateStr) : new Date();
  const y = Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear();
  const m = Number.isNaN(d.getTime()) ? (new Date().getMonth() + 1) : (d.getMonth() + 1);
  const fyStartYear = m >= 4 ? y : (y - 1);
  const fyEndYear = fyStartYear + 1;
  return {
    periodName: `FY ${fyStartYear}-${String(fyEndYear).slice(-2)}`,
    startDate: `${fyStartYear}-04-01`,
    endDate: `${fyEndYear}-03-31`
  };
}

/**
 * Seed default Ledger Groups, Chart of Accounts, and Current Indian Financial Period for a tenant
 */
function ensureTenantAccountingSetup(rawDb, tenantId) {
  ensureAccountingSchema(rawDb);

  const existingGroups = rawDb.prepare('SELECT id, code FROM ledger_groups WHERE tenant_id = ?').all(tenantId);
  const groupIdByCode = {};
  for (const g of existingGroups) groupIdByCode[g.code] = g.id;

  const insGroup = rawDb.prepare(`
    INSERT OR IGNORE INTO ledger_groups (tenant_id, code, name, primary_nature, display_order, is_system)
    VALUES (?, ?, ?, ?, ?, 1)
  `);
  for (const g of STANDARD_GROUPS) {
    if (!groupIdByCode[g.code]) {
      insGroup.run(tenantId, g.code, g.name, g.nature, g.order);
      const row = rawDb.prepare('SELECT id FROM ledger_groups WHERE tenant_id = ? AND code = ?').get(tenantId, g.code);
      if (row) groupIdByCode[g.code] = row.id;
    }
  }

  const insAcc = rawDb.prepare(`
    INSERT OR IGNORE INTO chart_of_accounts (
      tenant_id, account_code, account_name, group_id, primary_nature, sub_type, opening_balance, opening_dr_cr, is_system, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1, 1)
  `);
  for (const acc of STANDARD_ACCOUNTS) {
    const defaultDrCr = (acc.nature === 'Asset' || acc.nature === 'Expense') ? 'DR' : 'CR';
    insAcc.run(tenantId, acc.code, acc.name, groupIdByCode[acc.group], acc.nature, acc.subType, defaultDrCr);
  }

  const fy = getIndianFiscalYearRange();
  rawDb.prepare(`
    INSERT OR IGNORE INTO financial_periods (tenant_id, period_name, start_date, end_date, status)
    VALUES (?, ?, ?, ?, 'open')
  `).run(tenantId, fy.periodName, fy.startDate, fy.endDate);
}

function getAccountBySubType(rawDb, tenantId, subType) {
  const row = rawDb.prepare(`
    SELECT * FROM chart_of_accounts WHERE tenant_id = ? AND sub_type = ? AND is_active = 1 ORDER BY id ASC LIMIT 1
  `).get(tenantId, subType);
  if (!row) {
    ensureTenantAccountingSetup(rawDb, tenantId);
    return rawDb.prepare(`SELECT * FROM chart_of_accounts WHERE tenant_id = ? AND sub_type = ? AND is_active = 1 ORDER BY id ASC LIMIT 1`).get(tenantId, subType);
  }
  return row;
}

function getSettlementAccount(rawDb, tenantId, paymentMode, defaultCreditSubType = 'debtor') {
  const mode = String(paymentMode || 'Cash').trim().toLowerCase();
  if (mode === 'cash') return getAccountBySubType(rawDb, tenantId, 'cash');
  if (mode === 'upi' || mode === 'gpay' || mode === 'googlepay' || mode === 'google pay') {
    return getAccountBySubType(rawDb, tenantId, 'upi_clearing');
  }
  if (mode === 'bank' || mode === 'neft' || mode === 'rtgs' || mode === 'imps' || mode === 'card' || mode === 'cheque') {
    return getAccountBySubType(rawDb, tenantId, 'bank');
  }
  if (mode === 'due' || mode === 'khata' || mode === 'credit') {
    return getAccountBySubType(rawDb, tenantId, defaultCreditSubType);
  }
  return getAccountBySubType(rawDb, tenantId, 'cash');
}

function resolveOrCreatePeriod(rawDb, tenantId, entryDate, allowSoftLockedOverride = false) {
  ensureTenantAccountingSetup(rawDb, tenantId);
  let period = rawDb.prepare(`
    SELECT * FROM financial_periods WHERE tenant_id = ? AND start_date <= ? AND end_date >= ? LIMIT 1
  `).get(tenantId, entryDate, entryDate);

  if (!period) {
    const fy = getIndianFiscalYearRange(entryDate);
    rawDb.prepare(`
      INSERT OR IGNORE INTO financial_periods (tenant_id, period_name, start_date, end_date, status)
      VALUES (?, ?, ?, ?, 'open')
    `).run(tenantId, fy.periodName, fy.startDate, fy.endDate);
    period = rawDb.prepare('SELECT * FROM financial_periods WHERE tenant_id = ? AND period_name = ?').get(tenantId, fy.periodName);
  }

  if (period.status === 'closed') {
    const err = new Error(`Financial period "${period.period_name}" is CLOSED. Entries dated ${entryDate} cannot be posted.`);
    err.statusCode = 409;
    throw err;
  }
  if (period.status === 'soft_locked' && !allowSoftLockedOverride) {
    const err = new Error(`Financial period "${period.period_name}" is SOFT LOCKED. Administrator override required.`);
    err.statusCode = 409;
    throw err;
  }
  return period;
}

function generateEntryNo(rawDb, tenantId, voucherType) {
  const prefixMap = {
    Sales: 'JV-SL-',
    Purchase: 'JV-PR-',
    Receipt: 'JV-RC-',
    Payment: 'JV-PY-',
    Journal: 'JV-JR-',
    Contra: 'JV-CN-',
    CreditNote: 'JV-CR-',
    DebitNote: 'JV-DB-',
    Opening: 'JV-OP-',
    Reversal: 'JV-RV-'
  };
  const prefix = prefixMap[voucherType] || 'JV-';
  const count = rawDb.prepare('SELECT COUNT(*) as c FROM journal_entries WHERE tenant_id = ? AND voucher_type = ?').get(tenantId, voucherType).c;
  let seq = count + 1;
  while (rawDb.prepare('SELECT id FROM journal_entries WHERE tenant_id = ? AND entry_no = ?').get(tenantId, `${prefix}${String(seq).padStart(5, '0')}`)) {
    seq++;
  }
  return `${prefix}${String(seq).padStart(5, '0')}`;
}

/**
 * Core Atomic Balanced Double-Entry Journal Poster
 */
function postJournalEntry(rawDb, {
  tenantId,
  branchId = null,
  entryDate,
  voucherType,
  sourceType = 'manual',
  sourceId = null,
  narration = '',
  lines = [],
  createdBy = null,
  allowSoftLockedOverride = false
}) {
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error('Valid tenantId required to post journal entry');
  }
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new Error('At least 2 balanced ledger lines (Debit & Credit) are required');
  }

  // Idempotency guard for source-linked auto postings
  if (sourceType && sourceType !== 'manual' && sourceId) {
    const existing = rawDb.prepare(`
      SELECT id, entry_no, total_debit, total_credit FROM journal_entries
      WHERE tenant_id = ? AND source_type = ? AND source_id = ? AND status = 'posted'
    `).get(tenantId, sourceType, sourceId);
    if (existing) {
      return { alreadyPosted: true, entryId: existing.id, entryNo: existing.entry_no, totalDebit: existing.total_debit, totalCredit: existing.total_credit };
    }
  }

  const normalizedLines = [];
  let sumDebit = 0;
  let sumCredit = 0;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const dr = round2(parseFloat(l.debit_amount) || 0);
    const cr = round2(parseFloat(l.credit_amount) || 0);
    if (dr < 0 || cr < 0) throw new Error('Debit and credit amounts must be non-negative');
    if (dr === 0 && cr === 0) continue;
    if (dr > 0 && cr > 0) throw new Error('A single journal line cannot carry both debit and credit amounts');

    const acc = rawDb.prepare('SELECT id FROM chart_of_accounts WHERE id = ? AND tenant_id = ? AND is_active = 1').get(l.account_id, tenantId);
    if (!acc) throw new Error(`Account ID ${l.account_id} not found or inactive in tenant workspace`);

    sumDebit = round2(sumDebit + dr);
    sumCredit = round2(sumCredit + cr);
    normalizedLines.push({
      lineNo: normalizedLines.length + 1,
      accountId: acc.id,
      debit: dr,
      credit: cr,
      taxComponent: l.tax_component || 'NONE',
      partyName: l.party_name || '',
      lineNarration: l.line_narration || ''
    });
  }

  if (normalizedLines.length < 2) {
    throw new Error('Journal entry requires at least 2 non-zero balanced lines');
  }
  if (Math.abs(sumDebit - sumCredit) >= 0.01) {
    const err = new Error(`Double-entry imbalance rejected: Debits (${sumDebit.toFixed(2)}) != Credits (${sumCredit.toFixed(2)})`);
    err.statusCode = 400;
    throw err;
  }

  const period = resolveOrCreatePeriod(rawDb, tenantId, entryDate, allowSoftLockedOverride);
  const entryNo = generateEntryNo(rawDb, tenantId, voucherType);

  const manageTx = !rawDb.__inAccountingTx;
  if (manageTx) {
    rawDb.exec('BEGIN IMMEDIATE;');
    rawDb.__inAccountingTx = true;
  }
  try {
    const insJe = rawDb.prepare(`
      INSERT INTO journal_entries (
        tenant_id, branch_id, period_id, entry_no, entry_date, voucher_type,
        source_type, source_id, narration, status, total_debit, total_credit, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)
    `).run(tenantId, branchId, period.id, entryNo, entryDate, voucherType, sourceType, sourceId, narration, sumDebit, sumCredit, createdBy);

    const entryId = Number(insJe.lastInsertRowid);
    const insLine = rawDb.prepare(`
      INSERT INTO journal_lines (
        tenant_id, journal_entry_id, line_no, account_id, debit_amount, credit_amount, tax_component, party_name, line_narration
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const ln of normalizedLines) {
      insLine.run(tenantId, entryId, ln.lineNo, ln.accountId, ln.debit, ln.credit, ln.taxComponent, ln.partyName, ln.lineNarration);
    }

    // Trigger trg_je_post_balance_check verifies exact DB-level equality on this transition
    rawDb.prepare("UPDATE journal_entries SET status = 'posted', posted_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ?").run(entryId, tenantId);

    if (manageTx) rawDb.exec('COMMIT;');
    return {
      success: true,
      entryId,
      entryNo,
      periodName: period.period_name,
      totalDebit: sumDebit,
      totalCredit: sumCredit
    };
  } catch (err) {
    if (manageTx) try { rawDb.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  } finally {
    if (manageTx) rawDb.__inAccountingTx = false;
  }
}

/**
 * Reverse any posted journal entry safely without mutating historical lines
 */
function reverseJournalEntry(rawDb, tenantId, originalEntryId, reversalDate, reason, createdBy = null) {
  const orig = rawDb.prepare('SELECT * FROM journal_entries WHERE id = ? AND tenant_id = ?').get(originalEntryId, tenantId);
  if (!orig) throw new Error('Journal entry not found');
  if (orig.status === 'reversed') throw new Error('Journal entry is already reversed');
  if (orig.status !== 'posted') throw new Error('Only posted journal entries can be reversed');

  const origLines = rawDb.prepare('SELECT * FROM journal_lines WHERE journal_entry_id = ? AND tenant_id = ? ORDER BY line_no ASC').all(originalEntryId, tenantId);
  const revLines = origLines.map(l => ({
    account_id: l.account_id,
    debit_amount: l.credit_amount,
    credit_amount: l.debit_amount,
    tax_component: l.tax_component,
    party_name: l.party_name,
    line_narration: `Reversal of ${orig.entry_no}: ${l.line_narration || ''}`
  }));

  const revRes = postJournalEntry(rawDb, {
    tenantId,
    branchId: orig.branch_id,
    entryDate: reversalDate || orig.entry_date,
    voucherType: 'Reversal',
    sourceType: 'reversal',
    sourceId: originalEntryId,
    narration: `Reversal of ${orig.entry_no} (${reason || 'Cancelled'})`,
    lines: revLines,
    createdBy
  });

  rawDb.prepare("UPDATE journal_entries SET status = 'reversed', reversed_by_entry_id = ? WHERE id = ? AND tenant_id = ?").run(revRes.entryId, originalEntryId, tenantId);
  return revRes;
}

/**
 * Auto-post a Sales Invoice (supports mixed goods/services, CGST/SGST/IGST & rounding)
 */
function autoPostSale(rawDb, tenantId, saleRecord, items = [], createdBy = null) {
  if (!saleRecord || Number(saleRecord.is_demo || 0) === 1) return null;
  ensureTenantAccountingSetup(rawDb, tenantId);

  const settleAcc = getSettlementAccount(rawDb, tenantId, saleRecord.payment_mode, 'debtor');
  const salesServicesAcc = getAccountBySubType(rawDb, tenantId, 'sales');
  const salesGoodsAcc = getAccountBySubType(rawDb, tenantId, 'sales_goods') || salesServicesAcc;
  const cgstAcc = getAccountBySubType(rawDb, tenantId, 'output_cgst');
  const sgstAcc = getAccountBySubType(rawDb, tenantId, 'output_sgst');
  const igstAcc = getAccountBySubType(rawDb, tenantId, 'output_igst');
  const roundAcc = getAccountBySubType(rawDb, tenantId, 'round_off');

  let goodsTaxable = 0;
  let servicesTaxable = 0;
  if (items && items.length > 0) {
    for (const it of items) {
      const tx = parseFloat(it.taxable_amount) || 0;
      if (it.item_type === 'good') goodsTaxable += tx;
      else servicesTaxable += tx;
    }
  }
  const declaredTaxable = round2(parseFloat(saleRecord.taxable_amount) || 0);
  goodsTaxable = round2(goodsTaxable);
  servicesTaxable = round2(servicesTaxable);
  if (round2(goodsTaxable + servicesTaxable) !== declaredTaxable) {
    servicesTaxable = round2(declaredTaxable - goodsTaxable);
    if (servicesTaxable < 0) {
      goodsTaxable = declaredTaxable;
      servicesTaxable = 0;
    }
  }

  const totalAmt = round2(parseFloat(saleRecord.total_amount) || 0);
  const cgst = round2(parseFloat(saleRecord.cgst_amount) || 0);
  const sgst = round2(parseFloat(saleRecord.sgst_amount) || 0);
  const igst = round2(parseFloat(saleRecord.igst_amount) || 0);
  if (totalAmt <= 0) return null;

  const lines = [
    { account_id: settleAcc.id, debit_amount: totalAmt, credit_amount: 0, party_name: saleRecord.customer_name, line_narration: `Invoice ${saleRecord.invoice_no} (${saleRecord.payment_mode})` }
  ];
  if (servicesTaxable > 0) {
    lines.push({ account_id: salesServicesAcc.id, debit_amount: 0, credit_amount: servicesTaxable, line_narration: `Services Revenue - ${saleRecord.invoice_no}` });
  }
  if (goodsTaxable > 0) {
    lines.push({ account_id: salesGoodsAcc.id, debit_amount: 0, credit_amount: goodsTaxable, line_narration: `Goods Revenue - ${saleRecord.invoice_no}` });
  }
  if (cgst > 0) lines.push({ account_id: cgstAcc.id, debit_amount: 0, credit_amount: cgst, tax_component: 'CGST', line_narration: `Output CGST - ${saleRecord.invoice_no}` });
  if (sgst > 0) lines.push({ account_id: sgstAcc.id, debit_amount: 0, credit_amount: sgst, tax_component: 'SGST', line_narration: `Output SGST - ${saleRecord.invoice_no}` });
  if (igst > 0) lines.push({ account_id: igstAcc.id, debit_amount: 0, credit_amount: igst, tax_component: 'IGST', line_narration: `Output IGST - ${saleRecord.invoice_no}` });

  const creditsSum = round2(servicesTaxable + goodsTaxable + cgst + sgst + igst);
  const diff = round2(totalAmt - creditsSum);
  if (diff > 0) {
    lines.push({ account_id: roundAcc.id, debit_amount: 0, credit_amount: diff, line_narration: 'Invoice Rounding Off (+)' });
  } else if (diff < 0) {
    lines.push({ account_id: roundAcc.id, debit_amount: round2(-diff), credit_amount: 0, line_narration: 'Invoice Rounding Off (-)' });
  }

  return postJournalEntry(rawDb, {
    tenantId,
    branchId: saleRecord.branch_id || null,
    entryDate: saleRecord.invoice_date,
    voucherType: 'Sales',
    sourceType: 'sale',
    sourceId: saleRecord.id,
    narration: `Sales Invoice ${saleRecord.invoice_no} - ${saleRecord.customer_name}`,
    lines,
    createdBy
  });
}

function autoPostPurchase(rawDb, tenantId, purRecord, createdBy = null) {
  if (!purRecord || Number(purRecord.is_demo || 0) === 1) return null;
  ensureTenantAccountingSetup(rawDb, tenantId);

  const settleAcc = getSettlementAccount(rawDb, tenantId, purRecord.payment_mode, 'creditor');
  const purAcc = getAccountBySubType(rawDb, tenantId, 'purchase');
  const inCgst = getAccountBySubType(rawDb, tenantId, 'input_cgst');
  const inSgst = getAccountBySubType(rawDb, tenantId, 'input_sgst');
  const inIgst = getAccountBySubType(rawDb, tenantId, 'input_igst');
  const roundAcc = getAccountBySubType(rawDb, tenantId, 'round_off');

  const totalAmt = round2(parseFloat(purRecord.total_amount) || 0);
  if (totalAmt <= 0) return null;

  const itcEligible = Number(purRecord.itc_eligible ?? 1) === 1;
  const cgst = itcEligible ? round2(parseFloat(purRecord.cgst_amount) || 0) : 0;
  const sgst = itcEligible ? round2(parseFloat(purRecord.sgst_amount) || 0) : 0;
  const igst = itcEligible ? round2(parseFloat(purRecord.igst_amount) || 0) : 0;
  const baseCost = itcEligible ? round2(parseFloat(purRecord.taxable_amount) || 0) : totalAmt;

  const lines = [];
  if (baseCost > 0) lines.push({ account_id: purAcc.id, debit_amount: baseCost, credit_amount: 0, party_name: purRecord.vendor_name, line_narration: `Purchase ${purRecord.bill_no}` });
  if (cgst > 0) lines.push({ account_id: inCgst.id, debit_amount: cgst, credit_amount: 0, tax_component: 'CGST' });
  if (sgst > 0) lines.push({ account_id: inSgst.id, debit_amount: sgst, credit_amount: 0, tax_component: 'SGST' });
  if (igst > 0) lines.push({ account_id: inIgst.id, debit_amount: igst, credit_amount: 0, tax_component: 'IGST' });

  const drSum = round2(baseCost + cgst + sgst + igst);
  const diff = round2(totalAmt - drSum);
  if (diff > 0) lines.push({ account_id: roundAcc.id, debit_amount: diff, credit_amount: 0, line_narration: 'Bill Rounding Off' });
  else if (diff < 0) lines.push({ account_id: roundAcc.id, debit_amount: 0, credit_amount: round2(-diff), line_narration: 'Bill Rounding Off' });

  lines.push({ account_id: settleAcc.id, debit_amount: 0, credit_amount: totalAmt, party_name: purRecord.vendor_name, line_narration: `Vendor ${purRecord.vendor_name} (${purRecord.payment_mode})` });

  return postJournalEntry(rawDb, {
    tenantId,
    branchId: purRecord.branch_id || null,
    entryDate: purRecord.bill_date,
    voucherType: 'Purchase',
    sourceType: 'purchase',
    sourceId: purRecord.id,
    narration: `Purchase Bill ${purRecord.bill_no} - ${purRecord.vendor_name}`,
    lines,
    createdBy
  });
}

function autoPostCustomerReceipt(rawDb, tenantId, payRecord, createdBy = null) {
  if (!payRecord || Number(payRecord.is_demo || 0) === 1) return null;
  const amount = round2(parseFloat(payRecord.amount) || 0);
  if (amount <= 0) return null;
  ensureTenantAccountingSetup(rawDb, tenantId);

  const assetAcc = getSettlementAccount(rawDb, tenantId, payRecord.payment_mode, 'cash');
  const debtorAcc = getAccountBySubType(rawDb, tenantId, 'debtor');
  return postJournalEntry(rawDb, {
    tenantId,
    branchId: payRecord.branch_id || null,
    entryDate: payRecord.payment_date,
    voucherType: 'Receipt',
    sourceType: 'customer_payment',
    sourceId: payRecord.id,
    narration: `Customer Receipt from ${payRecord.customer_name || 'Customer'} (${payRecord.payment_mode})`,
    lines: [
      { account_id: assetAcc.id, debit_amount: amount, credit_amount: 0, party_name: payRecord.customer_name || '' },
      { account_id: debtorAcc.id, debit_amount: 0, credit_amount: amount, party_name: payRecord.customer_name || '' }
    ],
    createdBy
  });
}

function autoPostSupplierPayment(rawDb, tenantId, payRecord, createdBy = null) {
  if (!payRecord || Number(payRecord.is_demo || 0) === 1) return null;
  const amount = round2(parseFloat(payRecord.amount) || 0);
  if (amount <= 0) return null;
  ensureTenantAccountingSetup(rawDb, tenantId);

  const assetAcc = getSettlementAccount(rawDb, tenantId, payRecord.payment_mode, 'bank');
  const creditorAcc = getAccountBySubType(rawDb, tenantId, 'creditor');
  return postJournalEntry(rawDb, {
    tenantId,
    branchId: payRecord.branch_id || null,
    entryDate: payRecord.payment_date,
    voucherType: 'Payment',
    sourceType: 'supplier_payment',
    sourceId: payRecord.id,
    narration: `Vendor Payment to ${payRecord.vendor_name} (${payRecord.payment_mode})`,
    lines: [
      { account_id: creditorAcc.id, debit_amount: amount, credit_amount: 0, party_name: payRecord.vendor_name },
      { account_id: assetAcc.id, debit_amount: 0, credit_amount: amount, party_name: payRecord.vendor_name }
    ],
    createdBy
  });
}

function autoPostDaybookAdjustment(rawDb, tenantId, adjRecord, createdBy = null) {
  if (!adjRecord) return null;
  const amount = round2(parseFloat(adjRecord.amount) || 0);
  if (amount <= 0) return null;
  ensureTenantAccountingSetup(rawDb, tenantId);

  const cashAcc = getAccountBySubType(rawDb, tenantId, 'cash');
  const bankAcc = getAccountBySubType(rawDb, tenantId, 'bank');
  const capAcc = getAccountBySubType(rawDb, tenantId, 'capital');
  const drawAcc = getAccountBySubType(rawDb, tenantId, 'drawings');
  const expAcc = getAccountBySubType(rawDb, tenantId, 'expense');
  const incAcc = getAccountBySubType(rawDb, tenantId, 'other_income');

  const type = String(adjRecord.type || 'CASH_IN').toUpperCase();
  const cat = String(adjRecord.category || '').toLowerCase();
  let voucherType = 'Journal';
  let lines = [];

  if (type === 'CASH_IN') {
    if (cat.includes('withdrawal') || cat.includes('bank')) {
      voucherType = 'Contra';
      lines = [
        { account_id: cashAcc.id, debit_amount: amount, credit_amount: 0 },
        { account_id: bankAcc.id, debit_amount: 0, credit_amount: amount }
      ];
    } else if (cat.includes('capital')) {
      lines = [
        { account_id: cashAcc.id, debit_amount: amount, credit_amount: 0 },
        { account_id: capAcc.id, debit_amount: 0, credit_amount: amount }
      ];
    } else {
      lines = [
        { account_id: cashAcc.id, debit_amount: amount, credit_amount: 0 },
        { account_id: incAcc.id, debit_amount: 0, credit_amount: amount }
      ];
    }
  } else {
    if (cat.includes('deposit') || cat.includes('bank')) {
      voucherType = 'Contra';
      lines = [
        { account_id: bankAcc.id, debit_amount: amount, credit_amount: 0 },
        { account_id: cashAcc.id, debit_amount: 0, credit_amount: amount }
      ];
    } else if (cat.includes('drawing')) {
      lines = [
        { account_id: drawAcc.id, debit_amount: amount, credit_amount: 0 },
        { account_id: cashAcc.id, debit_amount: 0, credit_amount: amount }
      ];
    } else {
      lines = [
        { account_id: expAcc.id, debit_amount: amount, credit_amount: 0 },
        { account_id: cashAcc.id, debit_amount: 0, credit_amount: amount }
      ];
    }
  }

  return postJournalEntry(rawDb, {
    tenantId,
    branchId: adjRecord.branch_id || null,
    entryDate: adjRecord.adjustment_date,
    voucherType,
    sourceType: 'daybook_adjustment',
    sourceId: adjRecord.id,
    narration: `${type} (${adjRecord.category}): ${adjRecord.notes || ''}`.trim(),
    lines,
    createdBy
  });
}

function validateCreditDebitNoteSource(rawDb, {
  tenantId,
  originalInvoiceId = null,
  originalPurchaseId = null,
  taxable = 0,
  cgst = 0,
  sgst = 0,
  igst = 0
}) {
  if (taxable < 0 || cgst < 0 || sgst < 0 || igst < 0) {
    const err = new Error('Note taxable and tax amounts cannot be negative');
    err.status = 400;
    throw err;
  }
  const total = round2(taxable + cgst + sgst + igst);
  if (total <= 0) {
    const err = new Error('Note total amount must be greater than zero');
    err.status = 400;
    throw err;
  }

  let origInvoice = null;
  if (originalInvoiceId !== null && originalInvoiceId !== undefined && String(originalInvoiceId).trim() !== '') {
    const invId = Number(originalInvoiceId);
    if (!Number.isInteger(invId) || invId <= 0) {
      const err = new Error('Original invoice not found for this tenant');
      err.status = 400;
      throw err;
    }
    origInvoice = rawDb.prepare(
      'SELECT id, customer_id, customer_name, is_interstate, total_amount FROM sales WHERE id = ? AND tenant_id = ?'
    ).get(invId, tenantId);
    if (!origInvoice) {
      const err = new Error('Original invoice not found for this tenant');
      err.status = 400;
      throw err;
    }
    const usedRow = rawDb.prepare(
      'SELECT COALESCE(SUM(total_amount), 0) as used FROM credit_debit_notes WHERE original_invoice_id = ? AND tenant_id = ?'
    ).get(invId, tenantId);
    if (round2((usedRow?.used || 0) + total) > round2(Number(origInvoice.total_amount) || 0) + 0.01) {
      const err = new Error('Credit note exceeds remaining invoice value');
      err.status = 400;
      throw err;
    }
    if (Number(origInvoice.is_interstate || 0) === 1 && (cgst > 0 || sgst > 0)) {
      const err = new Error("Tax type does not match the original invoice's interstate/intrastate status");
      err.status = 400;
      throw err;
    }
    if (Number(origInvoice.is_interstate || 0) === 0 && igst > 0) {
      const err = new Error("Tax type does not match the original invoice's interstate/intrastate status");
      err.status = 400;
      throw err;
    }
  }

  let origPurchase = null;
  if (originalPurchaseId !== null && originalPurchaseId !== undefined && String(originalPurchaseId).trim() !== '') {
    const purId = Number(originalPurchaseId);
    if (!Number.isInteger(purId) || purId <= 0) {
      const err = new Error('Original purchase not found for this tenant');
      err.status = 400;
      throw err;
    }
    origPurchase = rawDb.prepare(
      'SELECT id, vendor_name, cgst_amount, sgst_amount, igst_amount, total_amount FROM purchases WHERE id = ? AND tenant_id = ?'
    ).get(purId, tenantId);
    if (!origPurchase) {
      const err = new Error('Original purchase not found for this tenant');
      err.status = 400;
      throw err;
    }
    const usedPur = rawDb.prepare(`
      SELECT COALESCE(SUM(total_amount), 0) as usedTotal,
             COALESCE(SUM(cgst_amount), 0) as usedCgst,
             COALESCE(SUM(sgst_amount), 0) as usedSgst,
             COALESCE(SUM(igst_amount), 0) as usedIgst
      FROM credit_debit_notes WHERE original_purchase_id = ? AND tenant_id = ?
    `).get(purId, tenantId);
    if (round2((usedPur?.usedTotal || 0) + total) > round2(Number(origPurchase.total_amount) || 0) + 0.01) {
      const err = new Error('Debit note exceeds remaining purchase value');
      err.status = 400;
      throw err;
    }
    if (round2((usedPur?.usedCgst || 0) + cgst) > round2(Number(origPurchase.cgst_amount) || 0) + 0.01) {
      const err = new Error('Debit note CGST exceeds remaining original purchase CGST');
      err.status = 400;
      throw err;
    }
    if (round2((usedPur?.usedSgst || 0) + sgst) > round2(Number(origPurchase.sgst_amount) || 0) + 0.01) {
      const err = new Error('Debit note SGST exceeds remaining original purchase SGST');
      err.status = 400;
      throw err;
    }
    if (round2((usedPur?.usedIgst || 0) + igst) > round2(Number(origPurchase.igst_amount) || 0) + 0.01) {
      const err = new Error('Debit note IGST exceeds remaining original purchase IGST');
      err.status = 400;
      throw err;
    }
  }

  return { total, origInvoice, origPurchase };
}

function createCreditDebitNote(rawDb, {
  tenantId,
  branchId = null,
  noteType,
  noteDate,
  partyName,
  taxableAmount,
  cgstAmount = 0,
  sgstAmount = 0,
  igstAmount = 0,
  reason = '',
  originalInvoiceId = null,
  originalPurchaseId = null,
  settlementMode = 'Due',
  createdBy = null
}) {
  ensureTenantAccountingSetup(rawDb, tenantId);
  const type = noteType === 'debit_note' ? 'debit_note' : 'credit_note';
  const taxable = round2(parseFloat(taxableAmount) || 0);
  const cgst = round2(parseFloat(cgstAmount) || 0);
  const sgst = round2(parseFloat(sgstAmount) || 0);
  const igst = round2(parseFloat(igstAmount) || 0);
  const sourceCheck = validateCreditDebitNoteSource(rawDb, {
    tenantId,
    originalInvoiceId,
    originalPurchaseId,
    taxable,
    cgst,
    sgst,
    igst
  });
  const total = sourceCheck.total;
  const resolvedInvoiceId = sourceCheck.origInvoice ? sourceCheck.origInvoice.id : null;
  const resolvedPurchaseId = sourceCheck.origPurchase ? sourceCheck.origPurchase.id : null;

  const prefix = type === 'credit_note' ? 'CN/' : 'DN/';
  const existingCnt = rawDb.prepare('SELECT COUNT(*) as c FROM credit_debit_notes WHERE tenant_id = ? AND note_type = ?').get(tenantId, type).c;
  const noteNo = `${prefix}${String(existingCnt + 1).padStart(4, '0')}`;

  rawDb.exec('BEGIN IMMEDIATE;');
  rawDb.__inAccountingTx = true;
  try {
    const ins = rawDb.prepare(`
      INSERT INTO credit_debit_notes (
        tenant_id, branch_id, note_type, note_no, note_date, original_invoice_id, original_purchase_id,
        party_name, taxable_amount, cgst_amount, sgst_amount, igst_amount, total_amount, reason, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(tenantId, branchId, type, noteNo, noteDate, resolvedInvoiceId, resolvedPurchaseId, partyName, taxable, cgst, sgst, igst, total, reason, createdBy);
    const noteId = Number(ins.lastInsertRowid);

    let jeRes;
    if (type === 'credit_note') {
      const salesAcc = getAccountBySubType(rawDb, tenantId, 'sales');
      const outCgst = getAccountBySubType(rawDb, tenantId, 'output_cgst');
      const outSgst = getAccountBySubType(rawDb, tenantId, 'output_sgst');
      const outIgst = getAccountBySubType(rawDb, tenantId, 'output_igst');
      const settleAcc = getSettlementAccount(rawDb, tenantId, settlementMode, 'debtor');
      const lines = [];
      if (taxable > 0) lines.push({ account_id: salesAcc.id, debit_amount: taxable, credit_amount: 0, party_name: partyName, line_narration: `Sales Return / Credit Note ${noteNo}` });
      if (cgst > 0) lines.push({ account_id: outCgst.id, debit_amount: cgst, credit_amount: 0, tax_component: 'CGST' });
      if (sgst > 0) lines.push({ account_id: outSgst.id, debit_amount: sgst, credit_amount: 0, tax_component: 'SGST' });
      if (igst > 0) lines.push({ account_id: outIgst.id, debit_amount: igst, credit_amount: 0, tax_component: 'IGST' });
      lines.push({ account_id: settleAcc.id, debit_amount: 0, credit_amount: total, party_name: partyName });
      jeRes = postJournalEntry(rawDb, {
        tenantId, branchId, entryDate: noteDate, voucherType: 'CreditNote',
        sourceType: 'credit_note', sourceId: noteId,
        narration: `Credit Note ${noteNo} - ${partyName} (${reason || 'Sales Adjustment'})`,
        lines, createdBy
      });
    } else {
      const purAcc = getAccountBySubType(rawDb, tenantId, 'purchase');
      const inCgst = getAccountBySubType(rawDb, tenantId, 'input_cgst');
      const inSgst = getAccountBySubType(rawDb, tenantId, 'input_sgst');
      const inIgst = getAccountBySubType(rawDb, tenantId, 'input_igst');
      const settleAcc = getSettlementAccount(rawDb, tenantId, settlementMode, 'creditor');
      const lines = [
        { account_id: settleAcc.id, debit_amount: total, credit_amount: 0, party_name: partyName }
      ];
      if (taxable > 0) lines.push({ account_id: purAcc.id, debit_amount: 0, credit_amount: taxable, party_name: partyName, line_narration: `Purchase Return / Debit Note ${noteNo}` });
      if (cgst > 0) lines.push({ account_id: inCgst.id, debit_amount: 0, credit_amount: cgst, tax_component: 'CGST' });
      if (sgst > 0) lines.push({ account_id: inSgst.id, debit_amount: 0, credit_amount: sgst, tax_component: 'SGST' });
      if (igst > 0) lines.push({ account_id: inIgst.id, debit_amount: 0, credit_amount: igst, tax_component: 'IGST' });
      jeRes = postJournalEntry(rawDb, {
        tenantId, branchId, entryDate: noteDate, voucherType: 'DebitNote',
        sourceType: 'debit_note', sourceId: noteId,
        narration: `Debit Note ${noteNo} - ${partyName} (${reason || 'Purchase Adjustment'})`,
        lines, createdBy
      });
    }

    rawDb.prepare('UPDATE credit_debit_notes SET journal_entry_id = ? WHERE id = ?').run(jeRes.entryId, noteId);
    rawDb.exec('COMMIT;');
    return {
      success: true,
      noteId,
      noteNo,
      journalEntryId: jeRes.entryId,
      entryNo: jeRes.entryNo,
      total,
      originalInvoiceId: resolvedInvoiceId,
      originalInvoiceCustomerId: sourceCheck.origInvoice?.customer_id || null,
      originalInvoiceCustomerName: sourceCheck.origInvoice?.customer_name || ''
    };
  } catch (err) {
    try { rawDb.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  } finally {
    rawDb.__inAccountingTx = false;
  }
}

/**
 * Compute Standardized Trial Balance directly from posted Double-Entry Journal Lines + Opening Balances
 */
function computeTrialBalance(rawDb, tenantId, { asOfDate = null, fromDate = null } = {}) {
  ensureTenantAccountingSetup(rawDb, tenantId);

  const accountsMaster = rawDb.prepare(`
    SELECT coa.id as account_id, coa.account_code as code, coa.account_name as name,
           coa.primary_nature as nature, coa.sub_type, coa.opening_balance, coa.opening_dr_cr,
           lg.name as category, lg.display_order
    FROM chart_of_accounts coa
    JOIN ledger_groups lg ON coa.group_id = lg.id
    WHERE coa.tenant_id = ? AND coa.is_active = 1
    ORDER BY lg.display_order ASC, coa.account_code ASC
  `).all(tenantId);

  let sumSql = `
    SELECT jl.account_id,
           COALESCE(SUM(jl.debit_amount), 0) as sum_debit,
           COALESCE(SUM(jl.credit_amount), 0) as sum_credit
    FROM journal_lines jl
    JOIN journal_entries je ON jl.journal_entry_id = je.id
    WHERE jl.tenant_id = ? AND je.tenant_id = ? AND je.status = 'posted'
  `;
  const sumParams = [tenantId, tenantId];
  if (fromDate) {
    sumSql += ' AND je.entry_date >= ?';
    sumParams.push(fromDate);
  }
  if (asOfDate) {
    sumSql += ' AND je.entry_date <= ?';
    sumParams.push(asOfDate);
  }
  sumSql += ' GROUP BY jl.account_id';

  const sumsByAccount = {};
  for (const r of rawDb.prepare(sumSql).all(...sumParams)) {
    sumsByAccount[r.account_id] = r;
  }

  let totalDebits = 0;
  let totalCredits = 0;
  const accounts = [];

  for (const acc of accountsMaster) {
    const s = sumsByAccount[acc.account_id] || { sum_debit: 0, sum_credit: 0 };
    const openDr = acc.opening_dr_cr === 'DR' ? (acc.opening_balance || 0) : 0;
    const openCr = acc.opening_dr_cr === 'CR' ? (acc.opening_balance || 0) : 0;
    const net = round2((openDr + s.sum_debit) - (openCr + s.sum_credit));
    const debit = net > 0 ? net : 0;
    const credit = net < 0 ? round2(-net) : 0;

    if (debit === 0 && credit === 0 && s.sum_debit === 0 && s.sum_credit === 0) continue;

    totalDebits = round2(totalDebits + debit);
    totalCredits = round2(totalCredits + credit);
    accounts.push({
      account_id: acc.account_id,
      code: acc.code,
      name: acc.name,
      category: acc.category,
      nature: acc.nature,
      sub_type: acc.sub_type,
      period_debit: round2(s.sum_debit),
      period_credit: round2(s.sum_credit),
      debit,
      credit
    });
  }

  const difference = round2(Math.abs(totalDebits - totalCredits));
  return {
    as_of_date: asOfDate || new Date().toISOString().slice(0, 10),
    from_date: fromDate || null,
    accounts,
    total_debits: totalDebits,
    total_credits: totalCredits,
    difference,
    is_balanced: difference < 0.01
  };
}

/**
 * Profit & Loss Statement (Income Statement)
 */
function computeProfitAndLoss(rawDb, tenantId, { fromDate = null, toDate = null } = {}) {
  const tb = computeTrialBalance(rawDb, tenantId, { fromDate, asOfDate: toDate });
  const incomeItems = [];
  const expenseItems = [];
  let totalIncome = 0;
  let totalExpense = 0;

  for (const acc of tb.accounts) {
    if (acc.nature === 'Income') {
      const amt = round2(acc.credit - acc.debit);
      totalIncome = round2(totalIncome + amt);
      incomeItems.push({ code: acc.code, name: acc.name, category: acc.category, amount: amt });
    } else if (acc.nature === 'Expense') {
      const amt = round2(acc.debit - acc.credit);
      totalExpense = round2(totalExpense + amt);
      expenseItems.push({ code: acc.code, name: acc.name, category: acc.category, amount: amt });
    }
  }

  const netProfit = round2(totalIncome - totalExpense);
  return {
    from_date: fromDate,
    to_date: toDate || tb.as_of_date,
    income_accounts: incomeItems,
    expense_accounts: expenseItems,
    total_income: totalIncome,
    total_expense: totalExpense,
    net_profit: netProfit,
    status: netProfit >= 0 ? 'Profit' : 'Loss'
  };
}

/**
 * Balance Sheet (Assets = Liabilities + Equity + Net Profit)
 */
function computeBalanceSheet(rawDb, tenantId, { asOfDate = null } = {}) {
  const tb = computeTrialBalance(rawDb, tenantId, { asOfDate });
  const pnl = computeProfitAndLoss(rawDb, tenantId, { toDate: asOfDate });

  const assets = [];
  const liabilities = [];
  const equity = [];
  let totalAssets = 0;
  let totalLiabilities = 0;
  let totalEquity = 0;

  for (const acc of tb.accounts) {
    if (acc.nature === 'Asset') {
      const val = round2(acc.debit - acc.credit);
      totalAssets = round2(totalAssets + val);
      assets.push({ code: acc.code, name: acc.name, category: acc.category, amount: val });
    } else if (acc.nature === 'Liability') {
      const val = round2(acc.credit - acc.debit);
      totalLiabilities = round2(totalLiabilities + val);
      liabilities.push({ code: acc.code, name: acc.name, category: acc.category, amount: val });
    } else if (acc.nature === 'Equity') {
      const val = round2(acc.credit - acc.debit);
      totalEquity = round2(totalEquity + val);
      equity.push({ code: acc.code, name: acc.name, category: acc.category, amount: val });
    }
  }

  if (pnl.net_profit !== 0) {
    equity.push({ code: '3999', name: 'Current Period Retained Profit / (Loss)', category: 'Reserves & Surplus', amount: pnl.net_profit });
    totalEquity = round2(totalEquity + pnl.net_profit);
  }

  const liabilitiesAndEquity = round2(totalLiabilities + totalEquity);
  const difference = round2(Math.abs(totalAssets - liabilitiesAndEquity));

  return {
    as_of_date: tb.as_of_date,
    assets,
    liabilities,
    equity,
    total_assets: totalAssets,
    total_liabilities: totalLiabilities,
    total_equity: totalEquity,
    total_liabilities_and_equity: liabilitiesAndEquity,
    difference,
    is_balanced: difference < 0.01
  };
}

/**
 * Direct Cash Flow Statement across Cash, Bank & UPI Clearing Accounts
 */
function computeCashFlow(rawDb, tenantId, { fromDate = null, toDate = null } = {}) {
  ensureTenantAccountingSetup(rawDb, tenantId);
  let sql = `
    SELECT je.entry_no, je.entry_date, je.voucher_type, je.narration, coa.account_name, coa.sub_type,
           jl.debit_amount, jl.credit_amount
    FROM journal_lines jl
    JOIN journal_entries je ON jl.journal_entry_id = je.id
    JOIN chart_of_accounts coa ON jl.account_id = coa.id
    WHERE jl.tenant_id = ? AND je.status = 'posted'
      AND coa.sub_type IN ('cash', 'bank', 'upi_clearing')
  `;
  const params = [tenantId];
  if (fromDate) { sql += ' AND je.entry_date >= ?'; params.push(fromDate); }
  if (toDate) { sql += ' AND je.entry_date <= ?'; params.push(toDate); }
  sql += ' ORDER BY je.entry_date ASC, je.id ASC';

  const rows = rawDb.prepare(sql).all(...params);
  let inflows = 0;
  let outflows = 0;
  const byVoucherType = {};
  for (const r of rows) {
    inflows = round2(inflows + (r.debit_amount || 0));
    outflows = round2(outflows + (r.credit_amount || 0));
    if (!byVoucherType[r.voucher_type]) byVoucherType[r.voucher_type] = { inflow: 0, outflow: 0 };
    byVoucherType[r.voucher_type].inflow = round2(byVoucherType[r.voucher_type].inflow + (r.debit_amount || 0));
    byVoucherType[r.voucher_type].outflow = round2(byVoucherType[r.voucher_type].outflow + (r.credit_amount || 0));
  }

  return {
    from_date: fromDate,
    to_date: toDate || new Date().toISOString().slice(0, 10),
    total_inflows: inflows,
    total_outflows: outflows,
    net_cash_flow: round2(inflows - outflows),
    by_voucher_type: byVoucherType,
    movements: rows
  };
}

/**
 * Aged Receivables (Debtors) & Payables (Creditors)
 */
function computeReceivablesPayablesAging(rawDb, tenantId, asOfDateStr = null) {
  const refDate = asOfDateStr ? new Date(asOfDateStr) : new Date();
  const bucketFor = (dateStr) => {
    const dt = new Date(dateStr);
    const days = Number.isNaN(dt.getTime()) ? 0 : Math.max(0, Math.floor((refDate - dt) / 86400000));
    if (days <= 30) return '0-30';
    if (days <= 60) return '31-60';
    if (days <= 90) return '61-90';
    return '90+';
  };

  // Receivables: customers with balance_due > 0 + open credit invoices
  const debtors = rawDb.prepare('SELECT id, name, phone, balance_due, last_visit_date, created_at FROM customers WHERE tenant_id = ? AND balance_due > 0 ORDER BY balance_due DESC').all(tenantId);
  const arBuckets = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
  const arItems = debtors.map(c => {
    const dt = c.last_visit_date || String(c.created_at || '').slice(0, 10);
    const b = bucketFor(dt);
    const due = round2(c.balance_due);
    arBuckets[b] = round2(arBuckets[b] + due);
    return { customer_id: c.id, party_name: c.name, phone: c.phone, balance_due: due, reference_date: dt, bucket: b };
  });

  // Payables: vendor-wise net unpaid Due purchases
  const creditBills = rawDb.prepare(`
    SELECT vendor_name, MIN(bill_date) as oldest_date,
           COALESCE(SUM(total_amount), 0) as total_due_bills
    FROM purchases
    WHERE tenant_id = ? AND is_demo = 0 AND payment_mode IN ('Due', 'Credit')
    GROUP BY vendor_name
  `).all(tenantId);
  const apBuckets = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
  const apItems = [];
  for (const vb of creditBills) {
    const paid = rawDb.prepare('SELECT COALESCE(SUM(amount), 0) as p FROM supplier_payments WHERE tenant_id = ? AND vendor_name = ?').get(tenantId, vb.vendor_name).p || 0;
    const outstanding = round2(vb.total_due_bills - paid);
    if (outstanding > 0.01) {
      const b = bucketFor(vb.oldest_date);
      apBuckets[b] = round2(apBuckets[b] + outstanding);
      apItems.push({ party_name: vb.vendor_name, balance_due: outstanding, reference_date: vb.oldest_date, bucket: b });
    }
  }

  return {
    as_of_date: refDate.toISOString().slice(0, 10),
    receivables: {
      total: round2(arItems.reduce((s, r) => s + r.balance_due, 0)),
      buckets: arBuckets,
      items: arItems
    },
    payables: {
      total: round2(apItems.reduce((s, p) => s + p.balance_due, 0)),
      buckets: apBuckets,
      items: apItems
    }
  };
}

/**
 * Backfill any historical non-demo Sales / Purchases / Payments / Adjustments for a tenant
 * into Double-Entry Journal Entries idempotently.
 */
function backfillTenantTransactions(rawDb, tenantId) {
  ensureTenantAccountingSetup(rawDb, tenantId);
  const posted = { opening: 0, sales: 0, purchases: 0, receipts: 0, payments: 0, adjustments: 0 };

  // Ensure FY period covers earliest historical date cleanly
  const earliestSale = rawDb.prepare("SELECT MIN(invoice_date) as d FROM sales WHERE tenant_id = ? AND is_demo = 0").get(tenantId)?.d;
  if (earliestSale) {
    const fy = getIndianFiscalYearRange(earliestSale);
    rawDb.prepare(`INSERT OR IGNORE INTO financial_periods (tenant_id, period_name, start_date, end_date, status) VALUES (?, ?, ?, ?, 'open')`)
      .run(tenantId, fy.periodName, fy.startDate, fy.endDate);
  }

  // Opening Cash Float if configured
  const ts = rawDb.prepare('SELECT daybook_opening_cash FROM tenant_settings WHERE tenant_id = ?').get(tenantId);
  const openingCash = round2(parseFloat(ts?.daybook_opening_cash) || 0);
  if (openingCash > 0) {
    const cashAcc = getAccountBySubType(rawDb, tenantId, 'cash');
    const capAcc = getAccountBySubType(rawDb, tenantId, 'capital');
    const opRes = postJournalEntry(rawDb, {
      tenantId,
      entryDate: earliestSale || getIndianFiscalYearRange().startDate,
      voucherType: 'Opening',
      sourceType: 'opening_cash',
      sourceId: tenantId,
      narration: 'Opening Cash-in-Hand Float',
      lines: [
        { account_id: cashAcc.id, debit_amount: openingCash, credit_amount: 0 },
        { account_id: capAcc.id, debit_amount: 0, credit_amount: openingCash }
      ]
    });
    if (opRes?.success) posted.opening++;
  }

  const sales = rawDb.prepare('SELECT * FROM sales WHERE tenant_id = ? AND COALESCE(is_demo, 0) = 0 ORDER BY invoice_date ASC, id ASC').all(tenantId);
  for (const s of sales) {
    const items = rawDb.prepare('SELECT * FROM sale_items WHERE sale_id = ? AND tenant_id = ?').all(s.id, tenantId);
    const res = autoPostSale(rawDb, tenantId, s, items);
    if (res?.success) posted.sales++;
  }

  const purchases = rawDb.prepare('SELECT * FROM purchases WHERE tenant_id = ? AND COALESCE(is_demo, 0) = 0 ORDER BY bill_date ASC, id ASC').all(tenantId);
  for (const p of purchases) {
    const res = autoPostPurchase(rawDb, tenantId, p);
    if (res?.success) posted.purchases++;
  }

  const receipts = rawDb.prepare("SELECT * FROM customer_payments WHERE tenant_id = ? AND COALESCE(is_demo, 0) = 0 AND notes NOT LIKE '%payment for invoice INV/%' ORDER BY payment_date ASC, id ASC").all(tenantId);
  for (const r of receipts) {
    const res = autoPostCustomerReceipt(rawDb, tenantId, r);
    if (res?.success) posted.receipts++;
  }

  const suppPays = rawDb.prepare('SELECT * FROM supplier_payments WHERE tenant_id = ? AND COALESCE(is_demo, 0) = 0 ORDER BY payment_date ASC, id ASC').all(tenantId);
  for (const sp of suppPays) {
    const res = autoPostSupplierPayment(rawDb, tenantId, sp);
    if (res?.success) posted.payments++;
  }

  const adjs = rawDb.prepare('SELECT * FROM daybook_adjustments WHERE tenant_id = ? ORDER BY adjustment_date ASC, id ASC').all(tenantId);
  for (const a of adjs) {
    const res = autoPostDaybookAdjustment(rawDb, tenantId, a);
    if (res?.success) posted.adjustments++;
  }

  return posted;
}

module.exports = {
  STANDARD_GROUPS,
  STANDARD_ACCOUNTS,
  ensureAccountingSchema,
  ensureTenantAccountingSetup,
  getAccountBySubType,
  resolveOrCreatePeriod,
  postJournalEntry,
  reverseJournalEntry,
  autoPostSale,
  autoPostPurchase,
  autoPostCustomerReceipt,
  autoPostSupplierPayment,
  autoPostDaybookAdjustment,
  createCreditDebitNote,
  computeTrialBalance,
  computeProfitAndLoss,
  computeBalanceSheet,
  computeCashFlow,
  computeReceivablesPayablesAging,
  backfillTenantTransactions,
  TALLY_STANDARD_PARENT_GROUPS,
  TALLY_GROUP_NAME_MAP,
  NITI_TALLY_LEDGER_PRESET,
  resolveTallyGroupName,
  createCustomLedgerGroup,
  createLedgerAccount,
  updateLedgerAccount,
  markLedgersSyncedToTally,
  seedNitiTallyLedgerPreset
};
