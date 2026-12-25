// tally.js - Tally Prime XML generation & HTTP API Sync Engine

function escapeXml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatTallyDate(dateStr) {
  // expects 'YYYY-MM-DD' or converts Date to 'YYYYMMDD'
  if (!dateStr) {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}${m}${day}`;
  }
  return dateStr.replace(/[^0-9]/g, '');
}

/**
 * Build XML for a single Sales Voucher (Item Invoice view matching user's Tally Prime setup)
 */
function buildSaleVoucherXml(sale, settings, items = null, db = null) {
  // If items not provided and db is available, load from database
  if ((!items || items.length === 0) && db && sale.id) {
    try {
      items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(sale.id);
    } catch (_) {}
  }

  // If still no items, fallback to single item using sale totals
  if (!items || items.length === 0) {
    items = [{
      service_name: sale.service_name || 'DTP & Typing Services',
      taxable_amount: sale.taxable_amount,
      quantity: 1,
      taxable_rate: sale.taxable_amount
    }];
  }

  const tallyDate = formatTallyDate(sale.invoice_date);
  const total = Number(sale.total_amount).toFixed(2);
  const cgst = Number(sale.cgst_amount || 0).toFixed(2);
  const sgst = Number(sale.sgst_amount || 0).toFixed(2);
  const igst = Number(sale.igst_amount || 0).toFixed(2);

  // Auto-balance rounding difference to ensure debit == credit to exact paisa
  const itemsTaxableSum = items.reduce((sum, item) => sum + Number(Number(item.taxable_amount).toFixed(2)), 0);
  const taxesSum = Number(cgst) + Number(sgst) + Number(igst);
  const dynamicRoundingDiff = Number((Number(total) - (itemsTaxableSum + taxesSum)).toFixed(2));
  const roundOff = Math.abs(dynamicRoundingDiff) > 0.0001
    ? dynamicRoundingDiff.toFixed(2)
    : Number(sale.round_off || 0).toFixed(2);

  // Customer / Party Ledger
  const partyName = escapeXml(sale.customer_name || settings.default_customer || 'Walk in Customer');
  const invoiceNo = escapeXml(sale.invoice_no);
  const narration = escapeXml(
    `${settings.shop_name || 'Business'} Sale | Inv: ${sale.invoice_no} | Client: ${sale.customer_name || 'Walk in Customer'}${
      sale.customer_phone ? ' (' + sale.customer_phone + ')' : ''
    }${sale.notes ? ' | ' + sale.notes : ''}`
  );

  // Build inventory entries for Item Invoice
  let invXml = '';
  for (const item of items) {
    const itemName = escapeXml(item.service_name);
    const taxableAmt = Number(item.taxable_amount).toFixed(2);
    const qty = Number(item.quantity || 1);
    const rate = Number(item.taxable_rate || (item.taxable_amount / qty)).toFixed(2);

    let qtyXml = '';
    const nosItems = ['Black & White Xerox', 'Color Xerox', 'File Cover', 'Jito Professional Thermal Laminating Pouch A4', 'Oddy A4 Glossy Photo Paper, 180 GSM', 'PVC ID Card'];
    if (nosItems.includes(item.service_name)) {
      qtyXml = `
        <RATE>${rate}/Nos</RATE>
        <ACTUALQTY> ${qty} Nos</ACTUALQTY>
        <BILLEDQTY> ${qty} Nos</BILLEDQTY>`;
    } else if (item.service_name === 'Xerox & Photocopy Services') {
      qtyXml = `
        <RATE>${rate}/Pcs</RATE>
        <ACTUALQTY> ${qty} Pcs</ACTUALQTY>
        <BILLEDQTY> ${qty} Pcs</BILLEDQTY>`;
    } else {
      qtyXml = `
        <RATE/>
        <ACTUALQTY/>
        <BILLEDQTY/>`;
    }

    const itemLedger = (item.item_type === 'good' || item.sac_code?.startsWith('48') || item.sac_code?.startsWith('96') || item.sac_code?.startsWith('39') || item.sac_code?.startsWith('84') || item.sac_code?.startsWith('35')) 
      ? (settings.sales_goods_ledger || 'Sales Goods') 
      : (settings.sales_ledger || 'Sales Services');

    invXml += `
      <ALLINVENTORYENTRIES.LIST>
        <STOCKITEMNAME>${itemName}</STOCKITEMNAME>
        <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
        ${qtyXml}
        <AMOUNT>${taxableAmt}</AMOUNT>
        <ACCOUNTINGALLOCATIONS.LIST>
          <LEDGERNAME>${escapeXml(itemLedger)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <AMOUNT>${taxableAmt}</AMOUNT>
        </ACCOUNTINGALLOCATIONS.LIST>
      </ALLINVENTORYENTRIES.LIST>`;
  }

  // Party Entry (DEBIT)
  const partyXml = `
      <LEDGERENTRIES.LIST>
        <LEDGERNAME>${partyName}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
        <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
        <AMOUNT>-${total}</AMOUNT>
        <BILLALLOCATIONS.LIST>
          <NAME>${invoiceNo}</NAME>
          <BILLTYPE>New Ref</BILLTYPE>
          <AMOUNT>-${total}</AMOUNT>
        </BILLALLOCATIONS.LIST>
      </LEDGERENTRIES.LIST>`;

  // Taxes
  let taxXml = '';
  if (Number(cgst) > 0) {
    taxXml += `
      <LEDGERENTRIES.LIST>
        <RATEOFINVOICETAX>9</RATEOFINVOICETAX>
        <LEDGERNAME>${escapeXml(settings.output_cgst_ledger || 'Output CGST')}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
        <ISPARTYLEDGER>No</ISPARTYLEDGER>
        <AMOUNT>${cgst}</AMOUNT>
      </LEDGERENTRIES.LIST>`;
  }
  if (Number(sgst) > 0) {
    taxXml += `
      <LEDGERENTRIES.LIST>
        <RATEOFINVOICETAX>9</RATEOFINVOICETAX>
        <LEDGERNAME>${escapeXml(settings.output_sgst_ledger || 'Output SGST')}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
        <ISPARTYLEDGER>No</ISPARTYLEDGER>
        <AMOUNT>${sgst}</AMOUNT>
      </LEDGERENTRIES.LIST>`;
  }
  if (Number(igst) > 0) {
    taxXml += `
      <LEDGERENTRIES.LIST>
        <RATEOFINVOICETAX>18</RATEOFINVOICETAX>
        <LEDGERNAME>${escapeXml(settings.output_igst_ledger || 'Output IGST')}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
        <ISPARTYLEDGER>No</ISPARTYLEDGER>
        <AMOUNT>${igst}</AMOUNT>
      </LEDGERENTRIES.LIST>`;
  }
  if (Math.abs(Number(roundOff)) > 0.001) {
    const isNegative = Number(roundOff) < 0;
    taxXml += `
      <LEDGERENTRIES.LIST>
        <ROUNDTYPE>Normal Rounding</ROUNDTYPE>
        <ROUNDLIMIT>1</ROUNDLIMIT>
        <LEDGERNAME>${escapeXml(settings.round_off_ledger || 'Rouding Off')}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>${isNegative ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
        <ISPARTYLEDGER>No</ISPARTYLEDGER>
        <AMOUNT>${isNegative ? '-' + Math.abs(Number(roundOff)).toFixed(2) : Math.abs(Number(roundOff)).toFixed(2)}</AMOUNT>
      </LEDGERENTRIES.LIST>`;
  }

  const allGoods = items.length > 0 && items.every(i => i.item_type === 'good' || i.sac_code?.startsWith('48') || i.sac_code?.startsWith('96') || i.sac_code?.startsWith('39'));
  const voucherType = allGoods 
    ? (settings.sales_goods_voucher_type || 'Goods Sales') 
    : (settings.sales_voucher_type || 'Services Sales');

  let voucherBodyXml = '';
  let objView = 'Invoice Voucher View';
  let entryMode = 'Item Invoice';

  if (allGoods) {
    voucherBodyXml = `${invXml}${partyXml}${taxXml}`;
  } else {
    objView = 'Accounting Voucher View';
    entryMode = 'Accounting Invoice';
    const ledgerTotals = new Map();
    for (const item of items) {
      const itemLedger = (item.item_type === 'good' || item.sac_code?.startsWith('48') || item.sac_code?.startsWith('96') || item.sac_code?.startsWith('39') || item.sac_code?.startsWith('84') || item.sac_code?.startsWith('35'))
        ? (settings.sales_goods_ledger || 'Sales Goods')
        : (settings.sales_ledger || 'Sales Services');
      const amt = Number(Number(item.taxable_amount || 0).toFixed(2));
      ledgerTotals.set(itemLedger, Number(((ledgerTotals.get(itemLedger) || 0) + amt).toFixed(2)));
    }
    let incomeXml = '';
    for (const [ledgerName, amt] of ledgerTotals.entries()) {
      incomeXml += `
      <ALLLEDGERENTRIES.LIST>
        <LEDGERNAME>${escapeXml(ledgerName)}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
        <ISPARTYLEDGER>No</ISPARTYLEDGER>
        <AMOUNT>${amt.toFixed(2)}</AMOUNT>
      </ALLLEDGERENTRIES.LIST>`;
    }
    const partyAcctXml = partyXml.replace(/<\/?LEDGERENTRIES\.LIST>/g, (m) => m.replace('LEDGERENTRIES.LIST', 'ALLLEDGERENTRIES.LIST'));
    const taxAcctXml = taxXml.replace(/<\/?LEDGERENTRIES\.LIST>/g, (m) => m.replace('LEDGERENTRIES.LIST', 'ALLLEDGERENTRIES.LIST'));
    voucherBodyXml = `${partyAcctXml}${incomeXml}${taxAcctXml}`;
  }

  return `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <VOUCHER VCHTYPE="${escapeXml(voucherType)}" ACTION="Create" OBJVIEW="${objView}">
        <DATE>${tallyDate}</DATE>
        <VCHSTATUSDATE>${tallyDate}</VCHSTATUSDATE>
        <VOUCHERTYPENAME>${escapeXml(voucherType)}</VOUCHERTYPENAME>
        <REFERENCE>${invoiceNo}</REFERENCE>
        <REFERENCEDATE>${tallyDate}</REFERENCEDATE>
        <PARTYNAME>${partyName}</PARTYNAME>
        <PARTYLEDGERNAME>${partyName}</PARTYLEDGERNAME>
        <BASICBUYERNAME>${partyName}</BASICBUYERNAME>
        <BASICBASEPARTYNAME>${partyName}</BASICBASEPARTYNAME>
        <STATENAME>${escapeXml(settings.state_name || '')}</STATENAME>
        <PLACEOFSUPPLY>${escapeXml(sale.customer_state || settings.state_name || '')}</PLACEOFSUPPLY>
        <COUNTRYOFRESIDENCE>India</COUNTRYOFRESIDENCE>
        <CMPGSTSTATE>${escapeXml(settings.state_name || '')}</CMPGSTSTATE>
        <CMPGSTIN>${escapeXml(settings.gstin || '')}</CMPGSTIN>
        <CMPGSTREGISTRATIONTYPE>Regular</CMPGSTREGISTRATIONTYPE>
        <GSTREGISTRATIONTYPE>${sale.customer_gstin ? 'Regular' : 'Unregistered/Consumer'}</GSTREGISTRATIONTYPE>
        ${sale.customer_gstin ? `<PARTYGSTIN>${escapeXml(sale.customer_gstin)}</PARTYGSTIN>` : ''}
        <NUMBERINGSTYLE>Auto Retain</NUMBERINGSTYLE>
        <PERSISTEDVIEW>${objView}</PERSISTEDVIEW>
        <VCHENTRYMODE>${entryMode}</VCHENTRYMODE>
        <ISINVOICE>Yes</ISINVOICE>
        <NARRATION>${narration}</NARRATION>
        ${voucherBodyXml}
      </VOUCHER>
    </TALLYMESSAGE>
  `;
}

/**
 * Build XML for a single Purchase Voucher (Matched to user's exact Tally setup)
 */
function buildPurchaseVoucherXml(purchase, settings) {
  const tallyDate = formatTallyDate(purchase.bill_date);
  const total = Number(purchase.total_amount).toFixed(2);
  const taxable = Number(purchase.taxable_amount).toFixed(2);
  const cgst = Number(purchase.cgst_amount || 0).toFixed(2);
  const sgst = Number(purchase.sgst_amount || 0).toFixed(2);
  const igst = Number(purchase.igst_amount || 0).toFixed(2);

  let paymentLedger = purchase.bank_account || settings.bank_ledger || 'Bank of Baroda';
  if (purchase.payment_mode === 'Cash') {
    paymentLedger = settings.cash_ledger || 'Cash';
  } else if (purchase.payment_mode === 'UPI') {
    paymentLedger = settings.upi_ledger || 'Google Pay Business Clearing';
  } else if (purchase.payment_mode === 'Due') {
    paymentLedger = purchase.vendor_name ? escapeXml(purchase.vendor_name) : 'Sundry Creditors';
  }

  const isGoodsPurchase = purchase.category === 'Purchase Goods' || purchase.category === 'Stationery & Printing';
  const voucherType = isGoodsPurchase 
    ? (settings.purchase_goods_voucher_type || 'Purchase Goods') 
    : (settings.purchase_voucher_type || 'Purchase Service');
  const purchaseLedgerAccount = isGoodsPurchase 
    ? (settings.purchase_goods_ledger || 'Purchase Goods') 
    : (settings.purchase_ledger || 'Purchase Services');
  const narration = escapeXml(
    `Purchase/Expense: ${purchase.category} | Vendor: ${purchase.vendor_name} | Bill: ${purchase.bill_no}${
      purchase.notes ? ' | ' + purchase.notes : ''
    }`
  );

  let xml = `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <VOUCHER VCHTYPE="${escapeXml(voucherType)}" ACTION="Create" OBJVIEW="Accounting Voucher View">
        <DATE>${tallyDate}</DATE>
        <REFERENCEDATE>${tallyDate}</REFERENCEDATE>
        <VOUCHERTYPENAME>${escapeXml(voucherType)}</VOUCHERTYPENAME>
        <VOUCHERNUMBER>${escapeXml(purchase.bill_no)}</VOUCHERNUMBER>
        <REFERENCE>${escapeXml(purchase.bill_no)}</REFERENCE>
        <PARTYLEDGERNAME>${escapeXml(paymentLedger)}</PARTYLEDGERNAME>
        <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
        <ISINVOICE>Yes</ISINVOICE>
        <NARRATION>${narration}</NARRATION>

        <!-- CREDIT: Payment source (Bank / Cash / UPI / Creditor) -->
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(paymentLedger)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
          <AMOUNT>${total}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>

        <!-- DEBIT: Purchase/Expense Account (e.g. Purchase Goods / Purchase Services) -->
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(purchaseLedgerAccount)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>No</ISPARTYLEDGER>
          <AMOUNT>-${taxable}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
  `;

  if (Number(cgst) > 0) {
    xml += `
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(settings.input_cgst_ledger || 'Input CGST')}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>No</ISPARTYLEDGER>
          <AMOUNT>-${cgst}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
    `;
  }

  if (Number(sgst) > 0) {
    xml += `
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(settings.input_sgst_ledger || 'Input SGST')}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>No</ISPARTYLEDGER>
          <AMOUNT>-${sgst}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
    `;
  }

  if (Number(igst) > 0) {
    xml += `
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(settings.input_igst_ledger || 'Input IGST')}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>No</ISPARTYLEDGER>
          <AMOUNT>-${igst}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
    `;
  }

  xml += `
      </VOUCHER>
    </TALLYMESSAGE>
  `;
  return xml;
}

/**
 * Build XML for Customer Payment Receipt (Khata settlement / Advance)
 */
function buildReceiptVoucherXml(payment, settings) {
  const tallyDate = formatTallyDate(payment.payment_date);
  const amount = Number(payment.amount).toFixed(2);
  const vchType = settings.receipt_voucher_type || 'Receipt';
  const vchNo = payment.tally_voucher_number || `REC-${payment.id}`;

  let debitLedger = settings.cash_ledger || 'Cash';
  if (payment.payment_mode === 'UPI') {
    debitLedger = settings.upi_ledger || 'Google Pay Business Clearing';
  } else if (payment.payment_mode === 'Bank') {
    debitLedger = payment.bank_account || settings.bank_ledger || 'Bank of Baroda';
  }

  const partyLedger = payment.customer_name || settings.default_customer || 'Walk in Customer';
  const narration = escapeXml(`Customer Khata Payment Receipt | Client: ${partyLedger} | Mode: ${payment.payment_mode}${payment.notes ? ' | ' + payment.notes : ''}`);

  return `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <VOUCHER VCHTYPE="${escapeXml(vchType)}" ACTION="Create" OBJVIEW="Accounting Voucher View">
        <DATE>${tallyDate}</DATE>
        <REFERENCEDATE>${tallyDate}</REFERENCEDATE>
        <VOUCHERTYPENAME>${escapeXml(vchType)}</VOUCHERTYPENAME>
        <VOUCHERNUMBER>${escapeXml(vchNo)}</VOUCHERNUMBER>
        <PARTYLEDGERNAME>${escapeXml(partyLedger)}</PARTYLEDGERNAME>
        <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
        <ISINVOICE>No</ISINVOICE>
        <NARRATION>${narration}</NARRATION>

        <!-- DEBIT: Cash / Bank / UPI Clearing -->
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(debitLedger)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>No</ISPARTYLEDGER>
          <AMOUNT>-${amount}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>

        <!-- CREDIT: Customer Sundry Debtor -->
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(partyLedger)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
          <AMOUNT>${amount}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
      </VOUCHER>
    </TALLYMESSAGE>
  `;
}

/**
 * Build XML for Supplier / Vendor Payment Voucher (Accounts Payable settlement)
 */
function buildSupplierPaymentVoucherXml(payment, settings) {
  const tallyDate = formatTallyDate(payment.payment_date);
  const amount = Number(payment.amount).toFixed(2);
  const vchType = (settings && settings.payment_voucher_type) || 'Payment';
  const vchNo = payment.tally_voucher_number || `PAY-${payment.id}`;

  let creditLedger = (settings && settings.cash_ledger) || 'Cash';
  if (payment.payment_mode === 'UPI') {
    creditLedger = (settings && settings.upi_ledger) || 'Google Pay Business Clearing';
  } else if (payment.payment_mode === 'Bank') {
    creditLedger = payment.bank_account || (settings && settings.bank_ledger) || 'Bank of Baroda';
  }

  const partyLedger = payment.vendor_name || 'Sundry Creditors';
  const narration = escapeXml(`Supplier Payment Voucher | Vendor: ${partyLedger} | Mode: ${payment.payment_mode}${payment.reference_no ? ' | Ref: ' + payment.reference_no : ''}${payment.notes ? ' | ' + payment.notes : ''}`);

  return `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <VOUCHER VCHTYPE="${escapeXml(vchType)}" ACTION="Create" OBJVIEW="Accounting Voucher View">
        <DATE>${tallyDate}</DATE>
        <REFERENCEDATE>${tallyDate}</REFERENCEDATE>
        <VOUCHERTYPENAME>${escapeXml(vchType)}</VOUCHERTYPENAME>
        <VOUCHERNUMBER>${escapeXml(vchNo)}</VOUCHERNUMBER>
        <PARTYLEDGERNAME>${escapeXml(partyLedger)}</PARTYLEDGERNAME>
        <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
        <ISINVOICE>No</ISINVOICE>
        <NARRATION>${narration}</NARRATION>

        <!-- DEBIT: Vendor / Sundry Creditor -->
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(partyLedger)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
          <AMOUNT>-${amount}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>

        <!-- CREDIT: Cash / Bank / UPI Clearing -->
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(creditLedger)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>No</ISPARTYLEDGER>
          <AMOUNT>${amount}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
      </VOUCHER>
    </TALLYMESSAGE>
  `;
}

/**
 * Build XML for Next-Day Google Pay Business Bank Settlement (Contra Voucher)
 */
function buildContraGPaySettlementXml(settlement, settings) {
  const tallyDate = formatTallyDate(settlement.settlement_date);
  const amount = Number(settlement.amount).toFixed(2);
  const vchType = settings.contra_voucher_type || 'Contra';
  const bankLedger = settlement.bank_account || settings.bank_ledger || 'Bank of Baroda';
  const clearingLedger = settings.upi_ledger || 'Google Pay Business Clearing';
  const vchNo = settlement.voucher_no || `GPAY-SETTLE-${settlement.settlement_date.replace(/[^0-9]/g, '')}`;

  const narration = escapeXml(`Google Pay for Business Next-Day Bank Settlement | Transfer from Clearing to Bank | Trans Date: ${settlement.transaction_date || settlement.settlement_date}${settlement.reference ? ' | Ref: ' + settlement.reference : ''}`);

  return `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <VOUCHER VCHTYPE="${escapeXml(vchType)}" ACTION="Create" OBJVIEW="Accounting Voucher View">
        <DATE>${tallyDate}</DATE>
        <REFERENCEDATE>${tallyDate}</REFERENCEDATE>
        <VOUCHERTYPENAME>${escapeXml(vchType)}</VOUCHERTYPENAME>
        <VOUCHERNUMBER>${escapeXml(vchNo)}</VOUCHERNUMBER>
        <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
        <ISINVOICE>No</ISINVOICE>
        <NARRATION>${narration}</NARRATION>

        <!-- DEBIT: Receiving Bank (Bank of Baroda) -->
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(bankLedger)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>No</ISPARTYLEDGER>
          <AMOUNT>-${amount}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>

        <!-- CREDIT: Google Pay Business Clearing Account -->
        <ALLLEDGERENTRIES.LIST>
          <LEDGERNAME>${escapeXml(clearingLedger)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
          <ISPARTYLEDGER>No</ISPARTYLEDGER>
          <AMOUNT>${amount}</AMOUNT>
        </ALLLEDGERENTRIES.LIST>
      </VOUCHER>
    </TALLYMESSAGE>
  `;
}

/**
 * Wrap messages in full Tally Envelope
 */
function wrapInTallyEnvelope(innerXml, companyName = '') {
  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName || '##SVCURRENTCOMPANY')}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        ${innerXml}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Generate XML to automatically create required Ledgers in Tally Prime
 */
function generateTallyMastersXml(settings) {
  const ledgersToCreate = [
    { name: settings.sales_ledger || 'Portal Assistance Services', parent: 'Sales Accounts' },
    { name: settings.output_cgst_ledger || 'Output CGST', parent: 'Duties & Taxes', taxType: 'GST', subType: 'Central Tax' },
    { name: settings.output_sgst_ledger || 'Output SGST', parent: 'Duties & Taxes', taxType: 'GST', subType: 'State Tax' },
    { name: settings.output_igst_ledger || 'Output IGST', parent: 'Duties & Taxes', taxType: 'GST', subType: 'Integrated Tax' },
    { name: settings.purchase_ledger || 'Portal Wallet & Office Expenses', parent: 'Direct Expenses' },
    { name: settings.input_cgst_ledger || 'Input CGST', parent: 'Duties & Taxes', taxType: 'GST', subType: 'Central Tax' },
    { name: settings.input_sgst_ledger || 'Input SGST', parent: 'Duties & Taxes', taxType: 'GST', subType: 'State Tax' },
    { name: settings.input_igst_ledger || 'Input IGST', parent: 'Duties & Taxes', taxType: 'GST', subType: 'Integrated Tax' },
    { name: 'Round Off', parent: 'Indirect Expenses' }
  ];

  let messages = '';
  for (const l of ledgersToCreate) {
    messages += `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <LEDGER NAME="${escapeXml(l.name)}" ACTION="Create">
        <NAME.LIST>
          <NAME>${escapeXml(l.name)}</NAME>
        </NAME.LIST>
        <PARENT>${escapeXml(l.parent)}</PARENT>
        <ISBILLWISEON>No</ISBILLWISEON>
        <ISCOSTCENTRESON>No</ISCOSTCENTRESON>
        ${l.taxType ? `<TAXTYPE>${l.taxType}</TAXTYPE><GSTDUTYHEAD>${l.subType}</GSTDUTYHEAD>` : ''}
      </LEDGER>
    </TALLYMESSAGE>`;
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(settings.tally_company || '##SVCURRENTCOMPANY')}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        ${messages}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Push XML string to Tally Prime XML HTTP Server (port 9000)
 */
async function sendToTally(xmlData, tallyUrl = 'http://localhost:9000') {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000); // 10s timeout

    const response = await fetch(tallyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml;charset=utf-8',
        'Content-Length': Buffer.byteLength(xmlData).toString()
      },
      body: xmlData,
      signal: controller.signal
    });

    clearTimeout(timeout);
    const responseText = await response.text();

    // Check Tally Prime response XML
    const createdMatch = responseText.match(/<CREATED>(\d+)<\/CREATED>/i);
    const alteredMatch = responseText.match(/<ALTERED>(\d+)<\/ALTERED>/i);
    const errorsMatch = responseText.match(/<ERRORS>(\d+)<\/ERRORS>/i);
    const exceptionsMatch = responseText.match(/<EXCEPTIONS>(\d+)<\/EXCEPTIONS>/i);
    const lastVchIdMatch = responseText.match(/<LASTVCHID>(\d+)<\/LASTVCHID>/i);
    const errorDetails = responseText.match(/<LINEERROR>(.*?)<\/LINEERROR>/gi);

    const created = createdMatch ? parseInt(createdMatch[1], 10) : 0;
    const altered = alteredMatch ? parseInt(alteredMatch[1], 10) : 0;
    const errors = errorsMatch ? parseInt(errorsMatch[1], 10) : 0;
    const exceptions = exceptionsMatch ? parseInt(exceptionsMatch[1], 10) : 0;
    const lastVchId = lastVchIdMatch ? parseInt(lastVchIdMatch[1], 10) : 0;

    const isSuccess = (created > 0 || altered > 0) && errors === 0 && exceptions === 0;

    return {
      success: isSuccess,
      created,
      altered,
      errors,
      exceptions,
      lastVchId,
      errorDetails: errorDetails ? errorDetails.map(e => e.replace(/<\/?LINEERROR>/g, '')) : (exceptions > 0 ? ['Tally XML rejected voucher with Exception'] : []),
      rawResponse: responseText
    };
  } catch (err) {
    return {
      success: false,
      error: err.message,
      tallyUnreachable: true
    };
  }
}

/**
 * Test connectivity with Tally Prime
 */
async function testTallyConnection(tallyUrl = 'http://localhost:9000') {
  const collectionXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>Company Collection</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="Company Collection">
            <TYPE>Company</TYPE>
            <FETCH>NAME</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);

    const response = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml;charset=utf-8' },
      body: collectionXml,
      signal: controller.signal
    });

    clearTimeout(timeout);
    const responseText = await response.text();

    // Extract active companies from TallyPrime Collection or legacy <COMPANYNAME> response
    const companyNames = [];
    const decodeXml = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();
    for (const m of responseText.matchAll(/<COMPANY\s+NAME="([^"]+)"/gi)) {
      const n = decodeXml(m[1]);
      if (n && !companyNames.includes(n)) companyNames.push(n);
    }
    for (const m of responseText.matchAll(/<COMPANYNAME>(.*?)<\/COMPANYNAME>/gi)) {
      const n = decodeXml(m[1]);
      if (n && !companyNames.includes(n)) companyNames.push(n);
    }
    if (companyNames.length === 0) {
      for (const m of responseText.matchAll(/<NAME(?:\s+[^>]*)?>(.*?)<\/NAME>/gi)) {
        const n = decodeXml(m[1]);
        if (n && !n.startsWith('$$') && !companyNames.includes(n)) companyNames.push(n);
      }
    }

    return {
      success: true,
      online: true,
      state: 'connected',
      statusCode: response.status,
      companies: companyNames.length > 0 ? companyNames : ['Tally Prime Connected'],
      company: companyNames.length > 0 ? companyNames[0] : 'Connected Company'
    };
  } catch (err) {
    return {
      success: false,
      online: false,
      state: 'disconnected',
      error: err.message,
      companies: []
    };
  }
}

/**
 * Fetch list of all existing ledgers in active Tally Prime company
 */
async function getTallyLedgers(tallyUrl = 'http://localhost:9000') {
  const reqXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>LedgerList</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="LedgerList">
            <TYPE>Ledger</TYPE>
            <FETCH>NAME</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    const res = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml;charset=utf-8' },
      body: reqXml,
      signal: controller.signal
    });

    clearTimeout(timeout);
    const text = await res.text();

    const names = [];
    const decodeXml = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();
    for (const m of text.matchAll(/<LEDGER\s+NAME="([^"]+)"/gi)) {
      const val = decodeXml(m[1]);
      if (val && !names.includes(val) && !val.startsWith('$$')) names.push(val);
    }
    if (names.length === 0) {
      const nameMatches = text.matchAll(/<NAME(?:\s+[^>]*)?>(.*?)<\/NAME>/gi);
      for (const m of nameMatches) {
        const val = decodeXml(m[1]);
        if (val && !names.includes(val) && !val.startsWith('$$')) names.push(val);
      }
    }

    return {
      success: true,
      ledgers: names.sort()
    };
  } catch (err) {
    return {
      success: false,
      error: err.message
    };
  }
}

/**
 * Fetch complete masters from Tally Prime:
 * - Ledgers (with parent groups: Sundry Debtors, Bank Accounts, Duties & Taxes, etc.)
 * - Stock Items / Services
 */
async function fetchCompleteTallyMasters(tallyUrl = 'http://localhost:9000') {
  const ledgersXmlReq = `<?xml version="1.0" encoding="utf-8"?>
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

  const stockItemsXmlReq = `<?xml version="1.0" encoding="utf-8"?>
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

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    // 1. Fetch Ledgers
    const ledgerRes = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml;charset=utf-8' },
      body: ledgersXmlReq,
      signal: controller.signal
    });
    const ledgerText = await ledgerRes.text();

    // 2. Fetch Stock Items
    let stockItemsText = '';
    try {
      const stockRes = await fetch(tallyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml;charset=utf-8' },
        body: stockItemsXmlReq,
        signal: controller.signal
      });
      stockItemsText = await stockRes.text();
    } catch (e) {
      // Continue if stock items call times out
    }

    clearTimeout(timeout);

    // Parse Ledgers
    const ledgers = [];
    const ledgerBlocks = [...ledgerText.matchAll(/<LEDGER\s+NAME="([^"]+)"[^>]*>([\s\S]*?)<\/LEDGER>/gi)];

    if (ledgerBlocks.length > 0) {
      for (const b of ledgerBlocks) {
        const name = b[1].replace(/&amp;/g, '&').trim();
        const content = b[2];
        const parentMatch = content.match(/<PARENT>(.*?)<\/PARENT>/i);
        const parent = parentMatch ? parentMatch[1].replace(/&amp;/g, '&').trim() : '';
        ledgers.push({ name, parent });
      }
    } else {
      const nameMatches = [...ledgerText.matchAll(/<NAME>(.*?)<\/NAME>/gi)];
      for (const m of nameMatches) {
        const name = m[1].replace(/&amp;/g, '&').trim();
        if (name && !ledgers.some(l => l.name === name) && !name.startsWith('$$')) {
          ledgers.push({ name, parent: '' });
        }
      }
    }

    // Parse Stock Items / Services
    const stockItems = [];
    const stockBlocks = [...stockItemsText.matchAll(/<STOCKITEM\s+NAME="([^"]+)"[^>]*>([\s\S]*?)<\/STOCKITEM>/gi)];
    if (stockBlocks.length > 0) {
      for (const b of stockBlocks) {
        const name = b[1].replace(/&amp;/g, '&').trim();
        const content = b[2];
        const parentMatch = content.match(/<PARENT>(.*?)<\/PARENT>/i);
        const parent = parentMatch ? parentMatch[1].replace(/&amp;/g, '&').trim() : '';
        stockItems.push({ name, parent });
      }
    } else {
      const nameMatches = [...stockItemsText.matchAll(/<NAME>(.*?)<\/NAME>/gi)];
      for (const m of nameMatches) {
        const name = m[1].replace(/&amp;/g, '&').trim();
        if (name && !stockItems.some(s => s.name === name) && !name.startsWith('$$')) {
          stockItems.push({ name, parent: '' });
        }
      }
    }

    return {
      success: true,
      ledgers,
      stockItems
    };
  } catch (err) {
    return {
      success: false,
      error: err.message
    };
  }
}

/**
 * Query Daybook / Vouchers from Tally Prime for Reconciliation
 */
async function queryTallyVouchers(tallyUrl = 'http://localhost:9000', fromDate = '', toDate = '') {
  const fDate = formatTallyDate(fromDate) || '20260401';
  const tDate = formatTallyDate(toDate) || formatTallyDate(new Date().toISOString().split('T')[0]);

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

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    const res = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml;charset=utf-8' },
      body: reqXml,
      signal: controller.signal
    });
    clearTimeout(timeout);

    const xml = await res.text();
    const vouchers = [];

    const vchBlocks = [...xml.matchAll(/<VOUCHER[^>]*>([\s\S]*?)<\/VOUCHER>/gi)];
    for (const b of vchBlocks) {
      const v = b[1];
      const typeMatch = v.match(/<VOUCHERTYPENAME>(.*?)<\/VOUCHERTYPENAME>/i);
      const noMatch = v.match(/<VOUCHERNUMBER>(.*?)<\/VOUCHERNUMBER>/i);
      const dateMatch = v.match(/<DATE>(.*?)<\/DATE>/i);
      const partyMatch = v.match(/<PARTYLEDGERNAME>(.*?)<\/PARTYLEDGERNAME>/i);
      const amtMatch = v.match(/<AMOUNT>(.*?)<\/AMOUNT>/i);

      if (typeMatch && noMatch) {
        vouchers.push({
          voucher_type: typeMatch[1].replace(/&amp;/g, '&').trim(),
          voucher_no: noMatch[1].replace(/&amp;/g, '&').trim(),
          voucher_date: dateMatch ? dateMatch[1].trim() : '',
          party_name: partyMatch ? partyMatch[1].replace(/&amp;/g, '&').trim() : '',
          amount: amtMatch ? Math.abs(parseFloat(amtMatch[1])) || 0.0 : 0.0
        });
      }
    }

    return { success: true, vouchers };
  } catch (err) {
    return { success: false, error: err.message, vouchers: [] };
  }
}

/**
 * Build XML for creating a Sundry Debtors customer master ledger in TallyPrime
 */
function buildCustomerMasterLedgerXml(customer, settings = {}) {
  const partyName = escapeXml(customer.name || customer.customer_name || settings.default_customer || 'Walk in Customer');
  const parentGroup = escapeXml(customer.parent_group || 'Sundry Debtors');
  const state = escapeXml(customer.state || customer.location || settings.state_name || '');
  const country = 'India';
  const address = escapeXml(customer.address || `${state}, India`);
  const gstin = escapeXml(customer.gstin || '');
  const phone = escapeXml(customer.phone || '');
  const email = escapeXml(customer.email || '');

  return `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <LEDGER NAME="${partyName}" ACTION="Create">
        <NAME.LIST>
          <NAME>${partyName}</NAME>
        </NAME.LIST>
        <PARENT>${parentGroup}</PARENT>
        <ISBILLWISEON>Yes</ISBILLWISEON>
        <ISCOSTCENTRESON>No</ISCOSTCENTRESON>
        <STATENAME>${state}</STATENAME>
        <COUNTRYNAME>${country}</COUNTRYNAME>
        ${phone ? `<LEDGERPHONE>${phone}</LEDGERPHONE>` : ''}
        ${email ? `<EMAIL>${email}</EMAIL>` : ''}
        <ADDRESS.LIST>
          <ADDRESS>${address}</ADDRESS>
        </ADDRESS.LIST>
        <MAILINGNAME>${partyName}</MAILINGNAME>
        ${gstin ? `<PARTYGSTIN>${gstin}</PARTYGSTIN><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>` : '<GSTREGISTRATIONTYPE>Unregistered/Consumer</GSTREGISTRATIONTYPE>'}
      </LEDGER>
    </TALLYMESSAGE>
  `;
}

const INTERNAL_TO_TALLY_GROUP = {
  'Current Assets': 'Current Assets',
  'Cash-in-Hand': 'Cash-in-Hand',
  'Bank Accounts': 'Bank Accounts',
  'Sundry Debtors (Receivables)': 'Sundry Debtors',
  'Sundry Debtors': 'Sundry Debtors',
  'Inventory & Stock-in-Hand': 'Stock-in-Hand',
  'Stock-in-Hand': 'Stock-in-Hand',
  'Input Tax Credit (GST Recoverable)': 'Duties & Taxes',
  'Fixed Assets': 'Fixed Assets',
  'Current Liabilities': 'Current Liabilities',
  'Sundry Creditors (Payables)': 'Sundry Creditors',
  'Sundry Creditors': 'Sundry Creditors',
  'Output Tax & Statutory Dues': 'Duties & Taxes',
  'Duties & Taxes': 'Duties & Taxes',
  'Capital & Reserves': 'Capital Account',
  'Capital Account': 'Capital Account',
  'Direct Revenue & Sales': 'Sales Accounts',
  'Sales Accounts': 'Sales Accounts',
  'Indirect Income': 'Indirect Incomes',
  'Indirect Incomes': 'Indirect Incomes',
  'Direct Costs & Purchases': 'Purchase Accounts',
  'Purchase Accounts': 'Purchase Accounts',
  'Indirect & Operating Expenses': 'Indirect Expenses',
  'Indirect Expenses': 'Indirect Expenses'
};

function buildMasterMessagesFragment(groups = [], ledgers = [], settings = {}, options = {}) {
  const companyDefaultState = settings.state_name || '';
  const groupById = Object.fromEntries((groups || []).map(g => [g.id, g]));
  let messages = '';

  // Emit custom Parent Groups first so Tally creates nested parents before ledgers reference them
  for (const g of groups || []) {
    if (!g.is_custom) continue;
    const parentName = g.tally_parent_name || (g.parent_group_id && groupById[g.parent_group_id] ? (INTERNAL_TO_TALLY_GROUP[groupById[g.parent_group_id].name] || groupById[g.parent_group_id].name) : 'Primary');
    const grpAction = g.tally_synced ? 'Alter' : 'Create';
    messages += `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <GROUP NAME="${escapeXml(g.name)}" ACTION="${grpAction}">
        <NAME.LIST>
          <NAME>${escapeXml(g.name)}</NAME>
        </NAME.LIST>
        <PARENT>${escapeXml(parentName === 'Primary' ? '' : parentName)}</PARENT>
      </GROUP>
    </TALLYMESSAGE>`;
  }

  for (const l of ledgers || []) {
    const ledgerName = l.tally_ledger_name || l.account_name || l.name || '';
    if (!ledgerName) continue;
    const grp = l.group_id ? groupById[l.group_id] : null;
    const rawParent = l.group_name || (grp ? grp.name : 'Current Assets');
    const parentName = (grp && grp.is_custom)
      ? grp.name
      : (INTERNAL_TO_TALLY_GROUP[rawParent] || (grp && grp.tally_parent_name) || rawParent);

    const action = options.forceAction || (l.tally_synced ? 'Alter' : 'Create');
    const openAmt = Number(l.opening_balance || 0);
    const drCr = l.opening_dr_cr === 'CR' ? 'CR' : 'DR';
    const tallyOpenBal = openAmt === 0 ? '0' : (drCr === 'DR' ? `-${openAmt.toFixed(2)}` : `${openAmt.toFixed(2)}`);

    const isParty = /debtor|creditor/i.test(parentName) || l.sub_type === 'debtor' || l.sub_type === 'creditor';
    const gstin = String(l.gstin || '').trim().toUpperCase();
    const state = String(l.state || (isParty ? companyDefaultState : '') || '').trim();
    const phone = String(l.phone || '').trim();
    const address = String(l.address || '').trim();

    let gstDutyHead = '';
    const sub = String(l.sub_type || '').toLowerCase();
    const lnameLower = ledgerName.toLowerCase();
    if (/cgst/.test(sub) || /\bcgst\b/.test(lnameLower)) gstDutyHead = 'Central Tax';
    else if (/sgst|utgst/.test(sub) || /\bsgst\b/.test(lnameLower)) gstDutyHead = 'State Tax';
    else if (/igst/.test(sub) || /\bigst\b/.test(lnameLower)) gstDutyHead = 'Integrated Tax';

    messages += `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <LEDGER NAME="${escapeXml(ledgerName)}" ACTION="${action}">
        <NAME.LIST>
          <NAME>${escapeXml(ledgerName)}</NAME>
        </NAME.LIST>
        <PARENT>${escapeXml(parentName)}</PARENT>
        <OPENINGBALANCE>${tallyOpenBal}</OPENINGBALANCE>
        <ISBILLWISEON>${isParty ? 'Yes' : 'No'}</ISBILLWISEON>
        <ISCOSTCENTRESON>No</ISCOSTCENTRESON>
        ${state ? `<STATENAME>${escapeXml(state)}</STATENAME><COUNTRYNAME>India</COUNTRYNAME>` : ''}
        ${phone ? `<LEDGERPHONE>${escapeXml(phone)}</LEDGERPHONE>` : ''}
        ${address ? `<ADDRESS.LIST><ADDRESS>${escapeXml(address)}</ADDRESS></ADDRESS.LIST>` : ''}
        ${isParty ? `<MAILINGNAME>${escapeXml(ledgerName)}</MAILINGNAME>` : ''}
        ${isParty ? (gstin
          ? `<PARTYGSTIN>${escapeXml(gstin)}</PARTYGSTIN><ISGSTREGISTERED>Yes</ISGSTREGISTERED><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>`
          : `<ISGSTREGISTERED>No</ISGSTREGISTERED><GSTREGISTRATIONTYPE>Unregistered/Consumer</GSTREGISTRATIONTYPE>`) : ''}
        ${gstDutyHead ? `<TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>${gstDutyHead}</GSTDUTYHEAD>` : ''}
      </LEDGER>
    </TALLYMESSAGE>`;
  }

  return messages;
}

/**
 * Export all custom Parent Groups + Chart of Accounts Ledgers as a single Tally Masters XML file
 * Automatically toggles ACTION="Create" vs ACTION="Alter" using chart_of_accounts.tally_synced.
 */
function buildLedgerMastersExportXml(groups = [], ledgers = [], settings = {}, options = {}) {
  const companyName = settings.tally_company || settings.shop_name || '##SVCURRENTCOMPANY';
  const messages = buildMasterMessagesFragment(groups, ledgers, settings, options);
  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${messages}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Build a combined XML import containing both Masters (<GROUP>/<LEDGER>) and Vouchers (<VOUCHER>)
 */
function buildCombinedMasterAndVoucherXml(groups = [], ledgers = [], voucherMessagesXml = '', settings = {}, options = {}) {
  const companyName = settings.tally_company || settings.shop_name || '##SVCURRENTCOMPANY';
  const masterMessages = buildMasterMessagesFragment(groups, ledgers, settings, options);
  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${masterMessages}${voucherMessagesXml || ''}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

module.exports = {
  buildSaleVoucherXml,
  buildPurchaseVoucherXml,
  buildReceiptVoucherXml,
  buildSupplierPaymentVoucherXml,
  buildCustomerMasterLedgerXml,
  buildLedgerMastersExportXml,
  buildCombinedMasterAndVoucherXml,
  buildContraGPaySettlementXml,
  queryTallyVouchers,
  wrapInTallyEnvelope,
  generateTallyMastersXml,
  sendToTally,
  testTallyConnection,
  getTallyLedgers,
  fetchCompleteTallyMasters,
  escapeXml
};
