// migrations/phase3_accounting_migration.js
// Transactional migration creating Universal Double-Entry Accounting tables & backfilling historical records per tenant
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ensureAccountingSchema, backfillTenantTransactions, computeTrialBalance } = require('../accountingEngine');
const { performBackup } = require('../backup_db');

function runPhase3Migration(targetDbPath, options = {}) {
  if (!fs.existsSync(targetDbPath)) throw new Error(`Database not found: ${targetDbPath}`);

  if (!options.skipBackup) {
    console.log('[Phase 3 Migration] Creating verified backup...');
    const bkp = performBackup();
    if (!bkp.success) throw new Error('Pre-Phase-3 backup failed');
    console.log('[Phase 3 Migration] Verified backup:', bkp.backupFile);
  }

  const db = new DatabaseSync(targetDbPath);
  try {
    ensureAccountingSchema(db);
    const activeTenants = db.prepare("SELECT id, slug, business_name FROM tenants WHERE status = 'active' ORDER BY id ASC").all();

    const summary = [];
    for (const t of activeTenants) {
      const posted = backfillTenantTransactions(db, t.id);
      const tb = computeTrialBalance(db, t.id);
      summary.push({
        tenantId: t.id,
        slug: t.slug,
        posted,
        trialBalance: {
          debits: tb.total_debits,
          credits: tb.total_credits,
          balanced: tb.is_balanced
        }
      });
      if (!tb.is_balanced) {
        throw new Error(`Trial balance imbalance detected for tenant ${t.slug}: dr=${tb.total_debits}, cr=${tb.total_credits}`);
      }
    }

    const integrity = db.prepare('PRAGMA integrity_check;').get();
    const fk = db.prepare('PRAGMA foreign_key_check;').all();
    return {
      success: integrity.integrity_check === 'ok' && fk.length === 0,
      integrity: integrity.integrity_check,
      fkViolations: fk.length,
      tenants: summary
    };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const target = process.env.PORTAL_DB_PATH || path.join(__dirname, '..', 'portal_accounting.db');
  console.log(JSON.stringify(runPhase3Migration(target), null, 2));
}

module.exports = { runPhase3Migration };
