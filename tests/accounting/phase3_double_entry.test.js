// tests/accounting/phase3_double_entry.test.js
// Double-Entry Accounting Invariants, Triggers, Period Locking, Statements & Unauth Fail-Closed Suite
const assert = require('node:assert');
const h = require('../helpers/isolatedHarness');

async function run() {
  const rep = h.createReporter('Phase 3 Double-Entry Accounting');
  const ws = h.createIsolatedWorkspace('p3-');
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    // 1. Fail-closed unauthenticated accounting endpoints
    for (const ep of [
      '/api/accounting/coa',
      '/api/accounting/periods',
      '/api/accounting/journals',
      '/api/accounting/notes',
      '/api/accounting/profit-loss',
      '/api/accounting/balance-sheet',
      '/api/accounting/cash-flow',
      '/api/accounting/aging'
    ]) {
      const r = await h.reqJson(srv.baseUrl, ep);
      rep.check(`Unauthenticated GET ${ep} -> 401`, r.status === 401, `status=${r.status}`);
    }

    // 2. Register Tenant with Built-in Accounting
    const regA = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Brahmaputra Distributors',
        full_name: 'Vikram Bora',
        username: 'vikram_admin',
        password: 'Strong#Ledger2026!',
        state_name: 'Assam',
        industry_type: 'traders_distributors',
        gst_regime: 'regular_gst',
        accounting_mode: 'built_in'
      })
    });
    assert.strictEqual(regA.status, 201);
    const hdr = { 'Authorization': `Bearer ${regA.json.token}`, 'Content-Type': 'application/json' };

    const coa = await h.reqJson(srv.baseUrl, '/api/accounting/coa', { headers: hdr });
    const periods = await h.reqJson(srv.baseUrl, '/api/accounting/periods', { headers: hdr });
    rep.check(
      'COA initialized with 15 groups, 20 accounts & open FY period',
      coa.status === 200 && coa.json.groups.length === 15 && coa.json.accounts.length === 20 && periods.json.periods[0]?.status === 'open',
      `groups=${coa.json?.groups?.length}, accounts=${coa.json?.accounts?.length}`
    );

    const accBySub = {};
    for (const a of coa.json.accounts) accBySub[a.sub_type] = a;

    // 3. Unbalanced journal rejected (400)
    const unbalanced = await h.reqJson(srv.baseUrl, '/api/accounting/journals', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({
        voucher_type: 'Journal',
        entry_date: '2026-12-06',
        narration: 'Bad unbalanced voucher',
        lines: [
          { account_id: accBySub.cash.id, debit_amount: 1000, credit_amount: 0 },
          { account_id: accBySub.capital.id, debit_amount: 0, credit_amount: 950 }
        ]
      })
    });
    rep.check('Unbalanced journal entry rejected (400)', unbalanced.status === 400 && /imbalance/i.test(unbalanced.json?.error || ''), unbalanced.json?.error);

    // 4. Capital & Contra vouchers
    const capRes = await h.reqJson(srv.baseUrl, '/api/accounting/journals', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({
        voucher_type: 'Opening',
        entry_date: '2026-12-01',
        narration: 'Initial Owner Capital',
        lines: [
          { account_id: accBySub.cash.id, debit_amount: 10000, credit_amount: 0 },
          { account_id: accBySub.capital.id, debit_amount: 0, credit_amount: 10000 }
        ]
      })
    });
    const contraRes = await h.reqJson(srv.baseUrl, '/api/accounting/journals', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({
        voucher_type: 'Contra',
        entry_date: '2026-12-02',
        narration: 'Deposit cash to bank',
        lines: [
          { account_id: accBySub.bank.id, debit_amount: 4000, credit_amount: 0 },
          { account_id: accBySub.cash.id, debit_amount: 0, credit_amount: 4000 }
        ]
      })
    });
    rep.check('Capital & Contra vouchers posted cleanly', capRes.status === 201 && contraRes.status === 201);

    // 5. Purchase, Supplier Payment, Cash Sale, Interstate Credit Sale, Receipt, Credit Note
    const purRes = await h.reqJson(srv.baseUrl, '/api/purchases', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({ bill_no: 'PUR-101', bill_date: '2026-12-03', vendor_name: 'Eastern Wholesalers', payment_mode: 'Due', taxable_amount: 2000, gst_rate: 18, itc_eligible: 1 })
    });
    const suppPayRes = await h.reqJson(srv.baseUrl, '/api/supplier-khata/payment', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({ vendor_name: 'Eastern Wholesalers', payment_date: '2026-12-04', amount: 1000, payment_mode: 'Bank' })
    });
    const sale1 = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({
        invoice_date: '2026-12-05', customer_name: 'Walk in Customer', payment_mode: 'Cash',
        items: [{ service_name: 'Wholesale Supply Lot', quantity: 1, gross_rate: 1180, gst_rate: 18, item_type: 'good' }]
      })
    });
    await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST', headers: hdr, body: JSON.stringify({ name: 'Shillong Retailer', phone: '9864011122', state: 'Meghalaya' })
    });
    const custList = await h.reqJson(srv.baseUrl, '/api/customers', { headers: hdr });
    const shillongCust = custList.json.find(c => c.name === 'Shillong Retailer');
    const sale2 = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({
        invoice_date: '2026-12-05', customer_name: 'Shillong Retailer', customer_state: 'Meghalaya', is_interstate: 1, payment_mode: 'Due',
        items: [{ service_name: 'Freight & Handling', quantity: 2, gross_rate: 1180, gst_rate: 18, item_type: 'service' }]
      })
    });
    const recRes = await h.reqJson(srv.baseUrl, '/api/khata/payment', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({ customer_id: shillongCust.id, payment_date: '2026-12-06', amount: 1360, payment_mode: 'UPI' })
    });
    const cnRes = await h.reqJson(srv.baseUrl, '/api/accounting/notes', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({
        note_type: 'credit_note', note_date: '2026-12-06', party_name: 'Shillong Retailer',
        taxable_amount: 500, igst_amount: 90, reason: 'Partial return allowance', settlement_mode: 'Due'
      })
    });
    rep.check(
      'Mixed operational transactions posted cleanly',
      purRes.status === 201 && suppPayRes.status === 201 && sale1.status === 201 && sale2.status === 201 && recRes.status === 200 && cnRes.status === 201
    );

    // 6. Trial Balance, P&L, Balance Sheet, Cash Flow (11540), AR/AP (410 / 1360)
    const [tb, pnl, bs, cf, aging] = await Promise.all([
      h.reqJson(srv.baseUrl, '/api/accounting/trial-balance?as_of_date=2026-12-31', { headers: hdr }),
      h.reqJson(srv.baseUrl, '/api/accounting/profit-loss?to=2026-12-31', { headers: hdr }),
      h.reqJson(srv.baseUrl, '/api/accounting/balance-sheet?as_of_date=2026-12-31', { headers: hdr }),
      h.reqJson(srv.baseUrl, '/api/accounting/cash-flow?to=2026-12-31', { headers: hdr }),
      h.reqJson(srv.baseUrl, '/api/accounting/aging?as_of_date=2026-12-31', { headers: hdr })
    ]);
    rep.check('Trial Balance balanced (Dr === Cr)', tb.status === 200 && tb.json.is_balanced === true && tb.json.difference === 0 && tb.json.total_debits > 0, `Dr=${tb.json?.total_debits}`);
    rep.check('Balance Sheet balanced (Assets === L + E + NetProfit)', bs.status === 200 && bs.json.is_balanced === true && bs.json.difference === 0 && bs.json.total_assets === bs.json.total_liabilities_and_equity, `Assets=${bs.json?.total_assets}, NP=${pnl.json?.net_profit}`);
    rep.check('Cash Flow matches exact liquid balance (11540)', cf.status === 200 && cf.json.net_cash_flow === 11540, `net=${cf.json?.net_cash_flow}`);
    rep.check('AR/AP Aging matches exact AR (410) & AP (1360)', aging.status === 200 && aging.json.receivables.total === 410 && aging.json.payables.total === 1360, `AR=${aging.json?.receivables?.total}, AP=${aging.json?.payables?.total}`);

    // 7. Reversal & Period Lock
    const journalsRes = await h.reqJson(srv.baseUrl, '/api/accounting/journals', { headers: hdr });
    const revTarget = journalsRes.json.entries.find(e => e.voucher_type === 'Contra');
    const revRes = await h.reqJson(srv.baseUrl, `/api/accounting/journals/${revTarget.id}/reverse`, {
      method: 'POST', headers: hdr, body: JSON.stringify({ reversal_date: '2026-12-06', reason: 'Wrong deposit test' })
    });
    const bsAfterRev = await h.reqJson(srv.baseUrl, '/api/accounting/balance-sheet?as_of_date=2026-12-31', { headers: hdr });
    rep.check('Reversal preserves Balance Sheet equality', revRes.status === 200 && bsAfterRev.json.is_balanced === true);

    await h.reqJson(srv.baseUrl, '/api/accounting/periods', {
      method: 'POST', headers: hdr, body: JSON.stringify({ period_id: periods.json.periods[0].id, status: 'closed' })
    });
    const closedSaleRes = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: hdr,
      body: JSON.stringify({ invoice_date: '2026-12-06', customer_name: 'Walk in Customer', payment_mode: 'Cash', items: [{ service_name: 'Item', quantity: 1, gross_rate: 100, gst_rate: 18 }] })
    });
    rep.check('Closed financial period blocks new Sales (409 Conflict)', closedSaleRes.status === 409, `status=${closedSaleRes.status}`);

    // 8. SQLite Immutability & Double-Entry Triggers
    const rawDb = new h.DatabaseSync(ws.dbPath);
    let trigDel = false;
    let trigUnbal = false;
    try {
      rawDb.prepare('DELETE FROM journal_lines WHERE journal_entry_id = ?').run(capRes.json.entryId);
    } catch (e) {
      if (e.message.includes('IMMUTABILITY_VIOLATION')) trigDel = true;
    }
    try {
      rawDb.prepare("INSERT INTO journal_entries (tenant_id, entry_no, entry_date, voucher_type, narration, status) VALUES (?, 'BAD-TRIG-01', '2026-12-06', 'Journal', 'Trigger test', 'draft')").run(regA.json.user.tenant_id);
      const badId = rawDb.prepare("SELECT id FROM journal_entries WHERE entry_no = 'BAD-TRIG-01'").get().id;
      rawDb.prepare('INSERT INTO journal_lines (tenant_id, journal_entry_id, line_no, account_id, debit_amount, credit_amount) VALUES (?, ?, 1, ?, 100, 0)').run(regA.json.user.tenant_id, badId, accBySub.cash.id);
      rawDb.prepare('INSERT INTO journal_lines (tenant_id, journal_entry_id, line_no, account_id, debit_amount, credit_amount) VALUES (?, ?, 2, ?, 0, 50)').run(regA.json.user.tenant_id, badId, accBySub.capital.id);
      rawDb.prepare("UPDATE journal_entries SET status = 'posted' WHERE id = ?").run(badId);
    } catch (e) {
      if (e.message.includes('DOUBLE_ENTRY_VIOLATION')) trigUnbal = true;
    }
    rawDb.close();
    rep.check('SQLite triggers block posted line deletion and unbalanced posting', trigDel && trigUnbal, `del=${trigDel}, unbal=${trigUnbal}`);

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
