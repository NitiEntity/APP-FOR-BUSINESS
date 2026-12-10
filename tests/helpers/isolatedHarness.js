// tests/helpers/isolatedHarness.js - Hermetic Temp-DB & Server Test Harness (Never touches live portal_accounting.db)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..', '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

function createIsolatedWorkspace(prefix = 'niti-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dbPath = path.join(dir, 'isolated.db');
  const backupDir = path.join(dir, 'backups');
  const storageRoot = path.join(dir, 'storage', 'tenants');
  const gatewayDir = path.join(dir, 'gateway');
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(storageRoot, { recursive: true });
  fs.mkdirSync(gatewayDir, { recursive: true });

  const liveDbPath = path.resolve(ROOT, 'portal_accounting.db');
  if (path.resolve(dbPath) === liveDbPath) {
    throw new Error('SAFETY ABORT: Test DB path cannot point to live portal_accounting.db');
  }

  return { dir, dbPath, backupDir, storageRoot, gatewayDir };
}

function initCleanMultiTenantDb(ws, opts = {}) {
  const publicRegistrationEnabled = opts.publicRegistrationEnabled ? 1 : 0;
  const initScript = `
    const path = require('path');
    const { DatabaseSync } = require('node:sqlite');
    require(path.join(process.cwd(), 'db'));
    const preDb = new DatabaseSync(process.env.PORTAL_DB_PATH);
    preDb.exec('CREATE TABLE IF NOT EXISTS crm_referrals (id INTEGER PRIMARY KEY AUTOINCREMENT); CREATE TABLE IF NOT EXISTS lead_campaigns (id INTEGER PRIMARY KEY AUTOINCREMENT);');
    preDb.close();
    const { migrateDatabaseToMultiTenant } = require(path.join(process.cwd(), 'migrations', 'phase2_multitenant_migration'));
    const { ensureAccountingSchema } = require(path.join(process.cwd(), 'accountingEngine'));
    const { ensureUniversalSyncSchema } = require(path.join(process.cwd(), 'universalSyncEngine'));
    const { ensurePlatformSchema } = require(path.join(process.cwd(), 'platformControl'));
    const { ensureBillingAndSecuritySchema } = require(path.join(process.cwd(), 'saasBilling'));
    migrateDatabaseToMultiTenant(process.env.PORTAL_DB_PATH);
    const db = new DatabaseSync(process.env.PORTAL_DB_PATH);
    ensureAccountingSchema(db);
    ensureUniversalSyncSchema(db);
    ensurePlatformSchema(db);
    ensureBillingAndSecuritySchema(db);
    for (const tbl of ['services', 'facebook_campaigns', 'promotional_templates', 'verified_backup_logs', 'audit_logs']) {
      try { db.exec('DELETE FROM ' + tbl); } catch (_) {}
    }
    db.prepare('UPDATE saas_platform_settings SET public_registration_enabled = ? WHERE id = 1')
      .run(${publicRegistrationEnabled});
    db.prepare("INSERT OR IGNORE INTO schema_migrations (version, description) VALUES ('test_clean_baseline', 'Isolated clean SaaS schema')").run();
    db.close();
  `;
  execFileSync(process.execPath, ['-e', initScript], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORTAL_DB_PATH: ws.dbPath,
      PORTAL_BACKUP_DIR: ws.backupDir,
      PORTAL_STORAGE_ROOT: ws.storageRoot
    },
    stdio: 'pipe'
  });

  for (const f of fs.readdirSync(ws.backupDir)) {
    try { fs.unlinkSync(path.join(ws.backupDir, f)); } catch (_) {}
  }
}

function provisionSyntheticOwner(ws, opts = {}) {
  const username = opts.username || 'synth_platform_owner';
  const password = opts.password || 'SynthOwner#2026!';
  const fullName = opts.fullName || 'Synthetic Platform Owner';
  const email = opts.email || 'synth_owner@example.test';
  const businessName = ('businessName' in opts) ? opts.businessName : 'Synthetic Owner Enterprise';
  const businessUsername = opts.businessUsername || 'synth_owner_biz';

  const args = [
    path.join(ROOT, 'scripts', 'create_platform_admin.js'),
    '--username', username,
    '--password', password,
    '--name', fullName,
    '--email', email
  ];
  if (businessName) {
    args.push('--business', businessName, '--business-username', businessUsername, '--state', 'Assam', '--gst-regime', 'regular_gst');
  }

  const out = execFileSync(process.execPath, args, {
    cwd: ROOT,
    env: {
      ...process.env,
      PORTAL_DB_PATH: ws.dbPath,
      PORTAL_BACKUP_DIR: ws.backupDir,
      PORTAL_STORAGE_ROOT: ws.storageRoot
    }
  }).toString();

  return { ...JSON.parse(out), credentials: { username, password, businessUsername } };
}

async function reqJson(baseUrl, urlPath, opts = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, { ...opts, redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, headers: res.headers, text, json };
}

async function startIsolatedServer(ws, extraEnv = {}) {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const masterKeyHex = crypto.randomBytes(32).toString('hex');
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      PORTAL_DB_PATH: ws.dbPath,
      PORTAL_BACKUP_DIR: ws.backupDir,
      PORTAL_STORAGE_ROOT: ws.storageRoot,
      APP_ENCRYPTION_KEY: masterKeyHex,
      LIVE_PAYMENTS_ENABLED: 'false',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let ready = false;
  let errLog = '';
  child.stderr.on('data', d => { errLog += d.toString(); });
  for (let i = 0; i < 45; i++) {
    await new Promise(r => setTimeout(r, 200));
    try {
      const h = await reqJson(baseUrl, '/health');
      if (h.status === 200) { ready = true; break; }
    } catch (_) {}
  }
  if (!ready) {
    try { child.kill(); } catch (_) {}
    throw new Error(`Isolated test server failed to start on ${baseUrl}: ${errLog}`);
  }

  return {
    port,
    baseUrl,
    stop: async () => {
      try { child.kill(); } catch (_) {}
      await new Promise(r => setTimeout(r, 250));
    }
  };
}

function cleanupWorkspace(ws) {
  if (!ws || !ws.dir) return;
  try {
    fs.rmSync(ws.dir, { recursive: true, force: true });
  } catch (_) {}
}

function createReporter(suiteName) {
  const results = [];
  function check(name, cond, detail = '') {
    const passed = Boolean(cond);
    results.push({ name, passed, detail });
    console.log(`  [${passed ? 'PASS' : 'FAIL'}] ${name}${detail ? ' :: ' + detail : ''}`);
    if (!passed) {
      throw new Error(`Assertion failed [${suiteName}]: ${name}${detail ? ' (' + detail + ')' : ''}`);
    }
  }
  function summary() {
    const passed = results.filter(r => r.passed).length;
    const failed = results.filter(r => !r.passed).length;
    console.log(`SUITE_RESULT ${suiteName}: total=${results.length}, passed=${passed}, failed=${failed}`);
    return { total: results.length, passed, failed };
  }
  return { check, summary, results };
}

module.exports = {
  ROOT,
  DatabaseSync,
  createIsolatedWorkspace,
  initCleanMultiTenantDb,
  provisionSyntheticOwner,
  startIsolatedServer,
  cleanupWorkspace,
  reqJson,
  createReporter
};
