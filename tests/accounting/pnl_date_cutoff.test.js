// tests/accounting/pnl_date_cutoff.test.js
// Regression Suite: Profit & Loss, Balance Sheet Retained Profit & Cash Flow Date-Cutoff Invariants
const assert = require('node:assert');
const path = require('node:path');
const h = require('../helpers/isolatedHarness');
const { computeProfitAndLoss, computeBalanceSheet, computeCashFlow } = require(path.join(h.ROOT, 'accountingEngine'));

async function run() {
  const rep = h.createReporter('P&L / Balance Sheet / Cash Flow Date Cutoff');
  const ws = h.createIsolatedWorkspace('pnl-cutoff-');
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    const reg = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Nov Dec Cutoff Traders',
        full_name: 'Arup Sen',
        username: 'cutoff_admin',
        password: 'CutoffPassword#2026!',
        state_name: 'Assam',
        industry_type: 'retail_shop',
        gst_regime: 'regular_gst',
        accounting_mode: 'built_in'
      })
    });
    assert.strictEqual(reg.status, 201, `Tenant registration failed: ${reg.text}`);
    const tenantId = reg.json.user.tenant_id;
    const hdr = { 'Authorization': `Bearer ${reg.json.token}`, 'Content-Type': 'application/json' };

    const coa = await h.reqJson(srv.baseUrl, '/api/accounting/coa', { headers: hdr });
    assert.strictEqual(coa.status, 200);
    const cashAcc = coa.json.accounts.find(a => a.sub_type === 'cash');
    const incomeAcc = coa.json.accounts.find(a => a.sub_type === 'sales') || coa.json.accounts.find(a => a.primary_nature === 'Income');
    const expenseAcc = coa.json.accounts.find(a => a.primary_nature === 'Expense');
    const liabilityAcc = coa.json.accounts.find(a => a.primary_nature === 'Liability');
    assert(cashAcc && incomeAcc && expenseAcc && liabilityAcc, 'Expected COA accounts missing');

    // Entry 1: Dated inside target month (2026-11-15) -> Income 1000, Expense 400, Net Profit 600, Asset Cash 1000, Liability 400
    const novEntry = await h.reqJson(srv.baseUrl, '/api/accounting/journals', {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({
        voucher_type: 'Journal',
        entry_date: '2026-11-15',
        narration: 'November revenue and accrued expense',
        lines: [
          { account_id: cashAcc.id, debit_amount: 1000, credit_amount: 0 },
          { account_id: expenseAcc.id, debit_amount: 400, credit_amount: 0 },
          { account_id: incomeAcc.id, debit_amount: 0, credit_amount: 1000 },
          { account_id: liabilityAcc.id, debit_amount: 0, credit_amount: 400 }
        ]
      })
    });
    assert.strictEqual(novEntry.status, 201, `Nov entry failed: ${novEntry.text}`);

    // Entry 2: Dated in the following month (2026-12-05) -> Income 2500, Expense 300, Net Profit 2200, Asset Cash +2500, Liability +300
    const decEntry = await h.reqJson(srv.baseUrl, '/api/accounting/journals', {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({
        voucher_type: 'Journal',
        entry_date: '2026-12-05',
        narration: 'December revenue and accrued expense',
        lines: [
          { account_id: cashAcc.id, debit_amount: 2500, credit_amount: 0 },
          { account_id: expenseAcc.id, debit_amount: 300, credit_amount: 0 },
          { account_id: incomeAcc.id, debit_amount: 0, credit_amount: 2500 },
          { account_id: liabilityAcc.id, debit_amount: 0, credit_amount: 300 }
        ]
      })
    });
    assert.strictEqual(decEntry.status, 201, `Dec entry failed: ${decEntry.text}`);

    const db = new h.DatabaseSync(ws.dbPath);
    try {
      // 1. P&L for November only excludes December's entries
      const novPnl = computeProfitAndLoss(db, tenantId, { fromDate: '2026-11-01', toDate: '2026-11-30' });
      rep.check(
        'computeProfitAndLoss excludes following-month entries outside toDate cutoff',
        novPnl.total_income === 1000 && novPnl.total_expense === 400 && novPnl.net_profit === 600,
        `income=${novPnl.total_income}, expense=${novPnl.total_expense}, net=${novPnl.net_profit}`
      );

      // 2. Balance Sheet at end of November reflects only November Assets/Liabilities/Retained Profit and balances
      const novBs = computeBalanceSheet(db, tenantId, { asOfDate: '2026-11-30' });
      const retainedLine = novBs.equity.find(e => e.code === '3999' || /Retained Profit/i.test(e.name));
      rep.check(
        'computeBalanceSheet Retained Profit & Asset/Liability totals cut off cleanly at asOfDate and balance',
        novBs.is_balanced === true
          && novBs.difference === 0
          && novBs.total_assets === 1000
          && novBs.total_liabilities === 400
          && retainedLine?.amount === 600
          && novBs.total_equity === 600,
        `assets=${novBs.total_assets}, liab=${novBs.total_liabilities}, retained=${retainedLine?.amount}, balanced=${novBs.is_balanced}`
      );

      // 3. Control check: computeCashFlow excludes following-month inflows accurately
      const novCf = computeCashFlow(db, tenantId, { fromDate: '2026-11-01', toDate: '2026-11-30' });
      rep.check(
        'computeCashFlow control check excludes following-month cash movement',
        novCf.total_inflows === 1000 && novCf.total_outflows === 0 && novCf.net_cash_flow === 1000,
        `inflows=${novCf.total_inflows}, outflows=${novCf.total_outflows}, net=${novCf.net_cash_flow}`
      );

      // Sanity check across full Nov+Dec range (all entries included)
      const fullPnl = computeProfitAndLoss(db, tenantId, { fromDate: '2026-11-01', toDate: '2026-12-31' });
      const fullBs = computeBalanceSheet(db, tenantId, { asOfDate: '2026-12-31' });
      const fullCf = computeCashFlow(db, tenantId, { fromDate: '2026-11-01', toDate: '2026-12-31' });
      rep.check(
        'Combined Nov+Dec totals propagate accurately through 2026-12-31',
        fullPnl.total_income === 3500 && fullPnl.total_expense === 700 && fullPnl.net_profit === 2800
          && fullBs.total_assets === 3500 && fullBs.total_liabilities === 700 && fullBs.is_balanced === true
          && fullCf.net_cash_flow === 3500,
        `fullIncome=${fullPnl.total_income}, fullAssets=${fullBs.total_assets}, fullCf=${fullCf.net_cash_flow}`
      );
    } finally {
      db.close();
    }

    // Also verify HTTP routes enforce the same cutoff
    const [httpPnl, httpBs, httpCf] = await Promise.all([
      h.reqJson(srv.baseUrl, '/api/accounting/profit-loss?from=2026-11-01&to=2026-11-30', { headers: hdr }),
      h.reqJson(srv.baseUrl, '/api/accounting/balance-sheet?as_of_date=2026-11-30', { headers: hdr }),
      h.reqJson(srv.baseUrl, '/api/accounting/cash-flow?from=2026-11-01&to=2026-11-30', { headers: hdr })
    ]);
    rep.check(
      'HTTP /api/accounting/profit-loss, balance-sheet & cash-flow endpoints respect cutoff dates',
      httpPnl.status === 200 && httpPnl.json.total_income === 1000 && httpPnl.json.total_expense === 400
        && httpBs.status === 200 && httpBs.json.total_assets === 1000 && httpBs.json.total_equity === 600 && httpBs.json.is_balanced === true
        && httpCf.status === 200 && httpCf.json.net_cash_flow === 1000,
      `httpIncome=${httpPnl.json?.total_income}, httpAssets=${httpBs.json?.total_assets}, httpCf=${httpCf.json?.net_cash_flow}`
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
