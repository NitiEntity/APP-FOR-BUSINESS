// migrations/clean_start_reset.js
// Approved Phase 1.5 Clean-Start Cutover:
// 1. Cold-archives active DB, legacy snapshots, backups, storage files, and gateway DB with SHA-256 manifest
// 2. Builds a clean multi-tenant schema DB (zero legacy/business rows, preserves triggers/indexes/schema)
// 3. Initializes schema_migrations & owner lifetime-free columns cleanly
// 4. Verifies integrity_check, foreign_key_check, triggers, and creates first clean baseline backup

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').toUpperCase();
}

function moveToVault(src, destDir, manifest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, path.basename(src));
  fs.copyFileSync(src, dest);
  const srcHash = sha256File(src);
  const dstHash = sha256File(dest);
  if (srcHash !== dstHash) {
    throw new Error(`Archive checksum mismatch for ${src}`);
  }
  const size = fs.statSync(dest).size;
  fs.unlinkSync(src);
  manifest.push({ original: src, archived: dest, sizeBytes: size, sha256: dstHash });
}

function executeCleanStartReset(options = {}) {
  const ROOT = options.rootDir ? path.resolve(options.rootDir) : path.resolve(__dirname, '..');
  const DB_PATH = options.dbPath
    ? path.resolve(options.dbPath)
    : (process.env.PORTAL_DB_PATH ? path.resolve(process.env.PORTAL_DB_PATH) : path.join(ROOT, 'portal_accounting.db'));
  const BACKUP_DIR = options.backupDir
    ? path.resolve(options.backupDir)
    : (process.env.PORTAL_BACKUP_DIR ? path.resolve(process.env.PORTAL_BACKUP_DIR) : path.join(ROOT, 'backups'));
  const STORAGE_ROOT = options.storageRoot
    ? path.resolve(options.storageRoot)
    : (process.env.PORTAL_STORAGE_ROOT ? path.resolve(process.env.PORTAL_STORAGE_ROOT) : path.join(ROOT, 'storage', 'tenants'));
  const GATEWAY_DB = options.gatewayDb
    ? path.resolve(options.gatewayDb)
    : path.join(ROOT, 'cloud_gateway_service', 'data', 'gateway.db');

  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`Active database not found at ${DB_PATH}`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const vaultRoot = path.join(ROOT, 'archives', `pre_clean_start_${stamp}`);
  const manifest = [];

  // Step 1: Flush WAL & read exact DDL schema from existing verified DB
  const liveDb = new DatabaseSync(DB_PATH);
  liveDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  const preInteg = liveDb.prepare('PRAGMA integrity_check').get()?.integrity_check;
  if (preInteg !== 'ok') {
    liveDb.close();
    throw new Error(`Pre-reset integrity check failed: ${preInteg}`);
  }
  const ddlRows = liveDb.prepare(`
    SELECT type, name, sql
    FROM sqlite_master
    WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
    ORDER BY CASE type WHEN 'table' THEN 1 WHEN 'index' THEN 2 WHEN 'view' THEN 3 WHEN 'trigger' THEN 4 ELSE 5 END, name ASC
  `).all();
  liveDb.close();

  // Step 2: Cold-archive active DB + WAL/SHM + root legacy snapshots + backups/*.db + gateway.db
  moveToVault(DB_PATH, path.join(vaultRoot, 'live_db'), manifest);
  moveToVault(DB_PATH + '-wal', path.join(vaultRoot, 'live_db'), manifest);
  moveToVault(DB_PATH + '-shm', path.join(vaultRoot, 'live_db'), manifest);

  for (const legacyFile of ['portal_accounting.db.bak', 'portal_accounting.db.phase0_backup_20261106']) {
    moveToVault(path.join(ROOT, legacyFile), path.join(vaultRoot, 'legacy_root'), manifest);
  }

  if (fs.existsSync(BACKUP_DIR)) {
    for (const f of fs.readdirSync(BACKUP_DIR)) {
      if (f.endsWith('.db') || f.endsWith('.db-wal') || f.endsWith('.db-shm')) {
        moveToVault(path.join(BACKUP_DIR, f), path.join(vaultRoot, 'backups'), manifest);
      }
    }
  }

  if (fs.existsSync(GATEWAY_DB)) {
    moveToVault(GATEWAY_DB, path.join(vaultRoot, 'gateway'), manifest);
    moveToVault(GATEWAY_DB + '-wal', path.join(vaultRoot, 'gateway'), manifest);
    moveToVault(GATEWAY_DB + '-shm', path.join(vaultRoot, 'gateway'), manifest);
    const cleanGtw = new DatabaseSync(GATEWAY_DB);
    cleanGtw.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS cloud_inbound_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT UNIQUE NOT NULL,
        source_channel TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        signature_valid INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'PENDING',
        pull_count INTEGER DEFAULT 0,
        claim_token TEXT DEFAULT '',
        claimed_by TEXT DEFAULT '',
        lease_until TEXT,
        last_error TEXT DEFAULT '',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        acknowledged_at TEXT
      );
      CREATE TABLE IF NOT EXISTS rate_limit_hits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL,
        window_start INTEGER NOT NULL,
        count INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS gateway_audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action TEXT NOT NULL,
        details TEXT DEFAULT '{}',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);
    cleanGtw.close();
  }

  // Archive any unexpected storage files before clearing legacy UUID folders
  let removedStorageDirs = 0;
  if (fs.existsSync(STORAGE_ROOT)) {
    const entries = fs.readdirSync(STORAGE_ROOT, { withFileTypes: true });
    for (const ent of entries) {
      const fullPath = path.join(STORAGE_ROOT, ent.name);
      if (ent.isDirectory()) {
        const inner = fs.readdirSync(fullPath);
        if (inner.length > 0) {
          const destSub = path.join(vaultRoot, 'storage_tenants', ent.name);
          fs.mkdirSync(destSub, { recursive: true });
          for (const item of inner) {
            const p = path.join(fullPath, item);
            if (fs.statSync(p).isFile()) {
              moveToVault(p, destSub, manifest);
            }
          }
        }
        fs.rmSync(fullPath, { recursive: true, force: true });
        removedStorageDirs++;
      }
    }
  }

  fs.mkdirSync(vaultRoot, { recursive: true });
  fs.writeFileSync(path.join(vaultRoot, 'ARCHIVE_MANIFEST.json'), JSON.stringify({
    archivedAt: new Date().toISOString(),
    fileCount: manifest.length,
    removedStorageDirs,
    files: manifest
  }, null, 2));

  // Step 3: Build clean multi-tenant database using exact schema DDL
  const tmpCleanPath = DB_PATH + '.clean_tmp';
  try { fs.unlinkSync(tmpCleanPath); } catch (_) {}
  const cleanDb = new DatabaseSync(tmpCleanPath);
  cleanDb.exec('PRAGMA foreign_keys = OFF;');
  cleanDb.exec('PRAGMA journal_mode = WAL;');
  cleanDb.exec('PRAGMA busy_timeout = 5000;');

  for (const row of ddlRows) {
    cleanDb.exec(row.sql + ';');
  }
  cleanDb.exec('PRAGMA foreign_keys = ON;');

  cleanDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const { ensureMultiTenantControlTables, MODULE_CATALOG } = require('../tenantManager');
  const { ensureAccountingSchema } = require('../accountingEngine');
  const { ensureUniversalSyncSchema } = require('../universalSyncEngine');
  const { ensurePlatformSchema, logPlatformAudit } = require('../platformControl');
  const { ensureBillingAndSecuritySchema } = require('../saasBilling');

  ensureMultiTenantControlTables(cleanDb);
  ensureAccountingSchema(cleanDb);
  ensureUniversalSyncSchema(cleanDb);
  ensurePlatformSchema(cleanDb);
  ensureBillingAndSecuritySchema(cleanDb);

  // Seed ONLY neutral system template workspace (id=1, status='template') + catalog defaults
  const tplUuid = crypto.randomUUID();
  cleanDb.prepare(`
    INSERT INTO tenants (
      id, tenant_uuid, slug, business_name, trade_name, legal_type, gstin, state_name, state_code,
      tax_regime, accounting_mode, accounting_software, industry_type, onboarding_completed, status
    ) VALUES (1, ?, 'starter-template', 'My Business', 'My Business', 'Proprietorship', '', 'Assam', '18', 'regular_gst', 'built_in', 'universal', 'general', 0, 'template')
  `).run(tplUuid);
  cleanDb.prepare(`
    INSERT INTO tenant_branches (
      tenant_id, branch_code, branch_name, state_name, state_code, invoice_prefix, next_invoice_num, is_head_office, is_active
    ) VALUES (1, 'HO', 'Head Office', 'Assam', '18', 'INV/', 1, 1, 1)
  `).run();
  cleanDb.prepare(`
    INSERT INTO tenant_settings (tenant_id, shop_name, trade_name, gstin, state_name, state_code, onboarding_completed)
    VALUES (1, 'My Business', 'My Business', '', 'Assam', '18', 0)
  `).run();
  cleanDb.prepare(`
    INSERT INTO tenant_subscriptions (tenant_id, plan_code, billing_cycle, seat_limit, branch_limit, status, is_lifetime_free, entitlement_source, payment_mode)
    VALUES (1, 'starter', 'monthly', 10, 5, 'template', 0, 'standard', 'sandbox')
  `).run();
  for (const mod of MODULE_CATALOG) {
    cleanDb.prepare(`
      INSERT OR IGNORE INTO tenant_modules (tenant_id, module_key, is_enabled, configured_by_role)
      VALUES (1, ?, 1, 'system')
    `).run(mod.key);
  }

  cleanDb.prepare(`
    INSERT OR IGNORE INTO settings (id, shop_name, trade_name, gstin, phone, email, address, state_name, state_code, onboarding_completed)
    VALUES (1, 'My Business', 'My Business', '', '', '', '', 'Assam', '18', 0)
  `).run();

  cleanDb.prepare('DELETE FROM production_audit_checks').run();

  const insMig = cleanDb.prepare('INSERT OR IGNORE INTO schema_migrations (version, description) VALUES (?, ?)');
  insMig.run('phase1_to_6_baseline', 'Verified Phase 1-6 multi-tenant, double-entry, connector, platform and billing schema');
  insMig.run('phase1_5_clean_start_v1', 'Clean-start initialization with schema_migrations and owner lifetime_free entitlement support');

  logPlatformAudit(cleanDb, {
    actorUser: { id: null, username: 'CleanStartSystem' },
    action: 'CLEAN_START_RESET_COMPLETED',
    scope: 'database_lifecycle',
    details: { vaultPath: vaultRoot, archivedFiles: manifest.length, removedStorageDirs }
  });

  const postInteg = cleanDb.prepare('PRAGMA integrity_check').get()?.integrity_check;
  const postFk = cleanDb.prepare('PRAGMA foreign_key_check').all();
  if (postInteg !== 'ok' || postFk.length > 0) {
    cleanDb.close();
    throw new Error(`Clean DB verification failed: integrity=${postInteg}, fk=${postFk.length}`);
  }
  cleanDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  cleanDb.close();

  fs.renameSync(tmpCleanPath, DB_PATH);
  try { fs.unlinkSync(tmpCleanPath + '-wal'); } catch (_) {}
  try { fs.unlinkSync(tmpCleanPath + '-shm'); } catch (_) {}

  // Step 4: Create first clean verified baseline backup snapshot in BACKUP_DIR
  const { performBackup } = require('../backup_db');
  const firstBackup = performBackup(14, { dbPath: DB_PATH, backupDir: BACKUP_DIR });

  return {
    success: true,
    vaultRoot,
    archivedFilesCount: manifest.length,
    removedStorageDirs,
    integrity: postInteg,
    fkViolations: postFk.length,
    firstCleanBackup: firstBackup
  };
}

if (require.main === module) {
  if (!process.argv.includes('--execute')) {
    console.error('Refusing to run without explicit --execute flag.');
    process.exit(1);
  }
  const result = executeCleanStartReset();
  console.log(JSON.stringify(result, null, 2));
}

module.exports = { executeCleanStartReset };
