/**
 * Indian GST Calculation Engine for NITI ENTITY Business Connect
 * Handles:
 * 1. Intra-state (CGST + SGST) vs Inter-state (IGST) dynamically based on business state & customer place of supply.
 * 2. Item-specific GST rates (0%, 5%, 12%, 18%, 28%, etc.).
 * 3. Tax-exclusive (net rate + GST) and tax-inclusive (GST extracted from gross rate) pricing modes.
 * 4. Line-item discounts and overall discounts applied BEFORE GST calculation.
 * 5. Strict mathematical 2-decimal rounding with standard round-off.
 * 6. Detailed audit breakdown of taxable value and taxes per line item.
 */

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

/**
 * Calculate GST for a list of items
 * @param {Object} options
 * @param {string} options.businessState - Registered state of the company (from settings)
 * @param {string} options.placeOfSupply - Customer state or place of supply
 * @param {string} options.pricingType - 'exclusive' (default) or 'inclusive'
 * @param {Array} options.items - Array of item objects
 * @param {Object} [options.overallDiscount] - { type: 'percent' | 'fixed', value: number }
 * @returns {Object} Complete calculation breakdown
 */
function calculateGst(options) {
  const {
    businessState = 'Assam',
    placeOfSupply: rawPlaceOfSupply,
    customerState,
    pricingType = 'exclusive',
    items = [],
    overallDiscount: rawOverallDiscount = { type: 'fixed', value: 0 }
  } = options || {};

  const placeOfSupply = rawPlaceOfSupply || customerState || businessState;
  const overallDiscount = (typeof rawOverallDiscount === 'number' || typeof rawOverallDiscount === 'string')
    ? { type: 'fixed', value: parseFloat(rawOverallDiscount) || 0 }
    : (rawOverallDiscount || { type: 'fixed', value: 0 });

  const cleanBizState = String(businessState || '').trim().toLowerCase();
  const cleanPos = String(placeOfSupply || '').trim().toLowerCase();
  const isInterstate = cleanBizState !== '' && cleanPos !== '' && cleanBizState !== cleanPos;
  const isInclusive = String(pricingType).toLowerCase() === 'inclusive';

  // 1. Calculate base line gross & item-specific discounts
  let rawSubtotal = 0;
  let totalItemDiscount = 0;

  const processedItems = items.map((it, idx) => {
    const qty = Math.max(0.001, parseFloat(it.quantity) || 1);
    const rate = Math.max(0, parseFloat(it.rate !== undefined ? it.rate : (it.gross_rate || it.selling_price || it.default_gross_price || 0)));
    const gstRate = Math.max(0, parseFloat(it.gst_rate !== undefined ? it.gst_rate : 18.0));
    const lineGross = round2(qty * rate);

    // Item-level discount
    let itemDisc = 0;
    if (it.discount_type === 'percent' || it.discount_percent > 0) {
      const pct = parseFloat(it.discount_value || it.discount_percent || 0);
      itemDisc = round2((lineGross * pct) / 100);
    } else if (it.discount_amount > 0 || (it.discount_type === 'fixed' && it.discount_value > 0)) {
      itemDisc = round2(parseFloat(it.discount_amount || it.discount_value || 0));
    }
    itemDisc = Math.min(lineGross, itemDisc);

    rawSubtotal += lineGross;
    totalItemDiscount += itemDisc;

    return {
      index: idx + 1,
      id: it.id || it.service_id || null,
      name: it.name || it.service_name || it.item_name || 'Item',
      code: it.code || it.sku || it.hsn_sac_code || it.sac_code || '',
      hsn_sac: it.hsn_sac_code || it.sac_code || it.hsn_code || '998599',
      item_type: it.item_type || 'service',
      unit: it.unit || 'Pcs',
      quantity: qty,
      rate: rate,
      gross_amount: lineGross,
      item_discount: itemDisc,
      net_after_item_discount: round2(lineGross - itemDisc),
      gst_rate: gstRate,
      raw_item: it
    };
  });

  // 2. Allocate overall discount proportionally across items
  let totalOverallDiscount = 0;
  const netBeforeOverall = processedItems.reduce((acc, it) => acc + it.net_after_item_discount, 0);

  if (overallDiscount) {
    if (overallDiscount.type === 'percent') {
      const pct = parseFloat(overallDiscount.value) || 0;
      totalOverallDiscount = round2((netBeforeOverall * pct) / 100);
    } else {
      totalOverallDiscount = round2(parseFloat(overallDiscount.value) || 0);
    }
  }
  totalOverallDiscount = Math.min(netBeforeOverall, Math.max(0, totalOverallDiscount));

  // 3. Compute Taxable, CGST, SGST, IGST per item
  let totalTaxable = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  let totalLineAmount = 0;

  const finalizedItems = processedItems.map(it => {
    // Proportional share of overall discount
    const overallShare = netBeforeOverall > 0 
      ? round2((it.net_after_item_discount / netBeforeOverall) * totalOverallDiscount)
      : 0;

    const totalLineDiscount = round2(it.item_discount + overallShare);
    const lineEffectiveAmount = Math.max(0, round2(it.gross_amount - totalLineDiscount));

    let lineTaxable = 0;
    let lineCgst = 0;
    let lineSgst = 0;
    let lineIgst = 0;
    let lineTotal = 0;

    if (it.gst_rate === 0) {
      lineTaxable = lineEffectiveAmount;
      lineCgst = 0;
      lineSgst = 0;
      lineIgst = 0;
      lineTotal = lineEffectiveAmount;
    } else if (isInclusive) {
      // Inclusive pricing: Line amount already contains tax
      lineTaxable = round2(lineEffectiveAmount / (1 + it.gst_rate / 100));
      const lineTax = round2(lineEffectiveAmount - lineTaxable);
      if (isInterstate) {
        lineCgst = 0;
        lineSgst = 0;
        lineIgst = lineTax;
      } else {
        lineCgst = round2(lineTax / 2);
        lineSgst = round2(lineTax - lineCgst);
        lineIgst = 0;
      }
      lineTotal = lineEffectiveAmount;
    } else {
      // Exclusive pricing: Line amount is net taxable, tax added on top
      lineTaxable = lineEffectiveAmount;
      const lineTax = round2((lineTaxable * it.gst_rate) / 100);
      if (isInterstate) {
        lineCgst = 0;
        lineSgst = 0;
        lineIgst = lineTax;
      } else {
        lineCgst = round2(lineTax / 2);
        lineSgst = round2(lineTax - lineCgst);
        lineIgst = 0;
      }
      lineTotal = round2(lineTaxable + (isInterstate ? lineIgst : (lineCgst + lineSgst)));
    }

    totalTaxable += lineTaxable;
    totalCgst += lineCgst;
    totalSgst += lineSgst;
    totalIgst += lineIgst;
    totalLineAmount += lineTotal;

    return {
      index: it.index,
      id: it.id,
      name: it.name,
      code: it.code,
      hsn_sac: it.hsn_sac,
      item_type: it.item_type,
      unit: it.unit,
      quantity: it.quantity,
      rate: it.rate,
      gross_amount: it.gross_amount,
      discount_amount: totalLineDiscount,
      taxable_amount: lineTaxable,
      gst_rate: it.gst_rate,
      cgst_amount: lineCgst,
      sgst_amount: lineSgst,
      igst_amount: lineIgst,
      total_tax: round2(isInterstate ? lineIgst : (lineCgst + lineSgst)),
      total_amount: lineTotal
    };
  });

  totalTaxable = round2(totalTaxable);
  totalCgst = round2(totalCgst);
  totalSgst = round2(totalSgst);
  totalIgst = round2(totalIgst);
  const totalTax = round2(isInterstate ? totalIgst : (totalCgst + totalSgst));
  const combinedTotal = round2(isInclusive ? totalLineAmount : (totalTaxable + totalTax));
  const roundedGrandTotal = Math.round(combinedTotal);
  const roundOff = round2(roundedGrandTotal - combinedTotal);

  return {
    isInterstate,
    is_interstate: isInterstate,
    businessState,
    placeOfSupply,
    pricingType: isInclusive ? 'inclusive' : 'exclusive',
    subtotal: round2(rawSubtotal),
    totalDiscount: round2(totalItemDiscount + totalOverallDiscount),
    discount_amount: round2(totalItemDiscount + totalOverallDiscount),
    taxableAmount: totalTaxable,
    taxable_amount: totalTaxable,
    cgstAmount: totalCgst,
    cgst_amount: totalCgst,
    sgstAmount: totalSgst,
    sgst_amount: totalSgst,
    igstAmount: totalIgst,
    igst_amount: totalIgst,
    totalTaxAmount: totalTax,
    gst_amount: totalTax,
    unroundedTotal: combinedTotal,
    roundOff: roundOff,
    round_off: roundOff,
    grandTotal: roundedGrandTotal,
    total_amount: roundedGrandTotal,
    items: finalizedItems
  };
}

/**
 * Format currency in Indian numbering format: 1,23,456.78
 */
function formatIndianCurrency(amount) {
  const n = (Number(amount) || 0).toFixed(2);
  const parts = n.split('.');
  let integerPart = parts[0];
  const decimalPart = parts[1];

  let isNegative = false;
  if (integerPart.startsWith('-')) {
    isNegative = true;
    integerPart = integerPart.substring(1);
  }

  let lastThree = integerPart.substring(integerPart.length - 3);
  let otherNumbers = integerPart.substring(0, integerPart.length - 3);
  if (otherNumbers !== '') {
    lastThree = ',' + lastThree;
  }
  const formatted = otherNumbers.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + lastThree;
  return (isNegative ? '-' : '') + '₹' + formatted + '.' + decimalPart;
}

module.exports = {
  calculateGst,
  round2,
  formatIndianCurrency
};
