// tests/accounting/phase_n_unified_catalogue_gstr.test.js
// Regression Suite: Phase N - Unified Service/Goods Master Catalogue, Pending HSN Warnings,
// Bulk Re-categorize (Future-Only) + SAC History, Master Selection & GSTR-1/3B Pass-Through Exclusion
const assert = require('node:assert');
const h = require('../helpers/isolatedHarness');
const { buildGstr1Json } = require('../../accountingConnectors');

async function registerTenant(baseUrl, businessName, username) {
  const res = await h.reqJson(baseUrl, '/api/tenants/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_name: businessName,
      full_name: 'Phase N Tester',
      username,
      password: 'PhaseNPassword#2026!',
      state_name: 'Assam',
      industry_type: 'retail_shop',
      gst_regime: 'regular_gst',
      accounting_mode: 'built_in',
      accounting_software: 'universal'
    })
  });
  assert.strictEqual(res.status, 201, `Tenant register failed: ${res.text}`);
  return {
    tenantId: res.json.user.tenant_id,
    headers: { 'Authorization': `Bearer ${res.json.token}`, 'Content-Type': 'application/json' }
  };
}

async function run() {
  const rep = h.createReporter('Phase N Unified Catalogue & GSTR-1/3B');
  const ws = h.createIsolatedWorkspace('phase-n-');
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    const tenantA = await registerTenant(srv.baseUrl, 'Unified Cat Biz', 'tenant_a_n');
    const tenantB = await registerTenant(srv.baseUrl, 'Other Tenant Biz', 'tenant_b_n');

    // 1. Explicit seed creates all 47 specified Service & Goods items cleanly & isolates Tenant B
    const beforeA = await h.reqJson(srv.baseUrl, '/api/catalogue', { headers: tenantA.headers });
    const beforeB = await h.reqJson(srv.baseUrl, '/api/catalogue', { headers: tenantB.headers });
    const initCountA = Array.isArray(beforeA.json) ? beforeA.json.length : 0;
    const initCountB = Array.isArray(beforeB.json) ? beforeB.json.length : 0;

    const seedRes = await h.reqJson(srv.baseUrl, '/api/catalogue/seed-preset', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({})
    });
    const seedRes2 = await h.reqJson(srv.baseUrl, '/api/catalogue/seed-preset', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({})
    });
    const listA = await h.reqJson(srv.baseUrl, '/api/catalogue?format=full', { headers: tenantA.headers });
    const listB = await h.reqJson(srv.baseUrl, '/api/catalogue', { headers: tenantB.headers });
    const itemsA = listA.json?.items || [];

    const gstReturnItem = itemsA.find(x => x.name === 'GST Return Filing Assistance');
    const printingItem = itemsA.find(x => x.name === 'Printing Services');
    const xeroxItem = itemsA.find(x => x.name === 'Photocopy/Xerox');
    const photoItem = itemsA.find(x => x.name === 'Passport-size Photographs');
    const photoEditItem = itemsA.find(x => x.name === 'Photo Editing & Background Removal');
    const pendingGoods = itemsA.filter(x => x.item_type === 'good' && x.hsn_pending_verification === 1);
    const bHasSeeded = (listB.json || []).some(x => x.name === 'NEHU PhD Application Form Filling');

    rep.check(
      'Unified Master Catalogue seeds all 47 items with exact SAC codes, CA review flag, pending HSN flags & tenant isolation',
      seedRes.status === 200 && seedRes.json.seededCount === 47 && seedRes2.json.seededCount === 0
        && itemsA.length === initCountA + 47 && Array.isArray(listB.json) && listB.json.length === initCountB && !bHasSeeded
        && gstReturnItem?.ca_verify_note === 'Verify with CA — may be 998222'
        && printingItem?.sac_code === '998912' && xeroxItem?.sac_code === '998595'
        && photoItem?.sac_code === '998381' && photoEditItem?.sac_code === '998385'
        && pendingGoods.length === 8,
      `seeded=${seedRes.json?.seededCount}, itemsA=${itemsA.length}(+${itemsA.length - initCountA}), bLen=${listB.json?.length}, pendingGoods=${pendingGoods.length}`
    );

    // 2. Confirming HSN on Goods clears hsn_pending_verification warning + Price edit works in-app
    const photoPaper = pendingGoods.find(g => g.name === 'Photo Paper');
    assert(photoPaper, 'Photo Paper missing from seed');
    const updPaperRes = await h.reqJson(srv.baseUrl, `/api/catalogue/${photoPaper.id}`, {
      method: 'PUT',
      headers: tenantA.headers,
      body: JSON.stringify({ hsn_sac_code: '4802', default_gross_price: 236, purchase_price: 150 })
    });
    await h.reqJson(srv.baseUrl, '/api/items/stock-adjust', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({ service_id: photoPaper.id, quantity: 10, movement_type: 'INWARD_ADJUST', notes: 'Opening rim stock' })
    });

    const pendingAfterRes = await h.reqJson(srv.baseUrl, '/api/catalogue?pending_hsn=1', { headers: tenantA.headers });
    const allAfterUpd = await h.reqJson(srv.baseUrl, '/api/catalogue', { headers: tenantA.headers });
    const photoPaperUpdated = (allAfterUpd.json || []).find(x => x.id === photoPaper.id);

    rep.check(
      'Confirming HSN code clears Pending HSN badge, updates default selling price & pending_hsn filter excludes confirmed items',
      updPaperRes.status === 200 && photoPaperUpdated?.hsn_pending_verification === 0
        && photoPaperUpdated?.sac_code === '4802' && photoPaperUpdated?.default_gross_price === 236
        && (pendingAfterRes.json || []).length === 7,
      `pendingFlag=${photoPaperUpdated?.hsn_pending_verification}, sac=${photoPaperUpdated?.sac_code}, remainingPending=${pendingAfterRes.json?.length}`
    );

    // 3. Strict master validation + Auto-fill SAC/GST + Editable price + Physical stock deduction
    const freeTextRejected = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Walk in Customer',
        payment_mode: 'Cash',
        strict_catalogue: true,
        items: [{ service_name: 'Random Free Text Service', quantity: 1, gross_rate: 100 }]
      })
    });

    // Historical sale BEFORE bulk re-categorize (uses Printing Services SAC 998912, editable price 118)
    const histSaleRes = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Walk in Customer',
        invoice_date: '2026-12-10',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        strict_catalogue: true,
        items: [
          { service_id: printingItem.id, quantity: 1, gross_rate: 118 },
          { service_id: photoPaper.id, quantity: 2, gross_rate: 236 }
        ]
      })
    });

    rep.check(
      'Strict catalogue rejects free-text items (400 MASTER_ITEM_REQUIRED), auto-fills SAC/GST, allows editable rate & deducts Goods stock',
      freeTextRejected.status === 400 && freeTextRejected.json?.code === 'MASTER_ITEM_REQUIRED' && histSaleRes.status === 201,
      `freeText=${freeTextRejected.status}/${freeTextRejected.json?.code}, histSale=${histSaleRes.status}`
    );

    // 4. Bulk Re-categorize SAC (e.g. create an item with SAC 997157 and bulk-change to 997161) -> Future only + sac_rate_history
    const insInsRes = await h.reqJson(srv.baseUrl, '/api/catalogue', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        name: 'Motor Insurance Assistance',
        item_type: 'service',
        category: 'Business Digital Services',
        sac_code: '997157',
        gst_rate: 18,
        default_gross_price: 590
      })
    });
    assert.strictEqual(insInsRes.status, 201);

    const insHistSale = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Walk in Customer',
        invoice_date: '2026-12-11',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_id: insInsRes.json.id, quantity: 1, gross_rate: 590 }]
      })
    });
    assert.strictEqual(insHistSale.status, 201);

    const bulkRes = await h.reqJson(srv.baseUrl, '/api/catalogue/bulk-recategorize', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        from_sac_code: '997157',
        to_sac_code: '997161',
        reason: 'CA review SAC correction'
      })
    });

    const insFutureSale = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Walk in Customer',
        invoice_date: '2026-12-15',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [{ service_id: insInsRes.json.id, quantity: 1, gross_rate: 590 }]
      })
    });
    assert.strictEqual(insFutureSale.status, 201);

    const histCheck = await h.reqJson(srv.baseUrl, '/api/catalogue/sac-history', { headers: tenantA.headers });
    const ro = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const oldSaleItem = ro.prepare('SELECT sac_code FROM sale_items WHERE sale_id = ?').get(insHistSale.json.saleId);
    const newSaleItem = ro.prepare('SELECT sac_code FROM sale_items WHERE sale_id = ?').get(insFutureSale.json.saleId);
    const stockAfterSale = ro.prepare('SELECT stock_quantity FROM services WHERE id = ?').get(photoPaper.id);
    ro.close();

    rep.check(
      'Bulk Re-categorize updates SAC for future entries & logs sac_rate_history without altering historical invoices (plus stock deducted)',
      bulkRes.status === 200 && bulkRes.json.updatedCount === 1
        && oldSaleItem?.sac_code === '997157' && newSaleItem?.sac_code === '997161'
        && (histCheck.json?.history || []).some(hRow => hRow.old_sac_code === '997157' && hRow.new_sac_code === '997161')
        && stockAfterSale?.stock_quantity === 8,
      `oldSac=${oldSaleItem?.sac_code}, newSac=${newSaleItem?.sac_code}, histCount=${histCheck.json?.history?.length}, stock=${stockAfterSale?.stock_quantity}`
    );

    // 5. Pass-through govt fee item excluded from GSTR-1 & GSTR-3B + HSN Summary auto-grouping + ITC Net Payable + CSV Export
    const ptItemRes = await h.reqJson(srv.baseUrl, '/api/catalogue', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        name: 'Govt Statutory Challan Pass-Through',
        item_type: 'service',
        category: 'Government Portal & Application Facilitation',
        sac_code: 'PASS-THRU',
        gst_rate: 0,
        default_gross_price: 500,
        is_pass_through: 1
      })
    });
    assert.strictEqual(ptItemRes.status, 201);

    // Sale with 100 taxable fee (18% GST -> 118 total) + 500 pass-through challan
    const mixedSaleRes = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        customer_name: 'Walk in Customer',
        invoice_date: '2026-12-16',
        payment_mode: 'Cash',
        pricing_type: 'inclusive',
        items: [
          { service_id: printingItem.id, quantity: 1, gross_rate: 118 },
          { service_id: ptItemRes.json.id, quantity: 1, gross_rate: 500 }
        ]
      })
    });
    assert.strictEqual(mixedSaleRes.status, 201);

    // Input ITC purchase (taxable 500, 18% GST = 90 total ITC -> 45 CGST + 45 SGST)
    const itcPurRes = await h.reqJson(srv.baseUrl, '/api/purchases', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        bill_no: 'PUR-N-1',
        bill_date: '2026-12-16',
        vendor_name: 'Paper Distributor',
        category: 'Purchase Goods',
        payment_mode: 'Bank',
        taxable_amount: 500,
        gst_rate: 18,
        itc_eligible: 1
      })
    });
    assert.strictEqual(itcPurRes.status, 201);

    const gstr1Res = await h.reqJson(srv.baseUrl, '/api/reports/gstr1?from=2026-12-01&to=2026-12-31', { headers: tenantA.headers });
    const gstr3bRes = await h.reqJson(srv.baseUrl, '/api/reports/gstr3b?from=2026-12-01&to=2026-12-31', { headers: tenantA.headers });
    const csvRes = await h.reqJson(srv.baseUrl, '/api/reports/gstr1?from=2026-12-01&to=2026-12-31&format=csv', { headers: tenantA.headers });

    // Expected outward taxable (excluding pass-through 500):
    // Hist sale: 100 (Printing) + 400 (Photo Paper) = 500 taxable, 90 GST
    // Insurance 1: 500 taxable, 90 GST
    // Insurance 2: 500 taxable, 90 GST
    // Mixed sale: 100 taxable, 18 GST (500 pass-through excluded!)
    // Total outward taxable = 1600, Total outward GST = 288 (144 CGST + 144 SGST)
    // Input ITC = 90 (45 CGST + 45 SGST) -> Net GST Payable = 198 (99 CGST + 99 SGST)
    const hsnCodes = (gstr1Res.json?.hsnSummary || []).map(x => x.sac_code);
    const hasPassThroughInHsn = hsnCodes.includes('PASS-THRU');

    // Also test buildGstr1Json unit directly for pass-through exclusion
    const unitGstr1 = buildGstr1Json({
      settings: { gstin: '18AAAAA0000A1Z5', state_code: '18' },
      sales: [{ id: 1, invoice_no: 'INV/1', invoice_date: '2026-12-16', customer_gstin: '', total_amount: 618, is_interstate: 0 }],
      itemsBySaleId: {
        1: [
          { item_name: 'Fee', sac_code: '998912', gst_rate: 18, quantity: 1, taxable_amount: 100, cgst_amount: 9, sgst_amount: 9, igst_amount: 0, line_total: 118, is_pass_through: 0 },
          { item_name: 'Govt Challan', sac_code: 'PASS-THRU', gst_rate: 0, quantity: 1, taxable_amount: 500, cgst_amount: 0, sgst_amount: 0, igst_amount: 0, line_total: 500, is_pass_through: 1 }
        ]
      }
    });

    rep.check(
      'GSTR-1/GSTR-3B excludes pass-through entries, auto-groups HSN/SAC summary, computes Net GST Payable & exports CSV',
      gstr1Res.status === 200 && gstr3bRes.status === 200
        && Math.abs((gstr1Res.json?.totals?.taxable || 0) - 1600) < 0.05
        && !hasPassThroughInHsn
        && hsnCodes.includes('998912') && hsnCodes.includes('4802') && hsnCodes.includes('997157') && hsnCodes.includes('997161')
        && Math.abs((gstr3bRes.json?.netLiability?.totalNetPayable || 0) - 198) < 0.05
        && csvRes.status === 200 && (csvRes.text || '').includes('HSN/SAC') && (csvRes.text || '').includes('998912')
        && unitGstr1.gt === 118 && unitGstr1.hsn.data.length === 1 && unitGstr1.b2cs[0].txval === 100,
      `st1=${gstr1Res.status}/${gstr1Res.text?.slice(0,120)}, st3b=${gstr3bRes.status}, csv=${csvRes.status}, outTaxable=${gstr1Res.json?.totals?.taxable}, netPay=${gstr3bRes.json?.netLiability?.totalNetPayable}, hsn=${hsnCodes.join('|')}, unitGt=${unitGstr1.gt}`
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
