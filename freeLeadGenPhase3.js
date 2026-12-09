// freeLeadGenPhase3.js - English Enquiry UI Pack, Renewal Lead Recycling & Daily Follow-up Digest

const { classifyLeadOffering, validateAndNormalizeIndianPhone } = require('./northeastGeo');

const MULTILINGUAL_ENQUIRY_LABELS = {
  en: {
    langName: 'English',
    formTitle: 'Request Free Quote / Service Assistance',
    nameLabel: 'Your Full Name *',
    phoneLabel: '10-Digit Mobile / WhatsApp *',
    stateLabel: 'State *',
    districtLabel: 'District / City *',
    serviceLabel: 'Service or Product Interested *',
    deliveryLabel: 'Preferred Delivery Mode',
    submitBtn: 'Submit Free Enquiry',
    waDirect: 'Chat Directly on WhatsApp Business App',
    consentText: 'I explicitly opt in to receive occasional service/offer updates via WhatsApp (optional; unchecked = reply for this enquiry only).'
  }
};

/**
 * Recycle expiring/overdue statutory renewals into warm CRM leads without duplicating active leads
 * or auto-opting customers into marketing.
 */
function recycleExpiringRenewalsToLeads(db, options = {}) {
  const windowDays = Math.max(1, Math.min(365, parseInt(options.windowDays, 10) || 30));
  const today = options.today || new Date().toISOString().slice(0, 10);
  const cutoffDate = new Date(new Date(today).getTime() + windowDays * 86400000).toISOString().slice(0, 10);

  const candidates = db.prepare(`
    SELECT * FROM crm_renewals
    WHERE status != 'Renewed'
      AND expiry_date <= ?
    ORDER BY expiry_date ASC
  `).all(cutoffDate);

  const createdLeadIds = [];
  const skipped = [];

  for (const r of candidates) {
    // Check if already recycled for this renewal ID and still open
    const existingByRenewal = db.prepare(`
      SELECT id, status FROM crm_leads
      WHERE source_renewal_id = ? AND status NOT IN ('Won', 'Converted', 'Lost')
      LIMIT 1
    `).get(r.id);

    if (existingByRenewal) {
      skipped.push({ renewalId: r.id, reason: 'Active lead already linked to renewal', leadId: existingByRenewal.id });
      continue;
    }

    const phoneCheck = validateAndNormalizeIndianPhone(r.customer_phone || '');
    const cleanPhone = phoneCheck.normalized || (r.customer_phone || '').replace(/\D/g, '');
    const tenDigit = phoneCheck.tenDigit || cleanPhone.slice(-10);

    // Check customer opt-out / explicit marketing consent
    const cust = tenDigit.length === 10
      ? db.prepare("SELECT id, state, consent_opt_in, marketing_consent FROM customers WHERE name = ? OR phone LIKE ? OR whatsapp_number LIKE ? LIMIT 1")
        .get(r.customer_name, `%${tenDigit}%`, `%${tenDigit}%`)
      : db.prepare('SELECT id, state, consent_opt_in, marketing_consent FROM customers WHERE name = ? LIMIT 1').get(r.customer_name);

    const isOptedOut = cust && cust.consent_opt_in === 0 ? 1 : 0;
    const explicitMarketingConsent = (cust && cust.consent_opt_in === 1 && cust.marketing_consent === 1) ? 1 : 0;
    const state = cust?.state || 'General';

    const expMs = new Date(r.expiry_date).getTime();
    const todayMs = new Date(today).getTime();
    const diffDays = Math.ceil((expMs - todayMs) / 86400000);
    const isUrgent = diffDays <= 7;
    const tempCat = isUrgent ? 'Hot' : 'Warm';
    const score = isUrgent ? 85 : 60;
    const priority = isUrgent ? 'High' : 'Medium';

    const classified = classifyLeadOffering(db, r.service_name || 'Renewal Service', 'service', '', 'online');
    const noteText = `Auto-recycled from Renewal #${r.id} (Expires ${r.expiry_date}, ${diffDays < 0 ? Math.abs(diffDays) + 'd overdue' : diffDays + 'd left'}).`;

    const ins = db.prepare(`
      INSERT INTO crm_leads (
        customer_name, phone, whatsapp_number, location, state, district,
        service_interested, item_type, category, delivery_type,
        source, assigned_to, status, priority, expected_value, notes,
        lead_score, lead_score_category, urgency, campaign_name,
        consent_status, marketing_consent, opt_out, consent_source,
        next_follow_up_date, source_renewal_id
      ) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, 'Referral', ?, 'Follow-up required', ?, ?, ?, ?, ?, ?, 'NE_RENEWAL_CYCLE', ?, ?, ?, ?, ?, ?)
    `).run(
      r.customer_name,
      cleanPhone || r.customer_phone || '',
      cleanPhone || r.customer_phone || '',
      state,
      state,
      r.service_name || 'Statutory Renewal',
      classified.item_type,
      classified.category,
      classified.delivery_type,
      r.assigned_to || 'Renewal Desk',
      priority,
      parseFloat(r.fee) || 500.0,
      noteText,
      score,
      tempCat,
      isUrgent ? 'Urgent' : 'Normal',
      explicitMarketingConsent,
      explicitMarketingConsent,
      isOptedOut,
      explicitMarketingConsent ? 'Existing Customer Consent' : 'None',
      today,
      r.id
    );

    const newLeadId = ins.lastInsertRowid;
    db.prepare(`
      INSERT INTO crm_follow_ups (
        lead_id, customer_name, customer_phone, service_interested,
        follow_up_date, follow_up_time, title, notes, priority, status, assigned_to, contact_method, outcome
      ) VALUES (?, ?, ?, ?, ?, '10:00', ?, ?, ?, 'Pending', ?, 'Phone Call', 'Pending')
    `).run(
      newLeadId,
      r.customer_name,
      cleanPhone || r.customer_phone || '',
      r.service_name || 'Renewal',
      today,
      `Renewal Due (${r.expiry_date}) - ${r.service_name}`,
      noteText,
      priority,
      r.assigned_to || 'Renewal Desk'
    );

    createdLeadIds.push(newLeadId);
  }

  return {
    windowDays,
    scannedCount: candidates.length,
    createdCount: createdLeadIds.length,
    createdLeadIds,
    skippedCount: skipped.length,
    skipped
  };
}

/**
 * Compute Daily Follow-up Digest & Lead Aging Alerts
 */
function computeDailyFollowupDigest(db, todayStr = null) {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const plus30 = new Date(new Date(today).getTime() + 30 * 86400000).toISOString().slice(0, 10);

  const overdueFollowups = db.prepare(`
    SELECT id, lead_id, customer_name, customer_phone, service_interested, follow_up_date, assigned_to, priority
    FROM crm_follow_ups
    WHERE follow_up_date < ? AND status = 'Pending'
    ORDER BY follow_up_date ASC
    LIMIT 25
  `).all(today);

  const dueTodayFollowups = db.prepare(`
    SELECT id, lead_id, customer_name, customer_phone, service_interested, follow_up_date, assigned_to, priority
    FROM crm_follow_ups
    WHERE follow_up_date = ? AND status = 'Pending'
    ORDER BY id DESC
    LIMIT 25
  `).all(today);

  const agingHotLeads = db.prepare(`
    SELECT id, customer_name, phone, state, district, service_interested, status, lead_score, expected_value, updated_at
    FROM crm_leads
    WHERE lead_score_category = 'Hot'
      AND status IN ('New', 'New Lead', 'Contacted')
      AND datetime(updated_at) <= datetime('now', '-48 hours')
    ORDER BY expected_value DESC, id ASC
    LIMIT 20
  `).all();

  const expiringRenewals = db.prepare(`
    SELECT id, customer_name, customer_phone, service_name, expiry_date, fee, status
    FROM crm_renewals
    WHERE status != 'Renewed' AND expiry_date <= ?
    ORDER BY expiry_date ASC
    LIMIT 20
  `).all(plus30);

  const pendingQuotations = db.prepare(`
    SELECT id, quote_no, customer_name, customer_phone, total_amount, status, valid_until
    FROM crm_quotations
    WHERE status IN ('Draft', 'Sent', 'Accepted')
    ORDER BY id DESC
    LIMIT 20
  `).all();

  return {
    date: today,
    counts: {
      overdue_followups: overdueFollowups.length,
      due_today_followups: dueTodayFollowups.length,
      aging_hot_leads: agingHotLeads.length,
      expiring_renewals_30d: expiringRenewals.length,
      pending_quotations: pendingQuotations.length
    },
    overdue_followups: overdueFollowups,
    due_today_followups: dueTodayFollowups,
    aging_hot_leads: agingHotLeads,
    expiring_renewals_30d: expiringRenewals,
    pending_quotations: pendingQuotations
  };
}

module.exports = {
  MULTILINGUAL_ENQUIRY_LABELS,
  recycleExpiringRenewalsToLeads,
  computeDailyFollowupDigest
};
