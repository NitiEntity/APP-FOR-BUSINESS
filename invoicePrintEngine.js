/**
 * Invoice & Quotation Print / PDF Engine for NITI ENTITY Business Connect
 * Produces clean, professional, A4-compliant document templates with:
 * - Proper Indian GST compliance (Tax Invoice / Bill of Supply / Quotation Estimate)
 * - Dynamic Place of Supply, CGST/SGST or IGST breakdown
 * - Amount in Words, Bank Details, UPI Payment QR reference
 * - Terms & Conditions, Legal Declarations, Authorized Signatory Box
 */

const { formatIndianCurrency } = require('./gstEngine');

function numberToIndianWords(amount) {
  const a = ['', 'One ', 'Two ', 'Three ', 'Four ', 'Five ', 'Six ', 'Seven ', 'Eight ', 'Nine ', 'Ten ', 'Eleven ', 'Twelve ', 'Thirteen ', 'Fourteen ', 'Fifteen ', 'Sixteen ', 'Seventeen ', 'Eighteen ', 'Nineteen '];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function inWords(num) {
    if ((num = num.toString()).length > 9) return 'Overflow';
    const n = ('000000000' + num).substr(-9).match(/^(\d{2})(\d{2})(\d{2})(\d{1})(\d{2})$/);
    if (!n) return '';
    let str = '';
    str += (n[1] != 0) ? (a[Number(n[1])] || b[n[1][0]] + ' ' + a[n[1][1]]) + 'Crore ' : '';
    str += (n[2] != 0) ? (a[Number(n[2])] || b[n[2][0]] + ' ' + a[n[2][1]]) + 'Lakh ' : '';
    str += (n[3] != 0) ? (a[Number(n[3])] || b[n[3][0]] + ' ' + a[n[3][1]]) + 'Thousand ' : '';
    str += (n[4] != 0) ? (a[Number(n[4])] || b[n[4][0]] + ' ' + a[n[4][1]]) + 'Hundred ' : '';
    str += (n[5] != 0) ? ((str != '') ? 'and ' : '') + (a[Number(n[5])] || b[n[5][0]] + ' ' + a[n[5][1]]) : '';
    return str.trim();
  }

  const rounded = Math.round(Number(amount) || 0);
  if (rounded === 0) return 'Rupees Zero Only';
  return 'Rupees ' + inWords(rounded) + ' Only';
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Generate Printable Document HTML (Invoice or Quotation)
 * @param {Object} doc - Document data (sale or quotation)
 * @param {Array} items - Line items
 * @param {Object} settings - Shop settings
 * @param {string} docType - 'invoice' or 'quotation'
 */
function renderDocumentHtml(doc, items, settings, docType = 'invoice') {
  const isInvoice = docType === 'invoice';
  const docNumber = isInvoice ? (doc.invoice_no || `INV-${doc.id}`) : (doc.quote_no || `QT-${doc.id}`);
  const docDate = isInvoice ? (doc.invoice_date || (doc.created_at || '').slice(0, 10)) : ((doc.created_at || '').slice(0, 10));
  const isInterstate = Boolean(doc.is_interstate);
  const shopName = settings.shop_name || 'Your Business Name';
  const tradeName = settings.trade_name || shopName || 'Your Business Name';
  const shopGstin = settings.gstin || '';
  const shopAddress = settings.address || '';
  const shopPhone = settings.phone || '';
  const shopEmail = settings.email || '';
  const shopState = settings.state_name || '';
  const shopStateCode = settings.state_code || '';

  const custName = doc.customer_name || 'Walk in Customer';
  const custPhone = doc.customer_phone || '';
  const custEmail = doc.customer_email || '';
  const custGstin = doc.customer_gstin || '';
  const custState = doc.customer_state || doc.place_of_supply || shopState;

  // Determine Title & Type
  let titleBadge = 'TAX INVOICE';
  let subBadge = 'Original for Recipient';
  if (!isInvoice) {
    titleBadge = 'PROFORMA ESTIMATE / QUOTATION';
    subBadge = 'Non-Statutory Price Estimate (Not a Tax Invoice)';
  } else if (doc.invoice_type) {
    titleBadge = doc.invoice_type.toUpperCase();
  } else if (!custGstin && doc.total_amount < 250) {
    titleBadge = 'RETAIL INVOICE';
  }

  const taxableAmount = Number(doc.taxable_amount || 0);
  const cgstAmount = Number(doc.cgst_amount || 0);
  const sgstAmount = Number(doc.sgst_amount || 0);
  const igstAmount = Number(doc.igst_amount || 0);
  const totalAmount = Number(doc.total_amount || 0);
  const discountAmount = Number(doc.discount_amount || 0);
  const roundOff = Number(doc.round_off || 0);
  const amountReceived = Number(doc.amount_received || 0);
  const balanceDue = Number(doc.balance_due || (doc.payment_status === 'Unpaid' ? totalAmount : 0));
  const paymentStatus = doc.payment_status || (balanceDue <= 0.01 ? 'Paid' : (amountReceived > 0 ? 'Partial' : 'Unpaid'));

  const statusBadgeColor = paymentStatus === 'Paid' ? '#16a34a' : (paymentStatus === 'Partial' ? '#d97706' : '#dc2626');
  const statusBg = paymentStatus === 'Paid' ? '#dcfce7' : (paymentStatus === 'Partial' ? '#fef3c7' : '#fee2e2');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(titleBadge)} #${escapeHtml(docNumber)} - ${escapeHtml(custName)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: #f1f5f9;
      color: #0f172a;
      padding: 24px;
      font-size: 12px;
      line-height: 1.45;
    }
    .print-container {
      max-width: 820px;
      margin: 0 auto;
      background: #ffffff;
      padding: 36px 40px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05);
    }
    .no-print-toolbar {
      max-width: 820px;
      margin: 0 auto 16px auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .btn {
      padding: 8px 16px;
      font-size: 12px;
      font-weight: 700;
      border-radius: 6px;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: none;
    }
    .btn-primary { background: #4f46e5; color: #ffffff; }
    .btn-secondary { background: #e2e8f0; color: #334155; }
    .header-table { width: 100%; border-bottom: 2px solid #4f46e5; padding-bottom: 14px; margin-bottom: 16px; }
    .company-title { font-size: 22px; font-weight: 800; color: #1e1b4b; letter-spacing: -0.5px; }
    .company-sub { font-size: 11px; color: #475569; margin-top: 1px; }
    .doc-badge-title { font-size: 18px; font-weight: 800; color: #4f46e5; text-align: right; }
    .doc-badge-sub { font-size: 10px; color: #64748b; text-align: right; text-transform: uppercase; letter-spacing: 0.5px; }
    .info-grid {
      display: grid;
      grid-template-columns: 1.2fr 1fr;
      gap: 16px;
      margin-bottom: 16px;
    }
    .info-box {
      background: #f8fafc;
      padding: 12px 14px;
      border-radius: 6px;
      border: 1px solid #e2e8f0;
    }
    .info-box-title {
      font-size: 10px;
      text-transform: uppercase;
      font-weight: 700;
      color: #64748b;
      margin-bottom: 4px;
      letter-spacing: 0.5px;
    }
    .info-name { font-size: 14px; font-weight: 700; color: #0f172a; }
    .item-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 16px;
      font-size: 11px;
    }
    .item-table th {
      background: #f1f5f9;
      color: #334155;
      font-weight: 700;
      text-align: left;
      padding: 8px 10px;
      border-top: 1px solid #cbd5e1;
      border-bottom: 2px solid #cbd5e1;
      text-transform: uppercase;
      font-size: 10px;
    }
    .item-table td {
      padding: 8px 10px;
      border-bottom: 1px solid #f1f5f9;
    }
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .summary-grid {
      display: grid;
      grid-template-columns: 1.2fr 1fr;
      gap: 16px;
      margin-bottom: 16px;
      align-items: start;
    }
    .words-box {
      background: #f8fafc;
      border-left: 3px solid #4f46e5;
      padding: 12px;
      border-radius: 4px;
      font-size: 11px;
    }
    .totals-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    .totals-table td {
      padding: 4px 6px;
    }
    .totals-grand-row {
      font-size: 13px;
      font-weight: 800;
      color: #1e1b4b;
      border-top: 2px solid #cbd5e1;
      border-bottom: 2px solid #cbd5e1;
    }
    .payment-badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 4px;
      font-weight: 700;
      font-size: 10px;
    }
    .terms-box {
      background: #fffbeb;
      border: 1px solid #fef3c7;
      padding: 10px 12px;
      border-radius: 6px;
      font-size: 10px;
      color: #78350f;
      margin-bottom: 16px;
    }
    .footer-grid {
      display: grid;
      grid-template-columns: 1.2fr 1fr;
      gap: 16px;
      padding-top: 16px;
      border-top: 1px solid #e2e8f0;
      align-items: end;
    }
    .bank-box {
      font-size: 11px;
      color: #475569;
    }
    .signature-box {
      text-align: center;
    }
    .sig-space {
      height: 48px;
      border-bottom: 1px solid #94a3b8;
      margin-bottom: 4px;
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .no-print-toolbar { display: none !important; }
      .print-container {
        border: none;
        box-shadow: none;
        padding: 0;
        max-width: 100%;
      }
      @page {
        size: A4;
        margin: 12mm 12mm 12mm 12mm;
      }
    }
  </style>
</head>
<body>

  <div class="no-print-toolbar">
    <div style="font-weight: 700; color: #475569;">
      <span>${escapeHtml(titleBadge)} Preview</span>
    </div>
    <div style="display: flex; gap: 8px;">
      <button onclick="window.print()" class="btn btn-primary">🖨️ Print / Download PDF</button>
      <button onclick="window.close()" class="btn btn-secondary">✕ Close</button>
    </div>
  </div>

  <div class="print-container">
    
    <!-- Top Header -->
    <table class="header-table">
      <tr>
        <td style="vertical-align: top;">
          <div class="company-title">${escapeHtml(shopName)}</div>
          <div class="company-sub font-semibold">${escapeHtml(tradeName)} &bull; Statutory Digital Services &amp; Stationery</div>
          <div class="company-sub">${escapeHtml(shopAddress)} &bull; State: ${escapeHtml(shopState)} (Code: ${escapeHtml(shopStateCode)})</div>
          <div class="company-sub"><strong>GSTIN: ${escapeHtml(shopGstin)}</strong> &bull; Phone: ${escapeHtml(shopPhone)} &bull; Email: ${escapeHtml(shopEmail)}</div>
        </td>
        <td style="vertical-align: top; text-align: right; width: 280px;">
          <div class="doc-badge-title">${escapeHtml(titleBadge)}</div>
          <div class="doc-badge-sub">${escapeHtml(subBadge)}</div>
          <div style="margin-top: 8px; font-weight: 800; font-size: 13px; color: #1e293b;"># ${escapeHtml(docNumber)}</div>
          <div style="font-size: 11px; color: #475569;">Date: <strong>${escapeHtml(docDate)}</strong></div>
        </td>
      </tr>
    </table>

    <!-- Customer & Reference Info Grid -->
    <div class="info-grid">
      <div class="info-box">
        <div class="info-box-title">Bill To / Recipient:</div>
        <div class="info-name">${escapeHtml(custName)}</div>
        ${custPhone ? `<div>Phone: <strong>${escapeHtml(custPhone)}</strong></div>` : ''}
        ${custEmail ? `<div>Email: ${escapeHtml(custEmail)}</div>` : ''}
        <div>State / Place of Supply: <strong>${escapeHtml(custState)}</strong></div>
        <div>GSTIN: <strong>${escapeHtml(custGstin || 'Unregistered')}</strong></div>
      </div>
      <div class="info-box">
        <div class="info-box-title">Document Reference:</div>
        <div>Reference / Order #: <strong>${escapeHtml(doc.notes || (isInvoice ? 'Direct POS Counter' : 'Inquiry Quote'))}</strong></div>
        ${!isInvoice && doc.valid_until ? `<div>Valid Until: <strong style="color: #b91c1c;">${escapeHtml(doc.valid_until)}</strong></div>` : ''}
        ${isInvoice ? `<div>Payment Mode: <strong>${escapeHtml(doc.payment_mode || 'Cash')}</strong></div>` : ''}
        ${isInvoice ? `
          <div style="margin-top: 6px;">
            Payment Status: 
            <span class="payment-badge" style="background: ${statusBg}; color: ${statusBadgeColor};">${escapeHtml(paymentStatus)}</span>
          </div>
        ` : `
          <div style="margin-top: 6px;">
            Status: <span class="payment-badge" style="background: #e0e7ff; color: #3730a3;">${escapeHtml(doc.status || 'Draft')}</span>
          </div>
        `}
      </div>
    </div>

    <!-- Items Table -->
    <table class="item-table">
      <thead>
        <tr>
          <th style="width: 25px;" class="text-center">#</th>
          <th>Description of Services / Goods</th>
          <th class="text-center" style="width: 65px;">HSN/SAC</th>
          <th class="text-center" style="width: 40px;">Qty</th>
          <th class="text-right" style="width: 65px;">Rate (₹)</th>
          <th class="text-right" style="width: 55px;">Disc (₹)</th>
          <th class="text-right" style="width: 75px;">Taxable (₹)</th>
          <th class="text-center" style="width: 50px;">GST %</th>
          ${isInterstate ? `
            <th class="text-right" style="width: 65px;">IGST (₹)</th>
          ` : `
            <th class="text-right" style="width: 55px;">CGST (₹)</th>
            <th class="text-right" style="width: 55px;">SGST (₹)</th>
          `}
          <th class="text-right" style="width: 80px;">Amount (₹)</th>
        </tr>
      </thead>
      <tbody>
        ${items.map((it, idx) => {
          const qty = Number(it.quantity || 1);
          const rate = Number(it.rate || it.gross_rate || 0);
          const disc = Number(it.discount_amount || 0);
          const taxable = Number(it.taxable_amount || 0);
          const gstRate = Number(it.gst_rate || 18);
          const cgst = Number(it.cgst_amount || 0);
          const sgst = Number(it.sgst_amount || 0);
          const igst = Number(it.igst_amount || 0);
          const lineTotal = Number(it.total_amount || (taxable + (isInterstate ? igst : (cgst + sgst))));
          const code = it.hsn_sac || it.sac_code || (it.item_type === 'good' ? '9608' : '998599');

          return `
            <tr>
              <td class="text-center" style="color: #64748b;">${idx + 1}</td>
              <td>
                <div style="font-weight: 700; color: #1e293b;">${escapeHtml(it.name || it.service_name || 'Line Item')}</div>
                ${it.item_type === 'good' ? '<span style="font-size: 9px; background: #e0f2fe; color: #0369a1; padding: 1px 4px; border-radius: 2px;">Physical Good</span>' : ''}
              </td>
              <td class="text-center font-mono">${escapeHtml(code)}</td>
              <td class="text-center">${qty} ${escapeHtml(it.unit || 'Pcs')}</td>
              <td class="text-right font-mono">${rate.toFixed(2)}</td>
              <td class="text-right font-mono" style="color: ${disc > 0 ? '#16a34a' : '#64748b'};">${disc > 0 ? '-' + disc.toFixed(2) : '0.00'}</td>
              <td class="text-right font-mono font-bold">${taxable.toFixed(2)}</td>
              <td class="text-center">${gstRate}%</td>
              ${isInterstate ? `
                <td class="text-right font-mono">${igst.toFixed(2)}</td>
              ` : `
                <td class="text-right font-mono">${cgst.toFixed(2)}</td>
                <td class="text-right font-mono">${sgst.toFixed(2)}</td>
              `}
              <td class="text-right font-mono font-bold">${lineTotal.toFixed(2)}</td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>

    <!-- Totals Summary & In-Words -->
    <div class="summary-grid">
      <div class="words-box">
        <div style="font-size: 10px; font-weight: 700; text-transform: uppercase; color: #64748b; margin-bottom: 2px;">Invoice Total (in words):</div>
        <div style="font-weight: 700; color: #1e1b4b; font-size: 11.5px;">${numberToIndianWords(totalAmount)}</div>
        ${isInvoice && paymentStatus !== 'Paid' ? `
          <div style="margin-top: 8px; padding-top: 6px; border-top: 1px dashed #cbd5e1; font-size: 10.5px;">
            <div>Amount Paid: <strong>${formatIndianCurrency(amountReceived)}</strong></div>
            <div style="color: #b91c1c; font-weight: 700;">Balance Outstanding: ${formatIndianCurrency(balanceDue)}</div>
          </div>
        ` : ''}
      </div>

      <div>
        <table class="totals-table">
          <tr>
            <td class="text-right" style="color: #64748b;">Total Taxable Value:</td>
            <td class="text-right font-mono font-bold" style="width: 100px;">₹${taxableAmount.toFixed(2)}</td>
          </tr>
          ${isInterstate ? `
            <tr>
              <td class="text-right" style="color: #64748b;">Integrated GST (IGST):</td>
              <td class="text-right font-mono">₹${igstAmount.toFixed(2)}</td>
            </tr>
          ` : `
            <tr>
              <td class="text-right" style="color: #64748b;">Central GST (CGST):</td>
              <td class="text-right font-mono">₹${cgstAmount.toFixed(2)}</td>
            </tr>
            <tr>
              <td class="text-right" style="color: #64748b;">State GST (SGST):</td>
              <td class="text-right font-mono">₹${sgstAmount.toFixed(2)}</td>
            </tr>
          `}
          ${discountAmount > 0 ? `
            <tr>
              <td class="text-right" style="color: #16a34a; font-weight: 600;">Overall Discount:</td>
              <td class="text-right font-mono" style="color: #16a34a;">-₹${discountAmount.toFixed(2)}</td>
            </tr>
          ` : ''}
          ${roundOff !== 0 ? `
            <tr>
              <td class="text-right" style="color: #64748b;">Round Off:</td>
              <td class="text-right font-mono">${roundOff > 0 ? '+' : ''}${roundOff.toFixed(2)}</td>
            </tr>
          ` : ''}
          <tr class="totals-grand-row">
            <td class="text-right">Grand Total:</td>
            <td class="text-right font-mono font-bold">₹${totalAmount.toFixed(2)}</td>
          </tr>
        </table>
      </div>
    </div>

    <!-- Terms & Conditions Box -->
    <div class="terms-box">
      <strong>Terms &amp; Conditions / Statutory Notes:</strong><br>
      ${escapeHtml(doc.terms_conditions || settings.quotation_terms || '1. Goods once sold will not be taken back.\n2. Services rendered through government portals are subject to portal uptime and regulatory processing times.\n3. Disputed invoices must be notified within 7 days.').replace(/\n/g, '<br>')}
    </div>

    <!-- Footer: Bank Details & Authorized Signatory -->
    <div class="footer-grid">
      <div class="bank-box">
        <strong>Bank &amp; Digital Clearing Details:</strong><br>
        Bank Name: <strong>${escapeHtml(settings.bank_ledger || 'Bank of Baroda')}</strong><br>
        Account Holder: <strong>${escapeHtml(tradeName)}</strong><br>
        UPI ID / GPay: <strong>${escapeHtml(settings.upi_ledger || '8822380462@upi')}</strong><br>
        <span style="font-size: 10px; color: #64748b;">Scan UPI QR or transfer via NEFT/IMPS/GPay. Mention Inv #${escapeHtml(docNumber)} in remarks.</span>
      </div>
      <div class="signature-box">
        <div class="sig-space"></div>
        <div style="font-weight: 700; font-size: 11px;">Authorized Signatory</div>
        <div style="font-size: 10px; color: #64748b;">For ${escapeHtml(shopName)}</div>
      </div>
    </div>

  </div>

</body>
</html>`;
}

module.exports = {
  renderDocumentHtml,
  numberToIndianWords,
  escapeHtml
};
