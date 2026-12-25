// accountingConnectors.js - Universal Multi-Accounting Software Adapter & Export/Import Engine
// Supports Built-in Standalone Ledger, TallyPrime / Tally.ERP 9, Zoho Books, BUSY, Marg ERP,
// Vyapar / myBillBook, QuickBooks Online/Desktop (.IIF & CSV), Xero, ClearTax / GSTR-1 JSON,
// and Universal ERP / REST Webhook (Odoo, ERPNext, SAP, Sage, Wave, FreshBooks).

const { buildSaleVoucherXml, buildPurchaseVoucherXml, wrapInTallyEnvelope } = require('./tally');

const SUPPORTED_ACCOUNTING_SOFTWARES = [
  {
    id: 'universal',
    name: 'Built-in Double-Entry Ledger (Standalone)',
    vendor: 'Native SQLite Accounting Engine',
    category: 'Standalone',
    syncMode: 'Built-in Real-Time',
    formats: ['CSV', 'JSON', 'GSTR-1 JSON'],
    description: 'Complete standalone Indian GST & Double-Entry accounting built right into the app — zero external software required.'
  },
  {
    id: 'tally',
    name: 'TallyPrime / Tally.ERP 9',
    vendor: 'Tally Solutions',
    category: 'Desktop ERP',
    syncMode: 'Live XML HTTP (Port 9000) + XML File Export',
    formats: ['Tally XML', 'CSV'],
    description: 'Two-way localhost XML synchronization (Port 9000) plus downloadable Tally XML import vouchers & masters.'
  },
  {
    id: 'zoho_books',
    name: 'Zoho Books / Zoho Invoice',
    vendor: 'Zoho Corporation',
    category: 'Cloud Accounting',
    syncMode: 'Zoho CSV Import Pack + Webhook',
    formats: ['Zoho Invoices CSV', 'Zoho Bills CSV', 'Zoho Contacts CSV', 'Zoho Items CSV'],
    description: 'Pre-formatted Zoho Books CSV import files with GST tax treatment, HSN/SAC codes, and customer/vendor ledgers.'
  },
  {
    id: 'busy',
    name: 'BUSY Accounting Software',
    vendor: 'BUSY Infotech',
    category: 'Desktop GST ERP',
    syncMode: 'BUSY XML / Excel CSV Interchange',
    formats: ['BUSY Voucher CSV', 'BUSY XML', 'Party Master CSV'],
    description: 'GST-compliant Sales, Purchase, Receipt, and Party Master interchange tailored for BUSY Accounting import.'
  },
  {
    id: 'marg_erp',
    name: 'Marg ERP 9+ / Marg Books',
    vendor: 'Marg ERP Ltd.',
    category: 'Inventory & Billing ERP',
    syncMode: 'Marg CSV / JSON Import Pack',
    formats: ['Marg Sales/Purchase CSV', 'Item & Stock CSV'],
    description: 'Inventory-first Sales, Purchase, Stock Valuation, and GST breakdown formatted for Marg ERP.'
  },
  {
    id: 'vyapar',
    name: 'Vyapar / myBillBook / Swipe',
    vendor: 'Small Business Billing Apps',
    category: 'Billing & Inventory',
    syncMode: 'Universal Party, Item & Voucher CSV',
    formats: ['Vyapar Party CSV', 'Vyapar Item CSV', 'Transaction CSV'],
    description: 'One-click Party Khata, Item Stock, and Invoice CSV export compatible with Vyapar, myBillBook, and Swipe.'
  },
  {
    id: 'quickbooks',
    name: 'QuickBooks Online & Desktop',
    vendor: 'Intuit',
    category: 'Global Cloud & Desktop',
    syncMode: 'QuickBooks CSV & .IIF Export',
    formats: ['QuickBooks Invoices CSV', 'QuickBooks Desktop .IIF', 'Expenses CSV'],
    description: 'Dual support for QuickBooks Online CSV imports and QuickBooks Desktop Intuit Interchange Format (.IIF).'
  },
  {
    id: 'xero',
    name: 'Xero Accounting',
    vendor: 'Xero',
    category: 'Global Cloud Accounting',
    syncMode: 'Xero CSV Import Pack',
    formats: ['Xero Sales CSV', 'Xero Bills CSV', 'Xero Contacts CSV'],
    description: 'Official Xero Invoice (*InvoiceNumber, *ContactName, *AccountCode, *TaxType) & Bill CSV column headers.'
  },
  {
    id: 'cleartax_gst',
    name: 'ClearTax / GSTN / CA Tax Suites (GSTR-1 & GSTR-3B)',
    vendor: 'ClearTax / GST Portal / Saral / Winman',
    category: 'GST Return & Compliance',
    syncMode: 'Official GSTR-1 JSON & B2B/B2CS CSV',
    formats: ['GSTR-1 JSON', 'B2B/B2CS CSV', 'HSN Summary CSV'],
    description: 'Government GSTN portal GSTR-1 JSON schema (b2b, b2cs, hsn) compatible with ClearTax, GSTHero, Saral, Genius, and Winman.'
  },
  {
    id: 'universal_erp',
    name: 'Odoo / ERPNext / SAP / Sage / Custom Webhook ERP',
    vendor: 'Universal Open Standards',
    category: 'Enterprise ERP / API',
    syncMode: 'Double-Entry Journal CSV, JSON & REST Webhook',
    formats: ['Double-Entry Journal CSV', 'Full JSON Bundle', 'REST Webhook'],
    description: 'Standard double-entry Debit/Credit Journal CSV & JSON bundle plus optional REST Webhook push for Odoo, ERPNext, Wave, or custom ERPs.'
  }
];

function csvCell(val) {
  if (val === null || val === undefined) return '""';
  let str = String(val);
  // Neutralize spreadsheet formula injection while preserving plain text
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function toCsv(headers, rows) {
  const headLine = headers.map(csvCell).join(',');
  const bodyLines = rows.map(r => headers.map((_, idx) => csvCell(r[idx])).join(','));
  return [headLine, ...bodyLines].join('\r\n');
}

function getAllAccountingDataset(db) {
  const settings = db.prepare('SELECT * FROM settings WHERE id = 1').get() || {};
  const sales = db.prepare('SELECT * FROM sales WHERE COALESCE(is_demo, 0) = 0 ORDER BY invoice_date DESC, id DESC').all();
  const saleItems = db.prepare('SELECT * FROM sale_items ORDER BY sale_id ASC, id ASC').all();
  const purchases = db.prepare('SELECT * FROM purchases WHERE COALESCE(is_demo, 0) = 0 ORDER BY bill_date DESC, id DESC').all();
  const customers = db.prepare('SELECT * FROM customers ORDER BY id ASC').all();
  const services = db.prepare('SELECT * FROM services WHERE is_active = 1 ORDER BY id ASC').all();
  const customerPayments = db.prepare('SELECT * FROM customer_payments ORDER BY id DESC').all();
  const supplierPayments = db.prepare('SELECT * FROM supplier_payments ORDER BY id DESC').all();
  const adjustments = db.prepare('SELECT * FROM daybook_adjustments ORDER BY adjustment_date DESC, id DESC').all();

  let journalEntries = [];
  let journalLines = [];
  try {
    journalEntries = db.prepare(`
      SELECT id, entry_no, entry_date, voucher_type, source_type, source_id,
             narration, status, total_debit, total_credit, created_at
      FROM journal_entries
      ORDER BY entry_date DESC, id DESC
    `).all();
    journalLines = db.prepare(`
      SELECT jl.journal_entry_id, jl.account_id, coa.account_code, coa.account_name,
             coa.primary_nature, jl.debit_amount, jl.credit_amount, jl.line_narration, jl.party_name
      FROM journal_lines jl
      JOIN chart_of_accounts coa ON jl.account_id = coa.id
      ORDER BY jl.journal_entry_id DESC, jl.line_no ASC, jl.id ASC
    `).all();
  } catch (_) {}

  const itemsBySaleId = {};
  for (const it of saleItems) {
    if (!itemsBySaleId[it.sale_id]) itemsBySaleId[it.sale_id] = [];
    itemsBySaleId[it.sale_id].push(it);
  }

  return { settings, sales, saleItems, itemsBySaleId, purchases, customers, services, customerPayments, supplierPayments, adjustments, journalEntries, journalLines };
}

function buildGstr1Json(data) {
  const { settings, sales, itemsBySaleId } = data;
  const gstin = settings.gstin || '';
  const now = new Date();
  const fp = `${String(now.getMonth() + 1).padStart(2, '0')}${now.getFullYear()}`;
  const validSales = sales.filter(s => s.status !== 'Cancelled' && s.status !== 'Voided');

  const b2bMap = {};
  const b2csMap = {};
  const hsnMap = {};

  let includedSalesTotal = 0;

  for (const s of validSales) {
    if (s.is_pass_through === 1) continue;
    const rawItems = itemsBySaleId[s.id] || [{
      item_name: s.service_name || 'Service',
      sac_code: s.sac_code || '998599',
      gst_rate: Number.isFinite(Number(s.gst_rate)) ? Number(s.gst_rate) : 18,
      quantity: Number(s.quantity || 1),
      taxable_amount: Number(s.taxable_amount || 0),
      cgst_amount: Number(s.cgst_amount || 0),
      sgst_amount: Number(s.sgst_amount || 0),
      igst_amount: Number(s.igst_amount || 0),
      line_total: Number(s.total_amount || 0),
      is_pass_through: 0
    }];
    const items = rawItems.filter(it => !it.is_pass_through);
    if (items.length === 0) continue;

    const saleTaxable = items.reduce((a, b) => a + Number(b.taxable_amount || 0), 0);
    const saleCgst = items.reduce((a, b) => a + Number(b.cgst_amount || 0), 0);
    const saleSgst = items.reduce((a, b) => a + Number(b.sgst_amount || 0), 0);
    const saleIgst = items.reduce((a, b) => a + Number(b.igst_amount || 0), 0);
    const saleTotal = items.length === rawItems.length
      ? Number(s.total_amount || 0)
      : Number((saleTaxable + saleCgst + saleSgst + saleIgst).toFixed(2));
    includedSalesTotal += saleTotal;

    const ctin = (s.customer_gstin || '').trim().toUpperCase();
    const pos = String(settings.state_code || '00').padStart(2, '0');
    const rate = items[0]?.gst_rate !== undefined && items[0]?.gst_rate !== null ? Number(items[0].gst_rate) : (Number.isFinite(Number(s.gst_rate)) ? Number(s.gst_rate) : 18);

    if (ctin.length === 15) {
      if (!b2bMap[ctin]) b2bMap[ctin] = { ctin, inv: [] };
      b2bMap[ctin].inv.push({
        inum: s.invoice_no,
        idt: s.invoice_date,
        val: Number(Number(saleTotal || 0).toFixed(2)),
        pos,
        rchrg: 'N',
        inv_typ: 'R',
        itms: items.map((it, idx) => ({
          num: idx + 1,
          itm_det: {
            rt: Number(it.gst_rate ?? rate),
            txval: Number(Number(it.taxable_amount || 0).toFixed(2)),
            iamt: Number(Number(it.igst_amount || 0).toFixed(2)),
            camt: Number(Number(it.cgst_amount || 0).toFixed(2)),
            samt: Number(Number(it.sgst_amount || 0).toFixed(2))
          }
        }))
      });
    } else {
      const key = `${pos}|${rate}`;
      if (!b2csMap[key]) {
        b2csMap[key] = { sply_ty: s.is_interstate ? 'INTER' : 'INTRA', rt: rate, typ: 'OE', pos, txval: 0, camt: 0, samt: 0, iamt: 0 };
      }
      b2csMap[key].txval += saleTaxable;
      b2csMap[key].camt += saleCgst;
      b2csMap[key].samt += saleSgst;
      b2csMap[key].iamt += saleIgst;
    }

    for (const it of items) {
      const hsnCode = String(it.sac_code || '998599');
      const hKey = `${hsnCode}|${it.gst_rate ?? rate}`;
      if (!hsnMap[hKey]) {
        hsnMap[hKey] = {
          hsn_sc: hsnCode,
          desc: it.item_name || 'Item',
          uqc: it.unit ? String(it.unit).toUpperCase().slice(0, 3) : 'OTH',
          qty: 0,
          val: 0,
          txval: 0,
          iamt: 0,
          camt: 0,
          samt: 0,
          rt: Number(it.gst_rate ?? rate)
        };
      }
      hsnMap[hKey].qty += Number(it.quantity || 1);
      hsnMap[hKey].val += Number(it.line_total || it.total_amount || it.taxable_amount || 0);
      hsnMap[hKey].txval += Number(it.taxable_amount || 0);
      hsnMap[hKey].iamt += Number(it.igst_amount || 0);
      hsnMap[hKey].camt += Number(it.cgst_amount || 0);
      hsnMap[hKey].samt += Number(it.sgst_amount || 0);
    }
  }

  return {
    gstin,
    fp,
    gt: Number(includedSalesTotal.toFixed(2)),
    b2b: Object.values(b2bMap),
    b2cs: Object.values(b2csMap).map(r => ({
      ...r,
      txval: Number(r.txval.toFixed(2)),
      camt: Number(r.camt.toFixed(2)),
      samt: Number(r.samt.toFixed(2)),
      iamt: Number(r.iamt.toFixed(2))
    })),
    hsn: {
      data: Object.values(hsnMap).map((h, i) => ({
        num: i + 1,
        ...h,
        val: Number(h.val.toFixed(2)),
        txval: Number(h.txval.toFixed(2)),
        iamt: Number(h.iamt.toFixed(2)),
        camt: Number(h.camt.toFixed(2)),
        samt: Number(h.samt.toFixed(2))
      }))
    }
  };
}

function buildDoubleEntryJournalRows(data) {
  const { settings, sales, purchases, journalEntries, journalLines } = data;
  if (Array.isArray(journalEntries) && journalEntries.length > 0 && Array.isArray(journalLines) && journalLines.length > 0) {
    const linesByEntry = {};
    for (const ln of journalLines) {
      if (!linesByEntry[ln.journal_entry_id]) linesByEntry[ln.journal_entry_id] = [];
      linesByEntry[ln.journal_entry_id].push(ln);
    }
    const ledgerRows = [];
    for (const je of journalEntries) {
      const lines = linesByEntry[je.id] || [];
      for (const ln of lines) {
        ledgerRows.push([
          je.entry_date,
          je.entry_no,
          je.voucher_type || 'Journal',
          `${ln.account_code} - ${ln.account_name}`,
          Number(ln.debit_amount || 0).toFixed(2),
          Number(ln.credit_amount || 0).toFixed(2),
          ln.line_narration || je.narration || ''
        ]);
      }
    }
    if (ledgerRows.length > 0) return ledgerRows;
  }
  const rows = [];
  const salesLedger = settings.sales_ledger || 'Sales';
  const purchaseLedger = settings.purchase_ledger || 'Purchases';

  for (const s of sales) {
    if (s.status === 'Cancelled' || s.status === 'Voided') continue;
    const debitLedger = s.payment_mode === 'Due'
      ? (s.customer_name || 'Sundry Debtors')
      : s.payment_mode === 'Cash'
        ? (settings.cash_ledger || 'Cash')
        : s.payment_mode === 'UPI'
          ? (settings.upi_ledger || 'UPI Clearing')
          : (settings.bank_ledger || 'Bank Account');

    const total = Number(s.total_amount || 0);
    const taxable = Number(s.taxable_amount || 0);
    const cgst = Number(s.cgst_amount || 0);
    const sgst = Number(s.sgst_amount || 0);
    const igst = Number(s.igst_amount || 0);

    rows.push([s.invoice_date, s.invoice_no, 'Sales', debitLedger, total.toFixed(2), '0.00', `Invoice ${s.invoice_no} (${s.service_name || 'Sale'})`]);
    rows.push([s.invoice_date, s.invoice_no, 'Sales', salesLedger, '0.00', taxable.toFixed(2), `Taxable Sales - ${s.customer_name || 'Customer'}`]);
    if (cgst > 0) rows.push([s.invoice_date, s.invoice_no, 'Sales', settings.output_cgst_ledger || 'Output CGST', '0.00', cgst.toFixed(2), 'Output CGST']);
    if (sgst > 0) rows.push([s.invoice_date, s.invoice_no, 'Sales', settings.output_sgst_ledger || 'Output SGST', '0.00', sgst.toFixed(2), 'Output SGST']);
    if (igst > 0) rows.push([s.invoice_date, s.invoice_no, 'Sales', settings.output_igst_ledger || 'Output IGST', '0.00', igst.toFixed(2), 'Output IGST']);
  }

  for (const p of purchases) {
    const creditLedger = p.payment_mode === 'Due' ? (p.vendor_name || p.supplier_name || 'Sundry Creditors') : (p.payment_mode || settings.bank_ledger || 'Cash');
    const total = Number(p.total_amount || 0);
    const taxable = Number(p.taxable_amount || 0);
    const cgst = Number(p.cgst_amount || 0);
    const sgst = Number(p.sgst_amount || 0);
    const igst = Number(p.igst_amount || 0);

    rows.push([p.bill_date, p.bill_no, 'Purchase', purchaseLedger, taxable.toFixed(2), '0.00', `Bill ${p.bill_no} - ${p.vendor_name || p.supplier_name || 'Vendor'}`]);
    if (cgst > 0) rows.push([p.bill_date, p.bill_no, 'Purchase', settings.input_cgst_ledger || 'Input CGST', cgst.toFixed(2), '0.00', 'Input CGST']);
    if (sgst > 0) rows.push([p.bill_date, p.bill_no, 'Purchase', settings.input_sgst_ledger || 'Input SGST', sgst.toFixed(2), '0.00', 'Input SGST']);
    if (igst > 0) rows.push([p.bill_date, p.bill_no, 'Purchase', settings.input_igst_ledger || 'Input IGST', igst.toFixed(2), '0.00', 'Input IGST']);
    rows.push([p.bill_date, p.bill_no, 'Purchase', creditLedger, '0.00', total.toFixed(2), `Vendor Bill ${p.bill_no}`]);
  }
  return rows;
}

/**
 * Generate ready-to-import accounting software export payload (file content, mime, filename)
 */
function exportAccountingPackage(db, software = 'universal', entity = 'sales') {
  const data = getAllAccountingDataset(db);
  const { settings, sales, itemsBySaleId, purchases, customers, services } = data;
  const sw = String(software || 'universal').toLowerCase();
  const scope = String(entity || 'sales').toLowerCase();
  const stamp = new Date().toISOString().slice(0, 10);

  if (scope === 'gstr1' || sw === 'cleartax_gst') {
    if (scope === 'b2b_csv') {
      const rows = sales
        .filter(s => s.status !== 'Cancelled' && s.status !== 'Voided')
        .map(s => [
          s.customer_gstin || 'URP',
          s.customer_name || 'Walk in Customer',
          s.invoice_no,
          s.invoice_date,
          Number(s.total_amount || 0).toFixed(2),
          s.customer_state || settings.state_name || '',
          `${Number(s.gst_rate || 18)}%`,
          Number(s.taxable_amount || 0).toFixed(2),
          Number(s.cgst_amount || 0).toFixed(2),
          Number(s.sgst_amount || 0).toFixed(2),
          Number(s.igst_amount || 0).toFixed(2),
          s.sac_code || '998599'
        ]);
      return {
        filename: `gstr1_sales_${stamp}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: toCsv(['Recipient GSTIN', 'Customer Name', 'Invoice Number', 'Invoice Date', 'Invoice Value', 'Place Of Supply', 'Rate', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'HSN/SAC'], rows)
      };
    }
    return {
      filename: `GSTR1_${stamp}.json`,
      contentType: 'application/json; charset=utf-8',
      content: JSON.stringify(buildGstr1Json(data), null, 2)
    };
  }

  if (sw === 'tally') {
    if (scope === 'purchases') {
      const msgs = purchases.map(p => buildPurchaseVoucherXml(p, settings)).join('\n');
      return {
        filename: `tally_purchases_${stamp}.xml`,
        contentType: 'application/xml; charset=utf-8',
        content: wrapInTallyEnvelope(msgs || '<!-- No purchases to export -->', settings.tally_company || settings.shop_name || 'Default Company')
      };
    }
    const validSales = sales.filter(s => s.status !== 'Cancelled' && s.status !== 'Voided');
    const msgs = validSales.map(s => buildSaleVoucherXml(s, itemsBySaleId[s.id] || null, settings)).join('\n');
    return {
      filename: `tally_sales_vouchers_${stamp}.xml`,
      contentType: 'application/xml; charset=utf-8',
      content: wrapInTallyEnvelope(msgs || '<!-- No sales vouchers to export -->', settings.tally_company || settings.shop_name || 'Default Company')
    };
  }

  if (sw === 'quickbooks' && scope === 'iif') {
    const lines = [
      '!TRNS\tTRNSTYPE\tDATE\tACCNT\tNAME\tAMOUNT\tDOCNUM\tMEMO',
      '!SPL\tTRNSTYPE\tDATE\tACCNT\tNAME\tAMOUNT\tDOCNUM\tMEMO',
      '!ENDTRNS'
    ];
    for (const s of sales) {
      if (s.status === 'Cancelled' || s.status === 'Voided') continue;
      const total = Number(s.total_amount || 0).toFixed(2);
      const taxable = Number(s.taxable_amount || 0);
      const gst = Number((s.cgst_amount || 0) + (s.sgst_amount || 0) + (s.igst_amount || 0));
      const debitAcc = s.payment_mode === 'Due' ? 'Accounts Receivable' : (s.payment_mode === 'Cash' ? 'Cash in Hand' : 'Bank Account');
      const dParts = String(s.invoice_date || stamp).split('-');
      const qbDate = dParts.length === 3 ? `${dParts[1]}/${dParts[2]}/${dParts[0]}` : stamp;
      lines.push(`TRNS\tINVOICE\t${qbDate}\t${debitAcc}\t${s.customer_name || 'Walk in Customer'}\t${total}\t${s.invoice_no}\t${s.service_name || 'Sale'}`);
      lines.push(`SPL\tINVOICE\t${qbDate}\tSales Income\t${s.customer_name || 'Walk in Customer'}\t-${taxable.toFixed(2)}\t${s.invoice_no}\tTaxable Value`);
      if (gst > 0) {
        lines.push(`SPL\tINVOICE\t${qbDate}\tGST Payable\tGST Authority\t-${gst.toFixed(2)}\t${s.invoice_no}\tOutput GST`);
      }
      lines.push('ENDTRNS');
    }
    return {
      filename: `quickbooks_desktop_${stamp}.iif`,
      contentType: 'text/plain; charset=utf-8',
      content: lines.join('\r\n')
    };
  }

  if (sw === 'xero') {
    if (scope === 'purchases') {
      const rows = purchases.map(p => [
        p.vendor_name || p.supplier_name || 'Vendor',
        p.bill_no,
        p.bill_date,
        p.bill_date,
        p.category || p.expense_category || 'Purchase / Expense',
        1,
        Number(p.taxable_amount || 0).toFixed(2),
        '500',
        `GST ${Number(p.gst_rate || 18)}%`,
        Number((p.cgst_amount || 0) + (p.sgst_amount || 0) + (p.igst_amount || 0)).toFixed(2)
      ]);
      return {
        filename: `xero_bills_${stamp}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: toCsv(['*ContactName', '*InvoiceNumber', '*InvoiceDate', '*DueDate', '*Description', '*Quantity', '*UnitAmount', '*AccountCode', '*TaxType', 'TaxAmount'], rows)
      };
    }
    const rows = sales
      .filter(s => s.status !== 'Cancelled' && s.status !== 'Voided')
      .map(s => [
        s.customer_name || 'Walk in Customer',
        s.invoice_no,
        s.invoice_date,
        s.invoice_date,
        s.service_name || 'Sale',
        s.quantity || 1,
        Number((s.taxable_amount || 0) / Math.max(1, Number(s.quantity || 1))).toFixed(2),
        '200',
        `GST ${Number(s.gst_rate || 18)}%`,
        Number((s.cgst_amount || 0) + (s.sgst_amount || 0) + (s.igst_amount || 0)).toFixed(2),
        'INR'
      ]);
    return {
      filename: `xero_sales_invoices_${stamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      content: toCsv(['*ContactName', '*InvoiceNumber', '*InvoiceDate', '*DueDate', '*Description', '*Quantity', '*UnitAmount', '*AccountCode', '*TaxType', 'TaxAmount', 'Currency'], rows)
    };
  }

  if (sw === 'zoho_books') {
    if (scope === 'customers') {
      const rows = customers.map(c => [c.name, c.name, c.email || '', c.phone || '', c.gstin ? 'Business' : 'Individual', c.gstin || '', c.state || settings.state_name || '', 'INR', Number(c.balance_due || 0).toFixed(2)]);
      return {
        filename: `zoho_books_contacts_${stamp}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: toCsv(['Display Name', 'Company Name', 'EmailID', 'Phone', 'Customer Sub Type', 'GST Identification Number (GSTIN)', 'Place of Supply', 'Currency Code', 'Opening Balance'], rows)
      };
    }
    if (scope === 'items') {
      const rows = services.map(it => [it.name, it.item_type === 'good' ? 'Goods' : 'Service', it.sac_code || '', it.default_gross_price, it.purchase_price || 0, it.unit || 'Pcs', `GST ${it.gst_rate || 18}%`, it.gst_rate || 18, it.stock_quantity || 0]);
      return {
        filename: `zoho_books_items_${stamp}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: toCsv(['Item Name', 'Item Type', 'HSN/SAC', 'Rate', 'Purchase Rate', 'Unit', 'Tax Name', 'Tax Percentage', 'Stock On Hand'], rows)
      };
    }
    if (scope === 'purchases') {
      const rows = purchases.map(p => [p.bill_no, p.bill_date, p.vendor_name || p.supplier_name || 'Vendor', p.vendor_gstin || p.supplier_gstin || '', p.category || p.expense_category || 'General Expense', Number(p.taxable_amount || 0).toFixed(2), Number(p.gst_rate || 18), Number(p.total_amount || 0).toFixed(2), p.payment_mode === 'Due' ? 'Open' : 'Paid']);
      return {
        filename: `zoho_books_bills_${stamp}.csv`,
        contentType: 'text/csv; charset=utf-8',
        content: toCsv(['Bill Number', 'Bill Date', 'Vendor Name', 'Vendor GSTIN', 'Account', 'SubTotal', 'Tax %', 'Total', 'Bill Status'], rows)
      };
    }
    const rows = sales
      .filter(s => s.status !== 'Cancelled' && s.status !== 'Voided')
      .map(s => [
        s.invoice_date,
        s.invoice_no,
        s.payment_mode === 'Due' ? 'Sent' : 'Closed',
        s.customer_name || 'Walk in Customer',
        s.customer_gstin || '',
        s.customer_state || settings.state_name || '',
        s.service_name || 'Service/Good',
        s.sac_code || '',
        Number(s.quantity || 1),
        Number((s.taxable_amount || 0) / Math.max(1, Number(s.quantity || 1))).toFixed(2),
        Number(s.gst_rate || 18),
        Number(s.cgst_amount || 0).toFixed(2),
        Number(s.sgst_amount || 0).toFixed(2),
        Number(s.igst_amount || 0).toFixed(2),
        Number(s.total_amount || 0).toFixed(2),
        'INR'
      ]);
    return {
      filename: `zoho_books_invoices_${stamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      content: toCsv(['Invoice Date', 'Invoice Number', 'Invoice Status', 'Customer Name', 'GSTIN', 'Place of Supply', 'Item Name', 'HSN/SAC', 'Quantity', 'Item Price', 'Tax %', 'CGST', 'SGST', 'IGST', 'Total', 'Currency Code'], rows)
    };
  }

  // Generic / Double-Entry Journal CSV / Full JSON / BUSY / Marg / Vyapar / QuickBooks CSV
  if (scope === 'daybook' || scope === 'journal') {
    return {
      filename: `${sw}_double_entry_journal_${stamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      content: toCsv(['Date', 'Voucher No', 'Voucher Type', 'Account Ledger', 'Debit (INR)', 'Credit (INR)', 'Narration'], buildDoubleEntryJournalRows(data))
    };
  }

  if (scope === 'customers') {
    const rows = customers.map(c => [c.id, c.name, c.phone || '', c.email || '', c.gstin || '', c.state || '', c.address || '', Number(c.balance_due || 0).toFixed(2), Number(c.total_spent || 0).toFixed(2)]);
    return {
      filename: `${sw}_parties_${stamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      content: toCsv(['Party ID', 'Party Name', 'Phone', 'Email', 'GSTIN', 'State', 'Address', 'Receivable Balance', 'Total Sales'], rows)
    };
  }

  if (scope === 'items') {
    const rows = services.map(it => [it.id, it.name, it.item_type, it.category || '', it.sac_code || '', it.gst_rate, it.default_gross_price, it.purchase_price || 0, it.unit || 'Pcs', it.stock_quantity || 0]);
    return {
      filename: `${sw}_catalog_items_${stamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      content: toCsv(['Item ID', 'Item Name', 'Type', 'Category', 'HSN/SAC', 'GST %', 'Selling Price', 'Purchase Price', 'Unit', 'Opening/Current Stock'], rows)
    };
  }

  if (scope === 'purchases') {
    const rows = purchases.map(p => [p.bill_no, p.bill_date, p.vendor_name || p.supplier_name || '', p.vendor_gstin || p.supplier_gstin || '', p.category || p.expense_category || '', Number(p.taxable_amount || 0).toFixed(2), Number(p.cgst_amount || 0).toFixed(2), Number(p.sgst_amount || 0).toFixed(2), Number(p.igst_amount || 0).toFixed(2), Number(p.total_amount || 0).toFixed(2), p.payment_mode || '']);
    return {
      filename: `${sw}_purchases_${stamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
      content: toCsv(['Bill No', 'Bill Date', 'Supplier Name', 'Supplier GSTIN', 'Category', 'Taxable Amount', 'CGST', 'SGST', 'IGST', 'Gross Total', 'Payment Mode'], rows)
    };
  }

  if (scope === 'all_json') {
    return {
      filename: `${sw}_full_accounting_bundle_${stamp}.json`,
      contentType: 'application/json; charset=utf-8',
      content: JSON.stringify({
        exported_at: new Date().toISOString(),
        target_software: sw,
        company: {
          shop_name: settings.shop_name || '',
          trade_name: settings.trade_name || '',
          gstin: settings.gstin || '',
          state_name: settings.state_name || '',
          state_code: settings.state_code || ''
        },
        sales,
        sale_items: data.saleItems,
        purchases,
        customers,
        items: services,
        customer_payments: data.customerPayments,
        supplier_payments: data.supplierPayments,
        daybook_adjustments: data.adjustments,
        journal_entries: data.journalEntries || [],
        journal_lines: data.journalLines || []
      }, null, 2)
    };
  }

  // Default: Sales Invoices CSV compatible with BUSY / Marg ERP / Vyapar / QuickBooks CSV / Wave / Odoo
  const rows = sales
    .filter(s => s.status !== 'Cancelled' && s.status !== 'Voided')
    .map(s => [
      s.invoice_no,
      s.invoice_date,
      s.customer_name || 'Walk in Customer',
      s.customer_phone || '',
      s.customer_gstin || '',
      s.customer_state || settings.state_name || '',
      s.service_name || '',
      s.sac_code || '',
      s.quantity || 1,
      Number(s.taxable_amount || 0).toFixed(2),
      Number(s.gst_rate || 18),
      Number(s.cgst_amount || 0).toFixed(2),
      Number(s.sgst_amount || 0).toFixed(2),
      Number(s.igst_amount || 0).toFixed(2),
      Number(s.round_off || 0).toFixed(2),
      Number(s.total_amount || 0).toFixed(2),
      s.payment_mode || 'Cash'
    ]);

  return {
    filename: `${sw}_sales_invoices_${stamp}.csv`,
    contentType: 'text/csv; charset=utf-8',
    content: toCsv(['Invoice No', 'Date', 'Customer Name', 'Phone', 'Customer GSTIN', 'Place of Supply', 'Particulars / Item', 'HSN/SAC', 'Qty', 'Taxable Value', 'GST %', 'CGST', 'SGST', 'IGST', 'Round Off', 'Grand Total', 'Payment Mode'], rows)
  };
}

module.exports = {
  SUPPORTED_ACCOUNTING_SOFTWARES,
  exportAccountingPackage,
  buildGstr1Json
};
