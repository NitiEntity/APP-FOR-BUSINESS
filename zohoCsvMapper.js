// zohoCsvMapper.js - Validated Zoho CRM CSV Import / Export Mapper
// Preserves existing NITI ENTITY lead IDs and maps Zoho pipeline stages & ratings bi-directionally.

const {
  validateAndNormalizeIndianPhone,
  normalizeNortheastState,
  classifyLeadOffering,
  computeLeadTemperature
} = require('./northeastGeo');

const NITI_TO_ZOHO_STAGE = {
  'New': 'Not Contacted',
  'New Lead': 'Not Contacted',
  'Contacted': 'Attempted to Contact',
  'Interested': 'Pre-Qualified',
  'Follow-up required': 'Contact in Future',
  'Follow-up': 'Contact in Future',
  'Quotation sent': 'Proposal/Price Quote',
  'Quotation Sent': 'Proposal/Price Quote',
  'Negotiation': 'Negotiation/Review',
  'Won': 'Converted',
  'Converted': 'Converted',
  'Lost': 'Lost Lead'
};

const ZOHO_TO_NITI_STAGE = {
  'not contacted': 'New',
  'attempted to contact': 'Contacted',
  'contacted': 'Contacted',
  'pre-qualified': 'Interested',
  'pre qualified': 'Interested',
  'qualified': 'Interested',
  'contact in future': 'Follow-up required',
  'proposal/price quote': 'Quotation sent',
  'quotation sent': 'Quotation sent',
  'negotiation/review': 'Negotiation',
  'converted': 'Converted',
  'won': 'Won',
  'lost lead': 'Lost',
  'junk lead': 'Lost',
  'not qualified': 'Lost'
};

const ZOHO_HEADERS = [
  'Record Id',
  'NITI Lead Id',
  'Lead Owner',
  'First Name',
  'Last Name',
  'Phone',
  'Mobile',
  'Email',
  'Lead Source',
  'Lead Status',
  'Rating',
  'State',
  'City',
  'Product Category',
  'Delivery Mode',
  'Service or Product',
  'Annual Revenue',
  'Campaign Source',
  'Marketing Consent',
  'Next Follow-up Date',
  'Created Time',
  'Description'
];

function escapeCsvCell(val) {
  const s = (val === null || val === undefined) ? '' : String(val);
  return `"${s.replace(/"/g, '""')}"`;
}

/**
 * Split full name into First Name / Last Name for Zoho CRM
 */
function splitName(fullName = '') {
  const parts = String(fullName || '').trim().split(/\s+/);
  if (parts.length <= 1) {
    return { firstName: '', lastName: parts[0] || 'Prospect' };
  }
  const firstName = parts.slice(0, -1).join(' ');
  const lastName = parts[parts.length - 1];
  return { firstName, lastName };
}

/**
 * Convert NITI crm_leads array to Zoho CRM compliant CSV string
 */
function exportLeadsToZohoCsv(leads) {
  const rows = [ZOHO_HEADERS.map(escapeCsvCell).join(',')];

  for (const l of leads) {
    const { firstName, lastName } = splitName(l.customer_name);
    const zohoId = l.zoho_lead_id || `zcrm_niti_${l.id}`;
    const zohoStage = NITI_TO_ZOHO_STAGE[l.status] || 'Not Contacted';
    const rating = l.lead_score_category || 'Warm';
    const campaignAttr = l.campaign_name || l.utm_campaign || '';
    const consentLabel = l.opt_out === 1 ? 'Opted-Out' : (l.marketing_consent === 1 ? 'Opted-In' : 'No Marketing Consent');

    rows.push([
      escapeCsvCell(zohoId),
      escapeCsvCell(l.id),
      escapeCsvCell(l.assigned_to || 'Admin'),
      escapeCsvCell(firstName),
      escapeCsvCell(lastName),
      escapeCsvCell(l.phone || ''),
      escapeCsvCell(l.whatsapp_number || l.phone || ''),
      escapeCsvCell(l.email || ''),
      escapeCsvCell(l.source || 'Manual entry'),
      escapeCsvCell(zohoStage),
      escapeCsvCell(rating),
      escapeCsvCell(l.state || 'Assam'),
      escapeCsvCell(l.district || l.location || ''),
      escapeCsvCell(`${l.item_type === 'good' ? 'Goods' : 'Services'} - ${l.category || 'General'}`),
      escapeCsvCell(l.delivery_type || 'online'),
      escapeCsvCell(l.service_interested || 'Portal Assistance'),
      escapeCsvCell(l.expected_value || 0),
      escapeCsvCell(campaignAttr),
      escapeCsvCell(consentLabel),
      escapeCsvCell(l.next_follow_up_date || ''),
      escapeCsvCell(l.created_at || ''),
      escapeCsvCell(l.notes || '')
    ].join(','));
  }

  return rows.join('\r\n');
}

/**
 * RFC 4180 CSV parser supporting quoted strings with embedded commas/newlines
 */
function parseCsvText(csvText = '') {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const text = String(csvText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\n') {
        row.push(cell.trim());
        if (row.some(c => c !== '')) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some(c => c !== '')) rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map(h => h.replace(/^\uFEFF/, '').trim());
  const objects = [];
  for (let r = 1; r < rows.length; r++) {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = rows[r][idx] !== undefined ? rows[r][idx] : '';
    });
    objects.push(obj);
  }
  return objects;
}

/**
 * Normalize a single parsed CSV row (supports both Zoho CRM format and standard NITI CSV format)
 */
function mapImportedCsvRow(db, rawRow, defaultSource = 'Manual entry') {
  // Lowercase key lookup helper
  const lowerMap = {};
  Object.keys(rawRow || {}).forEach(k => {
    lowerMap[k.trim().toLowerCase()] = rawRow[k];
  });

  const getField = (...keys) => {
    for (const k of keys) {
      const val = lowerMap[k.toLowerCase()];
      if (val !== undefined && val !== '') return String(val).trim();
    }
    return '';
  };

  // Detect Zoho Record Id / NITI Lead Id
  const zohoLeadId = getField('Record Id', 'Zoho Lead Id', 'zoho_lead_id');
  const nitiIdRaw = getField('NITI Lead Id', 'Lead ID', 'lead_id', 'id');
  let nitiLeadId = nitiIdRaw ? parseInt(nitiIdRaw, 10) : null;
  if (!nitiLeadId && zohoLeadId.startsWith('zcrm_niti_')) {
    nitiLeadId = parseInt(zohoLeadId.replace('zcrm_niti_', ''), 10) || null;
  }

  // Name: combine First Name + Last Name if Zoho style, else customer_name / name
  const firstName = getField('First Name');
  const lastName = getField('Last Name');
  const combinedZohoName = [firstName, lastName].filter(Boolean).join(' ').trim();
  const customerName = getField('customer_name', 'Prospect Name', 'Name', 'Full Name') || combinedZohoName;

  // Phones
  const rawPhone = getField('Phone', 'Mobile Phone', 'Mobile', 'phone');
  const rawWa = getField('WhatsApp Number', 'whatsapp_number', 'Mobile') || rawPhone;
  const phoneCheck = validateAndNormalizeIndianPhone(rawPhone);
  const waCheck = validateAndNormalizeIndianPhone(rawWa);
  const cleanPhone = phoneCheck.normalized || rawPhone.replace(/\D/g, '');
  const cleanWa = waCheck.normalized || cleanPhone;

  // Stage mapping
  const rawStage = getField('Lead Status', 'Status', 'status') || 'New';
  const mappedStatus = ZOHO_TO_NITI_STAGE[rawStage.toLowerCase()] || rawStage;

  // Geography
  const state = normalizeNortheastState(getField('State', 'state') || 'Assam');
  const district = getField('City', 'District', 'district', 'location');

  // Offering & Category
  const serviceInterested = getField('Service or Product', 'Service Interested', 'service_interested', 'service') || 'Portal Assistance';
  const rawCategoryField = getField('Product Category', 'category');
  let itemTypeHint = getField('item_type');
  let categoryHint = rawCategoryField;
  if (rawCategoryField.includes(' - ')) {
    const [prefix, rest] = rawCategoryField.split(' - ');
    if (prefix.toLowerCase() === 'goods') itemTypeHint = 'good';
    else if (prefix.toLowerCase() === 'services') itemTypeHint = 'service';
    categoryHint = rest;
  }
  const deliveryHint = getField('Delivery Mode', 'delivery_type');
  const classified = classifyLeadOffering(db, serviceInterested, itemTypeHint, categoryHint, deliveryHint);

  // Temperature / Rating
  const rawRating = getField('Rating', 'lead_score_category', 'Temperature');
  const explicitTemp = ['Hot', 'Warm', 'Cold'].includes(rawRating) ? rawRating : null;
  const email = getField('Email', 'email').toLowerCase();
  const expectedValue = parseFloat(getField('Annual Revenue', 'Expected Value (INR)', 'expected_value')) || 500.0;

  const tempData = computeLeadTemperature({
    customer_name: customerName,
    phone: cleanPhone,
    email,
    state,
    district,
    service_interested: serviceInterested,
    expected_value: expectedValue
  }, explicitTemp);

  // Marketing consent MUST NEVER auto-opt-in unless explicitly stated Opted-In / 1
  const rawConsent = getField('Marketing Consent', 'marketing_consent', 'consent_status').toLowerCase();
  const marketingConsent = (rawConsent === '1' || rawConsent === 'true' || rawConsent === 'opted-in' || rawConsent === 'yes') ? 1 : 0;
  const optOut = (rawConsent === 'opted-out' || rawConsent === 'stop' || rawConsent === 'opt_out') ? 1 : 0;

  return {
    nitiLeadId,
    zohoLeadId,
    customer_name: customerName,
    phone: cleanPhone,
    tenDigit: phoneCheck.tenDigit,
    whatsapp_number: cleanWa,
    email,
    state,
    district,
    location: district ? `${district}, ${state}` : state,
    service_interested: serviceInterested,
    item_type: classified.item_type,
    category: classified.category,
    delivery_type: classified.delivery_type,
    source: getField('Lead Source', 'Source', 'source') || defaultSource,
    status: mappedStatus,
    assigned_to: getField('Lead Owner', 'Assigned Staff', 'assigned_to') || 'Admin',
    expected_value: expectedValue,
    campaign_name: getField('Campaign Source', 'campaign_name', 'utm_campaign'),
    next_follow_up_date: getField('Next Follow-up Date', 'next_follow_up_date') || null,
    notes: getField('Description', 'Notes', 'notes') || 'Imported via CSV',
    marketing_consent: marketingConsent,
    opt_out: optOut,
    score: tempData.score,
    lead_score_category: tempData.lead_score_category,
    priority: tempData.priority
  };
}

module.exports = {
  NITI_TO_ZOHO_STAGE,
  ZOHO_TO_NITI_STAGE,
  ZOHO_HEADERS,
  exportLeadsToZohoCsv,
  parseCsvText,
  mapImportedCsvRow
};
