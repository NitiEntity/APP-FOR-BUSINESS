// migrations/phase5_platform_migration.js - Non-destructive Phase 5 Platform Control & Support Consent Schema Migration
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { performBackup } = require('../backup_db');
const { ensurePlatformSchema } = require('../platformControl');

const DB_PATH = process.env.PORTAL_DB_PATH
  ? path.resolve(process.env.PORTAL_DB_PATH)
  : path.join(__dirname, '..', 'portal_accounting.db');

function run() {
  console.log('[Phase 5 Migration] Creating verified backup...');
  const bkp = performBackup();
  if (!bkp.success) {
    throw new Error('Failed to create verified backup before Phase 5 migration');
  }
  console.log(`[Phase 5 Migration] Verified backup: ${bkp.backupFile}`);

  const rawDb = new DatabaseSync(DB_PATH);
  rawDb.exec('PRAGMA foreign_keys = ON;');
  ensurePlatformSchema(rawDb);

  const integrity = rawDb.prepare('PRAGMA integrity_check').get()?.integrity_check;
  const fkViolations = rawDb.prepare('PRAGMA foreign_key_check').all().length;
  const grantTable = rawDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tenant_support_grants'").get()?.name;
  const palTable = rawDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='platform_audit_logs'").get()?.name;
  rawDb.close();

  if (integrity !== 'ok' || fkViolations > 0) {
    throw new Error(`Post-migration integrity failed: integrity=${integrity}, fkViolations=${fkViolations}`);
  }
  console.log(JSON.stringify({
    success: true,
    integrity,
    fkViolations,
    tablesVerified: [grantTable, palTable]
  }, null, 2));
}

if (require.main === module) {
  run();
}

module.exports = { run };
