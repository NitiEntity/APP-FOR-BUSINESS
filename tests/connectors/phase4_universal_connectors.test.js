// tests/connectors/phase4_universal_connectors.test.js
// Universal Accounting Connectors, AES-256-GCM Credential Encryption, HMAC Webhooks, Retry/DeadLetter & Conflict Resolution
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');
const h = require('../helpers/isolatedHarness');

function startMockErpWebhookServer() {
  const state = {
    mode: 'ok',
    received: [],
    secret: 'SuperSecretWebhookKey_123'
  };
  const server = http.createServer((req, res) => {
    let rawBody = '';
    req.on('data', chunk => { rawBody += chunk.toString(); });
    req.on('end', () => {
      const ts = req.headers['x-portalledger-timestamp'] || '';
      const expectedSig = 'sha256=' + crypto.createHmac('sha256', state.secret).update(`${ts}.${rawBody}`).digest('hex');
      const expectedV1 = crypto.createHmac('sha256', state.secret).update(rawBody).digest('hex');
      const validSig = req.headers['x-portalledger-signature'] === expectedSig
        && req.headers['x-portalledger-signature-v1'] === expectedV1;
      let parsed = null;
      try { parsed = JSON.parse(rawBody); } catch (_) {}
      state.received.push({ method: req.method, url: req.url, validSig, tenantHeader: parsed?.tenant_id, body: parsed });

      if (state.mode === 'fail_500') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Simulated ERP downtime' }));
      }
      if (state.mode === 'conflict_409') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ conflict: true, external_version: 2, external_total: 9999 }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ accepted: true, validSig }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, state }));
  });
}

async function run() {
  const rep = h.createReporter('Phase 4 Universal Connectors');
  const ws = h.createIsolatedWorkspace('p4-');
  const mockErp = await startMockErpWebhookServer();
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    // 1. Fail-closed unauthenticated connector routes
    for (const ep of ['/api/accounting/connectors', '/api/accounting/sync-jobs', '/api/accounting/conflicts', '/api/accounting/export?software=universal&type=sales']) {
      const r = await h.reqJson(srv.baseUrl, ep);
      rep.check(`Unauth GET ${ep} -> 401`, r.status === 401, `status=${r.status}`);
    }
    for (const ep of ['/api/accounting/connectors/select', '/api/accounting/connectors/config', '/api/accounting/connectors/test', '/api/accounting/sync-jobs/process', '/api/accounting/conflicts']) {
      const r = await h.reqJson(srv.baseUrl, ep, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      rep.check(`Unauth POST ${ep} -> 401`, r.status === 401, `status=${r.status}`);
    }

    // 2. Register Tenant A (universal_erp) & Tenant B (zoho_books)
    const regA = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Assam Hardware & Trading', full_name: 'Rohan Das', username: 'rohan_hw', password: 'StrongPassword#2026!',
        email: 'rohan@hw.test', phone: '9864099001', state_name: 'Assam', gst_regime: 'regular_gst', gstin: '18AABCA1234A1Z5',
        industry_type: 'retail_shop', accounting_mode: 'hybrid', accounting_software: 'universal_erp'
      })
    });
    const regB = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Kamrup Consulting LLP', full_name: 'Meera Kalita', username: 'meera_cons', password: 'StrongPassword#2026!',
        email: 'meera@cons.test', phone: '9864099002', state_name: 'Assam', gst_regime: 'regular_gst', gstin: '18AABCK5678B1Z2',
        industry_type: 'service_agency', accounting_mode: 'external_sync', accounting_software: 'zoho_books'
      })
    });
    const tenantAId = regA.json.user.tenant_id;
    const headersA = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${regA.json.token}` };
    const headersB = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${regB.json.token}` };
    rep.check('Tenant A (universal_erp) & Tenant B (zoho_books) onboarded', regA.status === 201 && regB.status === 201);

    // 3. 10 provider capability tiers
    const connA0 = await h.reqJson(srv.baseUrl, '/api/accounting/connectors', { headers: headersA });
    const zohoCap = connA0.json.connectors.find(c => c.id === 'zoho_books')?.capability;
    const tallyCap = connA0.json.connectors.find(c => c.id === 'tally')?.capability;
    const erpCap = connA0.json.connectors.find(c => c.id === 'universal_erp')?.capability;
    const exportOnlyIds = ['zoho_books', 'quickbooks', 'xero', 'busy', 'marg_erp', 'vyapar', 'cleartax_gst'];
    const exportOnlyHonest = exportOnlyIds.every(id => connA0.json.connectors.find(c => c.id === id)?.capability?.livePushSupported === false);
    rep.check(
      '10 provider connectors & honest live vs export-only capability tiers returned',
      connA0.status === 200 && connA0.json.connectors.length === 10
        && zohoCap?.capabilityTier === 'ADAPTER_AND_FILE_EXPORT'
        && tallyCap?.capabilityTier === 'LOCAL_AGENT_LIVE'
        && tallyCap?.livePushSupported === true
        && erpCap?.capabilityTier === 'WEBHOOK_LIVE'
        && erpCap?.livePushSupported === true
        && exportOnlyHonest,
      `count=${connA0.json?.connectors?.length}, exportOnlyHonest=${exportOnlyHonest}`
    );

    // 4. SSRF / Non-HTTPS rejection & AES-256-GCM encryption + API masking
    const badUrlRes = await h.reqJson(srv.baseUrl, '/api/accounting/connectors/config', {
      method: 'POST', headers: headersA,
      body: JSON.stringify({ provider_id: 'universal_erp', credentials: { webhook_url: 'http://evil-external-site.example/hook' } })
    });
    rep.check('Insecure non-HTTPS external webhook rejected (400)', badUrlRes.status === 400);

    const cfgRes = await h.reqJson(srv.baseUrl, '/api/accounting/connectors/config', {
      method: 'POST', headers: headersA,
      body: JSON.stringify({
        provider_id: 'universal_erp', sync_direction: 'push',
        credentials: { webhook_url: `http://127.0.0.1:${mockErp.port}/webhook`, webhook_secret: mockErp.state.secret, api_token: 'TokSecret_999' }
      })
    });
    const roDb = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const rawConnRow = roDb.prepare("SELECT encrypted_credentials_json FROM tenant_connectors WHERE tenant_id = ? AND provider_id = 'universal_erp'").get(tenantAId);
    roDb.close();
    rep.check(
      'Connector secrets encrypted at rest (enc::) & masked in API responses',
      cfgRes.status === 200
        && cfgRes.json.connector?.credentials?.webhook_secret_configured === true
        && !cfgRes.text.includes(mockErp.state.secret)
        && !cfgRes.text.includes('TokSecret_999')
        && Boolean(rawConnRow?.encrypted_credentials_json?.startsWith('enc::')),
      `prefix=${rawConnRow?.encrypted_credentials_json?.slice(0, 10)}`
    );

    // 5. Test ping + Sale/Purchase/CreditNote outbox delivery with HMAC-SHA256
    const testRes = await h.reqJson(srv.baseUrl, '/api/accounting/connectors/test', {
      method: 'POST', headers: headersA, body: JSON.stringify({ provider_id: 'universal_erp' })
    });
    rep.check('Live HMAC connector ping delivered', testRes.status === 200 && testRes.json.success === true && mockErp.state.received[0]?.validSig === true);

    await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: headersA,
      body: JSON.stringify({ customer_name: 'Walk in Customer', payment_mode: 'Cash', invoice_date: '2026-12-06', items: [{ service_name: 'Standard Service Item', quantity: 1, gross_rate: 1180, gst_rate: 18, item_type: 'service' }] })
    });
    await h.reqJson(srv.baseUrl, '/api/purchases', {
      method: 'POST', headers: headersA,
      body: JSON.stringify({ bill_no: 'PUR-P4-01', bill_date: '2026-12-06', vendor_name: 'Northeast Suppliers', category: 'Purchase Goods', taxable_amount: 500, gst_rate: 18, itc_eligible: 1, payment_mode: 'Bank' })
    });
    await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST', headers: headersA,
      body: JSON.stringify({ note_type: 'credit_note', note_date: '2026-12-06', party_name: 'Walk in Customer', taxable_amount: 100, cgst_amount: 9, sgst_amount: 9, reason: 'Phase 4 sync credit note' })
    });

    const jobsBefore = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs', { headers: headersA });
    mockErp.state.received.length = 0;
    const proc1 = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs/process', { method: 'POST', headers: headersA, body: '{}' });
    const allSignedValid = mockErp.state.received.length === 3 && mockErp.state.received.every(r => r.validSig === true && String(r.tenantHeader) === String(tenantAId));
    rep.check(
      '3 outbox events queued & delivered with verified HMAC-SHA256 signatures',
      jobsBefore.json.stats.counts.Pending === 3 && proc1.json.result.synced === 3 && allSignedValid,
      `synced=${proc1.json?.result?.synced}`
    );

    // 6. Retry -> DeadLetter -> Manual Retry + Conflict 409 Resolution
    mockErp.state.mode = 'fail_500';
    await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: headersA,
      body: JSON.stringify({ customer_name: 'Walk in Customer', payment_mode: 'UPI', invoice_date: '2026-12-06', items: [{ service_name: 'Standard Service Item', quantity: 1, gross_rate: 236, gst_rate: 18, item_type: 'service' }] })
    });
    const procFail = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs/process', { method: 'POST', headers: headersA, body: '{}' });
    const jobsAfterFail = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs?status=Failed', { headers: headersA });
    const failedJob = jobsAfterFail.json.jobs[0];
    rep.check('HTTP 500 failure moves job to Failed with backoff', procFail.json.result.failed === 1 && failedJob?.retry_count === 1);

    const rwDb = new h.DatabaseSync(ws.dbPath);
    rwDb.prepare('UPDATE sync_jobs SET retry_count = 4, next_retry_at = NULL WHERE id = ?').run(failedJob.id);
    rwDb.close();
    await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs/process', { method: 'POST', headers: headersA, body: '{}' });
    const deadJobs = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs?status=DeadLetter', { headers: headersA });
    mockErp.state.mode = 'ok';
    const retryRes = await h.reqJson(srv.baseUrl, `/api/accounting/sync-jobs/${failedJob.id}/retry`, { method: 'POST', headers: headersA, body: '{}' });
    const procRecover = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs/process', { method: 'POST', headers: headersA, body: '{}' });
    rep.check(
      'Exhausted retries DeadLetter & manual retry recovers to Synced',
      deadJobs.json.jobs.some(j => j.id === failedJob.id) && retryRes.status === 200 && procRecover.json.result.synced === 1
    );

    mockErp.state.mode = 'conflict_409';
    await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: headersA,
      body: JSON.stringify({ customer_name: 'Walk in Customer', payment_mode: 'Bank', invoice_date: '2026-12-06', items: [{ service_name: 'Standard Service Item', quantity: 1, gross_rate: 590, gst_rate: 18, item_type: 'service' }] })
    });
    const procConflict = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs/process', { method: 'POST', headers: headersA, body: '{}' });
    const openConflict = (await h.reqJson(srv.baseUrl, '/api/accounting/conflicts?status=open', { headers: headersA })).json.conflicts[0];
    mockErp.state.mode = 'ok';
    const resKeepLocal = await h.reqJson(srv.baseUrl, `/api/accounting/conflicts/${openConflict.id}/resolve`, {
      method: 'POST', headers: headersA, body: JSON.stringify({ resolution_status: 'keep_local' })
    });
    const procAfterResolve = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs/process', { method: 'POST', headers: headersA, body: '{}' });
    rep.check(
      'HTTP 409 conflict detected & resolved via keep_local re-queue',
      procConflict.json.result.conflicts === 1 && resKeepLocal.status === 200 && procAfterResolve.json.result.synced === 1
    );

    // 7. File Exports (CSV, IIF, GSTR-1, JSON)
    const expDaybook = await h.reqJson(srv.baseUrl, '/api/accounting/export?software=universal&type=daybook', { headers: headersA });
    const expIif = await h.reqJson(srv.baseUrl, '/api/accounting/export?software=quickbooks&type=iif', { headers: headersA });
    const expGstr1 = await h.reqJson(srv.baseUrl, '/api/accounting/export?software=cleartax_gst&type=gstr1', { headers: headersA });
    const expJson = await h.reqJson(srv.baseUrl, '/api/accounting/export?software=universal_erp&type=all_json', { headers: headersA });
    rep.check(
      'Double-entry CSV, QuickBooks IIF, ClearTax GSTR-1 JSON & Full Bundle export cleanly',
      expDaybook.status === 200 && expDaybook.text.includes('JV-SL-')
        && expIif.status === 200 && expIif.text.includes('!TRNS')
        && expGstr1.status === 200 && Boolean(expGstr1.json?.hsn)
        && expJson.status === 200 && (expJson.json?.journal_entries?.length || 0) >= 4
    );

    // 8. Staff RBAC & Tenant B ExportReady / cross-tenant 404
    await h.reqJson(srv.baseUrl, '/api/auth/users', {
      method: 'POST', headers: headersA, body: JSON.stringify({ username: 'staff_hw', password: 'StaffPassword#2026!', full_name: 'Cashier Staff', role: 'staff' })
    });
    const staffIn = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'staff_hw', password: 'StaffPassword#2026!' })
    });
    const staffHdr = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${staffIn.json.token}` };
    const staffCfgAttempt = await h.reqJson(srv.baseUrl, '/api/accounting/connectors/config', { method: 'POST', headers: staffHdr, body: JSON.stringify({ provider_id: 'tally' }) });
    const staffJobsAttempt = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs', { headers: staffHdr });
    rep.check('Staff blocked from connector config & sync queue (403)', staffCfgAttempt.status === 403 && staffJobsAttempt.status === 403);

    await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: headersB,
      body: JSON.stringify({ customer_name: 'Walk in Customer', payment_mode: 'Cash', invoice_date: '2026-12-06', items: [{ service_name: 'Standard Service Item', quantity: 1, gross_rate: 1180, gst_rate: 18, item_type: 'service' }] })
    });
    const procB = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs/process', { method: 'POST', headers: headersB, body: '{}' });
    const jobsB = await h.reqJson(srv.baseUrl, '/api/accounting/sync-jobs', { headers: headersB });
    const crossRetry = await h.reqJson(srv.baseUrl, `/api/accounting/sync-jobs/${failedJob.id}/retry`, { method: 'POST', headers: headersB, body: '{}' });
    const crossConflict = await h.reqJson(srv.baseUrl, `/api/accounting/conflicts/${openConflict.id}/resolve`, { method: 'POST', headers: headersB, body: JSON.stringify({ resolution_status: 'ignored' }) });
    rep.check(
      'Tenant B Zoho ExportReady & zero cross-tenant job/conflict access (404)',
      procB.json.result.exportReady === 1 && jobsB.json.jobs.length === 1 && crossRetry.status === 404 && crossConflict.status === 404
    );

    assert.strictEqual(rep.summary().failed, 0);
    return rep.summary();
  } finally {
    if (srv) await srv.stop();
    try { mockErp.server.close(); } catch (_) {}
    h.cleanupWorkspace(ws);
  }
}

if (require.main === module) {
  run().catch(err => { console.error(err); process.exit(1); });
}

module.exports = { run };
