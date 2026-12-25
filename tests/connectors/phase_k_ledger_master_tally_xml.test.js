// tests/connectors/phase_k_ledger_master_tally_xml.test.js
// Regression Suite: Phase K - Tally Ledger Master, Custom Parent Groups, Create/Alter XML, Inline Party Picker & Invoice Modes
const assert = require('node:assert');
const http = require('node:http');
const h = require('../helpers/isolatedHarness');

async function startStubTallyServer(handler) {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c.toString(); });
    req.on('end', () => handler(req, res, body));
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise(resolve => srv.close(resolve))
  };
}

async function registerTenant(baseUrl, businessName, username, opts = {}) {
  const res = await h.reqJson(baseUrl, '/api/tenants/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_name: businessName,
      full_name: 'Phase K Tester',
      username,
      password: 'PhaseKPassword#2026!',
      state_name: 'Assam',
      industry_type: 'service_provider',
      gst_regime: 'regular_gst',
      accounting_mode: opts.accounting_mode || 'hybrid',
      accounting_software: opts.accounting_software || 'tally'
    })
  });
  assert.strictEqual(res.status, 201, `Tenant register failed: ${res.text}`);
  return {
    tenantId: res.json.user.tenant_id,
    headers: { 'Authorization': `Bearer ${res.json.token}`, 'Content-Type': 'application/json' }
  };
}

async function run() {
  const rep = h.createReporter('Phase K Ledger Master & Tally XML');
  const ws = h.createIsolatedWorkspace('phase-k-');
  let srv = null;
  let stubTally = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    let lastTallyPayload = '';
    stubTally = await startStubTallyServer((req, res, body) => {
      lastTallyPayload = body;
      res.writeHead(200, { 'Content-Type': 'text/xml;charset=utf-8' });
      res.end('<RESPONSE><CREATED>5</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>');
    });

    const tenantA = await registerTenant(srv.baseUrl, 'Assam Portal Biz', 'tenant_a_k', { accounting_software: 'tally' });
    const tenantB = await registerTenant(srv.baseUrl, 'External SaaS Biz', 'tenant_b_k', { accounting_software: 'universal', accounting_mode: 'built_in' });

    await h.reqJson(srv.baseUrl, '/api/accounting/connectors/config', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        provider_id: 'tally',
        credentials: { tally_url: stubTally.url, tally_company: 'Assam Portal Biz' },
        sync_direction: 'push'
      })
    });

    // 1. Default clean tenant starts with standard 20 accounts and NO NITI-specific ledgers
    const coaInitA = await h.reqJson(srv.baseUrl, '/api/accounting/coa', { headers: tenantA.headers });
    const coaInitB = await h.reqJson(srv.baseUrl, '/api/accounting/coa', { headers: tenantB.headers });
    const hasNitiByDefaultB = (coaInitB.json.accounts || []).some(a => a.account_name === 'CSC Wallet' || a.account_name === 'Rouding Off');
    rep.check(
      'New tenants start with clean standard COA without forcing NITI ENTITY ledgers',
      coaInitA.status === 200 && coaInitB.status === 200 && !hasNitiByDefaultB,
      `A_count=${coaInitA.json?.accounts?.length}, B_has_niti=${hasNitiByDefaultB}`
    );

    // 2. Opt-in NITI Tally Preset seeds exact NITI ENTITY ledgers for Tenant A only
    const seedRes = await h.reqJson(srv.baseUrl, '/api/accounting/ledgers/seed-preset', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({})
    });
    const coaAfterSeedA = await h.reqJson(srv.baseUrl, '/api/accounting/coa', { headers: tenantA.headers });
    const coaAfterSeedB = await h.reqJson(srv.baseUrl, '/api/accounting/coa', { headers: tenantB.headers });
    const aHasRouding = (coaAfterSeedA.json.accounts || []).some(a => a.account_name === 'Rouding Off');
    const aHasCsc = (coaAfterSeedA.json.accounts || []).some(a => a.account_name === 'CSC Wallet');
    const bStillClean = !(coaAfterSeedB.json.accounts || []).some(a => a.account_name === 'CSC Wallet');
    rep.check(
      'Opt-in Tally preset seeds exact NITI ledgers only for invoking tenant',
      seedRes.status === 200 && seedRes.json.success && aHasRouding && aHasCsc && bStillClean,
      `seededLedgers=${seedRes.json?.seededLedgers}, aHasRouding=${aHasRouding}, bStillClean=${bStillClean}`
    );

    // 3. Create Custom nested Parent Group & Registered Interstate Debtor Ledger
    const debtorsGroup = coaAfterSeedA.json.groups.find(g => /debtor/i.test(g.name));
    assert(debtorsGroup, 'Debtors group missing');
    const cgRes = await h.reqJson(srv.baseUrl, '/api/accounting/ledger-groups', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({ name: 'Assam Corporate Clients', parent_group_id: debtorsGroup.id })
    });
    const customGrpId = cgRes.json?.group?.id;

    const regDebtorRes = await h.reqJson(srv.baseUrl, '/api/accounting/coa', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        account_name: 'Mumbai Tech Pvt Ltd',
        group_id: customGrpId,
        opening_balance: 1500,
        opening_dr_cr: 'DR',
        state: 'Maharashtra',
        gstin: '27AAAAA0000A1Z5',
        phone: '9876543210',
        address: 'Andheri East, Mumbai'
      })
    });

    const quickUnregRes = await h.reqJson(srv.baseUrl, '/api/accounting/quick-ledger', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        account_name: 'Guwahati Local Agency',
        party_type: 'debtor',
        state: 'Assam',
        phone: '9954000001'
      })
    });
    const custListA = await h.reqJson(srv.baseUrl, '/api/customers', { headers: tenantA.headers });
    const syncedCustomer = (custListA.json || []).find(c => c.name === 'Guwahati Local Agency');

    rep.check(
      'Custom nested Parent Group + Debtor Ledger (with GSTIN/State) + Quick-Ledger customer sync work',
      cgRes.status === 201 && cgRes.json.group.is_custom === 1 && cgRes.json.group.primary_nature === 'Asset'
        && regDebtorRes.status === 201 && regDebtorRes.json.ledger.gstin === '27AAAAA0000A1Z5'
        && quickUnregRes.status === 201 && Boolean(syncedCustomer),
      `cg=${cgRes.status}, regDebtor=${regDebtorRes.status}, quick=${quickUnregRes.status}, custSync=${Boolean(syncedCustomer)}`
    );

    // 4. First Export -> ACTION="Create", <GROUP NAME="Assam Corporate Clients">, <PARTYGSTIN>, <ISGSTREGISTERED>Yes</ISGSTREGISTERED>
    const exp1 = await h.reqJson(srv.baseUrl, '/api/accounting/ledgers/export-xml', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({})
    });
    const xml1 = exp1.json?.xml || '';
    const hasCustomGroupXml = xml1.includes('<GROUP NAME="Assam Corporate Clients" ACTION="Create">');
    const hasRegLedgerCreate = xml1.includes('<LEDGER NAME="Mumbai Tech Pvt Ltd" ACTION="Create">');
    const hasPartyGstinTag = xml1.includes('<PARTYGSTIN>27AAAAA0000A1Z5</PARTYGSTIN>') && xml1.includes('<ISGSTREGISTERED>Yes</ISGSTREGISTERED>');
    const hasOpenBal = xml1.includes('<OPENINGBALANCE>-1500.00</OPENINGBALANCE>');
    const hasUnregFlag = xml1.includes('<LEDGER NAME="Guwahati Local Agency" ACTION="Create">') && xml1.includes('<ISGSTREGISTERED>No</ISGSTREGISTERED>');

    rep.check(
      'Initial Tally Master XML export uses ACTION="Create", custom <GROUP>, <OPENINGBALANCE>, <PARTYGSTIN>, <ISGSTREGISTERED>',
      exp1.status === 200 && exp1.json.createCount > 0 && exp1.json.alterCount === 0
        && hasCustomGroupXml && hasRegLedgerCreate && hasPartyGstinTag && hasOpenBal && hasUnregFlag,
      `create=${exp1.json?.createCount}, alter=${exp1.json?.alterCount}, grp=${hasCustomGroupXml}, gstin=${hasPartyGstinTag}, open=${hasOpenBal}`
    );

    // 5. Push Masters to Tally -> subsequent export automatically switches to ACTION="Alter" for synced ledgers & Tenant B unaffected
    const pushRes = await h.reqJson(srv.baseUrl, '/api/accounting/ledgers/push-to-tally', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({})
    });
    const exp2 = await h.reqJson(srv.baseUrl, '/api/accounting/ledgers/export-xml', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({})
    });
    const expB = await h.reqJson(srv.baseUrl, '/api/accounting/ledgers/export-xml', {
      method: 'POST',
      headers: tenantB.headers,
      body: JSON.stringify({})
    });
    const xml2 = exp2.json?.xml || '';
    const hasRegLedgerAlter = xml2.includes('<LEDGER NAME="Mumbai Tech Pvt Ltd" ACTION="Alter">');
    const bXmlZeroAlter = expB.json.alterCount === 0 && !expB.json.xml.includes('Mumbai Tech Pvt Ltd');

    rep.check(
      'Push Masters marks ledgers synced so next export flips to ACTION="Alter" while Tenant B stays isolated',
      pushRes.status === 200 && pushRes.json.success === true && lastTallyPayload.includes('<REPORTNAME>All Masters</REPORTNAME>')
        && exp2.json.createCount === 0 && exp2.json.alterCount === exp1.json.createCount && hasRegLedgerAlter && bXmlZeroAlter,
      `synced=${pushRes.json?.syncedCount}, alter2=${exp2.json?.alterCount}, regAlter=${hasRegLedgerAlter}, bIsolated=${bXmlZeroAlter}`
    );

    // 6. Edit Ledger via PUT /api/accounting/coa/:id preserves Alter status
    const editRes = await h.reqJson(srv.baseUrl, `/api/accounting/coa/${regDebtorRes.json.ledger.id}`, {
      method: 'PUT',
      headers: tenantA.headers,
      body: JSON.stringify({ opening_balance: 2500, opening_dr_cr: 'CR', phone: '9876500000' })
    });
    rep.check(
      'Editing a Ledger updates opening balance/contact while preserving tally_synced Alter mode',
      editRes.status === 200 && editRes.json.ledger.opening_balance === 2500 && editRes.json.ledger.opening_dr_cr === 'CR' && editRes.json.ledger.tally_synced === 1,
      `status=${editRes.status}, open=${editRes.json?.ledger?.opening_balance}, synced=${editRes.json?.ledger?.tally_synced}`
    );

    // 7. Service sale vs Goods sale Tally XML + Auto-interstate IGST lookup from party ledger state
    const svcSaleRes = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Mumbai Tech Pvt Ltd',
        payment_mode: 'Due',
        pricing_type: 'inclusive',
        items: [{ service_name: 'GST Filing Service', sac_code: '999799', item_type: 'service', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
      })
    });

    const goodsSaleRes = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Guwahati Local Agency',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_name: 'Photo Paper', sac_code: '4802', item_type: 'good', quantity: 2, gross_rate: 236, gst_rate: 18 }]
      })
    });

    const ro = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const svcQueue = ro.prepare("SELECT payload_xml FROM sync_queue WHERE tenant_id = ? AND entity_type = 'sale' AND entity_id = ?").get(tenantA.tenantId, svcSaleRes.json.saleId);
    const goodsQueue = ro.prepare("SELECT payload_xml FROM sync_queue WHERE tenant_id = ? AND entity_type = 'sale' AND entity_id = ?").get(tenantA.tenantId, goodsSaleRes.json.saleId);
    const svcSaleRow = ro.prepare('SELECT is_interstate, igst_amount, cgst_amount, sgst_amount FROM sales WHERE id = ?').get(svcSaleRes.json.saleId);
    ro.close();

    const isSvcAccountingVoucher = Boolean(svcQueue?.payload_xml)
      && svcQueue.payload_xml.includes('OBJVIEW="Accounting Voucher View"')
      && svcQueue.payload_xml.includes('<VCHENTRYMODE>Accounting Invoice</VCHENTRYMODE>')
      && svcQueue.payload_xml.includes('<ALLLEDGERENTRIES.LIST>')
      && !svcQueue.payload_xml.includes('<ALLINVENTORYENTRIES.LIST>');
    const isGoodsItemInvoice = Boolean(goodsQueue?.payload_xml)
      && goodsQueue.payload_xml.includes('<VCHENTRYMODE>Item Invoice</VCHENTRYMODE>')
      && goodsQueue.payload_xml.includes('<ALLINVENTORYENTRIES.LIST>');
    const isInterstateFromLedger = svcSaleRow && svcSaleRow.is_interstate === 1 && svcSaleRow.igst_amount === 180 && svcSaleRow.cgst_amount === 0;

    // Combined export with vouchers
    const combinedExp = await h.reqJson(srv.baseUrl, '/api/accounting/ledgers/export-xml', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({ include_vouchers: true })
    });
    const hasCombinedBoth = (combinedExp.json?.xml || '').includes('<LEDGER ') && (combinedExp.json?.xml || '').includes('<VOUCHER ');

    rep.check(
      'Service sales emit Accounting Invoice XML, Goods emit Item Invoice XML, ledger State drives IGST, & combined XML includes both',
      svcSaleRes.status === 201 && goodsSaleRes.status === 201 && isSvcAccountingVoucher && isGoodsItemInvoice && isInterstateFromLedger && hasCombinedBoth,
      `svcAcct=${isSvcAccountingVoucher}, goodsItem=${isGoodsItemInvoice}, igstFromLedger=${isInterstateFromLedger}, combined=${hasCombinedBoth}`
    );

    assert.strictEqual(rep.summary().failed, 0);
    return rep.summary();
  } finally {
    if (stubTally) await stubTally.close();
    if (srv) await srv.stop();
    h.cleanupWorkspace(ws);
  }
}

if (require.main === module) {
  run().catch(err => { console.error(err); process.exit(1); });
}

module.exports = { run };
