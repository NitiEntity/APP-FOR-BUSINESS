// tests/integration/live_db_safety_check.test.js
// Strictly Read-Only Live DB Protection & Gitignore Guard Verification (never mutates portal_accounting.db)
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../helpers/isolatedHarness');

async function run() {
  const rep = h.createReporter('Live DB Read-Only Guard & Git Hygiene');

  const gitignore = fs.readFileSync(path.join(h.ROOT, '.gitignore'), 'utf8');
  rep.check(
    '.gitignore excludes live SQLite DB, backups, .env, .master_key & .owner_bootstrap_token',
    gitignore.includes('*.db') && gitignore.includes('backups/') && gitignore.includes('.env') && gitignore.includes('.master_key') && gitignore.includes('.owner_bootstrap_token')
  );

  const liveDbPath = path.join(h.ROOT, 'portal_accounting.db');
  if (!fs.existsSync(liveDbPath)) {
    rep.check('No live portal_accounting.db in clean CI workspace (skipped local owner check)', true, 'clean-checkout');
    return rep.summary();
  }

  const ro = new h.DatabaseSync(liveDbPath, { readOnly: true });
  try {
    const ic = ro.prepare('PRAGMA integrity_check;').get()?.integrity_check;
    const fk = ro.prepare('PRAGMA foreign_key_check;').all();
    const admins = ro.prepare("SELECT username, platform_role, is_active FROM users WHERE platform_role = 'platform_admin'").all();
    const biz = ro.prepare(`
      SELECT u.username, u.role, u.is_active, t.business_name, t.state_name, t.tax_regime,
             s.plan_code, s.billing_cycle, s.status, s.is_lifetime_free, s.entitlement_source, s.payment_mode
      FROM users u
      JOIN tenants t ON t.id = u.tenant_id
      JOIN tenant_subscriptions s ON s.tenant_id = t.id
      WHERE u.username = 'NitiEntity_biz'
    `).get();
    const pol = ro.prepare('SELECT public_registration_enabled FROM saas_platform_settings WHERE id = 1').get();
    const tokExists = fs.existsSync(path.join(h.ROOT, '.owner_bootstrap_token'));

    rep.check('Live DB PRAGMA integrity_check === ok & zero FK violations', ic === 'ok' && fk.length === 0, `ic=${ic}, fk=${fk.length}`);
    rep.check('Single active Platform Admin exists cleanly', admins.length === 1 && admins[0].is_active === 1, `count=${admins.length}`);
    rep.check(
      'NITI ENTITY business workspace preserves Lifetime Free & registration disabled policy',
      Boolean(biz) && biz.status === 'lifetime_free' && biz.is_lifetime_free === 1
        && biz.entitlement_source === 'owner_grant' && biz.payment_mode === 'owner_exempt'
        && Number(pol?.public_registration_enabled) === 0 && !tokExists,
      `status=${biz?.status}, regEnabled=${pol?.public_registration_enabled}, tokFile=${tokExists}`
    );

    assert.strictEqual(rep.summary().failed, 0);
    return rep.summary();
  } finally {
    ro.close();
  }
}

if (require.main === module) {
  run().catch(err => { console.error(err); process.exit(1); });
}

module.exports = { run };
