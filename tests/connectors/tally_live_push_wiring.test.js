// tests/connectors/tally_live_push_wiring.test.js
// Regression Suite: Phase H - Real Sales/Purchases Tally Queue Wiring & One-Click Push to Tally
const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const h = require('../helpers/isolatedHarness');

async function startStubTallyServer(handler) {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk.toString(); });
    req.on('end', () => handler(req, res, body));
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  return {
    port: addr.port,
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => srv.close(resolve))
  };
}

async function getUnusedLocalPort() {
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function registerTenant(baseUrl, businessName, username, opts = {}) {
  const res = await h.reqJson(baseUrl, '/api/tenants/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_name: businessName,
      full_name: 'Tally Tester',
      username,
      password: 'TallyTestPassword#2026!',
      state_name: 'Assam',
      industry_type: 'retail_shop',
      gst_regime: 'regular_gst',
      accounting_mode: opts.accounting_mode || 'built_in',
      accounting_software: opts.accounting_software || 'universal'
    })
  });
  assert.strictEqual(res.status, 201, `Tenant register failed: ${res.text}`);
  return {
    tenantId: res.json.user.tenant_id,
    headers: { 'Authorization': `Bearer ${res.json.token}`, 'Content-Type': 'application/json' }
  };
}

async function run() {
  const rep = h.createReporter('Phase H Tally Live Push Wiring');
  const ws = h.createIsolatedWorkspace('tally-push-');
  let srv = null;
  let stubOk = null;
  let stubReject = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    let lastReceivedXml = '';
    stubOk = await startStubTallyServer((req, res, body) => {
      lastReceivedXml = body;
      res.writeHead(200, { 'Content-Type': 'text/xml;charset=utf-8' });
      res.end('<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS><LASTVCHID>901</LASTVCHID></RESPONSE>');
    });

    stubReject = await startStubTallyServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/xml;charset=utf-8' });
      res.end("<RESPONSE><CREATED>0</CREATED><ALTERED>0</ALTERED><ERRORS>1</ERRORS><EXCEPTIONS>0</EXCEPTIONS><LINEERROR>Ledger 'Walk in Customer' does not exist!</LINEERROR></RESPONSE>");
    });

    const tallyTenant = await registerTenant(srv.baseUrl, 'Tally Connected Co', 'tally_biz', {
      accounting_mode: 'hybrid',
      accounting_software: 'tally'
    });
    const otherTenant = await registerTenant(srv.baseUrl, 'Zoho Books Co', 'zoho_biz', {
      accounting_mode: 'external_sync',
      accounting_software: 'zoho_books'
    });

    // Configure Tally URL & company for tallyTenant
    const cfgRes = await h.reqJson(srv.baseUrl, '/api/accounting/connectors/config', {
      method: 'POST',
      headers: tallyTenant.headers,
      body: JSON.stringify({
        provider_id: 'tally',
        credentials: { tally_url: stubOk.url, tally_company: 'Tally Connected Co' },
        sync_direction: 'push'
      })
    });
    assert.strictEqual(cfgRes.status, 200, `Connector config failed: ${cfgRes.text}`);

    // 1. Create a real sale on Tally tenant -> sync_queue Pending row with voucher XML
    const sale1Res = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tallyTenant.headers,
      body: JSON.stringify({
        customer_name: 'Walk in Customer',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_name: 'Consultancy Service', sac_code: '998314', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
      })
    });
    assert.strictEqual(sale1Res.status, 201, `Tally sale1 failed: ${sale1Res.text}`);
    const sale1Id = sale1Res.json.saleId;

    const pur1Res = await h.reqJson(srv.baseUrl, '/api/purchases', {
      method: 'POST',
      headers: tallyTenant.headers,
      body: JSON.stringify({
        bill_no: 'PB-101',
        bill_date: '2026-12-19',
        vendor_name: 'Assam Vendor',
        category: 'Purchase Services',
        payment_mode: 'Bank',
        taxable_amount: 500,
        gst_rate: 18,
        itc_eligible: 1
      })
    });
    assert.strictEqual(pur1Res.status, 201, `Tally purchase1 failed: ${pur1Res.text}`);
    const pur1Id = pur1Res.json.purchaseId;

    const ro = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const saleQueue1 = ro.prepare("SELECT * FROM sync_queue WHERE tenant_id = ? AND entity_type = 'sale' AND entity_id = ?").get(tallyTenant.tenantId, sale1Id);
    const purQueue1 = ro.prepare("SELECT * FROM sync_queue WHERE tenant_id = ? AND entity_type = 'purchase' AND entity_id = ?").get(tallyTenant.tenantId, pur1Id);
    ro.close();

    rep.check(
      'Sale & purchase on tally tenant create Pending sync_queue rows with voucher XML',
      Boolean(saleQueue1) && saleQueue1.status === 'Pending' && saleQueue1.payload_xml.includes('<VOUCHER') && saleQueue1.payload_xml.includes('<ISINVOICE>Yes</ISINVOICE>')
        && Boolean(purQueue1) && purQueue1.status === 'Pending' && purQueue1.payload_xml.includes('<VOUCHER'),
      `saleQueue=${saleQueue1?.status}, purQueue=${purQueue1?.status}`
    );

    // 2. Create a sale & purchase on non-tally connector -> zero sync_queue rows (sync_jobs still populated)
    const otherSaleRes = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: otherTenant.headers,
      body: JSON.stringify({
        customer_name: 'Non Tally Buyer',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_name: 'Design Work', quantity: 1, gross_rate: 590, gst_rate: 18 }]
      })
    });
    assert.strictEqual(otherSaleRes.status, 201);
    const otherPurRes = await h.reqJson(srv.baseUrl, '/api/purchases', {
      method: 'POST',
      headers: otherTenant.headers,
      body: JSON.stringify({
        bill_no: 'ZB-1',
        bill_date: '2026-12-19',
        vendor_name: 'Zoho Vendor',
        category: 'Purchase Services',
        payment_mode: 'Bank',
        taxable_amount: 200,
        gst_rate: 18
      })
    });
    assert.strictEqual(otherPurRes.status, 201);

    const ro2 = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const otherSqCount = ro2.prepare('SELECT COUNT(*) as c FROM sync_queue WHERE tenant_id = ?').get(otherTenant.tenantId).c;
    const otherSjCount = ro2.prepare('SELECT COUNT(*) as c FROM sync_jobs WHERE tenant_id = ?').get(otherTenant.tenantId).c;
    ro2.close();

    rep.check(
      'Sale & purchase on non-tally connector do not write to sync_queue (universal outbox preserved)',
      otherSqCount === 0 && otherSjCount >= 2,
      `sync_queue=${otherSqCount}, sync_jobs=${otherSjCount}`
    );

    // 3. Push sale1 to stubbed Tally success endpoint -> 200 success:true, sales.tally_synced=1, sync_queue=Success
    const pushOkRes = await h.reqJson(srv.baseUrl, `/api/sales/${sale1Id}/push-to-tally`, {
      method: 'POST',
      headers: tallyTenant.headers
    });
    const ro3 = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const sale1RowAfterOk = ro3.prepare('SELECT tally_synced, tally_sync_mode, sync_error FROM sales WHERE id = ? AND tenant_id = ?').get(sale1Id, tallyTenant.tenantId);
    const queue1AfterOk = ro3.prepare("SELECT status, error_message FROM sync_queue WHERE tenant_id = ? AND entity_type = 'sale' AND entity_id = ?").get(tallyTenant.tenantId, sale1Id);
    ro3.close();

    rep.check(
      'POST /api/sales/:id/push-to-tally against stubbed success returns 200 & sets tally_synced=1 + queue Success',
      pushOkRes.status === 200 && pushOkRes.json?.success === true && pushOkRes.json?.message === 'Pushed to TallyPrime'
        && lastReceivedXml.includes('<ENVELOPE>') && lastReceivedXml.includes('<VOUCHER')
        && sale1RowAfterOk?.tally_synced === 1 && queue1AfterOk?.status === 'Success',
      `status=${pushOkRes.status}, synced=${sale1RowAfterOk?.tally_synced}, queue=${queue1AfterOk?.status}`
    );

    // 4. Create sale2 and push against connection-refused port -> 200 success:false with offline message & queue remains Pending
    const unusedPort = await getUnusedLocalPort();
    await h.reqJson(srv.baseUrl, '/api/accounting/connectors/config', {
      method: 'POST',
      headers: tallyTenant.headers,
      body: JSON.stringify({
        provider_id: 'tally',
        credentials: { tally_url: `http://127.0.0.1:${unusedPort}`, tally_company: 'Tally Connected Co' }
      })
    });
    const sale2Res = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tallyTenant.headers,
      body: JSON.stringify({
        customer_name: 'Walk in Customer',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_name: 'Offline Test Service', quantity: 1, gross_rate: 500, gst_rate: 0 }]
      })
    });
    assert.strictEqual(sale2Res.status, 201);
    const sale2Id = sale2Res.json.saleId;

    const pushOfflineRes = await h.reqJson(srv.baseUrl, `/api/sales/${sale2Id}/push-to-tally`, {
      method: 'POST',
      headers: tallyTenant.headers
    });
    const ro4 = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const sale2RowOffline = ro4.prepare('SELECT tally_synced, sync_error FROM sales WHERE id = ?').get(sale2Id);
    const queue2Offline = ro4.prepare("SELECT status, error_message FROM sync_queue WHERE tenant_id = ? AND entity_type = 'sale' AND entity_id = ?").get(tallyTenant.tenantId, sale2Id);
    ro4.close();

    rep.check(
      'Offline Tally port returns HTTP 200 success:false with offline message & keeps sync_queue Pending',
      pushOfflineRes.status === 200 && pushOfflineRes.json?.success === false
        && /offline/i.test(pushOfflineRes.json?.error || '')
        && String(pushOfflineRes.json?.error || '').includes(String(unusedPort))
        && sale2RowOffline?.tally_synced === 0 && queue2Offline?.status === 'Pending',
      `err=${pushOfflineRes.json?.error}, queue=${queue2Offline?.status}`
    );

    // 5. Push sale2 against stubbed Tally rejection (<LINEERROR>) -> 200 success:false with rejection detail & queue stays Pending
    await h.reqJson(srv.baseUrl, '/api/accounting/connectors/config', {
      method: 'POST',
      headers: tallyTenant.headers,
      body: JSON.stringify({
        provider_id: 'tally',
        credentials: { tally_url: stubReject.url, tally_company: 'Tally Connected Co' }
      })
    });
    const pushRejectRes = await h.reqJson(srv.baseUrl, `/api/sales/${sale2Id}/push-to-tally`, {
      method: 'POST',
      headers: tallyTenant.headers
    });
    const ro5 = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const queue2Reject = ro5.prepare("SELECT status FROM sync_queue WHERE tenant_id = ? AND entity_type = 'sale' AND entity_id = ?").get(tallyTenant.tenantId, sale2Id);
    ro5.close();

    rep.check(
      'Tally XML rejection returns HTTP 200 success:false with LINEERROR detail & keeps sync_queue Pending',
      pushRejectRes.status === 200 && pushRejectRes.json?.success === false
        && /rejected the voucher/i.test(pushRejectRes.json?.error || '')
        && (pushRejectRes.json?.error || '').includes("Ledger 'Walk in Customer' does not exist!")
        && queue2Reject?.status === 'Pending',
      `err=${pushRejectRes.json?.error}, queue=${queue2Reject?.status}`
    );

    // 6. Non-tally tenant calling push-to-tally -> 400; cross-tenant sale ID -> 404
    const nonTallyPush = await h.reqJson(srv.baseUrl, `/api/sales/${otherSaleRes.json.saleId}/push-to-tally`, {
      method: 'POST',
      headers: otherTenant.headers
    });
    const crossTenantPush = await h.reqJson(srv.baseUrl, `/api/sales/${otherSaleRes.json.saleId}/push-to-tally`, {
      method: 'POST',
      headers: tallyTenant.headers
    });

    rep.check(
      'Non-tally tenant gets HTTP 400 & cross-tenant sale ID gets HTTP 404',
      nonTallyPush.status === 400 && crossTenantPush.status === 404,
      `nonTally=${nonTallyPush.status}, crossTenant=${crossTenantPush.status}`
    );

    assert.strictEqual(rep.summary().failed, 0);
    return rep.summary();
  } finally {
    if (stubOk) await stubOk.close();
    if (stubReject) await stubReject.close();
    if (srv) await srv.stop();
    h.cleanupWorkspace(ws);
  }
}

if (require.main === module) {
  run().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { run };
