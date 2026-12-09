// localSyncController.js - Local-First Single-Computer Synchronization & Reconciliation Controller
// Establishes clear Source of Truth:
//   - TallyPrime: Source of Truth for Financial Vouchers, General Ledger Balances & Accounting Groups
//   - Business Connect (CRM): Source of Truth for Customer Contacts, WhatsApp Consent & Lead Workflows

const { fetchLedgers, fetchAllVouchers, fetchCompanyInfo, fetchFinancialReport } = require('./tallyPullService');

/**
 * Field-level Source of Truth Ownership Matrix
 */
const SOURCE_OF_TRUTH_MATRIX = {
  customer: {
    tallyOwns: ['parent_group', 'gstin', 'state', 'opening_balance', 'closing_balance'],
    crmOwns: ['phone', 'email', 'address', 'location', 'consent_opt_in', 'consent_date', 'opt_out_date', 'notes', 'credit_limit'],
    mergePolicy: 'PRESERVE_CRM_CONTACTS_UPDATE_TALLY_FINANCIALS'
  },
  sales_invoice: {
    tallyOwns: ['tally_voucher_number', 'tally_guid', 'general_ledger_postings'],
    crmOwns: ['invoice_no', 'invoice_date', 'customer_name', 'items', 'total_amount', 'payment_mode'],
    mergePolicy: 'IMMUTABLE_ONCE_SYNCED'
  },
  receipt_payment: {
    tallyOwns: ['bank_voucher_no', 'contra_voucher_no', 'bank_statement_match'],
    crmOwns: ['payment_mode', 'customer_khata_credit', 'notes'],
    mergePolicy: 'IDEMPOTENT_RECONCILIATION'
  }
};

/**
 * Controlled field-level customer ledger sync
 */
async function syncCustomerMastersControlled(db, tallyUrl = 'http://127.0.0.1:9000') {
  const ledgerRes = await fetchLedgers(tallyUrl, db);
  if (!ledgerRes.success && !ledgerRes.from_cache) {
    return { success: false, error: ledgerRes.error || 'Failed to fetch ledgers from Tally' };
  }

  const ledgers = ledgerRes.ledgers || [];
  let updatedExisting = 0;
  let createdNew = 0;

  for (const l of ledgers) {
    if (l.parent_group === 'Sundry Debtors' || /debtor|customer/i.test(l.parent_group)) {
      const existing = db.prepare('SELECT id, phone, email, gstin, state FROM customers WHERE name = ?').get(l.name);
      if (existing) {
        // Tally updates GSTIN or State ONLY if missing in CRM, preserving phone & email
        const updateGstin = (!existing.gstin && l.gstin) ? l.gstin : existing.gstin;
        const updateState = (!existing.state && l.state) ? l.state : existing.state;
        db.prepare("UPDATE customers SET gstin = ?, address = COALESCE(NULLIF(address, ''), ?) WHERE id = ?").run(updateGstin, l.address || '', existing.id);
        updatedExisting++;
      } else {
        // Safe insert for new debtor discovered in Tally
        db.prepare(`
          INSERT INTO customers (name, gstin, address, consent_opt_in, balance_due)
          VALUES (?, ?, ?, 1, 0.0)
        `).run(l.name, l.gstin || '', l.address || '');
        createdNew++;
      }
    }
  }

  return {
    success: true,
    totalLedgers: ledgers.length,
    updatedExisting,
    createdNew,
    policy: SOURCE_OF_TRUTH_MATRIX.customer.mergePolicy
  };
}

module.exports = {
  SOURCE_OF_TRUTH_MATRIX,
  syncCustomerMastersControlled
};
