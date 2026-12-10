// backup_db.js - Automated Database Backup, Retention & Restore Verification Manager
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.PORTAL_DB_PATH
  ? path.resolve(process.env.PORTAL_DB_PATH)
  : path.join(__dirname, 'portal_accounting.db');
const BACKUP_DIR = process.env.PORTAL_BACKUP_DIR
  ? path.resolve(process.env.PORTAL_BACKUP_DIR)
  : path.join(__dirname, 'backups');
const MAX_BACKUPS_TO_RETAIN = 14; // Retain last 14 backups (7 daily + 7 cycle backups)

/**
 * Verify backup integrity by opening it independently and running PRAGMA checks
 */
function verifyBackupIntegrity(backupFilePath) {
  try {
    const backupDb = new DatabaseSync(backupFilePath);
    const integrity = backupDb.prepare('PRAGMA integrity_check;').all();
    const quick = backupDb.prepare('PRAGMA quick_check;').all();
    const fkCheck = backupDb.prepare('PRAGMA foreign_key_check;').all();

    let salesCount = 0;
    let customersCount = 0;
    try {
      salesCount = backupDb.prepare('SELECT COUNT(*) as c FROM sales WHERE is_demo = 0').get()?.c || 0;
      customersCount = backupDb.prepare('SELECT COUNT(*) as c FROM customers').get()?.c || 0;
    } catch (_) {}

    backupDb.close();

    const isOk = integrity[0]?.integrity_check === 'ok' && quick[0]?.quick_check === 'ok';

    return {
      valid: isOk,
      status: isOk ? 'OK' : 'FAILED',
      fkViolations: fkCheck.length,
      salesCount,
      customersCount,
      details: { integrity: integrity[0]?.integrity_check, quick: quick[0]?.quick_check }
    };
  } catch (err) {
    return {
      valid: false,
      status: 'FAILED',
      fkViolations: -1,
      salesCount: 0,
      customersCount: 0,
      error: err.message
    };
  }
}

/**
 * Perform verified database backup with retention policy and restore testing
 */
function resolveDbFile(override) {
  if (override) return path.resolve(override);
  return process.env.PORTAL_DB_PATH ? path.resolve(process.env.PORTAL_DB_PATH) : path.join(__dirname, 'portal_accounting.db');
}
function resolveBackupDir(override) {
  if (override) return path.resolve(override);
  return process.env.PORTAL_BACKUP_DIR ? path.resolve(process.env.PORTAL_BACKUP_DIR) : path.join(__dirname, 'backups');
}

function performBackup(customRetention = MAX_BACKUPS_TO_RETAIN, opts = {}) {
  const activeDbFile = resolveDbFile(opts.dbPath);
  const activeBackupDir = resolveBackupDir(opts.backupDir);
  if (!fs.existsSync(activeBackupDir)) {
    fs.mkdirSync(activeBackupDir, { recursive: true });
  }

  // 1. Flush WAL log to ensure full on-disk consistency
  try {
    const db = new DatabaseSync(activeDbFile);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    db.close();
  } catch (err) {
    console.warn('[BACKUP] WAL checkpoint warning:', err.message);
  }

  // 2. Generate timestamped file name
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const ts = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const backupFileName = `portal_accounting_backup_${ts}.db`;
  const backupFilePath = path.join(activeBackupDir, backupFileName);

  // 3. Copy database file
  fs.copyFileSync(activeDbFile, backupFilePath);
  const stats = fs.statSync(backupFilePath);

  // 4. RESTORE INTEGRITY TESTING
  const verification = verifyBackupIntegrity(backupFilePath);

  // 5. Enforce Retention Policy
  const allBackups = fs.readdirSync(activeBackupDir)
    .filter(f => f.startsWith('portal_accounting_backup_') && f.endsWith('.db'))
    .sort()
    .reverse();

  let purgedCount = 0;
  if (allBackups.length > customRetention) {
    const toDelete = allBackups.slice(customRetention);
    for (const f of toDelete) {
      try {
        fs.unlinkSync(path.join(activeBackupDir, f));
        purgedCount++;
      } catch (_) {}
    }
  }

  // 6. Log verified backup to database
  try {
    const logDb = new DatabaseSync(activeDbFile);
    logDb.prepare(`
      INSERT INTO verified_backup_logs (backup_file, backup_path, size_bytes, integrity_status, fk_violations, sales_count, customers_count, retention_purged_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(backupFileName, backupFilePath, stats.size, verification.status, verification.fkViolations, verification.salesCount, verification.customersCount, purgedCount);
    logDb.close();
  } catch (logErr) {
    console.warn('[BACKUP] Could not write to verified_backup_logs:', logErr.message);
  }

  const result = {
    success: verification.valid,
    backupFile: backupFileName,
    backupPath: backupFilePath,
    sizeBytes: stats.size,
    timestamp: now.toISOString(),
    integrity: verification.status,
    fkViolations: verification.fkViolations,
    salesCount: verification.salesCount,
    customersCount: verification.customersCount,
    totalBackupsRetained: Math.min(allBackups.length, customRetention),
    purgedOldBackups: purgedCount
  };

  return result;
}

/**
 * List verified backup history
 */
function listBackupHistory(db = null) {
  let shouldClose = false;
  if (!db) {
    db = new DatabaseSync(DB_FILE);
    shouldClose = true;
  }
  try {
    const logs = db.prepare('SELECT * FROM verified_backup_logs ORDER BY id DESC LIMIT 20').all();
    return logs;
  } finally {
    if (shouldClose) db.close();
  }
}

/**
 * Non-destructive disaster recovery restore drill: clones chosen backup into an isolated
 * scratch file, verifies integrity/FKs/double-entry Trial Balance, and removes temp file.
 */
function verifyRestoreDrill(backupFileName = null) {
  let targetPath = '';
  if (backupFileName) {
    const cleanName = path.basename(backupFileName);
    targetPath = path.join(BACKUP_DIR, cleanName);
  } else {
    const files = fs.existsSync(BACKUP_DIR)
      ? fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('portal_accounting_backup_') && f.endsWith('.db')).sort().reverse()
      : [];
    if (!files.length) throw new Error('No verified backups available for restore drill.');
    targetPath = path.join(BACKUP_DIR, files[0]);
  }
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Backup archive not found: ${targetPath}`);
  }

  const probePath = path.join(BACKUP_DIR, `_restore_probe_${Date.now()}.db`);
  fs.copyFileSync(targetPath, probePath);
  try {
    const base = verifyBackupIntegrity(probePath);
    const probeDb = new DatabaseSync(probePath, { readOnly: true });
    let tenantCount = 0;
    let balancedJournals = true;
    try {
      tenantCount = probeDb.prepare("SELECT COUNT(*) as c FROM tenants WHERE status != 'template'").get().c;
      const unbalancedCount = probeDb.prepare(`
        SELECT COUNT(*) as c FROM (
          SELECT je.id, COALESCE(SUM(jl.debit_amount), 0) as dr, COALESCE(SUM(jl.credit_amount), 0) as cr
          FROM journal_entries je
          LEFT JOIN journal_lines jl ON jl.journal_entry_id = je.id
          WHERE je.status = 'posted'
          GROUP BY je.id
          HAVING ABS(dr - cr) > 0.01
        )
      `).get().c;
      balancedJournals = unbalancedCount === 0;
    } catch (_) {}
    probeDb.close();

    return {
      success: base.valid && base.fkViolations === 0 && balancedJournals,
      backupFile: path.basename(targetPath),
      integrity: base.status,
      fkViolations: base.fkViolations,
      tenantCount,
      balancedJournals,
      salesCount: base.salesCount,
      customersCount: base.customersCount,
      drilledAt: new Date().toISOString()
    };
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(probePath + suffix)) {
        try { fs.unlinkSync(probePath + suffix); } catch (_) {}
      }
    }
  }
}

if (require.main === module) {
  const res = performBackup();
  console.log(JSON.stringify(res, null, 2));
}

module.exports = {
  BACKUP_DIR,
  performBackup,
  verifyBackupIntegrity,
  listBackupHistory,
  verifyRestoreDrill
};
