// northeastGeo.js - Northeast India Geography, Validation, Delivery Classification & Lead Scoring

const NORTHEAST_DISTRICTS = {
  'Assam': [
    'Kamrup Metropolitan', 'Kamrup', 'Dibrugarh', 'Cachar', 'Jorhat', 'Nagaon', 'Sonitpur',
    'Tinsukia', 'Sivasagar', 'Barpeta', 'Dhubri', 'Bongaigaon', 'Goalpara', 'Karimganj',
    'Hailakandi', 'Lakhimpur', 'Dhemaji', 'Golaghat', 'Morigaon', 'Nalbari', 'Darrang',
    'Udalguri', 'Baksa', 'Chirang', 'Kokrajhar', 'Karbi Anglong', 'West Karbi Anglong',
    'Dima Hasao', 'Charaideo', 'Biswanath', 'Hojai', 'Majuli', 'South Salmara-Mankachar',
    'Bajali', 'Tamulpur'
  ],
  'Arunachal Pradesh': [
    'Itanagar / Papum Pare', 'Changlang', 'Tawang', 'West Kameng', 'East Kameng',
    'East Siang', 'West Siang', 'Lohit', 'Namsai', 'Lower Subansiri', 'Upper Subansiri',
    'Tirap', 'Lower Dibang Valley', 'Anjaw', 'Kurung Kumey', 'Siang'
  ],
  'Meghalaya': [
    'East Khasi Hills (Shillong)', 'West Garo Hills (Tura)', 'Ri-Bhoi', 'West Jaintia Hills',
    'East Jaintia Hills', 'West Khasi Hills', 'South West Khasi Hills', 'East Garo Hills',
    'North Garo Hills', 'South Garo Hills', 'South West Garo Hills', 'Eastern West Khasi Hills'
  ],
  'Manipur': [
    'Imphal West', 'Imphal East', 'Thoubal', 'Bishnupur', 'Churachandpur', 'Senapati',
    'Ukhrul', 'Tamenglong', 'Chandel', 'Kangpokpi', 'Kakching', 'Jiribam'
  ],
  'Mizoram': [
    'Aizawl', 'Lunglei', 'Champhai', 'Kolasib', 'Serchhip', 'Lawngtlai', 'Mamit',
    'Saiha', 'Hnahthial', 'Khawzawl', 'Saitual'
  ],
  'Nagaland': [
    'Kohima', 'Dimapur', 'Chümoukedima', 'Mokokchung', 'Tuensang', 'Mon', 'Wokha',
    'Zunheboto', 'Phek', 'Kiphire', 'Longleng', 'Peren', 'Noklak', 'Tseminyu', 'Niuland', 'Shamator'
  ],
  'Sikkim': [
    'Gangtok / East Sikkim', 'Namchi / South Sikkim', 'Gyalshing / West Sikkim',
    'Mangan / North Sikkim', 'Pakyong', 'Soreng'
  ],
  'Tripura': [
    'West Tripura (Agartala)', 'Gomati', 'South Tripura', 'North Tripura',
    'Dhalai', 'Khowai', 'Sepahijala', 'Unakoti'
  ]
};

const NORTHEAST_STATES = Object.keys(NORTHEAST_DISTRICTS);

const CANONICAL_SOURCE_GROUPS = ['Google', 'Facebook', 'WhatsApp', 'Website', 'Referral', 'Manual'];

/**
 * Map granular source string to canonical reporting bucket
 */
function getSourceGroup(rawSource = '') {
  const s = String(rawSource || '').trim().toLowerCase();
  if (s.includes('google') || s.includes('gforms') || s.includes('gbp')) return 'Google';
  if (s.includes('facebook') || s.includes('fb') || s.includes('meta') || s.includes('instagram')) return 'Facebook';
  if (s.includes('whatsapp') || s === 'wa') return 'WhatsApp';
  if (s.includes('web') || s.includes('portal') || s.includes('form')) return 'Website';
  if (s.includes('referral') || s.includes('pbpartner') || s.includes('partner')) return 'Referral';
  return 'Manual';
}

/**
 * Normalize Indian mobile phone and validate 10-digit mobile format (starts with 6-9)
 */
function validateAndNormalizeIndianPhone(raw) {
  if (!raw) return { valid: false, normalized: '', tenDigit: '' };
  let digits = String(raw).replace(/\D/g, '');
  if (digits.startsWith('91') && digits.length === 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }
  const isValidMobile = /^[6-9]\d{9}$/.test(digits);
  return {
    valid: isValidMobile,
    tenDigit: digits,
    normalized: isValidMobile ? `91${digits}` : digits
  };
}

/**
 * Check if a state is one of the 8 Northeast India states (case-insensitive)
 */
function normalizeNortheastState(rawState = '') {
  const s = String(rawState || '').trim().toLowerCase();
  if (!s) return 'Assam';
  for (const stateName of NORTHEAST_STATES) {
    if (stateName.toLowerCase() === s || s.includes(stateName.toLowerCase())) {
      return stateName;
    }
  }
  return rawState.trim();
}

/**
 * Infer item_type (service/good), category, and delivery_type (online/local) from services table or keywords
 */
function classifyLeadOffering(db, serviceName = '', itemTypeHint = '', categoryHint = '', deliveryHint = '') {
  const cleanName = String(serviceName || '').trim();
  let matched = null;
  if (db && cleanName) {
    try {
      matched = db.prepare(`
        SELECT item_type, category FROM services 
        WHERE LOWER(name) = LOWER(?) OR LOWER(name) LIKE LOWER(?) 
        ORDER BY CASE WHEN LOWER(name) = LOWER(?) THEN 0 ELSE 1 END LIMIT 1
      `).get(cleanName, `%${cleanName}%`, cleanName);
    } catch (_) {}
  }

  let itemType = itemTypeHint || (matched ? matched.item_type : '');
  let category = categoryHint || (matched ? matched.category : '');
  const lowerName = cleanName.toLowerCase();

  if (!itemType) {
    const goodsKeywords = ['paper', 'pen', 'pencil', 'file', 'folder', 'stationery', 'register', 'toner', 'ink', 'book', 'envelope', 'stamp', 'cover', 'notebook', 'pvc card'];
    itemType = goodsKeywords.some(k => lowerName.includes(k)) ? 'good' : 'service';
  }

  if (!category) {
    if (lowerName.includes('gst') || lowerName.includes('itr') || lowerName.includes('tax') || lowerName.includes('audit') || lowerName.includes('dsc') || lowerName.includes('insurance')) {
      category = 'Financial Services';
    } else if (lowerName.includes('pan') || lowerName.includes('passport') || lowerName.includes('aadhaar') || lowerName.includes('voter') || lowerName.includes('sewa') || lowerName.includes('license')) {
      category = 'Government Services';
    } else if (lowerName.includes('print') || lowerName.includes('xerox') || lowerName.includes('card') || lowerName.includes('lamination') || lowerName.includes('dtp')) {
      category = 'Printing Services';
    } else if (itemType === 'good') {
      category = 'Stationery & Office Supplies';
    } else {
      category = 'Digital Services';
    }
  }

  let deliveryType = deliveryHint || '';
  if (!deliveryType) {
    if (itemType === 'good' || category === 'Printing Services' || lowerName.includes('xerox') || lowerName.includes('lamination') || lowerName.includes('binding')) {
      deliveryType = 'local';
    } else {
      deliveryType = 'online';
    }
  }

  return {
    item_type: itemType === 'good' ? 'good' : 'service',
    category,
    delivery_type: deliveryType === 'local' ? 'local' : 'online'
  };
}

/**
 * Compute Hot/Warm/Cold lead temperature & numeric score
 */
function computeLeadTemperature(lead, explicitTemp = null) {
  let score = 25;
  if (lead.phone && String(lead.phone).replace(/\D/g, '').length >= 10) score += 15;
  if (lead.customer_name && lead.customer_name.length > 2 && !lead.customer_name.toLowerCase().includes('unknown')) score += 10;
  if (lead.email && lead.email.includes('@')) score += 10;
  if (lead.state && NORTHEAST_STATES.includes(lead.state)) score += 10;
  if (lead.district && lead.district.trim().length > 0) score += 5;

  const highIntentKeywords = ['pan', 'dsc', 'passport', 'itr', 'gst', 'trade license', 'loan', 'insurance', 'audit', 'bulk'];
  if (highIntentKeywords.some(k => (lead.service_interested || '').toLowerCase().includes(k))) {
    score += 20;
  }

  if (lead.urgency === 'Urgent' || lead.priority === 'High' || lead.priority === 'Urgent') score += 15;
  else if (lead.urgency === 'Normal') score += 5;

  if (Number(lead.expected_value) >= 2000) score += 10;

  score = Math.min(100, score);

  let temperature = score >= 70 ? 'Hot' : (score >= 40 ? 'Warm' : 'Cold');
  if (explicitTemp && ['Hot', 'Warm', 'Cold'].includes(explicitTemp)) {
    temperature = explicitTemp;
    if (temperature === 'Hot' && score < 70) score = 80;
    if (temperature === 'Warm' && (score < 40 || score >= 70)) score = 55;
    if (temperature === 'Cold' && score >= 40) score = 25;
  }

  const priority = temperature === 'Hot' ? 'High' : (temperature === 'Warm' ? 'Medium' : 'Low');
  return { score, lead_score_category: temperature, priority };
}

module.exports = {
  NORTHEAST_STATES,
  NORTHEAST_DISTRICTS,
  CANONICAL_SOURCE_GROUPS,
  getSourceGroup,
  validateAndNormalizeIndianPhone,
  normalizeNortheastState,
  classifyLeadOffering,
  computeLeadTemperature
};
