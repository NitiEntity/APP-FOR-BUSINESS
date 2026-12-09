// migrations/rollback_phase2_multitenant.js - Deterministic Rollback to Pre-Phase-2 Verified Snapshot
const fs = require('node:fs');
const path = require('node:path');
const { verifyBackupIntegrity } = require('../backup_db');

const ROOT_DIR = path.join(__dirname, '..');
const DB_FILE = path.join(ROOT_DIR, 'portal_accounting.db');
const BACKUP_DIR = path.join(ROOT_DIR, 'backups');

function rollbackPhase2(backupFileName = 'portal_accounting_backup_20261206_104933.db') {
  const targetBackup = path.join(BACKUP_DIR, backupFileName);
  if (!fs.existsSync(targetBackup)) {
    throw new Error(`Pre-Phase-2 backup not found: ${targetBackup}`);
  }
  const check = verifyBackupIntegrity(targetBackup);
  if (!check.valid || check.fkViolations > 0) {
    throw new Error(`Backup verification failed: ${JSON.stringify(check)}`);
  }
  if (process.argv.includes('--dry-run')) {
    return { dryRun: true, targetBackup, check };
  }
  for (const suffix of ['-wal', '-shm']) {
    const p = DB_FILE + suffix;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  fs.copyFileSync(targetBackup, DB_FILE);
  const post = verifyBackupIntegrity(DB_FILE);
  return { rolledBackTo: backupFileName, integrity: post.status, fkViolations: post.fkViolations };
}

if (require.main === module) {
  const customArg = process.argv.find(a => a.endsWith('.db'));
  console.log(JSON.stringify(rollbackPhase2(customArg || undefined), null, 2));
}

module.exports = { rollbackPhase2 };
