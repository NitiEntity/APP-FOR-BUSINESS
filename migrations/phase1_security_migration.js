// migrations/phase1_security_migration.js - Transactional Phase 1 Security & Auth Hardening Migration
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ensureDefaultAdmin, needsBootstrap } = require('../auth');
const { performBackup } = require('../backup_db');

function runPhase1Migration() {
  const dbPath = path.join(__dirname, '..', 'portal_accounting.db');
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database not found at ${dbPath}`);
  }

  console.log('[Phase 1 Migration] Step 1: Creating verified pre-migration backup...');
  const backupRes = performBackup();
  if (!backupRes.success) {
    throw new Error('Pre-migration backup verification failed! Aborting migration.');
  }
  console.log(`[Phase 1 Migration] Verified backup created: ${backupRes.backupFile}`);

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('BEGIN IMMEDIATE;');
    ensureDefaultAdmin(db);

    // Ensure any pre-existing sessions from legacy unauthenticated defaults are cleared cleanly
    db.exec('DELETE FROM sessions;');
    db.exec('COMMIT;');

    const integrity = db.prepare('PRAGMA integrity_check;').get();
    const fk = db.prepare('PRAGMA foreign_key_check;').all();
    const bootstrapNeeded = needsBootstrap(db);
    const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;

    console.log('[Phase 1 Migration] Integrity:', integrity.integrity_check, '| FK violations:', fk.length);
    console.log('[Phase 1 Migration] Active users remaining:', userCount, '| Needs onboarding bootstrap:', bootstrapNeeded);
    return {
      success: integrity.integrity_check === 'ok' && fk.length === 0,
      backupFile: backupRes.backupFile,
      userCount,
      bootstrapNeeded
    };
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const res = runPhase1Migration();
  console.log('[Phase 1 Migration] Result:', JSON.stringify(res, null, 2));
}

module.exports = { runPhase1Migration };
