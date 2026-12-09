// migrations/phase4_connectors_migration.js
// Transactional migration introducing tenant_connectors, sync_jobs & sync_conflicts across all active tenants
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ensureUniversalSyncSchema, ensureDefaultConnectorForTenant } = require('../universalSyncEngine');
const { performBackup } = require('../backup_db');

function runPhase4Migration(targetDbPath, options = {}) {
  if (!fs.existsSync(targetDbPath)) throw new Error(`Database not found: ${targetDbPath}`);

  if (!options.skipBackup) {
    console.log('[Phase 4 Migration] Creating verified backup...');
    const bkp = performBackup();
    if (!bkp.success) throw new Error('Pre-Phase-4 backup failed');
    console.log('[Phase 4 Migration] Verified backup:', bkp.backupFile);
  }

  const db = new DatabaseSync(targetDbPath);
  try {
    ensureUniversalSyncSchema(db);
    const activeTenants = db.prepare("SELECT id, slug FROM tenants WHERE status = 'active' ORDER BY id ASC").all();
    const configured = [];
    for (const t of activeTenants) {
      const connId = ensureDefaultConnectorForTenant(db, t.id);
      configured.push({ tenantId: t.id, slug: t.slug, connectorId: connId });
    }
    const integrity = db.prepare('PRAGMA integrity_check;').get();
    const fk = db.prepare('PRAGMA foreign_key_check;').all();
    return {
      success: integrity.integrity_check === 'ok' && fk.length === 0,
      integrity: integrity.integrity_check,
      fkViolations: fk.length,
      configured
    };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  const target = process.env.PORTAL_DB_PATH || path.join(__dirname, '..', 'portal_accounting.db');
  console.log(JSON.stringify(runPhase4Migration(target), null, 2));
}

module.exports = { runPhase4Migration };
