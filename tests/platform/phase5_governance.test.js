// tests/platform/phase5_governance.test.js
// Tier-1 Platform Governance, Non-Financial Separation, Consent Support Grants, Quotas & Portability
const assert = require('node:assert');
const h = require('../helpers/isolatedHarness');

async function run() {
  const rep = h.createReporter('Phase 5 Platform Governance');
  const ws = h.createIsolatedWorkspace('p5-');
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    const owner = h.provisionSyntheticOwner(ws, {
      username: 'saas_ops_admin',
      password: 'PlatformOps#2026!',
      fullName: 'SaaS Operations Director',
      email: 'ops@portalledger.test',
      businessName: ''
    });
    rep.check('CLI provisioned platform_admin without hardcoded defaults', owner.admin?.platform_role === 'platform_admin');

    srv = await h.startIsolatedServer(ws);

    // 1. Fail-closed unauthenticated platform/tenant-governance endpoints
    for (const ep of ['/api/platform/overview', '/api/platform/tenants', '/api/platform/health', '/api/platform/audit-logs', '/api/tenant/support-grants', '/api/tenant/quotas', '/api/tenant/export-workspace']) {
      const r = await h.reqJson(srv.baseUrl, ep);
      rep.check(`Unauth GET ${ep} -> 401`, r.status === 401, `status=${r.status}`);
    }
    for (const ep of ['/api/platform/backup', '/api/platform/admins', '/api/tenant/support-grants', '/api/tenant/deletion-request']) {
      const r = await h.reqJson(srv.baseUrl, ep, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      rep.check(`Unauth POST ${ep} -> 401`, r.status === 401, `status=${r.status}`);
    }

    // 2. Onboard Tenant A & Tenant B
    const regA = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Tezpur Electronics Pvt Ltd', full_name: 'Ananya Sen', username: 'ananya_tezpur', password: 'StrongPassword#2026!',
        email: 'ananya@tezpur.test', phone: '9864077001', state_name: 'Assam', gst_regime: 'regular_gst', gstin: '18AABCT1111A1Z5',
        industry_type: 'retail_shop', accounting_mode: 'built_in', accounting_software: 'universal'
      })
    });
    const regB = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Jorhat Tea Exporters', full_name: 'Pranab Hazarika', username: 'pranab_jorhat', password: 'StrongPassword#2026!',
        email: 'pranab@jorhat.test', phone: '9864077002', state_name: 'Assam', gst_regime: 'regular_gst', gstin: '18AABCJ2222B1Z2',
        industry_type: 'traders_distributors', accounting_mode: 'external_sync', accounting_software: 'tally'
      })
    });
    const tenantAId = regA.json.user.tenant_id;
    const tenantBId = regB.json.user.tenant_id;
    const headersA = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${regA.json.token}` };
    const headersB = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${regB.json.token}` };

    const secretSaleA = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: headersA,
      body: JSON.stringify({
        customer_name: 'TopSecret VIP Client A', payment_mode: 'Cash', invoice_date: '2026-12-06',
        items: [{ service_name: 'Industrial Inverter', quantity: 1, gross_rate: 11800, gst_rate: 18, item_type: 'good' }]
      })
    });
    await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST', headers: headersB, body: JSON.stringify({ name: 'Jorhat Confidential Buyer', phone: '9999900011', state: 'Assam' })
    });
    rep.check('Tenant A sale & Tenant B customer seeded', secretSaleA.status === 201);

    // 3. Business Admin blocked from /api/platform/*
    for (const pRoute of ['/api/platform/overview', '/api/platform/tenants', '/api/platform/health', '/api/platform/audit-logs']) {
      const r = await h.reqJson(srv.baseUrl, pRoute, { headers: headersA });
      rep.check(`Business Admin blocked from ${pRoute} (403)`, r.status === 403 && r.json?.code === 'PLATFORM_ADMIN_REQUIRED');
    }

    // 4. Platform Admin Consent Firewall
    const platIn = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: owner.credentials.username, password: owner.credentials.password })
    });
    const platHdr = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${platIn.json.token}` };
    rep.check('Platform Admin login has isPlatformAdmin=true & tenantContext=null', platIn.json?.isPlatformAdmin === true && platIn.json?.tenantContext === null);

    const platTenants = await h.reqJson(srv.baseUrl, '/api/platform/tenants', { headers: platHdr });
    const platDetailA = await h.reqJson(srv.baseUrl, `/api/platform/tenants/${tenantAId}`, { headers: platHdr });
    const platOverview = await h.reqJson(srv.baseUrl, '/api/platform/overview', { headers: platHdr });
    const leakText = `${platTenants.text} ${platDetailA.text} ${platOverview.text}`;
    rep.check(
      'Platform overview excludes financial totals & customer PII',
      platTenants.status === 200 && platDetailA.status === 200 && platOverview.status === 200
        && !leakText.includes('11800') && !leakText.includes('TopSecret VIP Client A') && !leakText.includes('Jorhat Confidential Buyer')
    );

    for (const tRoute of ['/api/sales', '/api/customers', '/api/accounting/trial-balance', '/api/accounting/journals', '/api/settings', '/api/tenant/context', '/api/audit-logs']) {
      const r = await h.reqJson(srv.baseUrl, tRoute, { headers: platHdr });
      rep.check(`Platform Admin unconsented GET ${tRoute} -> 403`, r.status === 403 && r.json?.code === 'SUPPORT_GRANT_REQUIRED');
    }

    const auditBlocked = await h.reqJson(srv.baseUrl, '/api/platform/audit-logs', { headers: platHdr });
    rep.check('Unconsented access logged in platform_audit_logs', auditBlocked.json?.logs?.some(l => l.action === 'UNCONSENTED_TENANT_ACCESS_BLOCKED'));

    // 5. Support Grant issue, read-only enforcement, dual audit logs & revocation
    const issueGrant = await h.reqJson(srv.baseUrl, '/api/tenant/support-grants', {
      method: 'POST', headers: headersA,
      body: JSON.stringify({ scope: 'read_only', duration_minutes: 30, reason: 'GST audit #441' })
    });
    const grantToken = issueGrant.json?.grant?.grant_token;
    const grantId = issueGrant.json?.grant?.id;
    const grantListA = await h.reqJson(srv.baseUrl, '/api/tenant/support-grants', { headers: headersA });
    rep.check('Support grant issued & raw token masked in list', issueGrant.status === 201 && Boolean(grantToken?.startsWith('sg_')) && !grantListA.text.includes(grantToken));

    const platGrantedHdr = { ...platHdr, 'X-Support-Grant-Token': grantToken };
    const grantedSalesA = await h.reqJson(srv.baseUrl, '/api/sales', { headers: platGrantedHdr });
    const grantedCustomersA = await h.reqJson(srv.baseUrl, '/api/customers', { headers: platGrantedHdr });
    const grantedTbA = await h.reqJson(srv.baseUrl, '/api/accounting/trial-balance', { headers: platGrantedHdr });
    const grantedMutate = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: platGrantedHdr,
      body: JSON.stringify({ customer_name: 'Injected', items: [{ service_name: 'X', quantity: 1, gross_rate: 100 }] })
    });
    const tenantAuditA = await h.reqJson(srv.baseUrl, '/api/audit-logs', { headers: headersA });
    const platAuditAfterGrant = await h.reqJson(srv.baseUrl, '/api/platform/audit-logs', { headers: platHdr });
    const revokeRes = await h.reqJson(srv.baseUrl, `/api/tenant/support-grants/${grantId}/revoke`, { method: 'POST', headers: headersA, body: '{}' });
    const afterRevoke = await h.reqJson(srv.baseUrl, '/api/sales', { headers: platGrantedHdr });

    rep.check(
      'Support grant enforces Tenant A scope, read_only writes (403), dual audit & instant revocation',
      grantedSalesA.status === 200 && grantedSalesA.text.includes('TopSecret VIP Client A')
        && !grantedCustomersA.text.includes('Jorhat Confidential Buyer')
        && grantedTbA.json?.is_balanced === true
        && grantedMutate.status === 403 && grantedMutate.json?.code === 'SUPPORT_GRANT_READ_ONLY'
        && tenantAuditA.json?.some(l => l.action === 'PLATFORM_SUPPORT_ACCESS')
        && platAuditAfterGrant.json?.logs?.some(l => l.action === 'PLATFORM_SUPPORT_ACCESS')
        && revokeRes.status === 200 && afterRevoke.status === 403 && afterRevoke.json?.code === 'REVOKED_SUPPORT_GRANT'
    );

    // 6. Quotas (seat_limit & branch_limit)
    await h.reqJson(srv.baseUrl, `/api/platform/tenants/${tenantAId}/subscription`, {
      method: 'PUT', headers: platHdr, body: JSON.stringify({ plan_code: 'starter', seat_limit: 2, branch_limit: 1 })
    });
    const user2 = await h.reqJson(srv.baseUrl, '/api/auth/users', {
      method: 'POST', headers: headersA, body: JSON.stringify({ username: 'tezpur_staff1', password: 'StaffPassword#2026!', full_name: 'Staff One', role: 'staff' })
    });
    const user3Blocked = await h.reqJson(srv.baseUrl, '/api/auth/users', {
      method: 'POST', headers: headersA, body: JSON.stringify({ username: 'tezpur_staff2', password: 'StaffPassword#2026!', full_name: 'Staff Two', role: 'staff' })
    });
    const branch2Blocked = await h.reqJson(srv.baseUrl, '/api/tenant/branches', {
      method: 'POST', headers: headersA, body: JSON.stringify({ branch_name: 'Tezpur Annex' })
    });
    await h.reqJson(srv.baseUrl, `/api/platform/tenants/${tenantAId}/subscription`, {
      method: 'PUT', headers: platHdr, body: JSON.stringify({ plan_code: 'growth' })
    });
    const user3Allowed = await h.reqJson(srv.baseUrl, '/api/auth/users', {
      method: 'POST', headers: headersA, body: JSON.stringify({ username: 'tezpur_staff2', password: 'StaffPassword#2026!', full_name: 'Staff Two', role: 'staff' })
    });
    rep.check(
      'Seat limit & branch limit enforced & upgrade unlocks capacity',
      user2.status === 201 && user3Blocked.status === 403 && user3Blocked.json?.code === 'SEAT_LIMIT_REACHED'
        && branch2Blocked.status === 403 && user3Allowed.status === 201
    );

    // 7. Portability export, suspension, reactivation & deletion request
    const exportB = await h.reqJson(srv.baseUrl, '/api/tenant/export-workspace', { headers: headersB });
    const suspendB = await h.reqJson(srv.baseUrl, `/api/platform/tenants/${tenantBId}/status`, {
      method: 'POST', headers: platHdr, body: JSON.stringify({ status: 'suspended', reason: 'Overdue' })
    });
    const tokenBAfterSusp = await h.reqJson(srv.baseUrl, '/api/customers', { headers: headersB });
    await h.reqJson(srv.baseUrl, `/api/platform/tenants/${tenantBId}/status`, {
      method: 'POST', headers: platHdr, body: JSON.stringify({ status: 'active', reason: 'Cleared' })
    });
    const loginBRestored = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'pranab_jorhat', password: 'StrongPassword#2026!' })
    });
    const delReqB = await h.reqJson(srv.baseUrl, '/api/tenant/deletion-request', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${loginBRestored.json.token}` },
      body: JSON.stringify({ reason: 'Closing workspace gracefully', retention_days: 30 })
    });
    const afterDelMe = await h.reqJson(srv.baseUrl, '/api/customers', { headers: { 'Authorization': `Bearer ${loginBRestored.json.token}` } });
    rep.check(
      'Export isolated, suspension revokes sessions, reactivation restores & deletion sets 30d retention',
      exportB.status === 200 && exportB.text.includes('Jorhat Confidential Buyer') && !exportB.text.includes('TopSecret VIP Client A')
        && suspendB.status === 200 && tokenBAfterSusp.status === 401
        && loginBRestored.status === 200
        && delReqB.status === 200 && delReqB.json?.status === 'pending_deletion' && afterDelMe.status === 401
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
