// tests/platform/phase1b_admin_and_owner_ux.test.js
// Phase 1.5 Owner Bootstrap / Lifetime-Free Entitlement + Phase 1B Console, Reset, Simple Mode & Accounting UI Tests
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const h = require('../helpers/isolatedHarness');

async function run() {
  const rep = h.createReporter('Phase 1.5 & 1B Owner/Admin/SimpleMode');

  // 0. Static Syntax & UI Controls Verification (Sections A, B, C, D)
  execFileSync(process.execPath, ['--check', path.join(h.ROOT, 'public', 'app.js')]);
  execFileSync(process.execPath, ['--check', path.join(h.ROOT, 'server.js')]);
  execFileSync(process.execPath, ['--check', path.join(h.ROOT, 'saasBilling.js')]);

  const html = fs.readFileSync(path.join(h.ROOT, 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(h.ROOT, 'public', 'app.js'), 'utf8');
  for (const id of [
    'plat-policy-form', 'platform-plans-tbody', 'plat-onboard-form', 'btn-plat-verify-restore', 'data-business-only="true"',
    'auth-forgot-panel', 'auth-reset-panel', 'btn-open-forgot-password', 'reset-token-input',
    'simple-dedicated-view', 'btn-simple-my-bills', 'btn-simple-my-customers', 'btn-simple-my-suppliers',
    'btn-simple-my-products', 'btn-simple-my-stock', 'btn-simple-my-reports', 'btn-simple-my-gst', 'btn-simple-back-home',
    'connector-sync-tier-legend', 'conn-cfg-mode-banner', 'conn-cfg-webhook-fields', 'conn-cfg-tally-wrap'
  ]) {
    assert(html.includes(id), `Missing UI element/attr: ${id}`);
  }
  assert(html.includes('Live Built-In') && html.includes('Export-Only File Packs'), 'Missing optgroup visual separation in connector dropdowns');
  assert(appJs.includes('X-CSRF-Token') && appJs.includes('data-sync-tier='), 'Missing CSRF header injection or Live/Export connector badge UI');
  assert(appJs.includes('applyTenantWorkspaceBranding') || appJs.includes('tally'), 'Missing workspace accounting indicator logic');
  rep.check('JS syntax check, CSRF header injection & Phase 1B/Connector Live-vs-Export UI controls verified', true, 'app.js/server.js/saasBilling.js clean');

  // 1. Fresh DB Pre-Owner Bootstrap API Flow (isolated HTTP + single-use token)
  const ws = h.createIsolatedWorkspace('p1b-');
  const SETUP_TOKEN = 'EphemeralSynthToken#2026';
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    srv = await h.startIsolatedServer(ws, { OWNER_BOOTSTRAP_TOKEN: SETUP_TOKEN });

    const preBootMe = await h.reqJson(srv.baseUrl, '/api/auth/me');
    rep.check(
      'Clean uninitialized DB reports authenticated=false, needsBootstrap=true, needsOwnerBootstrap=true',
      preBootMe.status === 200 && preBootMe.json?.authenticated === false && preBootMe.json?.needsBootstrap === true && preBootMe.json?.needsOwnerBootstrap === true,
      JSON.stringify(preBootMe.json)
    );

    // Reject wrong bootstrap setup token
    const badBoot = await h.reqJson(srv.baseUrl, '/api/auth/bootstrap-owner', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setup_token: 'WRONG_TOKEN', username: 'owner_root', password: 'OwnerStrongPassword#2026!', business_name: 'Owner Ventures' })
    });
    rep.check('Invalid owner bootstrap setup_token rejected (401)', badBoot.status === 401, `status=${badBoot.status}`);

    // Valid one-time owner bootstrap creates Tier-1 admin + lifetime-free workspace
    const goodBoot = await h.reqJson(srv.baseUrl, '/api/auth/bootstrap-owner', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setup_token: SETUP_TOKEN,
        username: 'synth_owner_root',
        password: 'OwnerStrongPassword#2026!',
        full_name: 'Synthetic Owner',
        email: 'synth_owner@saas.test',
        business_name: 'Synthetic Owner Hub',
        business_username: 'synth_owner_biz',
        state_name: 'Assam',
        gst_regime: 'regular_gst',
        accounting_mode: 'built_in'
      })
    });
    rep.check(
      'First-owner bootstrap creates platform_admin + lifetime_free workspace (201)',
      goodBoot.status === 201
        && goodBoot.json?.user?.platform_role === 'platform_admin'
        && goodBoot.json?.ownerWorkspace?.is_lifetime_free === true
        && goodBoot.json?.ownerWorkspace?.subscription_status === 'lifetime_free',
      `status=${goodBoot.status}, sub=${goodBoot.json?.ownerWorkspace?.subscription_status}`
    );

    const replayBoot = await h.reqJson(srv.baseUrl, '/api/auth/bootstrap-owner', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setup_token: SETUP_TOKEN, username: 'attacker', password: 'AttackerPassword#2026!' })
    });
    rep.check(
      'Second /api/auth/bootstrap-owner rejected permanently (403 OWNER_ALREADY_INITIALIZED)',
      replayBoot.status === 403 && replayBoot.json?.code === 'OWNER_ALREADY_INITIALIZED',
      `status=${replayBoot.status}, code=${replayBoot.json?.code}`
    );

    const tokLeft = fs.existsSync(path.join(ws.dir, '.owner_bootstrap_token'));
    rep.check('One-time bootstrap token file destroyed after owner creation', tokLeft === false, `exists=${tokLeft}`);

    // Owner business workspace login + lifetime-free billing immunity
    const ownBizIn = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'synth_owner_biz', password: 'OwnerStrongPassword#2026!' })
    });
    const ownBizHdr = { 'Authorization': `Bearer ${ownBizIn.json?.token}`, 'Content-Type': 'application/json' };
    const ownSummary = await h.reqJson(srv.baseUrl, '/api/tenant/billing/summary', { headers: ownBizHdr });
    const ownCheckout = await h.reqJson(srv.baseUrl, '/api/tenant/billing/checkout', {
      method: 'POST', headers: ownBizHdr, body: JSON.stringify({ plan_code: 'starter', billing_cycle: 'monthly' })
    });
    rep.check(
      'Owner lifetime_free workspace exempt from billing & checkout (400)',
      ownBizIn.status === 200
        && ownSummary.json?.subscription?.effective_status === 'lifetime_free'
        && ownSummary.json?.subscription?.is_write_blocked === false
        && ownCheckout.status === 400,
      `status=${ownSummary.json?.subscription?.effective_status}, checkout=${ownCheckout.status}`
    );

    // Ordinary registration ignores injected lifetime_free flags & expires cleanly into 402
    const custReg = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Kamrup Retail Mart', full_name: 'Ritu Das', username: 'ritu_kamrup',
        password: 'CustomerPassword#2026!', email: 'ritu@kamrup.test', state_name: 'Assam',
        gst_regime: 'regular_gst', accounting_mode: 'built_in', is_lifetime_free: 1, status: 'lifetime_free'
      })
    });
    const custHdr = { 'Authorization': `Bearer ${custReg.json?.token}`, 'Content-Type': 'application/json' };
    const idb = new h.DatabaseSync(ws.dbPath);
    idb.prepare("UPDATE tenant_subscriptions SET trial_ends_at = '2020-01-01T00:00:00.000Z' WHERE tenant_id = ?").run(custReg.json.user.tenant_id);
    idb.close();
    const blockedCustWrite = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST', headers: custHdr, body: JSON.stringify({ name: 'Blocked Buyer', phone: '9864011223' })
    });
    const ownCustWrite = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST', headers: ownBizHdr, body: JSON.stringify({ name: 'Owner VIP Client', phone: '9864099887' })
    });
    rep.check(
      'Expired paid tenant blocked (402) while lifetime_free owner writes succeed (201)',
      custReg.status === 201
        && Number(custReg.json?.tenantContext?.subscription?.is_lifetime_free || 0) === 0
        && blockedCustWrite.status === 402
        && blockedCustWrite.json?.code === 'SUBSCRIPTION_REQUIRED'
        && ownCustWrite.status === 201,
      `blocked=${blockedCustWrite.status}, owner=${ownCustWrite.status}`
    );

    // Platform Admin Console (Section A): plan pricing, trial config, controlled onboarding, restore drill, RBAC block
    const platIn = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'synth_owner_root', password: 'OwnerStrongPassword#2026!' })
    });
    const platHdr = { 'Authorization': `Bearer ${platIn.json?.token}`, 'Content-Type': 'application/json' };

    const updPlan = await h.reqJson(srv.baseUrl, '/api/platform/plans/starter', {
      method: 'PUT', headers: platHdr,
      body: JSON.stringify({ name: 'Starter Pro', monthly_price_inr: 699, annual_price_inr: 6990, seat_limit: 4, branch_limit: 2, trial_days: 7 })
    });
    const updPol = await h.reqJson(srv.baseUrl, '/api/platform/billing-settings', {
      method: 'PUT', headers: platHdr,
      body: JSON.stringify({ free_trial_enabled: true, default_trial_days: 21, renewal_reminder_days: 7, public_registration_enabled: false })
    });
    const pubBlocked = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ business_name: 'Pub Denied', full_name: 'X', username: 'pub_x', password: 'StrongPassword#2026!' })
    });
    const pilotOk = await h.reqJson(srv.baseUrl, '/api/platform/tenants', {
      method: 'POST', headers: platHdr,
      body: JSON.stringify({ business_name: 'Pilot Shop A1', full_name: 'Owner A1', username: 'pilot_a1', password: 'StrongPassword#2026!', industry_type: 'shop', state_name: 'Assam', gst_regime: 'regular_gst' })
    });
    const bkpCreate = await h.reqJson(srv.baseUrl, '/api/platform/backup', { method: 'POST', headers: platHdr, body: '{}' });
    assert.strictEqual(bkpCreate.status, 200);
    const drill = await h.reqJson(srv.baseUrl, '/api/platform/backups/verify-restore', { method: 'POST', headers: platHdr, body: '{}' });
    rep.check(
      'Section A Console: plan pricing, policy toggle, pilot onboarding & backup restore drill pass',
      updPlan.status === 200 && updPlan.json?.plan?.annual_price_inr === 6990
        && updPol.status === 200 && updPol.json?.billingConfig?.public_registration_enabled === 0
        && pubBlocked.status === 403
        && pilotOk.status === 201
        && drill.status === 200 && drill.json?.success === true && drill.json?.integrity === 'OK' && drill.json?.fkViolations === 0,
      `plan=${updPlan.status}, pol=${updPol.status}, pilot=${pilotOk.status}, drill=${drill.json?.integrity}`
    );

    const optRes = await h.reqJson(srv.baseUrl, '/api/auth/onboarding-options');
    rep.check('Onboarding exposes >= 12 supported business categories', (optRes.json?.industries || []).length >= 12, `count=${(optRes.json?.industries || []).length}`);

    // Section B: Password Reset Security (no token leak, hashed storage, expired rejection, session revocation, replay block)
    const pilotIn = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'pilot_a1', password: 'StrongPassword#2026!' })
    });
    const pilotOldToken = pilotIn.json.token;
    const pilotSlug = pilotOk.json.tenant.slug;
    const forgotNormal = await h.reqJson(srv.baseUrl, '/api/auth/forgot-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'pilot_a1', tenant_slug: pilotSlug })
    });
    assert(!forgotNormal.text.includes('prt_'), 'Reset token must not leak when ALLOW_TEST_RESET_TOKEN is unset');

    const sb = require(path.join(h.ROOT, 'saasBilling'));
    const rdb = new h.DatabaseSync(ws.dbPath);
    const expIssued = sb.createPasswordResetToken(rdb, { username: 'pilot_a1', tenant_slug: pilotSlug });
    const plainCount = rdb.prepare("SELECT COUNT(*) as c FROM password_reset_tokens WHERE token_hash LIKE 'prt_%'").get().c;
    rdb.prepare("UPDATE password_reset_tokens SET expires_at = '2020-01-01T00:00:00.000Z'").run();
    rdb.close();

    const expReset = await h.reqJson(srv.baseUrl, '/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: expIssued.rawToken, new_password: 'NewStrongPassword#2026!' })
    });
    const rdb2 = new h.DatabaseSync(ws.dbPath);
    const fresh = sb.createPasswordResetToken(rdb2, { username: 'pilot_a1', tenant_slug: pilotSlug });
    rdb2.close();
    const weakReset = await h.reqJson(srv.baseUrl, '/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: fresh.rawToken, new_password: 'password123' })
    });
    const goodReset = await h.reqJson(srv.baseUrl, '/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: fresh.rawToken, new_password: 'BrandNewStrong#2026!' })
    });
    const oldSessAfter = await h.reqJson(srv.baseUrl, '/api/customers', { headers: { 'Authorization': `Bearer ${pilotOldToken}` } });
    const replayReset = await h.reqJson(srv.baseUrl, '/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: fresh.rawToken, new_password: 'AnotherStrong#2026!' })
    });
    rep.check(
      'Section B Password Reset: hashed tokens, no HTTP leak, expiry 400, weak 400, revokes sessions (401), replay 400',
      forgotNormal.status === 200 && plainCount === 0 && expReset.status === 400 && weakReset.status === 400
        && goodReset.status === 200 && oldSessAfter.status === 401 && replayReset.status === 400,
      `exp=${expReset.status}, weak=${weakReset.status}, good=${goodReset.status}, oldSess=${oldSessAfter.status}, replay=${replayReset.status}`
    );

    // Section C: All 7 Simple Mode Data APIs (Bills, Customers, Suppliers, Products, Stock, Reports, GST)
    const addProd = await h.reqJson(srv.baseUrl, '/api/services', {
      method: 'POST', headers: ownBizHdr,
      body: JSON.stringify({ name: 'Simple Biscuit Pack', default_gross_price: 50, item_type: 'good', gst_rate: 0, stock_quantity: 10 })
    });
    const adjStock = await h.reqJson(srv.baseUrl, '/api/items/stock-adjust', {
      method: 'POST', headers: ownBizHdr,
      body: JSON.stringify({ service_id: addProd.json.id, movement_type: 'INWARD_ADJUST', quantity: 5, notes: 'Simple count' })
    });
    const addSupBill = await h.reqJson(srv.baseUrl, '/api/purchases', {
      method: 'POST', headers: ownBizHdr,
      body: JSON.stringify({ bill_no: 'SUP-SIM-01', vendor_name: 'Guwahati Wholesaler', bill_date: '2026-12-09', category: 'Purchase Goods', payment_mode: 'Due', taxable_amount: 400, gst_rate: 0 })
    });
    const [bills, khata, supKhata, dash, pnl, gst] = await Promise.all([
      h.reqJson(srv.baseUrl, '/api/sales?limit=50&type=all', { headers: ownBizHdr }),
      h.reqJson(srv.baseUrl, '/api/khata', { headers: ownBizHdr }),
      h.reqJson(srv.baseUrl, '/api/supplier-khata', { headers: ownBizHdr }),
      h.reqJson(srv.baseUrl, '/api/analytics/dashboard', { headers: ownBizHdr }),
      h.reqJson(srv.baseUrl, '/api/accounting/profit-loss', { headers: ownBizHdr }),
      h.reqJson(srv.baseUrl, '/api/reports/gst', { headers: ownBizHdr })
    ]);
    rep.check(
      'Section C Simple Mode APIs work across Bills, Customers, Suppliers, Products, Stock, Reports & GST',
      addProd.status === 201 && adjStock.json?.newStock === 15 && addSupBill.status === 201
        && bills.status === 200 && khata.status === 200
        && supKhata.status === 200 && supKhata.json?.vendors?.some(v => v.vendor_name === 'Guwahati Wholesaler')
        && dash.status === 200 && pnl.status === 200 && gst.status === 200,
      `prod=${addProd.status}, stock=${adjStock.json?.newStock}, sup=${addSupBill.status}`
    );

    assert.strictEqual(rep.summary().failed, 0);
    return rep.summary();
  } finally {
    if (srv) await srv.stop();
    h.cleanupWorkspace(ws);
  }
}

if (require.main === module) {
  run().catch(err => { console.error(err); process.exit(1); });
}

module.exports = { run };
