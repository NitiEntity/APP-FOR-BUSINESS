// tests/commercial/phase6_saas_billing.test.js
// Commercial SaaS Billing, Security Headers, Traversal, Trial Expiry, HMAC Webhooks, Plan Change/Cancel & DR Access Control
const assert = require('node:assert');
const crypto = require('node:crypto');
const h = require('../helpers/isolatedHarness');

async function run() {
  const rep = h.createReporter('Phase 6 Commercial Billing & Security');
  const ws = h.createIsolatedWorkspace('p6-');
  const WEBHOOK_SECRET = 'BillingHookSecret#2026';
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws, {
      BILLING_WEBHOOK_SECRET: WEBHOOK_SECRET,
      ALLOW_TEST_RESET_TOKEN: '1'
    });

    // 1. Security headers & path traversal protection
    const rootRes = await h.reqJson(srv.baseUrl, '/');
    rep.check(
      'Security headers (nosniff, SAMEORIGIN, CSP) present',
      rootRes.headers.get('x-content-type-options') === 'nosniff'
        && rootRes.headers.get('x-frame-options') === 'SAMEORIGIN'
        && Boolean(rootRes.headers.get('content-security-policy'))
    );

    const travRes = await h.reqJson(srv.baseUrl, '/..%2f.env');
    const travMaster = await h.reqJson(srv.baseUrl, '/..%2f.master_key');
    rep.check(
      'Path traversal does not expose .env or .master_key',
      !travRes.text.includes('CLOUD_SYNC_TOKEN') && !travMaster.text.match(/^[0-9a-f]{64}$/i)
    );

    for (const ep of ['/api/tenant/billing/summary', '/api/tenant/billing/checkout', '/api/backup/verify-restore']) {
      const r = await h.reqJson(srv.baseUrl, ep, {
        method: ep === '/api/tenant/billing/summary' ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: ep === '/api/tenant/billing/summary' ? undefined : '{}'
      });
      rep.check(`Unauth ${ep} -> 401`, r.status === 401, `status=${r.status}`);
    }

    // 2. Register tenant on 14-day trial with livePayments=false
    const reg = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Dibrugarh Cloud Agency', full_name: 'Karan Gogoi', username: 'karan_dibru', password: 'StartPassword#2026!',
        email: 'karan@dibru.test', phone: '9864055001', state_name: 'Assam', gst_regime: 'regular_gst', gstin: '18AABCD9999K1Z1',
        industry_type: 'service_provider', accounting_mode: 'built_in', accounting_software: 'universal'
      })
    });
    const tenantId = reg.json.user.tenant_id;
    let hdr = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${reg.json.token}` };
    const billSum0 = await h.reqJson(srv.baseUrl, '/api/tenant/billing/summary', { headers: hdr });
    rep.check(
      'Tenant onboarded on 14d trial & sandbox livePaymentsEnabled=false',
      billSum0.status === 200 && billSum0.json?.subscription?.effective_status === 'trial'
        && billSum0.json?.subscription?.trial_days_remaining === 14 && billSum0.json?.livePaymentsEnabled === false
    );

    // 3. Password reset flow revokes old sessions & blocks replay
    const reqReset = await h.reqJson(srv.baseUrl, '/api/auth/forgot-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'karan_dibru', tenant_slug: reg.json.user.tenant_slug })
    });
    const resetToken = reqReset.json?.test_reset_token;
    const doReset = await h.reqJson(srv.baseUrl, '/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: resetToken, new_password: 'RotatedPassword#2026!' })
    });
    const oldTokenCheck = await h.reqJson(srv.baseUrl, '/api/customers', { headers: hdr });
    const replayReset = await h.reqJson(srv.baseUrl, '/api/auth/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: resetToken, new_password: 'AnotherPassword#2026!' })
    });
    const newLogin = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'karan_dibru', password: 'RotatedPassword#2026!' })
    });
    rep.check(
      'Password reset revokes old sessions, blocks replay & accepts new password',
      Boolean(resetToken?.startsWith('prt_')) && doReset.status === 200 && oldTokenCheck.status === 401 && replayReset.status === 400 && newLogin.status === 200
    );
    hdr = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${newLogin.json.token}` };

    // 4. Trial Expiry blocks writes (402) while preserving export-workspace (200)
    const rwDb = new h.DatabaseSync(ws.dbPath);
    rwDb.prepare("UPDATE tenant_subscriptions SET trial_ends_at = '2020-01-01T00:00:00.000Z' WHERE tenant_id = ?").run(tenantId);
    rwDb.close();
    const blockedSale = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: hdr, body: JSON.stringify({ customer_name: 'Walk in Customer', items: [{ service_name: 'Consulting', quantity: 1, gross_rate: 1180 }] })
    });
    const exportWhileExpired = await h.reqJson(srv.baseUrl, '/api/tenant/export-workspace', { headers: hdr });
    rep.check('Expired trial blocks writes (402) without locking out data export', blockedSale.status === 402 && blockedSale.json?.code === 'SUBSCRIPTION_REQUIRED' && exportWhileExpired.status === 200);

    // 5. GST Checkout, HMAC Webhook Verification, Idempotency & Activation
    const checkout = await h.reqJson(srv.baseUrl, '/api/tenant/billing/checkout', {
      method: 'POST', headers: hdr, body: JSON.stringify({ plan_code: 'growth', billing_cycle: 'annual' })
    });
    const inv = checkout.json?.invoice;
    const orderId = checkout.json?.checkout?.gateway_order_id;
    rep.check('Sandbox GST invoice (SAC 998314, total 17688.2) generated', checkout.status === 201 && checkout.json?.mode === 'sandbox' && inv?.sac_code === '998314' && inv?.total_amount === 17688.2);

    const webhookBody = JSON.stringify({ event_id: 'evt_sbx_0001', event: 'payment.captured', gateway_order_id: orderId, gateway_payment_id: 'pay_sbx_9999' });
    const badWh = await h.reqJson(srv.baseUrl, '/api/billing/webhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': 'tampered_sig_000' }, body: webhookBody
    });
    const validSig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(webhookBody).digest('hex');
    const goodWh = await h.reqJson(srv.baseUrl, '/api/billing/webhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': validSig }, body: webhookBody
    });
    const dupWh = await h.reqJson(srv.baseUrl, '/api/billing/webhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': validSig }, body: webhookBody
    });
    rep.check(
      'Tampered webhook 401 INVALID_SIGNATURE; valid HMAC activates & deduplicates',
      badWh.status === 401 && badWh.json?.code === 'INVALID_SIGNATURE'
        && goodWh.status === 200 && goodWh.json?.paymentStatus === 'paid'
        && dupWh.status === 200 && dupWh.json?.idempotent === true
    );

    const printInv = await h.reqJson(srv.baseUrl, `/api/tenant/billing/invoices/${inv.id}/print`, { headers: hdr });
    const saleAfterActivation = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({ customer_name: 'Walk in Customer', payment_mode: 'Cash', invoice_date: '2026-12-06', items: [{ service_name: 'Standard Service Item', quantity: 1, gross_rate: 1180, gst_rate: 18 }] })
    });
    rep.check('Printable PAID GST invoice & write access restored', printInv.status === 200 && printInv.text.includes(inv.invoice_no) && printInv.text.includes('PAID') && saleAfterActivation.status === 201);

    // 6. Downgrade, Cancel & Global Restore Blocked for Business Admin
    const downgradeOk = await h.reqJson(srv.baseUrl, '/api/tenant/billing/change-plan', {
      method: 'POST', headers: hdr, body: JSON.stringify({ plan_code: 'starter', billing_cycle: 'monthly' })
    });
    const cancelRes = await h.reqJson(srv.baseUrl, '/api/tenant/billing/cancel', {
      method: 'POST', headers: hdr, body: JSON.stringify({ reason: 'End of pilot' })
    });
    const saleAfterCancel = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: hdr, body: JSON.stringify({ customer_name: 'Walk in Customer', items: [{ service_name: 'Consulting', quantity: 1, gross_rate: 500 }] })
    });
    const tenantRestoreBlocked = await h.reqJson(srv.baseUrl, '/api/backup/verify-restore', { method: 'POST', headers: hdr, body: '{}' });
    rep.check(
      'Downgrade, cancellation (402 on writes) & backup restore block (403) enforced',
      downgradeOk.status === 200 && cancelRes.status === 200 && cancelRes.json?.subscription?.status === 'cancelled'
        && saleAfterCancel.status === 402 && tenantRestoreBlocked.status === 403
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
