// tests/accounting/credit_debit_note_validation.test.js
// Regression Suite: Source-Document Validation for Credit & Debit Notes + Customer ID Balance & GST Ledger Accuracy
const assert = require('node:assert');
const path = require('node:path');
const h = require('../helpers/isolatedHarness');
const { computeTrialBalance } = require(path.join(h.ROOT, 'accountingEngine'));

async function registerTenant(baseUrl, businessName, username, state = 'Assam') {
  const res = await h.reqJson(baseUrl, '/api/tenants/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_name: businessName,
      full_name: 'Note Tester',
      username,
      password: 'NoteTestPassword#2026!',
      state_name: state,
      industry_type: 'retail_shop',
      gst_regime: 'regular_gst',
      accounting_mode: 'built_in'
    })
  });
  assert.strictEqual(res.status, 201, `Tenant register failed: ${res.text}`);
  return {
    tenantId: res.json.user.tenant_id,
    headers: { 'Authorization': `Bearer ${res.json.token}`, 'Content-Type': 'application/json' }
  };
}

async function run() {
  const rep = h.createReporter('Credit & Debit Note Source Validation');
  const ws = h.createIsolatedWorkspace('cdn-val-');
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    const tenantA = await registerTenant(srv.baseUrl, 'Alpha Note Traders', 'alpha_notes', 'Assam');
    const tenantB = await registerTenant(srv.baseUrl, 'Beta Note Traders', 'beta_notes', 'Assam');

    // Create a customer in Tenant A with an initial balance & credit sale, plus a linked sales.customer_id row
    const custRes = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({ name: 'Guwahati Credit Client', phone: '9864055111', state: 'Assam' })
    });
    assert.strictEqual(custRes.status, 201);
    const custIdA = custRes.json.id || custRes.json.customerId;

    // Intrastate Credit Sale in Tenant A (total = 1180: taxable 1000, CGST 90, SGST 90)
    const intraSaleA = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Guwahati Credit Client',
        customer_state: 'Assam',
        payment_mode: 'Due',
        items: [{ service_name: 'Intra Consulting', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
      })
    });
    assert.strictEqual(intraSaleA.status, 201);
    const intraSaleIdA = intraSaleA.json.saleId;

    // Explicitly bind sales.customer_id = custIdA in isolated DB (as quotation conversion / linked invoices do)
    const linkDb = new h.DatabaseSync(ws.dbPath);
    linkDb.prepare('UPDATE sales SET customer_id = ? WHERE id = ?').run(custIdA, intraSaleIdA);
    linkDb.close();

    // Interstate Credit Sale in Tenant A (total = 2360: taxable 2000, IGST 360)
    const interSaleA = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Meghalaya Inter Client',
        customer_state: 'Meghalaya',
        is_interstate: 1,
        payment_mode: 'Due',
        items: [{ service_name: 'Inter Equipment', quantity: 2, gross_rate: 1180, gst_rate: 18 }]
      })
    });
    assert.strictEqual(interSaleA.status, 201);
    const interSaleIdA = interSaleA.json.saleId;

    // Purchase in Tenant A (total = 1180: taxable 1000, CGST 90, SGST 90, IGST 0)
    const purA = await h.reqJson(srv.baseUrl, '/api/purchases', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        bill_no: 'PUR-CDN-01',
        bill_date: '2026-12-10',
        vendor_name: 'Eastern Supplier',
        payment_mode: 'Due',
        taxable_amount: 1000,
        gst_rate: 18,
        itc_eligible: 1
      })
    });
    assert.strictEqual(purA.status, 201);
    const purIdA = purA.json.purchaseId;

    // Sale in Tenant B for cross-tenant probe
    const saleB = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantB.headers,
      body: JSON.stringify({
        customer_name: 'Beta Buyer',
        customer_state: 'Assam',
        payment_mode: 'Cash',
        items: [{ service_name: 'Beta Item', quantity: 1, gross_rate: 590, gst_rate: 18 }]
      })
    });
    assert.strictEqual(saleB.status, 201);
    const saleIdB = saleB.json.saleId;

    const countNotesA = () => {
      const ro = new h.DatabaseSync(ws.dbPath, { readOnly: true });
      const n = ro.prepare('SELECT COUNT(*) as c FROM credit_debit_notes WHERE tenant_id = ?').get(tenantA.tenantId).c;
      const je = ro.prepare("SELECT COUNT(*) as c FROM journal_entries WHERE tenant_id = ? AND source_type IN ('credit_note', 'debit_note')").get(tenantA.tenantId).c;
      ro.close();
      return { n, je };
    };

    // 1. Nonexistent original_invoice_id -> 400, nothing posted
    const missingInvNote = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        note_type: 'credit_note',
        party_name: 'Guwahati Credit Client',
        original_invoice_id: 999999,
        taxable_amount: 100,
        cgst_amount: 9,
        sgst_amount: 9,
        reason: 'Nonexistent invoice'
      })
    });
    const after1 = countNotesA();
    rep.check(
      'Credit note referencing nonexistent original_invoice_id rejected (400, nothing posted)',
      missingInvNote.status === 400 && after1.n === 0 && after1.je === 0,
      `status=${missingInvNote.status}, err=${missingInvNote.json?.error}`
    );

    // 2. Cross-tenant original_invoice_id -> 400, nothing posted
    const crossTenantNote = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        note_type: 'credit_note',
        party_name: 'Beta Buyer',
        original_invoice_id: saleIdB,
        taxable_amount: 100,
        cgst_amount: 9,
        sgst_amount: 9,
        reason: 'Cross-tenant invoice attempt'
      })
    });
    const after2 = countNotesA();
    rep.check(
      'Credit note referencing another tenant invoice ID rejected (400, nothing posted)',
      crossTenantNote.status === 400 && after2.n === 0 && after2.je === 0,
      `status=${crossTenantNote.status}, err=${crossTenantNote.json?.error}`
    );

    // 3. Partial valid credit note (590) -> 201, followed by second note exceeding remaining value (600 > 590) -> 400
    // Pass deliberately mismatched party_name to prove balance_due updates via original invoice's customer_id!
    const validIntraNote = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        note_type: 'credit_note',
        party_name: 'Mismatched Label Name',
        original_invoice_id: intraSaleIdA,
        taxable_amount: 500,
        cgst_amount: 45,
        sgst_amount: 45,
        reason: 'Valid partial intrastate return',
        settlement_mode: 'Due'
      })
    });
    const exceedRemainNote = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        note_type: 'credit_note',
        party_name: 'Guwahati Credit Client',
        original_invoice_id: intraSaleIdA,
        taxable_amount: 508.47,
        cgst_amount: 45.76,
        sgst_amount: 45.77, // total 600 > remaining 590
        reason: 'Exceeds remaining invoice value'
      })
    });
    rep.check(
      'Second credit note exceeding remaining invoice value (590 remaining vs 600 requested) rejected (400)',
      validIntraNote.status === 201 && exceedRemainNote.status === 400 && /remaining invoice/i.test(exceedRemainNote.json?.error || ''),
      `partial=${validIntraNote.status}, exceed=${exceedRemainNote.status}(${exceedRemainNote.json?.error})`
    );

    // 4. Credit note against interstate sale submitted with CGST/SGST instead of IGST -> 400
    const badTaxInterNote = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        note_type: 'credit_note',
        party_name: 'Meghalaya Inter Client',
        original_invoice_id: interSaleIdA,
        taxable_amount: 500,
        cgst_amount: 45,
        sgst_amount: 45,
        igst_amount: 0,
        reason: 'Wrong intrastate tax on interstate invoice'
      })
    });
    // Also valid interstate credit note (IGST only: taxable 500, igst 90) -> 201
    const validInterNote = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        note_type: 'credit_note',
        party_name: 'Meghalaya Inter Client',
        original_invoice_id: interSaleIdA,
        taxable_amount: 500,
        cgst_amount: 0,
        sgst_amount: 0,
        igst_amount: 90,
        reason: 'Valid interstate return'
      })
    });
    rep.check(
      'Interstate invoice rejects CGST/SGST credit note (400) & accepts valid IGST credit note (201)',
      badTaxInterNote.status === 400 && /interstate/i.test(badTaxInterNote.json?.error || '') && validInterNote.status === 201,
      `badTax=${badTaxInterNote.status}, validInter=${validInterNote.status}`
    );

    // 5. Verify customer balance_due updated via customer_id (1180 - 590 = 590) AND GST ledgers via computeTrialBalance
    const custAfter = await h.reqJson(srv.baseUrl, '/api/customers', { headers: tenantA.headers });
    const custRowA = custAfter.json.find(c => c.id === custIdA);
    const tbDb = new h.DatabaseSync(ws.dbPath);
    const tb = computeTrialBalance(tbDb, tenantA.tenantId);
    tbDb.close();
    // Intrastate Sale CGST Cr 90 - CN Dr 45 = Cr 45; SGST Cr 90 - CN Dr 45 = Cr 45; Interstate Sale IGST Cr 360 - CN Dr 90 = Cr 270
    const netOutCgst = tb.accounts.find(a => a.sub_type === 'output_cgst')?.credit || 0;
    const netOutSgst = tb.accounts.find(a => a.sub_type === 'output_sgst')?.credit || 0;
    const netOutIgst = tb.accounts.find(a => a.sub_type === 'output_igst')?.credit || 0;
    rep.check(
      'Customer balance_due updated via customer_id (1180->590) & Output CGST/SGST/IGST ledgers debited cleanly',
      custRowA?.balance_due === 590
        && tb.is_balanced === true
        && netOutCgst === 45
        && netOutSgst === 45
        && netOutIgst === 270,
      `bal=${custRowA?.balance_due}, cgst=${netOutCgst}, sgst=${netOutSgst}, igst=${netOutIgst}, balanced=${tb.is_balanced}`
    );

    // 6. Debit note exceeding original purchase's cgst_amount alone (even though total 200 <= purchase total 1180) -> 400
    const badPurCgstNote = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        note_type: 'debit_note',
        party_name: 'Eastern Supplier',
        original_purchase_id: purIdA,
        taxable_amount: 100,
        cgst_amount: 100, // exceeds purchase cgst_amount (90), total 200 <= 1180
        sgst_amount: 0,
        igst_amount: 0,
        reason: 'CGST component over-claim'
      })
    });
    const validPurNote = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        note_type: 'debit_note',
        party_name: 'Eastern Supplier',
        original_purchase_id: purIdA,
        taxable_amount: 500,
        cgst_amount: 45,
        sgst_amount: 45,
        reason: 'Valid partial purchase debit note'
      })
    });
    rep.check(
      'Debit note exceeding purchase CGST component alone rejected (400), while valid partial debit note succeeds (201)',
      badPurCgstNote.status === 400 && /CGST/i.test(badPurCgstNote.json?.error || '') && validPurNote.status === 201,
      `badPurCgst=${badPurCgstNote.status}(${badPurCgstNote.json?.error}), validPur=${validPurNote.status}`
    );

    // 7. Standalone manual note (no original_invoice_id or original_purchase_id) still succeeds (201) and updates balance_due via party_name fallback
    const standaloneNote = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        note_type: 'credit_note',
        party_name: 'Guwahati Credit Client',
        taxable_amount: 76.27,
        cgst_amount: 6.86,
        sgst_amount: 6.87, // total = 90
        reason: 'Manual standalone rebate'
      })
    });
    const custAfterStandalone = await h.reqJson(srv.baseUrl, '/api/customers', { headers: tenantA.headers });
    const finalCustBal = custAfterStandalone.json.find(c => c.id === custIdA)?.balance_due;
    rep.check(
      'Standalone credit note without original source ID succeeds (201) and applies party_name fallback balance update',
      standaloneNote.status === 201 && finalCustBal === 500,
      `status=${standaloneNote.status}, finalBal=${finalCustBal}`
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
