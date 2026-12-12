// tests/accounting/sales_gst_unification.test.js
// Phase B Regression Suite: /api/sales GST Engine Unification, Place-of-Supply Tamper Proof,
// Exclusive/Inclusive Pricing, Composition/Unregistered Regime Gating, Rounding Precision & Ledger Propagation
const assert = require('node:assert');
const path = require('node:path');
const h = require('../helpers/isolatedHarness');
const { computeTrialBalance } = require(path.join(h.ROOT, 'accountingEngine'));

async function registerTenant(baseUrl, opts) {
  const res = await h.reqJson(baseUrl, '/api/tenants/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      business_name: opts.businessName,
      full_name: opts.fullName || 'Test Owner',
      username: opts.username,
      password: 'GstTestPassword#2026!',
      state_name: opts.state || 'Assam',
      industry_type: 'retail_shop',
      gst_regime: opts.gstRegime || 'regular_gst',
      accounting_mode: 'built_in'
    })
  });
  assert.strictEqual(res.status, 201, `Tenant registration failed for ${opts.username}: ${res.text}`);
  return {
    tenantId: res.json.user.tenant_id,
    headers: { 'Authorization': `Bearer ${res.json.token}`, 'Content-Type': 'application/json' }
  };
}

async function createAndFetchSale(baseUrl, headers, payload) {
  const createRes = await h.reqJson(baseUrl, '/api/sales', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  assert.strictEqual(createRes.status, 201, `Sale create failed: ${createRes.text}`);
  const getRes = await h.reqJson(baseUrl, `/api/sales/${createRes.json.saleId}`, { headers });
  assert.strictEqual(getRes.status, 200, `Sale fetch failed: ${getRes.text}`);
  return getRes.json;
}

async function run() {
  const rep = h.createReporter('Sales GST Engine Unification');
  const ws = h.createIsolatedWorkspace('gst-unify-');
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    const regTenant = await registerTenant(srv.baseUrl, {
      businessName: 'Assam Regular Traders',
      username: 'reg_gst_owner',
      state: 'Assam',
      gstRegime: 'regular_gst'
    });

    // 1. Interstate-flag tampering protection (both directions)
    const tamperedInterOmit = await createAndFetchSale(srv.baseUrl, regTenant.headers, {
      customer_name: 'Meghalaya Client 1',
      customer_state: 'Meghalaya',
      payment_mode: 'Cash',
      items: [{ service_name: 'Interstate Service', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
    });
    const tamperedInterZero = await createAndFetchSale(srv.baseUrl, regTenant.headers, {
      customer_name: 'Meghalaya Client 2',
      customer_state: 'Meghalaya',
      is_interstate: 0,
      payment_mode: 'Cash',
      items: [{ service_name: 'Interstate Service', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
    });
    const tamperedIntraOne = await createAndFetchSale(srv.baseUrl, regTenant.headers, {
      customer_name: 'Assam Client',
      customer_state: 'Assam',
      is_interstate: 1,
      payment_mode: 'Cash',
      items: [{ service_name: 'Intrastate Service', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
    });

    rep.check(
      'Server-side Place-of-Supply ignores client is_interstate tampering in both directions',
      tamperedInterOmit.sale.is_interstate === 1
        && tamperedInterOmit.sale.igst_amount === 180 && tamperedInterOmit.sale.cgst_amount === 0 && tamperedInterOmit.sale.sgst_amount === 0
        && tamperedInterZero.sale.is_interstate === 1
        && tamperedInterZero.sale.igst_amount === 180 && tamperedInterZero.sale.cgst_amount === 0 && tamperedInterZero.sale.sgst_amount === 0
        && tamperedIntraOne.sale.is_interstate === 0
        && tamperedIntraOne.sale.igst_amount === 0 && tamperedIntraOne.sale.cgst_amount === 90 && tamperedIntraOne.sale.sgst_amount === 90,
      `omitInter=${tamperedInterOmit.sale.igst_amount}, zeroTamperInter=${tamperedInterZero.sale.igst_amount}, oneTamperIntra=${tamperedIntraOne.sale.cgst_amount}+${tamperedIntraOne.sale.sgst_amount}`
    );

    // 2. Exclusive vs Inclusive pricing honoring request pricing_type
    const exclSale = await createAndFetchSale(srv.baseUrl, regTenant.headers, {
      customer_name: 'Pricing Buyer',
      customer_state: 'Assam',
      pricing_type: 'exclusive',
      payment_mode: 'Cash',
      items: [{ service_name: 'Consulting Retainer', quantity: 1, gross_rate: 1000, gst_rate: 18 }]
    });
    const inclSale = await createAndFetchSale(srv.baseUrl, regTenant.headers, {
      customer_name: 'Pricing Buyer',
      customer_state: 'Assam',
      pricing_type: 'inclusive',
      payment_mode: 'Cash',
      items: [{ service_name: 'Consulting Retainer', quantity: 1, gross_rate: 1000, gst_rate: 18 }]
    });
    const exclTax = exclSale.sale.cgst_amount + exclSale.sale.sgst_amount + exclSale.sale.igst_amount;
    rep.check(
      'Exclusive vs Inclusive pricing honored cleanly (exclusive total higher by exact tax on 1000 net)',
      exclSale.sale.pricing_type === 'exclusive'
        && inclSale.sale.pricing_type === 'inclusive'
        && exclSale.sale.taxable_amount === 1000
        && exclTax === 180
        && exclSale.sale.total_amount === 1180
        && inclSale.sale.total_amount === 1000
        && (exclSale.sale.total_amount - inclSale.sale.total_amount) === exclTax,
      `excl=${exclSale.sale.total_amount} (tax=${exclTax}), incl=${inclSale.sale.total_amount}`
    );

    // 3. Composition Scheme tax-regime gate
    const compTenant = await registerTenant(srv.baseUrl, {
      businessName: 'Kamrup Composition Store',
      username: 'comp_owner',
      state: 'Assam',
      gstRegime: 'composition'
    });
    const compSale = await createAndFetchSale(srv.baseUrl, compTenant.headers, {
      customer_name: 'Comp Customer',
      customer_state: 'Meghalaya',
      pricing_type: 'exclusive',
      payment_mode: 'Cash',
      items: [{ service_name: 'Grocery Pack', quantity: 2, gross_rate: 250.20, gst_rate: 18 }]
    });
    rep.check(
      'Composition tenant skips GST cleanly (cgst=sgst=igst=0, taxable=total-roundOff, composition note)',
      compSale.sale.cgst_amount === 0
        && compSale.sale.sgst_amount === 0
        && compSale.sale.igst_amount === 0
        && compSale.sale.taxable_amount === 500.4
        && compSale.sale.total_amount === 500
        && compSale.sale.round_off === -0.4
        && /Composition Scheme/i.test(compSale.sale.notes || ''),
      `taxable=${compSale.sale.taxable_amount}, total=${compSale.sale.total_amount}, roundOff=${compSale.sale.round_off}`
    );

    // 4. Unregistered tenant tax-regime gate
    const unregTenant = await registerTenant(srv.baseUrl, {
      businessName: 'Shillong Small Trader',
      username: 'unreg_owner',
      state: 'Meghalaya',
      gstRegime: 'unregistered'
    });
    const unregSale = await createAndFetchSale(srv.baseUrl, unregTenant.headers, {
      customer_name: 'Local Buyer',
      customer_state: 'Assam',
      payment_mode: 'Cash',
      items: [{ service_name: 'Repair Service', quantity: 1, gross_rate: 799.60, gst_rate: 18 }]
    });
    rep.check(
      'Unregistered tenant skips GST cleanly (cgst=sgst=igst=0, taxable=total-roundOff, unregistered note)',
      unregSale.sale.cgst_amount === 0
        && unregSale.sale.sgst_amount === 0
        && unregSale.sale.igst_amount === 0
        && unregSale.sale.taxable_amount === 799.6
        && unregSale.sale.total_amount === 800
        && unregSale.sale.round_off === 0.4
        && /Unregistered/i.test(unregSale.sale.notes || ''),
      `taxable=${unregSale.sale.taxable_amount}, total=${unregSale.sale.total_amount}, roundOff=${unregSale.sale.round_off}`
    );

    // 5. Multi-line recurring decimal rounding precision (three 99.99 items @ 18%)
    const roundSale = await createAndFetchSale(srv.baseUrl, regTenant.headers, {
      customer_name: 'Precision Buyer',
      customer_state: 'Assam',
      payment_mode: 'Cash',
      items: [
        { service_name: 'Item A', quantity: 1, gross_rate: 99.99, gst_rate: 18 },
        { service_name: 'Item B', quantity: 1, gross_rate: 99.99, gst_rate: 18 },
        { service_name: 'Item C', quantity: 1, gross_rate: 99.99, gst_rate: 18 }
      ]
    });
    const sumItemsTaxable = Math.round(roundSale.items.reduce((s, it) => s + Number(it.taxable_amount), 0) * 100) / 100;
    const sumItemsCgst = Math.round(roundSale.items.reduce((s, it) => s + Number(it.cgst_amount), 0) * 100) / 100;
    const sumItemsSgst = Math.round(roundSale.items.reduce((s, it) => s + Number(it.sgst_amount), 0) * 100) / 100;
    const sumItemsIgst = Math.round(roundSale.items.reduce((s, it) => s + Number(it.igst_amount), 0) * 100) / 100;
    rep.check(
      'Recurring decimal multi-line sale_items sums match sales header totals to the exact paisa',
      sumItemsTaxable === roundSale.sale.taxable_amount
        && sumItemsCgst === roundSale.sale.cgst_amount
        && sumItemsSgst === roundSale.sale.sgst_amount
        && sumItemsIgst === roundSale.sale.igst_amount
        && roundSale.sale.cgst_amount === 22.89
        && roundSale.sale.sgst_amount === 22.86
        && roundSale.sale.total_amount === 300,
      `itemsTax=${sumItemsTaxable}/${roundSale.sale.taxable_amount}, cgst=${sumItemsCgst}/${roundSale.sale.cgst_amount}, sgst=${sumItemsSgst}/${roundSale.sale.sgst_amount}`
    );

    // 6. Ledger propagation check via computeTrialBalance() on isolated fresh regular tenant
    const ledgerTenant = await registerTenant(srv.baseUrl, {
      businessName: 'Brahmaputra Ledger Co',
      username: 'ledger_gst_owner',
      state: 'Assam',
      gstRegime: 'regular_gst'
    });
    await createAndFetchSale(srv.baseUrl, ledgerTenant.headers, {
      customer_name: 'Mizoram Wholesaler',
      customer_state: 'Mizoram',
      is_interstate: 0, // tampered; must still post IGST 180
      payment_mode: 'Cash',
      items: [{ service_name: 'Interstate Lot', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
    });
    await createAndFetchSale(srv.baseUrl, ledgerTenant.headers, {
      customer_name: 'Guwahati Store',
      customer_state: 'Assam',
      is_interstate: 1, // tampered; must still post CGST 90 + SGST 90
      payment_mode: 'Cash',
      items: [{ service_name: 'Intrastate Lot', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
    });

    const tbDb = new h.DatabaseSync(ws.dbPath);
    const tb = computeTrialBalance(tbDb, ledgerTenant.tenantId);
    tbDb.close();
    const outCgst = tb.accounts.find(a => a.sub_type === 'output_cgst')?.credit || 0;
    const outSgst = tb.accounts.find(a => a.sub_type === 'output_sgst')?.credit || 0;
    const outIgst = tb.accounts.find(a => a.sub_type === 'output_igst')?.credit || 0;
    rep.check(
      'computeTrialBalance reflects exact Output CGST (90), SGST (90), IGST (180) and balanced books',
      tb.is_balanced === true && tb.difference === 0 && outCgst === 90 && outSgst === 90 && outIgst === 180,
      `balanced=${tb.is_balanced}, cgst=${outCgst}, sgst=${outSgst}, igst=${outIgst}`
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
