// tests/authentication/phase1a_registration_security.test.js
// Phase 1A Registration Security, Sign-In Default, Fail-Closed Auth & Owner Isolation Tests
const assert = require('node:assert');
const h = require('../helpers/isolatedHarness');

async function run() {
  const rep = h.createReporter('Phase 1A Registration Security');
  const ws = h.createIsolatedWorkspace('p1a-');
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: false });
    const owner = h.provisionSyntheticOwner(ws, {
      username: 'synth_plat_p1a',
      password: 'SynthPlatPassword#2026!',
      businessName: 'Synthetic Flagship Workspace',
      businessUsername: 'synth_biz_p1a'
    });
    const ownerTenantId = owner.ownerWorkspace.tenantId;

    srv = await h.startIsolatedServer(ws);

    // 1. Initialized application opens on Sign In (needsBootstrap=false, needsOwnerBootstrap=false, registrationOpen=false)
    const unauthMe = await h.reqJson(srv.baseUrl, '/api/auth/me');
    const unauthCust = await h.reqJson(srv.baseUrl, '/api/customers');
    rep.check(
      'Initialized installation opens on Sign In & blocks protected routes',
      unauthMe.status === 200
        && unauthMe.json?.authenticated === false
        && unauthMe.json?.needsBootstrap === false
        && unauthMe.json?.needsOwnerBootstrap === false
        && unauthMe.json?.registrationOpen === false
        && unauthCust.status === 401,
      `auth=${unauthMe.json?.authenticated}, boot=${unauthMe.json?.needsBootstrap}, regOpen=${unauthMe.json?.registrationOpen}, protected=${unauthCust.status}`
    );

    // 2. POST /api/tenants/register returns 403 PUBLIC_REGISTRATION_DISABLED by default
    const pubReg = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Rogue Co',
        full_name: 'Rogue',
        username: 'rogue_user',
        password: 'StrongPassword#2026!'
      })
    });
    rep.check(
      'POST /api/tenants/register returns 403 PUBLIC_REGISTRATION_DISABLED when disabled',
      pubReg.status === 403 && pubReg.json?.code === 'PUBLIC_REGISTRATION_DISABLED',
      `status=${pubReg.status}, code=${pubReg.json?.code}`
    );

    // 3. POST /api/auth/bootstrap-register returns 403 PUBLIC_REGISTRATION_DISABLED when disabled
    const bootReg = await h.reqJson(srv.baseUrl, '/api/auth/bootstrap-register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Rogue Boot Co',
        full_name: 'Rogue2',
        username: 'rogue_boot',
        password: 'StrongPassword#2026!'
      })
    });
    rep.check(
      'POST /api/auth/bootstrap-register returns 403 PUBLIC_REGISTRATION_DISABLED when disabled',
      bootReg.status === 403 && bootReg.json?.code === 'PUBLIC_REGISTRATION_DISABLED',
      `status=${bootReg.status}, code=${bootReg.json?.code}`
    );

    // 4. Existing owner bootstrap cannot run again
    const ownerBootAgain = await h.reqJson(srv.baseUrl, '/api/auth/bootstrap-owner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'attacker_owner',
        password: 'StrongPassword#2026!',
        setup_token: 'deadbeef'
      })
    });
    rep.check(
      'Existing owner bootstrap cannot run again (403 OWNER_ALREADY_INITIALIZED)',
      ownerBootAgain.status === 403 && ownerBootAgain.json?.code === 'OWNER_ALREADY_INITIALIZED',
      `status=${ownerBootAgain.status}, code=${ownerBootAgain.json?.code}`
    );

    // 5. Synthetic Platform Admin logs in
    const platLogin = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: owner.credentials.username, password: owner.credentials.password })
    });
    const platHdr = { 'Authorization': `Bearer ${platLogin.json?.token || ''}`, 'Content-Type': 'application/json' };
    rep.check(
      'Platform Admin logs in cleanly with platform_admin role',
      platLogin.status === 200 && platLogin.json?.isPlatformAdmin === true && platLogin.json?.user?.platform_role === 'platform_admin',
      `status=${platLogin.status}, role=${platLogin.json?.user?.platform_role}`
    );

    // 6. Synthetic Business Admin logs in to isolated workspace with Lifetime Free
    const bizLogin = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: owner.credentials.businessUsername, password: owner.credentials.password })
    });
    const bizHdr = { 'Authorization': `Bearer ${bizLogin.json?.token || ''}`, 'Content-Type': 'application/json' };
    rep.check(
      'Owner Business Admin logs in cleanly with Lifetime Free status',
      bizLogin.status === 200
        && bizLogin.json?.user?.tenant_id === ownerTenantId
        && bizLogin.json?.user?.platform_role === 'none'
        && bizLogin.json?.tenantContext?.subscription?.status === 'lifetime_free',
      `status=${bizLogin.status}, tid=${bizLogin.json?.user?.tenant_id}, sub=${bizLogin.json?.tenantContext?.subscription?.status}`
    );

    // 7. Ordinary business admins blocked from viewing/changing registration setting & setting never exposed
    const bizGetReg = await h.reqJson(srv.baseUrl, '/api/platform/registration-settings', { headers: bizHdr });
    const bizPutReg = await h.reqJson(srv.baseUrl, '/api/platform/registration-settings', {
      method: 'PUT', headers: bizHdr, body: JSON.stringify({ public_registration_enabled: true })
    });
    const bizPutBil = await h.reqJson(srv.baseUrl, '/api/platform/billing-settings', {
      method: 'PUT', headers: bizHdr, body: JSON.stringify({ public_registration_enabled: true })
    });
    const bizPlans = await h.reqJson(srv.baseUrl, '/api/plans', { headers: bizHdr });
    const bizMe = await h.reqJson(srv.baseUrl, '/api/auth/me', { headers: bizHdr });
    const regExposedToBiz = bizPlans.text.includes('public_registration_enabled')
      || bizMe.text.includes('public_registration_enabled')
      || bizMe.text.includes('registrationOpen');
    rep.check(
      'Business admin blocked from registration settings & setting not exposed in tenant payloads',
      bizGetReg.status === 403 && bizPutReg.status === 403 && bizPutBil.status === 403 && !regExposedToBiz,
      `get=${bizGetReg.status}, put=${bizPutReg.status}, bil=${bizPutBil.status}, exposed=${regExposedToBiz}`
    );

    // 8. Platform Admin toggles registration on & off, leaving it disabled
    const platEnable = await h.reqJson(srv.baseUrl, '/api/platform/registration-settings', {
      method: 'PUT', headers: platHdr, body: JSON.stringify({ public_registration_enabled: true })
    });
    const meWhenOn = await h.reqJson(srv.baseUrl, '/api/auth/me');
    const platDisable = await h.reqJson(srv.baseUrl, '/api/platform/registration-settings', {
      method: 'PUT', headers: platHdr, body: JSON.stringify({ public_registration_enabled: false })
    });
    const regAfterDisable = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ business_name: 'Late Co', full_name: 'Late', username: 'late_user', password: 'StrongPassword#2026!' })
    });
    rep.check(
      'Platform Admin toggles public_registration_enabled on/off cleanly (leaves disabled)',
      platEnable.status === 200
        && platEnable.json?.public_registration_enabled === true
        && meWhenOn.json?.registrationOpen === true
        && platDisable.status === 200
        && platDisable.json?.public_registration_enabled === false
        && regAfterDisable.status === 403,
      `on=${platEnable.json?.public_registration_enabled}, off=${platDisable.json?.public_registration_enabled}, after=${regAfterDisable.status}`
    );

    // 9. Controlled Platform Admin onboarding works while public signup disabled
    const bizAttemptCreate = await h.reqJson(srv.baseUrl, '/api/platform/tenants', {
      method: 'POST', headers: bizHdr,
      body: JSON.stringify({ business_name: 'Unauth Biz', full_name: 'U', username: 'unauth_biz', password: 'StrongPassword#2026!' })
    });
    const platOnboard = await h.reqJson(srv.baseUrl, '/api/platform/tenants', {
      method: 'POST', headers: platHdr,
      body: JSON.stringify({
        business_name: 'Pilot Controlled Biz',
        full_name: 'Pilot Admin',
        username: 'pilot_admin',
        password: 'PilotStrongPassword#2026!',
        state_name: 'Assam',
        gst_regime: 'regular_gst',
        industry_type: 'retail_shop',
        accounting_mode: 'built_in'
      })
    });
    rep.check(
      'Controlled Platform Admin onboarding works (201) while business admins blocked (403)',
      bizAttemptCreate.status === 403
        && platOnboard.status === 201
        && platOnboard.json?.tenant?.business_name === 'Pilot Controlled Biz'
        && platOnboard.json?.tenantContext?.subscription?.status === 'trial'
        && Number(platOnboard.json?.tenantContext?.subscription?.is_lifetime_free || 0) === 0,
      `bizAttempt=${bizAttemptCreate.status}, platOnboard=${platOnboard.status}, sub=${platOnboard.json?.tenantContext?.subscription?.status}`
    );

    // 10. Tenant isolation & Owner Lifetime Free intact
    const pilotLogin = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'pilot_admin', password: 'PilotStrongPassword#2026!' })
    });
    const pilotHdr = { 'Authorization': `Bearer ${pilotLogin.json?.token || ''}`, 'Content-Type': 'application/json' };
    const ownSale = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: bizHdr,
      body: JSON.stringify({
        customer_name: 'Walk in Customer',
        payment_mode: 'Cash',
        items: [{ service_name: 'Owner Private Item', quantity: 1, gross_rate: 500, gst_rate: 18 }]
      })
    });
    const ownCust = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST', headers: bizHdr, body: JSON.stringify({ name: 'Owner Confidential Client', phone: '9864000001' })
    });
    const pilotSales = await h.reqJson(srv.baseUrl, '/api/sales', { headers: pilotHdr });
    const pilotCusts = await h.reqJson(srv.baseUrl, '/api/customers', { headers: pilotHdr });
    const pilotReadId = await h.reqJson(srv.baseUrl, `/api/sales/${ownSale.json?.saleId}`, { headers: pilotHdr });
    const ownBillSummary = await h.reqJson(srv.baseUrl, '/api/tenant/billing/summary', { headers: bizHdr });
    rep.check(
      'Owner workspace isolation & Lifetime Free entitlement remain intact',
      ownSale.status === 201
        && ownCust.status === 201
        && !pilotSales.text.includes('Owner Private Item')
        && !pilotCusts.text.includes('Owner Confidential')
        && pilotReadId.status === 404
        && ownBillSummary.json?.subscription?.effective_status === 'lifetime_free',
      `sale=${ownSale.status}, readId=${pilotReadId.status}, sub=${ownBillSummary.json?.subscription?.effective_status}`
    );

    // 11. Logout revokes token, invalid login rejected, missing config row fails closed
    await h.reqJson(srv.baseUrl, '/api/auth/logout', { method: 'POST', headers: pilotHdr });
    const afterLogout = await h.reqJson(srv.baseUrl, '/api/customers', { headers: pilotHdr });
    const badLogin = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: owner.credentials.username, password: 'WrongPassword#999' })
    });
    const dbFail = new h.DatabaseSync(ws.dbPath);
    dbFail.prepare('DELETE FROM saas_platform_settings WHERE id = 1').run();
    dbFail.close();
    const failClosedReg = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ business_name: 'FailClosed Co', full_name: 'FC', username: 'fc_user', password: 'StrongPassword#2026!' })
    });
    rep.check(
      'Auth & fail-closed security regressions pass (logout, bad login 401, missing setting 403)',
      afterLogout.status === 401 && badLogin.status === 401 && failClosedReg.status === 403 && failClosedReg.json?.code === 'PUBLIC_REGISTRATION_DISABLED',
      `afterLogout=${afterLogout.status}, badLogin=${badLogin.status}, failClosed=${failClosedReg.status}`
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
