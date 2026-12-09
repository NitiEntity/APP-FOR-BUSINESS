// tallyPullService.js - Complete TallyPrime Bidirectional Pull & Master Ingestion Engine
// Communicates with TallyPrime XML Server (default http://127.0.0.1:9000)

const { escapeXml } = require('./tally');

function formatTallyDate(dateStr) {
  if (!dateStr) return '';
  return dateStr.replace(/[^0-9]/g, '');
}

/**
 * Execute HTTP POST with XML envelope to Tally Prime
 */
async function queryTallyXml(xmlPayload, tallyUrl = 'http://localhost:9000', timeoutMs = 8000) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const res = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml;charset=utf-8' },
      body: xmlPayload,
      signal: controller.signal
    });

    clearTimeout(timer);
    const text = await res.text();
    return { success: true, text, status: res.status };
  } catch (err) {
    return { success: false, error: err.message, offline: true };
  }
}

/**
 * 1. Fetch Company Information from TallyPrime
 */
async function fetchCompanyInfo(tallyUrl = 'http://localhost:9000') {
  const reqXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>List of Companies</REPORTNAME>
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

  const resp = await queryTallyXml(reqXml, tallyUrl, 5000);
  if (!resp.success) return { success: false, error: resp.error, online: false };

  const companyMatches = [...resp.text.matchAll(/<COMPANYNAME>(.*?)<\/COMPANYNAME>/gi)].map(m => m[1].replace(/&amp;/g, '&').trim());
  const gstinMatch = resp.text.match(/<PARTYGSTIN>(.*?)<\/PARTYGSTIN>/i);
  const stateMatch = resp.text.match(/<STATENAME>(.*?)<\/STATENAME>/i);

  return {
    success: true,
    online: true,
    companies: companyMatches,
    active_company: companyMatches[0] || '',
    gstin: gstinMatch ? gstinMatch[1].trim() : '',
    state: stateMatch ? stateMatch[1].trim() : ''
  };
}

/**
 * 2. Fetch Ledger Groups from TallyPrime
 */
async function fetchLedgerGroups(tallyUrl = 'http://localhost:9000', db = null) {
  const reqXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>List of Accounts</REPORTNAME>
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
          <ACCOUNTTYPE>Groups</ACCOUNTTYPE>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

  const resp = await queryTallyXml(reqXml, tallyUrl, 8000);
  if (!resp.success) {
    if (db) {
      const cached = db.prepare('SELECT name, parent_group, synced_at FROM tally_master_groups ORDER BY name ASC').all();
      return { success: true, from_cache: true, groups: cached };
    }
    return { success: false, error: resp.error };
  }

  const groups = [];
  const groupBlocks = [...resp.text.matchAll(/<GROUP\s+NAME="([^"]+)"[^>]*>([\s\S]*?)<\/GROUP>/gi)];
  for (const b of groupBlocks) {
    const name = b[1].replace(/&amp;/g, '&').trim();
    const parentMatch = b[2].match(/<PARENT>(.*?)<\/PARENT>/i);
    const parent = parentMatch ? parentMatch[1].replace(/&amp;/g, '&').trim() : '';
    groups.push({ name, parent_group: parent });
  }

  if (groups.length === 0) {
    const names = [...resp.text.matchAll(/<NAME>(.*?)<\/NAME>/gi)].map(m => m[1].replace(/&amp;/g, '&').trim());
    for (const n of names) {
      if (n && !n.startsWith('$$') && !groups.some(g => g.name === n)) {
        groups.push({ name: n, parent_group: '' });
      }
    }
  }

  if (db && groups.length > 0) {
    const upsertStmt = db.prepare(`
      INSERT INTO tally_master_groups (name, parent_group, synced_at)
      VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(name) DO UPDATE SET parent_group = excluded.parent_group, synced_at = CURRENT_TIMESTAMP
    `);
    for (const g of groups) {
      try { upsertStmt.run(g.name, g.parent_group || ''); } catch (_) {}
    }
  }

  return { success: true, count: groups.length, groups };
}

/**
 * 3. Fetch All Ledgers (Customers, Suppliers, Services, Bank, Taxes)
 */
async function fetchLedgers(tallyUrl = 'http://localhost:9000', db = null) {
  const reqXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>List of Accounts</REPORTNAME>
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
          <ACCOUNTTYPE>All Ledgers</ACCOUNTTYPE>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

  const resp = await queryTallyXml(reqXml, tallyUrl, 10000);
  if (!resp.success) {
    if (db) {
      const cached = db.prepare('SELECT * FROM tally_master_ledgers ORDER BY name ASC').all();
      return { success: true, from_cache: true, ledgers: cached };
    }
    return { success: false, error: resp.error };
  }

  const ledgers = [];
  const ledgerBlocks = [...resp.text.matchAll(/<LEDGER\s+NAME="([^"]+)"[^>]*>([\s\S]*?)<\/LEDGER>/gi)];

  for (const b of ledgerBlocks) {
    const name = b[1].replace(/&amp;/g, '&').trim();
    const content = b[2];
    const parentMatch = content.match(/<PARENT>(.*?)<\/PARENT>/i);
    const parent = parentMatch ? parentMatch[1].replace(/&amp;/g, '&').trim() : '';
    const openBalMatch = content.match(/<OPENINGBALANCE>(.*?)<\/OPENINGBALANCE>/i);
    const closingBalMatch = content.match(/<CLOSINGBALANCE>(.*?)<\/CLOSINGBALANCE>/i);
    const gstinMatch = content.match(/<PARTYGSTIN>(.*?)<\/PARTYGSTIN>/i);
    const stateMatch = content.match(/<STATENAME>(.*?)<\/STATENAME>/i);
    const addressMatch = content.match(/<ADDRESS>(.*?)<\/ADDRESS>/i);
    const phoneMatch = content.match(/<LEDGERPHONE>(.*?)<\/LEDGERPHONE>/i);

    ledgers.push({
      name,
      parent_group: parent,
      opening_balance: openBalMatch ? parseFloat(openBalMatch[1]) || 0.0 : 0.0,
      closing_balance: closingBalMatch ? parseFloat(closingBalMatch[1]) || 0.0 : 0.0,
      gstin: gstinMatch ? gstinMatch[1].trim() : '',
      state: stateMatch ? stateMatch[1].trim() : '',
      address: addressMatch ? addressMatch[1].replace(/&amp;/g, '&').trim() : '',
      phone: phoneMatch ? phoneMatch[1].trim() : ''
    });
  }

  if (ledgers.length === 0) {
    const names = [...resp.text.matchAll(/<NAME>(.*?)<\/NAME>/gi)].map(m => m[1].replace(/&amp;/g, '&').trim());
    for (const n of names) {
      if (n && !n.startsWith('$$') && !ledgers.some(l => l.name === n)) {
        ledgers.push({
          name: n,
          parent_group: '',
          opening_balance: 0.0,
          closing_balance: 0.0,
          gstin: '',
          state: '',
          address: '',
          phone: ''
        });
      }
    }
  }

  if (db && ledgers.length > 0) {
    const upsertStmt = db.prepare(`
      INSERT INTO tally_master_ledgers (name, parent_group, opening_balance, closing_balance, gstin, state, address, phone, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(name) DO UPDATE SET
        parent_group = excluded.parent_group,
        opening_balance = excluded.opening_balance,
        closing_balance = excluded.closing_balance,
        gstin = excluded.gstin,
        state = excluded.state,
        address = excluded.address,
        phone = excluded.phone,
        synced_at = CURRENT_TIMESTAMP
    `);
    for (const l of ledgers) {
      try {
        upsertStmt.run(l.name, l.parent_group, l.opening_balance, l.closing_balance, l.gstin, l.state, l.address, l.phone);
      } catch (_) {}
    }
  }

  return { success: true, count: ledgers.length, ledgers };
}

/**
 * 4. Fetch Stock Items
 */
async function fetchStockItems(tallyUrl = 'http://localhost:9000', db = null) {
  const reqXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>List of Accounts</REPORTNAME>
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
          <ACCOUNTTYPE>Stock Items</ACCOUNTTYPE>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

  const resp = await queryTallyXml(reqXml, tallyUrl, 8000);
  if (!resp.success) {
    if (db) {
      const cached = db.prepare('SELECT * FROM tally_master_stock_items ORDER BY name ASC').all();
      return { success: true, from_cache: true, stock_items: cached };
    }
    return { success: false, error: resp.error };
  }

  const items = [];
  const blocks = [...resp.text.matchAll(/<STOCKITEM\s+NAME="([^"]+)"[^>]*>([\s\S]*?)<\/STOCKITEM>/gi)];
  for (const b of blocks) {
    const name = b[1].replace(/&amp;/g, '&').trim();
    const parentMatch = b[2].match(/<PARENT>(.*?)<\/PARENT>/i);
    const unitMatch = b[2].match(/<BASEUNITS>(.*?)<\/BASEUNITS>/i);
    const rateMatch = b[2].match(/<STANDARDRATE>(.*?)<\/STANDARDRATE>/i);

    items.push({
      name,
      parent_group: parentMatch ? parentMatch[1].replace(/&amp;/g, '&').trim() : '',
      base_unit: unitMatch ? unitMatch[1].trim() : 'Nos',
      standard_rate: rateMatch ? parseFloat(rateMatch[1]) || 0.0 : 0.0
    });
  }

  if (db && items.length > 0) {
    const upsertStmt = db.prepare(`
      INSERT INTO tally_master_stock_items (name, parent_group, base_unit, standard_rate, synced_at)
      VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(name) DO UPDATE SET
        parent_group = excluded.parent_group,
        base_unit = excluded.base_unit,
        standard_rate = excluded.standard_rate,
        synced_at = CURRENT_TIMESTAMP
    `);
    for (const itm of items) {
      try { upsertStmt.run(itm.name, itm.parent_group, itm.base_unit, itm.standard_rate); } catch (_) {}
    }
  }

  return { success: true, count: items.length, stock_items: items };
}

/**
 * 5. Fetch Voucher Types registered in Tally
 */
async function fetchVoucherTypes(tallyUrl = 'http://localhost:9000') {
  const reqXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>List of Accounts</REPORTNAME>
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
          <ACCOUNTTYPE>Voucher Types</ACCOUNTTYPE>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

  const resp = await queryTallyXml(reqXml, tallyUrl, 6000);
  if (!resp.success) {
    return {
      success: true,
      from_defaults: true,
      voucher_types: [
        'Sales', 'Services Sales', 'Purchase', 'Purchase Service', 'Purchase Goods',
        'Receipt', 'Payment', 'Contra', 'Journal', 'Credit Note', 'Debit Note'
      ]
    };
  }

  const vTypes = [...resp.text.matchAll(/<NAME>(.*?)<\/NAME>/gi)]
    .map(m => m[1].replace(/&amp;/g, '&').trim())
    .filter(n => n && !n.startsWith('$$'));

  return {
    success: true,
    voucher_types: vTypes.length > 0 ? vTypes : [
      'Sales', 'Services Sales', 'Purchase', 'Receipt', 'Payment', 'Contra', 'Journal'
    ]
  };
}

/**
 * 6. Parse Vouchers from Raw XML string (Day Book or exported Collection)
 */
function parseVouchersFromXml(xmlContent) {
  const vouchers = [];
  const vchBlocks = [...xmlContent.matchAll(/<VOUCHER\s+([^>]*)>([\s\S]*?)<\/VOUCHER>/gi)];

  for (const b of vchBlocks) {
    const attrs = b[1];
    const body = b[2];

    const remoteIdMatch = attrs.match(/REMOTEID="([^"]+)"/i);
    const guidMatch = body.match(/<GUID>(.*?)<\/GUID>/i);
    const typeMatch = body.match(/<VOUCHERTYPENAME>(.*?)<\/VOUCHERTYPENAME>/i) || attrs.match(/VCHTYPE="([^"]+)"/i);
    const noMatch = body.match(/<VOUCHERNUMBER>(.*?)<\/VOUCHERNUMBER>/i);
    const dateMatch = body.match(/<DATE[^>]*>(.*?)<\/DATE>/i);
    const partyMatch = body.match(/<PARTYLEDGERNAME[^>]*>(.*?)<\/PARTYLEDGERNAME>/i);
    const narrationMatch = body.match(/<NARRATION[^>]*>(.*?)<\/NARRATION>/i);

    // Extract line ledger entries
    const lineEntries = [];
    const ledgerBlocks = [...body.matchAll(/<(?:ALLLEDGERENTRIES|LEDGERENTRIES)\.LIST>([\s\S]*?)<\/(?:ALLLEDGERENTRIES|LEDGERENTRIES)\.LIST>/gi)];
    let voucherTotal = 0.0;

    for (const lb of ledgerBlocks) {
      const lNameMatch = lb[1].match(/<LEDGERNAME>(.*?)<\/LEDGERNAME>/i);
      const lAmtMatch = lb[1].match(/<AMOUNT>(.*?)<\/AMOUNT>/i);
      if (lNameMatch) {
        const lAmt = lAmtMatch ? parseFloat(lAmtMatch[1]) || 0.0 : 0.0;
        lineEntries.push({
          ledger_name: lNameMatch[1].replace(/&amp;/g, '&').trim(),
          amount: lAmt
        });
        if (Math.abs(lAmt) > voucherTotal) voucherTotal = Math.abs(lAmt);
      }
    }

    if (noMatch && typeMatch) {
      const rawDate = dateMatch ? dateMatch[1].trim() : '';
      let formattedDate = rawDate;
      if (rawDate.length === 8 && /^\d{8}$/.test(rawDate)) {
        formattedDate = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
      }

      vouchers.push({
        guid: guidMatch ? guidMatch[1].trim() : (remoteIdMatch ? remoteIdMatch[1] : `TALLY-${Date.now()}-${Math.random()}`),
        remote_id: remoteIdMatch ? remoteIdMatch[1] : '',
        voucher_no: noMatch[1].replace(/&amp;/g, '&').trim(),
        voucher_type: typeMatch[1].replace(/&amp;/g, '&').trim(),
        voucher_date: formattedDate,
        party_name: partyMatch ? partyMatch[1].replace(/&amp;/g, '&').trim() : (lineEntries[0]?.ledger_name || 'Cash'),
        amount: voucherTotal,
        narration: narrationMatch ? narrationMatch[1].replace(/&amp;/g, '&').trim() : '',
        line_entries: lineEntries
      });
    }
  }

  return vouchers;
}

/**
 * 7. Ingest parsed vouchers into SQLite database with deduplication
 */
function importVouchersToDatabase(db, vouchers) {
  if (!vouchers || vouchers.length === 0) return { inserted: 0, updated: 0 };

  const insertStmt = db.prepare(`
    INSERT INTO tally_vouchers (guid, remote_id, voucher_no, voucher_type, voucher_date, party_name, amount, narration, line_entries_json, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(guid) DO UPDATE SET
      voucher_no = excluded.voucher_no,
      voucher_type = excluded.voucher_type,
      voucher_date = excluded.voucher_date,
      party_name = excluded.party_name,
      amount = excluded.amount,
      narration = excluded.narration,
      line_entries_json = excluded.line_entries_json,
      synced_at = CURRENT_TIMESTAMP
  `);

  let count = 0;
  for (const v of vouchers) {
    try {
      insertStmt.run(
        v.guid,
        v.remote_id || '',
        v.voucher_no,
        v.voucher_type,
        v.voucher_date,
        v.party_name,
        v.amount,
        v.narration || '',
        JSON.stringify(v.line_entries || [])
      );
      count++;
    } catch (_) {}
  }

  return { imported: count };
}

/**
 * 8. Pull All Vouchers from TallyPrime via Day Book
 */
async function fetchAllVouchers(tallyUrl = 'http://localhost:9000', fromDate = '2026-04-01', toDate = '2027-03-31', db = null) {
  const fDate = formatTallyDate(fromDate) || '20260401';
  const tDate = formatTallyDate(toDate) || '20270331';

  const reqXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Day Book</REPORTNAME>
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
          <SVFROMDATE>${fDate}</SVFROMDATE>
          <SVTODATE>${tDate}</SVTODATE>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

  const resp = await queryTallyXml(reqXml, tallyUrl, 15000);
  if (!resp.success) {
    if (db) {
      const cached = db.prepare('SELECT * FROM tally_vouchers ORDER BY voucher_date DESC LIMIT 100').all();
      return { success: true, from_cache: true, count: cached.length, vouchers: cached };
    }
    return { success: false, error: resp.error };
  }

  const vouchers = parseVouchersFromXml(resp.text);
  if (db && vouchers.length > 0) {
    importVouchersToDatabase(db, vouchers);
  }

  return { success: true, count: vouchers.length, vouchers };
}

/**
 * 9. Fetch Financial Reports from TallyPrime (Trial Balance, P&L, Balance Sheet)
 */
async function fetchFinancialReport(tallyUrl = 'http://localhost:9000', reportType = 'Trial Balance', db = null) {
  const validReports = {
    'Trial Balance': 'Trial Balance',
    'Profit & Loss': 'Profit and Loss',
    'Balance Sheet': 'Balance Sheet'
  };

  const tallyReportName = validReports[reportType] || 'Trial Balance';

  const reqXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>${tallyReportName}</REPORTNAME>
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

  const resp = await queryTallyXml(reqXml, tallyUrl, 12000);
  const today = new Date().toISOString().split('T')[0];

  if (!resp.success) {
    if (db) {
      const cached = db.prepare('SELECT payload_json, synced_at FROM tally_reports_cache WHERE report_type = ? ORDER BY id DESC LIMIT 1').get(reportType);
      if (cached) {
        return { success: true, from_cache: true, report_type: reportType, data: JSON.parse(cached.payload_json), synced_at: cached.synced_at };
      }
    }
    return { success: false, error: resp.error };
  }

  // Parse key figures from report XML
  const accounts = [];
  const lines = [...resp.text.matchAll(/<LINE>([\s\S]*?)<\/LINE>/gi)];
  for (const l of lines) {
    const nameMatch = l[1].match(/<DSPACCNAME>(.*?)<\/DSPACCNAME>/i);
    const debitMatch = l[1].match(/<DSPCLDRAMTA>(.*?)<\/DSPCLDRAMTA>/i);
    const creditMatch = l[1].match(/<DSPCLCRAMTA>(.*?)<\/DSPCLCRAMTA>/i);
    if (nameMatch) {
      accounts.push({
        name: nameMatch[1].replace(/&amp;/g, '&').trim(),
        debit: debitMatch ? parseFloat(debitMatch[1]) || 0.0 : 0.0,
        credit: creditMatch ? parseFloat(creditMatch[1]) || 0.0 : 0.0
      });
    }
  }

  const reportPayload = {
    report_type: reportType,
    as_of_date: today,
    accounts,
    account_count: accounts.length,
    raw_snippet: resp.text.slice(0, 500)
  };

  if (db) {
    try {
      db.prepare(`
        INSERT INTO tally_reports_cache (report_type, as_of_date, payload_json, synced_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(report_type, as_of_date) DO UPDATE SET
          payload_json = excluded.payload_json,
          synced_at = CURRENT_TIMESTAMP
      `).run(reportType, today, JSON.stringify(reportPayload));
    } catch (_) {}
  }

  return { success: true, report_type: reportType, data: reportPayload };
}

module.exports = {
  fetchCompanyInfo,
  fetchLedgerGroups,
  fetchLedgers,
  fetchStockItems,
  fetchVoucherTypes,
  fetchAllVouchers,
  fetchFinancialReport,
  parseVouchersFromXml,
  importVouchersToDatabase
};
