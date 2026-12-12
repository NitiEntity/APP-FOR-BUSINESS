// tests/security/phase1_7_api_hardening.test.js
// Phase 1.7 Cross-Tenant 404 Hardening (Journal Reversal & Daybook DELETE) + CDN SRI Verification
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../helpers/isolatedHarness');

async function run() {
  const rep = h.createReporter('Phase 1.7 API & CDN Hardening');

  // 1. Verify CDN Subresource Integrity (SRI) attributes in public/index.html
  const html = fs.readFileSync(path.join(h.ROOT, 'public', 'index.html'), 'utf8');
  const phosphorPinned = html.includes('src="https://unpkg.com/@phosphor-icons/web@2.1.2/src/index.js"')
    && html.includes('integrity="sha384-J7cw2fbG1T4C5MirTVUxsZGaMfw2m0XsCgOQEqUvB1OF9VIsHWuZF1GmyVRzs7eu"')
    && html.includes('crossorigin="anonymous"');
  const tailwindUnbroken = html.includes('<script src="https://cdn.tailwindcss.com"></script>');
  rep.check(
    'Phosphor CDN pinned with SHA-384 SRI & CORS; Tailwind CSS intact',
    phosphorPinned && tailwindUnbroken,
    `phosphorSRI=${phosphorPinned}, tailwind=${tailwindUnbroken}`
  );

  const ws = h.createIsolatedWorkspace('p17-');
  let srv = null;

  try {
    h.initCleanMultiTenantDb(ws, { publicRegistrationEnabled: true });
    h.provisionSyntheticOwner(ws);
    srv = await h.startIsolatedServer(ws);

    const regA = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Alpha Hardening LLP', username: 'alpha_hardening', password: 'AlphaStrongPassword#2026!',
        full_name: 'Alpha Owner', industry: 'retail_shop', gstin: '18AABCA1111A1Z1', state_name: 'Assam'
      })
    });
    const regB = await h.reqJson(srv.baseUrl, '/api/tenants/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        business_name: 'Beta Hardening Co', username: 'beta_hardening', password: 'BetaStrongPassword#2026!',
        full_name: 'Beta Owner', industry: 'services', state_name: 'Assam'
      })
    });
    assert.strictEqual(regA.status, 201);
    assert.strictEqual(regB.status, 201);

    const aHdr = { 'Authorization': `Bearer ${regA.json.token}`, 'Content-Type': 'application/json' };
    const bHdr = { 'Authorization': `Bearer ${regB.json.token}`, 'Content-Type': 'application/json' };

    const custA = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST', headers: aHdr, body: JSON.stringify({ name: 'Alpha Buyer', phone: '9800011122', address: 'Guwahati' })
    });
    const saleA = await h.reqJson(srv.baseUrl, '/api/sales', {
      method: 'POST', headers: aHdr,
      body: JSON.stringify({
        customer_id: custA.json.customerId || custA.json.id,
        customer_name: 'Alpha Buyer',
        invoice_date: '2026-12-09',
        payment_mode: 'Cash',
        items: [{ service_name: 'Alpha Hardware', quantity: 1, gross_rate: 1180, gst_rate: 18 }]
      })
    });
    assert.strictEqual(saleA.status, 201);

    const aJournals = await h.reqJson(srv.baseUrl, '/api/accounting/journals', { headers: aHdr });
    const jeListA = aJournals.json?.entries || aJournals.json?.journals || [];
    const jeIdA = jeListA[0].id;

    // Cross-tenant journal reversal -> strict HTTP 404
    const crossRev = await h.reqJson(srv.baseUrl, `/api/accounting/journals/${jeIdA}/reverse`, {
      method: 'POST', headers: bHdr, body: JSON.stringify({ reason: 'Unauthorized cross-tenant probe' })
    });
    const dbRo = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const aStatusAfterCross = dbRo.prepare('SELECT status FROM journal_entries WHERE id = ?').get(jeIdA)?.status;
    dbRo.close();
    rep.check(
      'Cross-tenant POST /api/accounting/journals/:id/reverse blocked with strict 404',
      crossRev.status === 404 && aStatusAfterCross === 'posted' && !JSON.stringify(crossRev.json).includes('Alpha'),
      `status=${crossRev.status}, aStatus=${aStatusAfterCross}`
    );

    // Missing / malformed reversal ID -> 404
    const missingRev = await h.reqJson(srv.baseUrl, '/api/accounting/journals/999999/reverse', { method: 'POST', headers: aHdr, body: '{}' });
    const badIdRev = await h.reqJson(srv.baseUrl, '/api/accounting/journals/notanumber/reverse', { method: 'POST', headers: aHdr, body: '{}' });
    rep.check('Missing/malformed journal reversal ID returns 404', missingRev.status === 404 && badIdRev.status === 404, `${missingRev.status},${badIdRev.status}`);

    // Valid same-tenant reversal -> 200, repeat -> 400, TB balanced
    const validRev = await h.reqJson(srv.baseUrl, `/api/accounting/journals/${jeIdA}/reverse`, {
      method: 'POST', headers: aHdr, body: JSON.stringify({ reversal_date: '2026-12-09', reason: 'Valid customer return' })
    });
    const dbRo2 = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const aStatusAfterValid = dbRo2.prepare('SELECT status FROM journal_entries WHERE id = ?').get(jeIdA)?.status;
    dbRo2.close();
    const repeatRev = await h.reqJson(srv.baseUrl, `/api/accounting/journals/${jeIdA}/reverse`, { method: 'POST', headers: aHdr, body: '{}' });
    const tbA = await h.reqJson(srv.baseUrl, '/api/accounting/trial-balance', { headers: aHdr });
    rep.check(
      'Valid same-tenant reversal succeeds (200), repeat returns 400, TB balanced',
      validRev.status === 200 && aStatusAfterValid === 'reversed' && repeatRev.status === 400 && tbA.json?.is_balanced === true && tbA.json?.difference === 0,
      `valid=${validRev.status}, status=${aStatusAfterValid}, repeat=${repeatRev.status}`
    );

    // Cross-tenant Daybook adjustment DELETE -> strict 404 without deleting
    const adjCreate = await h.reqJson(srv.baseUrl, '/api/daybook/adjustments', {
      method: 'POST', headers: aHdr,
      body: JSON.stringify({ adjustment_date: '2026-12-09', type: 'CASH_OUT', category: 'OfficeTea', amount: 150, notes: 'Tea expense' })
    });
    const adjIdA = adjCreate.json.adjustmentId;
    const crossDel = await h.reqJson(srv.baseUrl, `/api/daybook/adjustments/${adjIdA}`, { method: 'DELETE', headers: bHdr });
    const aDaybookBefore = await h.reqJson(srv.baseUrl, '/api/daybook?date=2026-12-09', { headers: aHdr });
    rep.check(
      'Cross-tenant DELETE /api/daybook/adjustments/:id returns strict 404 without deleting',
      crossDel.status === 404 && (aDaybookBefore.json?.adjustments || []).length === 1,
      `status=${crossDel.status}, count=${(aDaybookBefore.json?.adjustments || []).length}`
    );

    const missingDel = await h.reqJson(srv.baseUrl, '/api/daybook/adjustments/999999', { method: 'DELETE', headers: aHdr });
    const badDel = await h.reqJson(srv.baseUrl, '/api/daybook/adjustments/badid', { method: 'DELETE', headers: aHdr });
    rep.check('Missing/malformed adjustment DELETE ID returns 404', missingDel.status === 404 && badDel.status === 404, `${missingDel.status},${badDel.status}`);

    const validDel = await h.reqJson(srv.baseUrl, `/api/daybook/adjustments/${adjIdA}`, { method: 'DELETE', headers: aHdr });
    const aDaybookAfter = await h.reqJson(srv.baseUrl, '/api/daybook?date=2026-12-09', { headers: aHdr });
    const tbAfterDel = await h.reqJson(srv.baseUrl, '/api/accounting/trial-balance', { headers: aHdr });
    const dbRo3 = new h.DatabaseSync(ws.dbPath, { readOnly: true });
    const adjJeReversed = dbRo3.prepare("SELECT status FROM journal_entries WHERE source_type = 'daybook_adjustment' AND source_id = ?").get(adjIdA)?.status;
    dbRo3.close();
    rep.check(
      'Valid same-tenant DELETE removes adjustment (200), reverses JE & keeps TB balanced',
      validDel.status === 200 && (aDaybookAfter.json?.adjustments || []).length === 0 && adjJeReversed === 'reversed' && tbAfterDel.json?.is_balanced === true,
      `del=${validDel.status}, je=${adjJeReversed}, balanced=${tbAfterDel.json?.is_balanced}`
    );

    const gstB = await h.reqJson(srv.baseUrl, '/api/reports/gst', { headers: bHdr });
    const pnlB = await h.reqJson(srv.baseUrl, '/api/accounting/profit-loss', { headers: bHdr });
    rep.check(
      'Tenant B GST & P&L remain zero and isolated',
      Number(gstB.json?.summary?.outputGst || 0) === 0 && Number(pnlB.json?.total_income || 0) === 0,
      `gstB=${gstB.json?.summary?.outputGst || 0}, incomeB=${pnlB.json?.total_income || 0}`
    );

    // Explicit CSRF Double-Submit Layer Verification
    const cookieLogin = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'beta_hardening', password: 'BetaStrongPassword#2026!' })
    });
    const setCookies = typeof cookieLogin.headers.getSetCookie === 'function'
      ? cookieLogin.headers.getSetCookie()
      : String(cookieLogin.headers.get('set-cookie') || '').split(/,(?=\s*[a-z_]+=)/i);
    const sessCookie = setCookies.find(c => c.startsWith('session_token='))?.split(';')[0] || '';
    const csrfCookieRaw = setCookies.find(c => c.startsWith('csrf_token=')) || '';
    const csrfCookie = csrfCookieRaw.split(';')[0] || '';
    const csrfVal = cookieLogin.json?.csrfToken || '';
    rep.check(
      'Login sets HttpOnly session_token + readable SameSite=Lax csrf_token cookie matching JSON csrfToken',
      Boolean(sessCookie) && Boolean(csrfCookie) && !/;\s*HttpOnly/i.test(csrfCookieRaw) && /SameSite=Lax/i.test(csrfCookieRaw) && csrfCookie === `csrf_token=${csrfVal}`
    );

    const cookieHeaderOnly = { 'Content-Type': 'application/json', 'Cookie': `${sessCookie}; ${csrfCookie}` };
    const noCsrfPost = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST', headers: cookieHeaderOnly, body: JSON.stringify({ name: 'NoCsrfClient', phone: '9864011000' })
    });
    const badCsrfPost = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST', headers: { ...cookieHeaderOnly, 'X-CSRF-Token': 'forged_csrf_token_000' }, body: JSON.stringify({ name: 'BadCsrfClient', phone: '9864011001' })
    });
    const evilOriginPost = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST',
      headers: { ...cookieHeaderOnly, 'X-CSRF-Token': csrfVal, 'Origin': 'https://evil-attacker.example' },
      body: JSON.stringify({ name: 'EvilOriginClient', phone: '9864011002' })
    });
    const validCsrfPost = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST',
      headers: { ...cookieHeaderOnly, 'X-CSRF-Token': csrfVal },
      body: JSON.stringify({ name: 'ValidCsrfClient', phone: '9864011003' })
    });
    const bearerOnlyPost = await h.reqJson(srv.baseUrl, '/api/customers', {
      method: 'POST',
      headers: bHdr,
      body: JSON.stringify({ name: 'BearerOnlyClient', phone: '9864011004' })
    });
    const exemptLoginWhileCookied = await h.reqJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      headers: cookieHeaderOnly,
      body: JSON.stringify({ username: 'beta_hardening', password: 'BetaStrongPassword#2026!' })
    });
    const exemptWebhookWhileCookied = await h.reqJson(srv.baseUrl, '/api/billing/webhook', {
      method: 'POST',
      headers: cookieHeaderOnly,
      body: JSON.stringify({ event_id: 'csrf_exempt_probe' })
    });
    const noCsrfLogout = await h.reqJson(srv.baseUrl, '/api/auth/logout', { method: 'POST', headers: cookieHeaderOnly });
    const validCsrfLogout = await h.reqJson(srv.baseUrl, '/api/auth/logout', {
      method: 'POST', headers: { ...cookieHeaderOnly, 'X-CSRF-Token': csrfVal }
    });
    rep.check(
      'CSRF blocks cookie-only mutations without/invalid token (403 CSRF_INVALID), allows matching X-CSRF-Token, exempts Bearer & login/webhooks',
      noCsrfPost.status === 403 && noCsrfPost.json?.code === 'CSRF_INVALID'
        && badCsrfPost.status === 403 && badCsrfPost.json?.code === 'CSRF_INVALID'
        && evilOriginPost.status === 403 && evilOriginPost.json?.code === 'CSRF_INVALID'
        && validCsrfPost.status === 201
        && bearerOnlyPost.status === 201
        && exemptLoginWhileCookied.status === 200
        && exemptWebhookWhileCookied.status === 401
        && noCsrfLogout.status === 403 && noCsrfLogout.json?.code === 'CSRF_INVALID'
        && validCsrfLogout.status === 200,
      `noCsrf=${noCsrfPost.status}(${noCsrfPost.json?.code}), ok=${validCsrfPost.status}, bearer=${bearerOnlyPost.status}, login=${exemptLoginWhileCookied.status}, logout=${validCsrfLogout.status}`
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
