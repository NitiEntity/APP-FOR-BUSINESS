// catalogueEngine.js - Unified Service & Goods Master Catalogue, HSN/SAC Rate History & Bulk Re-categorize Engine

function ensureCatalogueSchema(rawDb) {
  try {
    const svcCols = rawDb.prepare("PRAGMA table_info('services')").all().map(c => c.name);
    if (!svcCols.includes('sub_category')) {
      rawDb.exec("ALTER TABLE services ADD COLUMN sub_category TEXT DEFAULT '';");
    }
    if (!svcCols.includes('notes')) {
      rawDb.exec("ALTER TABLE services ADD COLUMN notes TEXT DEFAULT '';");
    }
    if (!svcCols.includes('hsn_pending_verification')) {
      rawDb.exec("ALTER TABLE services ADD COLUMN hsn_pending_verification INTEGER NOT NULL DEFAULT 0;");
    }
    if (!svcCols.includes('ca_verify_note')) {
      rawDb.exec("ALTER TABLE services ADD COLUMN ca_verify_note TEXT DEFAULT '';");
    }
    if (!svcCols.includes('taxable_value_basis')) {
      rawDb.exec("ALTER TABLE services ADD COLUMN taxable_value_basis TEXT NOT NULL DEFAULT 'gross';");
    }
    if (!svcCols.includes('is_pass_through')) {
      rawDb.exec("ALTER TABLE services ADD COLUMN is_pass_through INTEGER NOT NULL DEFAULT 0;");
    }

    const saleItemCols = rawDb.prepare("PRAGMA table_info('sale_items')").all().map(c => c.name);
    if (!saleItemCols.includes('is_pass_through')) {
      rawDb.exec("ALTER TABLE sale_items ADD COLUMN is_pass_through INTEGER NOT NULL DEFAULT 0;");
    }
  } catch (err) {
    console.warn('[CatalogueEngine] Schema column migration warning:', err.message);
  }

  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS sac_rate_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      service_id INTEGER DEFAULT NULL,
      item_name TEXT DEFAULT '',
      old_sac_code TEXT DEFAULT '',
      new_sac_code TEXT DEFAULT '',
      old_gst_rate REAL DEFAULT NULL,
      new_gst_rate REAL DEFAULT NULL,
      old_category TEXT DEFAULT '',
      new_category TEXT DEFAULT '',
      reason TEXT DEFAULT '',
      effective_from TEXT DEFAULT CURRENT_TIMESTAMP,
      changed_by INTEGER DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sac_history_tenant ON sac_rate_history(tenant_id, created_at);
  `);
}

// 47 Pre-categorized Service & Goods Master Items (5 Categories)
const UNIFIED_CATALOGUE_SEED = [
  // 1. Government Portal & Application Facilitation (SAC 999799, 18%)
  ...[
    'Online Form Filling',
    'Government Job Application Assistance',
    'Admit Card Download',
    'Examination Result Checking',
    "Learner's Licence Application Assistance",
    'Permanent Driving Licence Application Assistance',
    'PRC Application Assistance',
    'Caste Certificate Application Assistance',
    'Income Certificate Application Assistance',
    'Residential Certificate Application Assistance',
    'Other Government Certificate Application Assistance',
    'University Admission Form Filling',
    'NEHU PhD Application Form Filling',
    'Online Registration Assistance',
    'Document Uploading & Submission Assistance'
  ].map(name => ({
    name,
    item_type: 'service',
    category: 'Government Portal & Application Facilitation',
    sub_category: 'Portal Facilitation',
    sac_code: '999799',
    gst_rate: 18,
    default_gross_price: 100,
    unit: 'Service',
    hsn_pending_verification: 0,
    ca_verify_note: '',
    notes: 'Facilitation service charges only (exclude statutory govt challan fee when itemized as pass-through)'
  })),

  // 2. Business Registration & Compliance (SAC 999799, 18% — GST Return Filing flagged for CA review)
  ...[
    'GST Registration',
    'GST Return Filing Assistance',
    'GST-related Online Services',
    'GeM Registration',
    'Udyam (MSME) Registration',
    'Business Registration Assistance',
    'PAN Application Assistance',
    'TAN Application Assistance',
    'Digital Documentation Assistance'
  ].map(name => ({
    name,
    item_type: 'service',
    category: 'Business Registration & Compliance',
    sub_category: 'Compliance & Registration',
    sac_code: '999799',
    gst_rate: 18,
    default_gross_price: name === 'GST Registration' ? 1000 : (name === 'GST Return Filing Assistance' ? 500 : 250),
    unit: 'Service',
    hsn_pending_verification: 0,
    ca_verify_note: name === 'GST Return Filing Assistance' ? 'Verify with CA — may be 998222' : '',
    notes: name === 'GST Return Filing Assistance' ? 'Verify SAC with CA: 999799 vs 998222 (Accounting/Tax filing services)' : ''
  })),

  // 3. Computer, Printing & Documentation
  {
    name: 'Printing Services',
    item_type: 'service',
    category: 'Computer, Printing & Documentation',
    sub_category: 'Printing',
    sac_code: '998912',
    gst_rate: 18,
    default_gross_price: 10,
    unit: 'Page',
    hsn_pending_verification: 0,
    ca_verify_note: '',
    notes: 'SAC 998912 Printing services'
  },
  ...[
    'Photocopy/Xerox',
    'Scanning Services',
    'Lamination Services',
    'Document Typing',
    'Resume/CV Preparation',
    'PDF Editing & Conversion',
    'Online Document Preparation'
  ].map(name => ({
    name,
    item_type: 'service',
    category: 'Computer, Printing & Documentation',
    sub_category: 'Documentation & Office',
    sac_code: '998595',
    gst_rate: 18,
    default_gross_price: name === 'Photocopy/Xerox' ? 5 : (name === 'Lamination Services' ? 30 : 50),
    unit: (name === 'Photocopy/Xerox' || name === 'Scanning Services' || name === 'Document Typing') ? 'Page' : 'Service',
    hsn_pending_verification: 0,
    ca_verify_note: '',
    notes: 'SAC 998595 Photocopying, document preparation and specialized office support'
  })),
  {
    name: 'Passport-size Photographs',
    item_type: 'service',
    category: 'Computer, Printing & Documentation',
    sub_category: 'Photography',
    sac_code: '998381',
    gst_rate: 18,
    default_gross_price: 60,
    unit: 'Set',
    hsn_pending_verification: 0,
    ca_verify_note: '',
    notes: 'SAC 998381 Portrait photography'
  },
  {
    name: 'Photo Editing & Background Removal',
    item_type: 'service',
    category: 'Computer, Printing & Documentation',
    sub_category: 'Photo Processing',
    sac_code: '998385',
    gst_rate: 18,
    default_gross_price: 50,
    unit: 'Service',
    hsn_pending_verification: 0,
    ca_verify_note: '',
    notes: 'SAC 998385 Photographic processing & editing'
  },

  // 4. Business Digital Services (SAC 999799, 18%)
  ...[
    'Google Maps Business Setup',
    'Google Business Profile Assistance',
    'Restaurant Food Licence (FSSAI) Application Assistance',
    'Website-related Assistance',
    'Digital Business Setup Assistance'
  ].map(name => ({
    name,
    item_type: 'service',
    category: 'Business Digital Services',
    sub_category: 'Digital Presence',
    sac_code: '999799',
    gst_rate: 18,
    default_gross_price: 500,
    unit: 'Service',
    hsn_pending_verification: 0,
    ca_verify_note: '',
    notes: ''
  })),

  // 5. Goods (Pending HSN Verification until user confirms actual HSN code)
  ...[
    { name: 'Photo Paper', unit: 'Pkt', price: 150 },
    { name: 'Laminating Pouches', unit: 'Pkt', price: 250 },
    { name: 'Printing Paper', unit: 'Rim', price: 340 },
    { name: 'Office Stationery', unit: 'Pcs', price: 20 },
    { name: 'Documentation Supplies', unit: 'Pcs', price: 30 },
    { name: 'Printing & Photocopy Consumables', unit: 'Pcs', price: 100 },
    { name: 'Computer Accessories', unit: 'Pcs', price: 250 },
    { name: 'General Office Supplies', unit: 'Pcs', price: 50 }
  ].map(g => ({
    name: g.name,
    item_type: 'good',
    category: 'Goods & Consumables',
    sub_category: 'Stationery & Supplies',
    sac_code: 'PENDING',
    gst_rate: 18,
    default_gross_price: g.price,
    unit: g.unit,
    hsn_pending_verification: 1,
    ca_verify_note: 'Pending HSN verification — confirm actual 4/6/8-digit HSN before GSTR-1 filing',
    notes: 'Pending HSN verification'
  }))
];

function seedUnifiedCataloguePreset(db, rawDb, tenantId) {
  ensureCatalogueSchema(rawDb);
  let seededCount = 0;
  let existingCount = 0;

  const insertStmt = db.prepare(`
    INSERT INTO services (
      name, description, hsn_sac_code, sac_code, gst_rate, default_gross_price,
      purchase_price, stock_quantity, min_stock_alert, unit, item_type, category,
      sub_category, notes, hsn_pending_verification, ca_verify_note, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 5, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  for (const item of UNIFIED_CATALOGUE_SEED) {
    const existing = db.prepare('SELECT id FROM services WHERE LOWER(name) = LOWER(?) LIMIT 1').get(item.name);
    if (existing) {
      existingCount++;
      continue;
    }
    insertStmt.run(
      item.name,
      item.notes || '',
      item.sac_code,
      item.sac_code,
      item.gst_rate,
      item.default_gross_price,
      item.unit,
      item.item_type,
      item.category,
      item.sub_category || '',
      item.notes || '',
      item.hsn_pending_verification ? 1 : 0,
      item.ca_verify_note || ''
    );
    seededCount++;
  }

  return { seededCount, existingCount, totalPreset: UNIFIED_CATALOGUE_SEED.length };
}

/**
 * Bulk re-categorize master catalogue items for FUTURE entries only.
 * Records every SAC/category/GST change in `sac_rate_history` without touching historical `sales` or `sale_items`.
 */
function bulkRecategorizeCatalogue(db, rawDb, tenantId, userId, payload = {}) {
  ensureCatalogueSchema(rawDb);
  const itemIds = Array.isArray(payload.item_ids)
    ? payload.item_ids.map(id => parseInt(id, 10)).filter(n => Number.isFinite(n) && n > 0)
    : [];
  const fromSac = payload.from_sac_code ? String(payload.from_sac_code).trim() : '';

  let targets = [];
  if (itemIds.length > 0) {
    const ph = itemIds.map(() => '?').join(',');
    targets = db.prepare(`SELECT * FROM services WHERE id IN (${ph})`).all(...itemIds);
  } else if (fromSac) {
    targets = db.prepare('SELECT * FROM services WHERE sac_code = ? OR hsn_sac_code = ?').all(fromSac, fromSac);
  }

  if (targets.length === 0) {
    const err = new Error('No matching catalogue items selected for bulk re-categorization.');
    err.statusCode = 400;
    throw err;
  }

  const toSac = payload.to_sac_code !== undefined ? String(payload.to_sac_code).trim() : null;
  const newCategory = payload.new_category !== undefined ? String(payload.new_category).trim() : null;
  const newSubCategory = payload.new_sub_category !== undefined ? String(payload.new_sub_category).trim() : null;
  const newGstRate = (payload.new_gst_rate !== undefined && payload.new_gst_rate !== null && payload.new_gst_rate !== '' && Number.isFinite(Number(payload.new_gst_rate)))
    ? Number(payload.new_gst_rate)
    : null;
  const clearPendingHsn = payload.clear_pending_hsn === true || payload.clear_pending_hsn === 1;
  const reason = String(payload.reason || 'Bulk master re-categorization (future entries only)').trim();

  if (!toSac && !newCategory && !newSubCategory && newGstRate === null && !clearPendingHsn) {
    const err = new Error('Specify at least one field to update (to_sac_code, new_category, new_sub_category, new_gst_rate, or clear_pending_hsn).');
    err.statusCode = 400;
    throw err;
  }

  const updStmt = db.prepare(`
    UPDATE services
    SET sac_code = ?,
        hsn_sac_code = ?,
        gst_rate = ?,
        category = ?,
        sub_category = ?,
        hsn_pending_verification = ?
    WHERE id = ?
  `);

  const histStmt = rawDb.prepare(`
    INSERT INTO sac_rate_history (
      tenant_id, service_id, item_name, old_sac_code, new_sac_code,
      old_gst_rate, new_gst_rate, old_category, new_category, reason, changed_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  rawDb.exec('BEGIN IMMEDIATE');
  try {
    for (const item of targets) {
      const nextSac = (toSac && toSac.length > 0) ? toSac : (item.hsn_sac_code || item.sac_code);
      const nextRate = newGstRate !== null ? newGstRate : item.gst_rate;
      const nextCat = (newCategory && newCategory.length > 0) ? newCategory : item.category;
      const nextSub = (newSubCategory !== null) ? newSubCategory : (item.sub_category || '');
      const nextPending = (clearPendingHsn || (toSac && toSac.toUpperCase() !== 'PENDING'))
        ? 0
        : (item.hsn_pending_verification ? 1 : 0);

      updStmt.run(nextSac, nextSac, nextRate, nextCat, nextSub, nextPending, item.id);
      histStmt.run(
        tenantId,
        item.id,
        item.name,
        item.sac_code || '',
        nextSac,
        item.gst_rate,
        nextRate,
        item.category || '',
        nextCat,
        reason,
        userId || null
      );
    }
    rawDb.exec('COMMIT');
  } catch (txErr) {
    try { rawDb.exec('ROLLBACK'); } catch (_) {}
    throw txErr;
  }

  return { updatedCount: targets.length, itemIds: targets.map(t => t.id) };
}

module.exports = {
  ensureCatalogueSchema,
  UNIFIED_CATALOGUE_SEED,
  seedUnifiedCataloguePreset,
  bulkRecategorizeCatalogue
};
