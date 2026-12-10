// tests/recovery/predeploy_and_backup_restore.test.js
// Docker Build Context Audit, Isolated Backup & Restore Simulation, Cookie Secure Check
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const h = require('../helpers/isolatedHarness');

function walkFiles(dir, base = dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = path.relative(base, full).replace(/\\/g, '/');
    if (ent.isDirectory()) out.push(...walkFiles(full, base));
    else out.push(rel);
  }
  return out;
}

async function run() {
  const rep = h.createReporter('Recovery & Pre-Deploy Context');
  const ws = h.createIsolatedWorkspace('dr-');

  try {
    // 1. Dockerfile & .dockerignore leak scan
    const dockerfile = fs.readFileSync(path.join(h.ROOT, 'Dockerfile'), 'utf8');
    const dockerignore = fs.readFileSync(path.join(h.ROOT, '.dockerignore'), 'utf8')
      .split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));

    const isIgnored = (rel) => {
      let ignored = false;
      for (const pat of dockerignore) {
        if (pat.startsWith('!')) { if (rel === pat.slice(1)) ignored = false; continue; }
        if (pat === rel) { ignored = true; continue; }
        if (pat === 'scripts/*' && rel.startsWith('scripts/')) { ignored = true; continue; }
        if (pat.endsWith('/') && (rel === pat.slice(0, -1) || rel.startsWith(pat))) { ignored = true; continue; }
        if (pat === '**/*.bak' && rel.endsWith('.bak')) { ignored = true; continue; }
        if (pat === '**/*_bak' && rel.endsWith('_bak')) { ignored = true; continue; }
        if (pat === '**/*.db' && rel.endsWith('.db')) { ignored = true; continue; }
        if (pat === '**/*.db-wal' && rel.endsWith('.db-wal')) { ignored = true; continue; }
        if (pat === '**/*.db-shm' && rel.endsWith('.db-shm')) { ignored = true; continue; }
        if (pat === '**/*.db.bak' && rel.endsWith('.db.bak')) { ignored = true; continue; }
        if (pat === 'verify_*.js' && path.basename(rel).startsWith('verify_') && rel.endsWith('.js')) { ignored = true; continue; }
        if (pat === 'migrations/rollback_*.js' && rel.startsWith('migrations/rollback_') && rel.endsWith('.js')) { ignored = true; continue; }
      }
      return ignored;
    };

    const rootJs = fs.readdirSync(h.ROOT).filter(f => f.endsWith('.js') && !isIgnored(f));
    const publicFiles = walkFiles(path.join(h.ROOT, 'public')).map(f => `public/${f}`).filter(f => !isIgnored(f));
    const migrationFiles = walkFiles(path.join(h.ROOT, 'migrations')).map(f => `migrations/${f}`).filter(f => !isIgnored(f));
    const scriptFiles = walkFiles(path.join(h.ROOT, 'scripts')).map(f => `scripts/${f}`).filter(f => !isIgnored(f));
    const testFiles = fs.existsSync(path.join(h.ROOT, 'tests'))
      ? walkFiles(path.join(h.ROOT, 'tests')).map(f => `tests/${f}`).filter(f => !isIgnored(f))
      : [];
    const bundleFiles = [...rootJs, ...publicFiles, ...migrationFiles, ...scriptFiles, ...testFiles];

    const badFiles = bundleFiles.filter(f =>
      f.endsWith('.db') || f.endsWith('.bak') || f.endsWith('_bak')
      || f.includes('.env') || f.includes('.master_key') || f.includes('onboard_niti_entity')
      || f.startsWith('backups/') || f.startsWith('storage/') || f.startsWith('tests/') || f.startsWith('verify_')
      || f === 'test.js' || f === 'update_db.js' || (f.startsWith('scripts/') && f !== 'scripts/create_platform_admin.js')
    );
    const volumeEnvOk = dockerfile.includes('PORTAL_DB_PATH=/data/portal_accounting.db')
      && dockerfile.includes('PORTAL_BACKUP_DIR=/data/backups')
      && dockerfile.includes('PORTAL_STORAGE_ROOT=/data/storage/tenants')
      && dockerfile.includes('LIVE_PAYMENTS_ENABLED=false');
    rep.check(
      'Docker image excludes DBs, backups, keys, tests & configures /data volumes safely',
      badFiles.length === 0 && volumeEnvOk,
      `bundleFiles=${bundleFiles.length}, leaks=${badFiles.length}`
    );

    // 2. Isolated Backup & Corrupted-Target Restore Drill (inside child process so backup_db.js reads PORTAL_DB_PATH cleanly)
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: false });
    h.provisionSyntheticOwner(ws, { businessName: 'DR Synth Enterprise', businessUsername: 'dr_synth_biz' });

    const drillOut = execFileSync(process.execPath, ['-e', `
      const fs = require('node:fs');
      const path = require('node:path');
      const { DatabaseSync } = require('node:sqlite');
      const { performBackup, verifyBackupIntegrity, verifyRestoreDrill } = require(path.join(process.cwd(), 'backup_db.js'));
      const bkp = performBackup();
      if (!bkp.success || bkp.integrity !== 'OK' || bkp.fkViolations !== 0) throw new Error('Backup failed verification');
      const restoredTarget = path.join(path.dirname(process.env.PORTAL_DB_PATH), 'sim_restored.db');
      fs.writeFileSync(restoredTarget, 'CORRUPTED_BYTES_SIMULATION');
      fs.copyFileSync(bkp.backupPath, restoredTarget);
      const chk = verifyBackupIntegrity(restoredTarget);
      const rdb = new DatabaseSync(restoredTarget, { readOnly: true });
      const tenants = rdb.prepare('SELECT COUNT(*) as c FROM tenants').get().c;
      rdb.close();
      const drill = verifyRestoreDrill(bkp.backupFile);
      const leftovers = fs.readdirSync(process.env.PORTAL_BACKUP_DIR).filter(f => f.startsWith('_restore_probe_'));
      console.log(JSON.stringify({ chk, tenants, drill, leftovers }));
    `], {
      cwd: h.ROOT,
      env: { ...process.env, PORTAL_DB_PATH: ws.dbPath, PORTAL_BACKUP_DIR: ws.backupDir, PORTAL_STORAGE_ROOT: ws.storageRoot }
    }).toString();

    const parsedDrill = JSON.parse(drillOut);
    rep.check(
      'Isolated backup, corrupt-target restore & verifyRestoreDrill pass with zero leftover probes',
      parsedDrill.chk.valid === true
        && parsedDrill.chk.fkViolations === 0
        && parsedDrill.tenants >= 2
        && parsedDrill.drill.success === true
        && parsedDrill.leftovers.length === 0,
      `tenants=${parsedDrill.tenants}, integrity=${parsedDrill.drill?.integrity}`
    );

    // 3. HTTPS Proxy Set-Cookie Security Flags Check
    const { setSessionCookie } = require(path.join(h.ROOT, 'auth.js'));
    const mockHeaders = {};
    const mockRes = { getHeader: k => mockHeaders[k], setHeader: (k, v) => { mockHeaders[k] = v; } };
    setSessionCookie(mockRes, 'synth_cookie_val', 3600, { headers: { 'x-forwarded-proto': 'https' } });
    const cookieHeader = String(mockHeaders['Set-Cookie'] || '');
    rep.check(
      'HTTPS proxy session cookie sets HttpOnly, SameSite=Lax & Secure',
      cookieHeader.includes('HttpOnly') && cookieHeader.includes('SameSite=Lax') && cookieHeader.includes('Secure')
    );

    assert.strictEqual(rep.summary().failed, 0);
    return rep.summary();
  } finally {
    h.cleanupWorkspace(ws);
  }
}

if (require.main === module) {
  run().catch(err => { console.error(err); process.exit(1); });
}

module.exports = { run };
