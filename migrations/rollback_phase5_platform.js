// migrations/rollback_phase5_platform.js - Safe backup restoration rollback for Phase 5 migration
const fs = require('node:fs');
const path = require('node:path');
const { verifyBackupIntegrity } = require('../backup_db');

const ROOT_DIR = path.join(__dirname, '..');
const DB_PATH = process.env.PORTAL_DB_PATH
  ? path.resolve(process.env.PORTAL_DB_PATH)
  : path.join(ROOT_DIR, 'portal_accounting.db');
const BACKUP_DIR = path.join(ROOT_DIR, 'backups');

function rollbackPhase5(backupFileName = 'portal_accounting_backup_20261206_123843.db') {
  const targetBackup = path.join(BACKUP_DIR, backupFileName);
  if (!fs.existsSync(targetBackup)) throw new Error(`Backup file not found: ${targetBackup}`);

  const check = verifyBackupIntegrity(targetBackup);
  if (!check.valid || check.fkViolations > 0) {
    throw new Error(`Backup verification failed: ${JSON.stringify(check)}`);
  }

  const isDry = process.argv.includes('--dry-run') || !process.argv.includes('--execute');
  if (isDry) {
    return { dryRun: true, targetBackup, check };
  }

  for (const suffix of ['-wal', '-shm']) {
    const p = DB_PATH + suffix;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  fs.copyFileSync(targetBackup, DB_PATH);
  const post = verifyBackupIntegrity(DB_PATH);
  return { dryRun: false, rolledBackTo: backupFileName, integrity: post.status, fkViolations: post.fkViolations };
}

if (require.main === module) {
  const customArg = process.argv.find(a => a.endsWith('.db'));
  console.log(JSON.stringify(rollbackPhase5(customArg || undefined), null, 2));
}

module.exports = { rollbackPhase5 };
