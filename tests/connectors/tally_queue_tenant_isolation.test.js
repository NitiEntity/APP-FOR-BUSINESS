// tests/connectors/tally_queue_tenant_isolation.test.js
// Regression Suite: Phase I - Multi-Tenant Tally sync_queue Isolation, Settings Fallback & Migration Safety
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const h = require('../helpers/isolatedHarness');
const { SCOPED_TABLES, scopeSql } = require(path.join(h.ROOT, 'tenantDb'));
const { processSyncQueue } = require(path.join(h.ROOT, 'syncQueue'));
const { runSyncCycle } = require(path.join(h.ROOT, 'tallySyncAgent'));

async function startTrackingStubTally(label) {
  const requests = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk.toString(); });
    req.on('end', () => {
      requests.push({ label, body });
      res.writeHead(200, { 'Content-Type': 'text/xml;charset=utf-8' });
      if (body.includes('Company Collection')) {
        res.end(`<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="${label}"><NAME>${label}</NAME></COMPANY></COLLECTION></DATA></BODY></ENVELOPE>`);
      } else {
        res.end('<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS><LASTVCHID>777</LASTVCHID></RESPONSE>');
      }
    });
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  return {
    url: `http://127.0.0.1:${addr.port}`,
    requests,
    close: () => new Promise((resolve) => srv.close(resolve))
  };
}

async function registerTallyTenant(baseUrl, businessName, username) {
  const res = await h.reqJson(baseUrl, '/api/tenants/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_name: businessName,
      full_name: `${businessName} Admin`,
      username,
      password: 'TenantTallyPassword#2026!',
      state_name: 'Assam',
      industry_type: 'retail_shop',
      gst_regime: 'regular_gst',
      accounting_mode: 'hybrid',
      accounting_software: 'tally'
    })
  });
  assert.strictEqual(res.status, 201, `Tenant register failed: ${res.text}`);
  return {
    tenantId: res.json.user.tenant_id,
    headers: { 'Authorization': `Bearer ${res.json.token}`, 'Content-Type': 'application/json' }
  };
}

async function run() {
  const rep = h.createReporter('Phase I Tally Queue Tenant Isolation');
  const ws = h.createIsolatedWorkspace('tally-iso-');
  let srv = null;
  let stubA = null;
  let stubB = null;
  let stubGlobal = null;

  try {
    // 1. Verify tenantDb.js SCOPED_TABLES & INSERT scoping parity with credit_debit_notes
    const sqInsert = scopeSql("INSERT INTO sync_queue (idempotency_key, entity_type, entity_id, action, payload_xml, status) VALUES (?, ?, ?, ?, ?, 'Pending')", 42);
    const cdnInsert = scopeSql("INSERT INTO credit_debit_notes (note_no, note_type, note_date, party_name, taxable_amount, cgst_amount, sgst_amount, igst_amount, total_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", 42);
    rep.check(
      'tenantDb.js includes sync_queue in SCOPED_TABLES and injects tenant_id on INSERT like credit_debit_notes',
      SCOPED_TABLES.has('sync_queue') && SCOPED_TABLES.has('credit_debit_notes')
        && /\(\s*tenant_id\s*,/.test(sqInsert) && /VALUES\s*\(\s*42\s*,/i.test(sqInsert)
        && /\(\s*tenant_id\s*,/.test(cdnInsert) && /VALUES\s*\(\s*42\s*,/i.test(cdnInsert),
      `sqScoped=${SCOPED_TABLES.has('sync_queue')}`
    );

    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    stubA = await startTrackingStubTally('TenantA Company');
    stubB = await startTrackingStubTally('TenantB Company');
    stubGlobal = await startTrackingStubTally('Global Default Company');

    const tenantA = await registerTallyTenant(srv.baseUrl, 'Alpha Tally Shop', 'alpha_tally');
    const tenantB = await registerTallyTenant(srv.baseUrl, 'Beta Tally Shop', 'beta_tally');
    const tenantFallback = await registerTallyTenant(srv.baseUrl, 'Fallback Legacy Shop', 'fallback_tally');

    // Configure distinct tenant_settings.tally_url for Tenant A and Tenant B
    const rw = new h.DatabaseSync(ws.dbPath);
    rw.prepare('UPDATE tenant_settings SET tally_url = ?, tally_company = ? WHERE tenant_id = ?').run(stubA.url, 'Alpha Tally Company', tenantA.tenantId);
    rw.prepare('UPDATE tenant_settings SET tally_url = ?, tally_company = ? WHERE tenant_id = ?').run(stubB.url, 'Beta Tally Company', tenantB.tenantId);
    // Clear tenantFallback tally_url/tally_company and point global settings.tally_url to stubGlobal
    rw.prepare("UPDATE tenant_settings SET tally_url = NULL, tally_company = NULL WHERE tenant_id = ?").run(tenantFallback.tenantId);
    rw.prepare('UPDATE settings SET tally_url = ?, tally_company = ? WHERE id = 1').run(stubGlobal.url, 'Global Fallback Company');
    rw.close();

    // 2. Create one sale for Tenant A and one sale for Tenant B
    const saleA = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Tenant A Exclusive Buyer',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_name: 'Alpha Service', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
      })
    });
    assert.strictEqual(saleA.status, 201, `Sale A failed: ${saleA.text}`);

    const saleB = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantB.headers,
      body: JSON.stringify({
        customer_name: 'Tenant B Secret Buyer',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_name: 'Beta Service', quantity: 1, gross_rate: 2360, gst_rate: 18 }]
      })
    });
    assert.strictEqual(saleB.status, 201, `Sale B failed: ${saleB.text}`);

    // Confirm GET /api/tally/sync-queue as Tenant A returns ONLY Tenant A's row
    const qA = await h.reqJson(srv.baseUrl, '/api/tally/sync-queue', { headers: tenantA.headers });
    const qB = await h.reqJson(srv.baseUrl, '/api/tally/sync-queue', { headers: tenantB.headers });
    const qAStr = JSON.stringify(qA.json);
    const qBStr = JSON.stringify(qB.json);
    rep.check(
      'GET /api/tally/sync-queue strictly isolates Tenant A vs Tenant B queue rows and XML',
      qA.status === 200 && qA.json?.queue?.length === 1 && qA.json.queue[0].tenant_id === tenantA.tenantId
        && qAStr.includes('Tenant A Exclusive Buyer') && !qAStr.includes('Tenant B Secret Buyer')
        && qB.status === 200 && qB.json?.queue?.length === 1 && qB.json.queue[0].tenant_id === tenantB.tenantId
        && qBStr.includes('Tenant B Secret Buyer') && !qBStr.includes('Tenant A Exclusive Buyer'),
      `qA=${qA.json?.queue?.length}, qB=${qB.json?.queue?.length}`
    );

    // 3. Process queue via HTTP for Tenant A -> ONLY stubA receives POST, stubB receives 0, Tenant B queue stays Pending
    const procA = await h.reqJson(srv.baseUrl, '/api/tally/sync-queue/process', {
      method: 'POST',
      headers: tenantA.headers
    });
    const qBAfterProcA = await h.reqJson(srv.baseUrl, '/api/tally/sync-queue', { headers: tenantB.headers });
    rep.check(
      'POST /api/tally/sync-queue/process for Tenant A posts only to Tenant A tally_url and leaves Tenant B Pending',
      procA.status === 200 && procA.json?.successes === 1
        && stubA.requests.length === 1 && stubA.requests[0].body.includes('Tenant A Exclusive Buyer')
        && stubB.requests.length === 0
        && qBAfterProcA.json?.queue?.[0]?.status === 'Pending',
      `procA=${procA.json?.successes}, stubA=${stubA.requests.length}, stubB=${stubB.requests.length}, bStatus=${qBAfterProcA.json?.queue?.[0]?.status}`
    );

    // 4. Direct processSyncQueue(rawDb, ..., tenantId) & runSyncCycle(rawDb, tenantId) isolation
    const saleA2 = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Tenant A Direct Worker Buyer',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_name: 'Alpha Direct', quantity: 1, gross_rate: 500, gst_rate: 0 }]
      })
    });
    assert.strictEqual(saleA2.status, 201);

    const rawDbHandle = new h.DatabaseSync(ws.dbPath);
    try {
      const directProc = await processSyncQueue(rawDbHandle, stubA.url, 'Alpha Tally Company', tenantA.tenantId);
      const bStillPending = rawDbHandle.prepare("SELECT status FROM sync_queue WHERE tenant_id = ? AND status = 'Pending'").all(tenantB.tenantId);
      rep.check(
        'Direct processSyncQueue(rawDb, url, company, tenantId) processes only Tenant A without touching Tenant B',
        directProc.processed === 1 && directProc.successes === 1 && stubB.requests.length === 0 && bStillPending.length === 1,
        `directProc=${directProc.successes}, stubB=${stubB.requests.length}, bPending=${bStillPending.length}`
      );

      // Test runSyncCycle(rawDbHandle, tenantB.tenantId) processes ONLY Tenant B against stubB
      const cycleB = await runSyncCycle(rawDbHandle, tenantB.tenantId);
      const bAfterCycle = rawDbHandle.prepare("SELECT status FROM sync_queue WHERE tenant_id = ?").get(tenantB.tenantId);
      rep.check(
        'Direct runSyncCycle(rawDb, tenantB) processes Tenant B against stubB using tenant_settings.tally_url',
        cycleB.status === 'COMPLETED' && cycleB.successCount === 1 && stubB.requests.length >= 1 && bAfterCycle?.status === 'Success',
        `cycleB=${cycleB.status}/${cycleB.successCount}, stubBReqs=${stubB.requests.length}, bStatus=${bAfterCycle?.status}`
      );
    } finally {
      rawDbHandle.close();
    }

    // 5. Fallback test: tenant_settings.tally_url is NULL -> falls back cleanly to global settings.tally_url
    const saleFallback = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantFallback.headers,
      body: JSON.stringify({
        customer_name: 'Legacy Fallback Customer',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_name: 'Legacy Item', quantity: 1, gross_rate: 118, gst_rate: 18 }]
      })
    });
    assert.strictEqual(saleFallback.status, 201);
    const pushFallback = await h.reqJson(srv.baseUrl, `/api/sales/${saleFallback.json.saleId}/push-to-tally`, {
      method: 'POST',
      headers: tenantFallback.headers
    });
    rep.check(
      'Unset tenant_settings.tally_url falls back to global settings.tally_url seamlessly',
      pushFallback.status === 200 && pushFallback.json?.success === true
        && stubGlobal.requests.length === 1 && stubGlobal.requests[0].body.includes('Legacy Fallback Customer')
        && stubGlobal.requests[0].body.includes('Global Fallback Company'),
      `push=${pushFallback.json?.success}, globalReqs=${stubGlobal.requests.length}`
    );

    // 6. Migration safety test: legacy sync_queue (no tenant_id) with pre-existing rows + copy of dev DB
    const migDir = path.join(ws.dir, 'mig_check');
    fs.mkdirSync(migDir, { recursive: true });
    const legacyDbPath = path.join(migDir, 'legacy_sync.db');
    const ldb = new h.DatabaseSync(legacyDbPath);
    ldb.exec(`
      CREATE TABLE sync_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        idempotency_key TEXT UNIQUE NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id INTEGER NOT NULL,
        action TEXT NOT NULL DEFAULT 'Create',
        payload_xml TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Pending',
        retry_count INTEGER NOT NULL DEFAULT 0,
        max_retries INTEGER NOT NULL DEFAULT 5,
        error_message TEXT DEFAULT '',
        last_attempt_at TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE tenant_settings (
        tenant_id INTEGER PRIMARY KEY,
        shop_name TEXT DEFAULT 'NITI ENTITY'
      );
      INSERT INTO sync_queue (idempotency_key, entity_type, entity_id, payload_xml) VALUES
        ('OLD-SALE-1', 'sale', 101, '<VOUCHER>OLD1</VOUCHER>'),
        ('OLD-PUR-2', 'purchase', 202, '<VOUCHER>OLD2</VOUCHER>');
      INSERT INTO tenant_settings (tenant_id, shop_name) VALUES (1, 'NITI ENTITY');
    `);
    const qCols = ldb.prepare("PRAGMA table_info('sync_queue')").all().map(c => c.name);
    if (!qCols.includes('tenant_id')) ldb.exec("ALTER TABLE sync_queue ADD COLUMN tenant_id INTEGER NOT NULL DEFAULT 1;");
    const tsCols = ldb.prepare("PRAGMA table_info('tenant_settings')").all().map(c => c.name);
    if (!tsCols.includes('tally_url')) ldb.exec("ALTER TABLE tenant_settings ADD COLUMN tally_url TEXT DEFAULT NULL;");
    if (!tsCols.includes('tally_company')) ldb.exec("ALTER TABLE tenant_settings ADD COLUMN tally_company TEXT DEFAULT NULL;");
    const migratedRows = ldb.prepare('SELECT idempotency_key, tenant_id, payload_xml FROM sync_queue ORDER BY id ASC').all();
    const migTs = ldb.prepare('SELECT tenant_id, tally_url, tally_company FROM tenant_settings WHERE tenant_id = 1').get();
    const icLegacy = ldb.prepare('PRAGMA integrity_check;').get()?.integrity_check;
    const fkLegacy = ldb.prepare('PRAGMA foreign_key_check;').all();
    ldb.close();

    let devCopyOk = true;
    const liveDevDb = path.join(h.ROOT, 'portal_accounting.db');
    if (fs.existsSync(liveDevDb)) {
      const devCopyPath = path.join(migDir, 'dev_copy.db');
      fs.copyFileSync(liveDevDb, devCopyPath);
      const ddb = new h.DatabaseSync(devCopyPath);
      const dQCols = ddb.prepare("PRAGMA table_info('sync_queue')").all().map(c => c.name);
      if (!dQCols.includes('tenant_id')) ddb.exec("ALTER TABLE sync_queue ADD COLUMN tenant_id INTEGER NOT NULL DEFAULT 1;");
      const dIc = ddb.prepare('PRAGMA integrity_check;').get()?.integrity_check;
      const dFk = ddb.prepare('PRAGMA foreign_key_check;').all();
      devCopyOk = dIc === 'ok' && dFk.length === 0 && ddb.prepare("PRAGMA table_info('sync_queue')").all().some(c => c.name === 'tenant_id');
      ddb.close();
    }

    rep.check(
      'Migration ALTER TABLE assigns tenant_id=1 to pre-existing rows with zero data loss and clean integrity/FK checks',
      migratedRows.length === 2 && migratedRows.every(r => r.tenant_id === 1 && r.payload_xml.includes('<VOUCHER>'))
        && migTs && migTs.tally_url === null && migTs.tally_company === null
        && icLegacy === 'ok' && fkLegacy.length === 0 && devCopyOk,
      `rows=${migratedRows.length}, ic=${icLegacy}, fk=${fkLegacy.length}, devCopy=${devCopyOk}`
    );

    assert.strictEqual(rep.summary().failed, 0);
    return rep.summary();
  } finally {
    if (stubA) await stubA.close();
    if (stubB) await stubB.close();
    if (stubGlobal) await stubGlobal.close();
    if (srv) await srv.stop();
    h.cleanupWorkspace(ws);
  }
}

if (require.main === module) {
  run().catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { run };
