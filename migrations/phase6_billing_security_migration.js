// migrations/phase6_billing_security_migration.js - Safe additive Phase 6 SaaS Billing & Security Schema Migration
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { performBackup } = require('../backup_db');
const { ensureBillingAndSecuritySchema } = require('../saasBilling');

const DB_PATH = process.env.PORTAL_DB_PATH
  ? path.resolve(process.env.PORTAL_DB_PATH)
  : path.join(__dirname, '..', 'portal_accounting.db');

function run() {
  console.log('[Phase 6 Migration] Creating verified backup...');
  const bkp = performBackup();
  if (!bkp.success) throw new Error('Pre-Phase-6 backup failed');
  console.log(`[Phase 6 Migration] Verified backup: ${bkp.backupFile}`);

  const rawDb = new DatabaseSync(DB_PATH);
  rawDb.exec('PRAGMA foreign_keys = ON;');
  ensureBillingAndSecuritySchema(rawDb);

  const integrity = rawDb.prepare('PRAGMA integrity_check').get()?.integrity_check;
  const fkViolations = rawDb.prepare('PRAGMA foreign_key_check').all().length;
  const tables = ['subscription_invoices', 'payment_gateway_events', 'password_reset_tokens'].map(t =>
    rawDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t)?.name
  );
  rawDb.close();

  if (integrity !== 'ok' || fkViolations > 0 || tables.some(t => !t)) {
    throw new Error(`Phase 6 migration check failed: integrity=${integrity}, fkViolations=${fkViolations}, tables=${JSON.stringify(tables)}`);
  }
  console.log(JSON.stringify({ success: true, integrity, fkViolations, tablesVerified: tables }, null, 2));
}

if (require.main === module) {
  run();
}

module.exports = { run };
