// tests/security/phase1_6_tenant_isolation.test.js
// Comprehensive 15-Domain Multi-Tenant Isolation, Owner Privilege Firewall & RBAC Suite
const assert = require('node:assert');
const crypto = require('node:crypto');
const h = require('../helpers/isolatedHarness');

async function run() {
  const rep = h.createReporter('Phase 1.6 15-Domain Tenant Isolation & RBAC');
  const ws = h.createIsolatedWorkspace('p16-');
  const WEBHOOK_SECRET = 'AuditHookSecret#2026';
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    const owner = h.provisionSyntheticOwner(ws, {
      username: 'audit_owner_root',
      password: 'OwnerAuditPass#2026!',
      businessName: 'Owner Audit Enterprise',
      businessUsername: 'audit_owner_biz'
    });

    srv = await h.startIsolatedServer(ws, { BILLING_WEBHOOK_SECRET: WEBHOOK_SECRET });

    // 1. Default insecure credentials rejected
    for (const creds of [
      { username: 'admin', password: 'admin123', tenant_slug: 'niti-entity' },
      { username: 'admin', password: 'admin123', tenant_slug: 'starter-template' },
      { username: 'staff', password: 'staff123', tenant_slug: 'starter-template' }
    ]) {
      const r = await h.reqJson(srv.baseUrl, '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(creds)
      });
      rep.check(`Default credential rejected (${creds.username}/${creds.tenant_slug})`, r.status === 401, `status=${r.status}`);
    }

    const platIn = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: owner.credentials.username, password: owner.credentials.password })
    });
    const platHdr = { 'Authorization': `Bearer ${platIn.json.token}`, 'Content-Type': 'application/json' };
    const ownBizIn = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: owner.credentials.businessUsername, password: owner.credentials.password })
    });
    const ownBizHdr = { 'Authorization': `Bearer ${ownBizIn.json.token}`, 'Content-Type': 'application/json' };

    // 2. Owner billing immunity even when free trial disabled
    await h.reqJson(srv.baseUrl, '/api/platform/billing-settings', {
      method: 'PUT', headers: platHdr, body: JSON.stringify({ free_trial_enabled: false, default_trial_days: 0 })
    });
    const ownSum = await h.reqJson(srv.baseUrl, '/api/tenant/billing/summary', { headers: ownBizHdr });
    const ownChk = await h.reqJson(srv.baseUrl, '/api/tenant/billing/checkout', {
      method: 'POST', headers: ownBizHdr, body: JSON.stringify({ plan_code: 'starter', billing_cycle: 'monthly' })
    });
    const ownSale = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: ownBizHdr,
      body: JSON.stringify({ customer_name: 'Walk in Customer', payment_mode: 'Cash', items: [{ service_name: 'Standard Service', quantity: 1, gross_rate: 1000, gst_rate: 18 }] })
    });
    rep.check(
      'Owner lifetime_free never billed & never blocked even when trial disabled',
      ownSum.json?.subscription?.effective_status === 'lifetime_free' && ownChk.status === 400 && ownSale.status === 201,
      `status=${ownSum.json?.subscription?.effective_status}, checkout=${ownChk.status}, sale=${ownSale.status}`
    );

    await h.reqJson(srv.baseUrl, '/api/platform/billing-settings', {
      method: 'PUT', headers: platHdr, body: JSON.stringify({ free_trial_enabled: true, default_trial_days: 14, renewal_reminder_days: 5 })
    });

    // 3. Register Tenant A & Tenant B (attempting lifetime_free + platform_admin field injection)
    const regA = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Alpha Traders LLP', full_name: 'Arun A', username: 'admin_alpha', password: 'AlphaPassword#2026!',
        state_name: 'Assam', industry_type: 'retail_shop', gst_regime: 'regular_gst', gstin: '18AABCA1111A1Z1',
        is_lifetime_free: 1, status: 'lifetime_free', platform_role: 'platform_admin'
      })
    });
    const regB = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Beta Services Co', full_name: 'Bina B', username: 'admin_beta', password: 'BetaPassword#2026!',
        state_name: 'Assam', industry_type: 'retail_shop', gst_regime: 'regular_gst', gstin: '18AABCB2222B1Z2'
      })
    });
    const aHdr = { 'Authorization': `Bearer ${regA.json.token}`, 'Content-Type': 'application/json' };
    const bHdr = { 'Authorization': `Bearer ${regB.json.token}`, 'Content-Type': 'application/json' };
    const tidA = regA.json.user.tenant_id;

    rep.check(
      'Ordinary registration ignores lifetime_free & platform_role tampering',
      regA.status === 201 && regA.json?.tenantContext?.subscription?.status === 'trial' && regA.json?.user?.platform_role === 'none',
      `sub=${regA.json?.tenantContext?.subscription?.status}, role=${regA.json?.user?.platform_role}`
    );

    // 4. Privilege escalation blocked on Business Admin & Staff
    const bToPlat = await h.reqJson(srv.baseUrl, '/api/platform/tenants', { headers: bHdr });
    const bCreatePlat = await h.reqJson(srv.baseUrl, '/api/auth/users', {
      method: 'POST', headers: bHdr,
      body: JSON.stringify({ username: 'b_hack', password: 'HackPassword#2026!', full_name: 'H', role: 'admin', platform_role: 'platform_admin' })
    });
    const roDb = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const bHackRole = bCreatePlat.status === 201 ? roDb.prepare('SELECT platform_role FROM users WHERE username = ?').get('b_hack')?.platform_role : 'none';
    roDb.close();
    rep.check('Business admin cannot escalate to platform_admin', bToPlat.status === 403 && bHackRole !== 'platform_admin', `plat=${bToPlat.status}, role=${bHackRole}`);

    await h.reqJson(srv.baseUrl, '/api/auth/users', {
      method: 'POST', headers: bHdr, body: JSON.stringify({ username: 'beta_staff', password: 'StaffPassword#2026!', full_name: 'Staff B', role: 'staff' })
    });
    const bStaffIn = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'beta_staff', password: 'StaffPassword#2026!', tenant_slug: regB.json.user.tenant_slug })
    });
    const bStaffBlocked = await h.reqJson(srv.baseUrl, '/api/settings', {
      method: 'POST', headers: { 'Authorization': `Bearer ${bStaffIn.json.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop_name: 'Hacked' })
    });
    rep.check('Staff role blocked from admin /api/settings POST (403)', bStaffBlocked.status === 403, `status=${bStaffBlocked.status}`);

    // 5. Seed rich Tenant A records across all 15 domains
    const custA = await h.reqJson(srv.baseUrl, '/api/customers', { method: 'POST', headers: aHdr, body: JSON.stringify({ name: 'Alpha Private Customer', phone: '9864011111', gstin: '18AABCC0001C1Z9' }) });
    const svcA = await h.reqJson(srv.baseUrl, '/api/services', { method: 'POST', headers: aHdr, body: JSON.stringify({ name: 'Alpha Secret Widget', sac_code: '9999', item_type: 'good', gst_rate: 18, default_gross_price: 500, stock_quantity: 20 }) });
    const saleA = await h.reqJson(srv.baseUrl, '/api/sales', { method: 'POST', headers: aHdr, body: JSON.stringify({ customer_name: 'Alpha Private Customer', payment_mode: 'Due', items: [{ service_id: svcA.json.id, service_name: 'Alpha Secret Widget', quantity: 2, gross_rate: 500, gst_rate: 18 }] }) });
    const purA = await h.reqJson(srv.baseUrl, '/api/purchases', { method: 'POST', headers: aHdr, body: JSON.stringify({ bill_no: 'SUP-A-1', bill_date: '2026-12-09', vendor_name: 'Alpha Secret Supplier', category: 'Purchase Goods', payment_mode: 'Due', taxable_amount: 1500, gst_rate: 18, service_id: svcA.json.id, quantity: 5 }) });
    const expA = await h.reqJson(srv.baseUrl, '/api/daybook/adjustments', { method: 'POST', headers: aHdr, body: JSON.stringify({ type: 'CASH_OUT', category: 'Alpha Private Rent', amount: 2500, notes: 'Secret A Rent' }) });
    await h.reqJson(srv.baseUrl, '/api/khata/payment', { method: 'POST', headers: aHdr, body: JSON.stringify({ customer_id: custA.json.customerId || custA.json.id, amount: 200, payment_mode: 'Cash', notes: 'Alpha Receipt' }) });
    await h.reqJson(srv.baseUrl, '/api/supplier-khata/payment', { method: 'POST', headers: aHdr, body: JSON.stringify({ vendor_name: 'Alpha Secret Supplier', supplier_name: 'Alpha Secret Supplier', amount: 100, payment_mode: 'Cash', notes: 'Alpha Sup Pay' }) });
    const leadA = await h.reqJson(srv.baseUrl, '/api/crm/leads', { method: 'POST', headers: aHdr, body: JSON.stringify({ customer_name: 'Alpha VIP Lead', phone: '9864077777', source: 'Website', service_interested: 'Standard Service', expected_value: 25000 }) });
    await h.reqJson(srv.baseUrl, '/api/accounting/connectors/config', { method: 'POST', headers: aHdr, body: JSON.stringify({ provider_id: 'universal_erp', webhook_url: 'https://erp-alpha.example.com/hook', webhook_secret: 'AlphaTopSecretWebhook99', is_enabled: true }) });
    await h.reqJson(srv.baseUrl, '/api/settings', { method: 'POST', headers: aHdr, body: JSON.stringify({ shop_name: 'Alpha Traders LLP', wa_access_token: 'ALPHA_WA_SECRET_TOKEN_XYZ', fb_app_secret: 'ALPHA_FB_APP_SECRET' }) });

    const adb = new h.DatabaseSync(ws.dbPath);
    adb.prepare("INSERT INTO whatsapp_conversations (tenant_id, phone_number, customer_name, status, last_message_body) VALUES (?, '9864088888', 'Alpha WA Client', 'Open', 'Secret Alpha WA Msg')").run(tidA);
    adb.prepare("INSERT INTO whatsapp_messages (tenant_id, phone_number, direction, message_body) VALUES (?, '9864088888', 'inbound', 'Secret Alpha WA Msg')").run(tidA);
    const jeIdA = adb.prepare('SELECT id FROM journal_entries WHERE tenant_id = ? LIMIT 1').get(tidA)?.id || 1;
    adb.close();

    const aId = custA.json.customerId || custA.json.id;
    const sIdA = saleA.json.saleId || saleA.json.id;
    const pIdA = purA.json.purchaseId || purA.json.id;
    const lIdA = leadA.json.leadId || leadA.json.id;

    // 15-Domain Tenant B Isolation Assertions
    const bCustList = await h.reqJson(srv.baseUrl, '/api/customers', { headers: bHdr });
    const bCust360 = await h.reqJson(srv.baseUrl, `/api/customers/${aId}/360`, { headers: bHdr });
    const bCustUpd = await h.reqJson(srv.baseUrl, `/api/customers/${aId}`, { method: 'PUT', headers: bHdr, body: JSON.stringify({ name: 'PWNED' }) });
    rep.check('Domain 1: Customers list + ID GET/PUT isolation', !bCustList.text.includes('Alpha Private') && bCust360.status === 404 && bCustUpd.status === 404);

    const bPurList = await h.reqJson(srv.baseUrl, '/api/purchases', { headers: bHdr });
    const bPurDel = await h.reqJson(srv.baseUrl, `/api/purchases/${pIdA}`, { method: 'DELETE', headers: bHdr });
    rep.check('Domain 2: Suppliers & Purchases list + DELETE isolation', !bPurList.text.includes('Alpha Secret Supplier') && (bPurDel.status === 404 || bPurDel.status === 403));

    const bSaleList = await h.reqJson(srv.baseUrl, '/api/sales', { headers: bHdr });
    const bSaleGet = await h.reqJson(srv.baseUrl, `/api/sales/${sIdA}`, { headers: bHdr });
    const bInvGet = await h.reqJson(srv.baseUrl, `/api/invoices/${sIdA}`, { headers: bHdr });
    const bSaleDel = await h.reqJson(srv.baseUrl, `/api/sales/${sIdA}`, { method: 'DELETE', headers: bHdr });
    rep.check('Domain 3: Sales & Invoices isolation', (bSaleList.json || []).length === 0 && bSaleGet.status === 404 && bInvGet.status === 404 && bSaleDel.status === 404);

    const bDaybook = await h.reqJson(srv.baseUrl, '/api/daybook', { headers: bHdr });
    const bExpDel = await h.reqJson(srv.baseUrl, `/api/daybook/adjustments/${expA.json.adjustmentId}`, { method: 'DELETE', headers: bHdr });
    const aDaybookCheck = await h.reqJson(srv.baseUrl, '/api/daybook', { headers: aHdr });
    rep.check('Domain 4: Daybook adjustments read + DELETE 404 isolation', (bDaybook.json?.adjustments || []).length === 0 && bExpDel.status === 404 && (aDaybookCheck.json?.adjustments || []).length === 1);

    const bPayList = await h.reqJson(srv.baseUrl, '/api/payments', { headers: bHdr });
    rep.check('Domain 5: Receipts & Payments isolation', !bPayList.text.includes('Alpha Receipt'));

    const bJrnList = await h.reqJson(srv.baseUrl, '/api/accounting/journals', { headers: bHdr });
    const bJrnRev = await h.reqJson(srv.baseUrl, `/api/accounting/journals/${jeIdA}/reverse`, { method: 'POST', headers: bHdr, body: '{}' });
    rep.check('Domain 6: Journal entries read + reversal 404 isolation', !bJrnList.text.includes('Alpha') && bJrnRev.status === 404);

    const bGst = await h.reqJson(srv.baseUrl, '/api/reports/gst', { headers: bHdr });
    rep.check('Domain 7: GST summary isolation', !bGst.text.includes('18AABCA1111A1Z1'));

    const bMoves = await h.reqJson(srv.baseUrl, '/api/items/movements', { headers: bHdr });
    const bSvcs = await h.reqJson(srv.baseUrl, '/api/services', { headers: bHdr });
    rep.check('Domain 8: Inventory & stock movements isolation', !bSvcs.text.includes('Alpha Secret Widget') && !bMoves.text.includes('Alpha Secret Widget'));

    const bLeads = await h.reqJson(srv.baseUrl, '/api/crm/leads', { headers: bHdr });
    const bLeadGet = await h.reqJson(srv.baseUrl, `/api/crm/leads/${lIdA}`, { headers: bHdr });
    rep.check('Domain 9: CRM Leads isolation', !bLeads.text.includes('Alpha VIP Lead') && bLeadGet.status === 404);

    const bWaList = await h.reqJson(srv.baseUrl, '/api/whatsapp/conversations', { headers: bHdr });
    const bWaMsgs = await h.reqJson(srv.baseUrl, '/api/whatsapp/conversations/9864088888/messages', { headers: bHdr });
    rep.check('Domain 10: WhatsApp threads & messages isolation', !bWaList.text.includes('Alpha WA') && !bWaMsgs.text.includes('Secret Alpha'));

    const bExport = await h.reqJson(srv.baseUrl, '/api/tenant/export-workspace', { headers: bHdr });
    const bTrav = await h.reqJson(srv.baseUrl, '/..%2fstorage/tenants/');
    rep.check('Domain 11: Workspace export & storage traversal isolation', !bExport.text.includes('Alpha') && !bTrav.text.includes(regA.json.user.tenant_uuid));

    const bPl = await h.reqJson(srv.baseUrl, '/api/accounting/profit-loss', { headers: bHdr });
    const bBs = await h.reqJson(srv.baseUrl, '/api/accounting/balance-sheet', { headers: bHdr });
    rep.check('Domain 12: P&L & Balance Sheet isolation', (bPl.json?.total_income || 0) === 0 && (bBs.json?.total_assets || 0) === 0);

    const bBkpList = await h.reqJson(srv.baseUrl, '/api/backup/list', { headers: bHdr });
    const bPlatBkp = await h.reqJson(srv.baseUrl, '/api/platform/backups', { headers: bHdr });
    rep.check('Domain 13: Shared backups blocked for Business Admins (403)', bBkpList.status === 403 && bPlatBkp.status === 403);

    const bSet = await h.reqJson(srv.baseUrl, '/api/settings', { headers: bHdr });
    const bConn = await h.reqJson(srv.baseUrl, '/api/accounting/connectors', { headers: bHdr });
    rep.check('Domain 14: Integration secrets & webhook URLs isolated', !bSet.text.includes('ALPHA_WA') && !bConn.text.includes('AlphaTopSecretWebhook99'));

    const bSwitch = await h.reqJson(srv.baseUrl, `/api/customers?tenant_id=${tidA}`, { headers: { ...bHdr, 'x-tenant-id': String(tidA) } });
    rep.check('Domain 15: Tenant switching via query/header ignored', !bSwitch.text.includes('Alpha Private'));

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
