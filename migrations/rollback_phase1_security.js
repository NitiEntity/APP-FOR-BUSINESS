// migrations/rollback_phase1_security.js - Deterministic Rollback to Pre-Phase-1 Verified Backup
const fs = require('node:fs');
const path = require('node:path');
const { verifyBackupIntegrity } = require('../backup_db');

const ROOT_DIR = path.join(__dirname, '..');
const DB_FILE = path.join(ROOT_DIR, 'portal_accounting.db');
const BACKUP_DIR = path.join(ROOT_DIR, 'backups');

function rollbackToBackup(backupFileName = null) {
  let targetBackup = backupFileName
    ? path.join(BACKUP_DIR, backupFileName)
    : null;

  if (!targetBackup) {
    if (!fs.existsSync(BACKUP_DIR)) {
      throw new Error('Backups directory does not exist.');
    }
    const candidates = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('portal_accounting_backup_') && f.endsWith('.db'))
      .sort()
      .reverse();
    if (candidates.length === 0) {
      throw new Error('No verified backup found to roll back to.');
    }
    targetBackup = path.join(BACKUP_DIR, candidates[0]);
  }

  if (!fs.existsSync(targetBackup)) {
    throw new Error(`Backup file not found: ${targetBackup}`);
  }

  const check = verifyBackupIntegrity(targetBackup);
  if (!check.valid || check.fkViolations > 0) {
    throw new Error(`Backup failed integrity check: ${JSON.stringify(check)}`);
  }

  if (process.argv.includes('--dry-run')) {
    return { dryRun: true, verifiedBackup: targetBackup, check };
  }

  // Remove WAL/SHM sidecars before replacing DB file
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = DB_FILE + suffix;
    if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
  }
  fs.copyFileSync(targetBackup, DB_FILE);

  const postCheck = verifyBackupIntegrity(DB_FILE);
  return {
    rolledBackTo: path.basename(targetBackup),
    integrity: postCheck.status,
    fkViolations: postCheck.fkViolations
  };
}

if (require.main === module) {
  const argFile = process.argv.find(a => a.endsWith('.db')) || null;
  console.log(JSON.stringify(rollbackToBackup(argFile), null, 2));
}

module.exports = { rollbackToBackup };
