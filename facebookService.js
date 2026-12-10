// facebookService.js - Official Meta Facebook Lead Ads, Webhook & Campaign Analytics Engine
const crypto = require('node:crypto');
const { logAudit } = require('./auth');
const { normalizePhone, sendCloudMessage } = require('./whatsappCloud');
const { getMasterKey, decryptCredential, verifyMetaSignature } = require('./cryptoUtils');

const DEFAULT_API_VERSION = 'v22.0';
const GRAPH_API_BASE = 'https://graph.facebook.com';

/**
 * Get configured Meta Graph API Version (defaults to v22.0)
 */
function getGraphApiVersion(db) {
  try {
    const s = db.prepare('SELECT fb_graph_api_version FROM settings WHERE id = 1').get();
    return (s?.fb_graph_api_version || DEFAULT_API_VERSION).trim();
  } catch (_) {
    return DEFAULT_API_VERSION;
  }
}

/**
 * Get configured Meta Marketing API Version (defaults to v22.0)
 * Separately configurable from Graph API version to support different deprecation timelines
 */
function getMarketingApiVersion(db) {
  try {
    const s = db.prepare('SELECT fb_marketing_api_version FROM settings WHERE id = 1').get();
    return (s?.fb_marketing_api_version || DEFAULT_API_VERSION).trim();
  } catch (_) {
    return DEFAULT_API_VERSION;
  }
}

/**
 * Build a full URL for Meta Graph API calls
 */
function getGraphApiUrl(db, endpoint) {
  const version = getGraphApiVersion(db);
  const clean = endpoint.startsWith('/') ? endpoint.slice(1) : endpoint;
  return `${GRAPH_API_BASE}/${version}/${clean}`;
}

/**
 * Build a full URL for Meta Marketing API calls
 */
function getMarketingApiUrl(db, endpoint) {
  const version = getMarketingApiVersion(db);
  const clean = endpoint.startsWith('/') ? endpoint.slice(1) : endpoint;
  return `${GRAPH_API_BASE}/${version}/${clean}`;
}

/**
 * Verify Meta Webhook Subscription (GET /api/facebook/webhook)
 */
function verifyMetaWebhook(queryParams, db) {
  const getParam = (key) => (typeof queryParams?.get === 'function' ? queryParams.get(key) : (queryParams ? queryParams[key] : ''));
  const mode = getParam('hub.mode');
  const token = getParam('hub.verify_token');
  const challenge = getParam('hub.challenge');

  const settings = db.prepare('SELECT fb_verify_token FROM settings WHERE id = 1').get();
  const configuredToken = String(settings?.fb_verify_token || '').trim();

  if (mode === 'subscribe' && configuredToken && token === configuredToken) {
    // Record verification success in production audit table
    try {
      db.prepare(`
        UPDATE production_audit_checks
        SET status = 'Tested and verified', detail = 'Meta Webhook GET verification handshake verified successfully', last_checked_at = CURRENT_TIMESTAMP
        WHERE check_key = 'facebook_webhook'
      `).run();
    } catch (_) {}
    return { verified: true, challenge };
  }
  return { verified: false };
}

/**
 * Verify Webhook Signature (x-hub-signature-256)
 */
function verifyWebhookSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret || !signatureHeader) return false; // Strictly fail-closed when secret or header missing
  return verifyMetaSignature(rawBody, signatureHeader, appSecret).valid;
}

/**
 * Validate campaign daily budget allocation
 * Total active campaigns budget must not exceed approved budget (cap ₹200/day max)
 */
function validateCampaignBudget(db, newBudget, campaignId = null, newStatus = null) {
  const settings = db.prepare('SELECT max_daily_budget, approved_daily_budget, budget_admin_approved FROM settings WHERE id = 1').get();
  const maxCap = Number(settings?.max_daily_budget || 200.0);
  const approvedBudget = Number(settings?.approved_daily_budget || 100.0);
  const adminApproved = Number(settings?.budget_admin_approved ?? 1);

  const budgetNum = Number(newBudget);
  if (isNaN(budgetNum) || budgetNum < 0) {
    throw new Error('Daily budget must be a positive number');
  }

  // Current active sum excluding this campaign
  const row = db.prepare(`
    SELECT COALESCE(SUM(daily_budget), 0) as activeTotal
    FROM facebook_campaigns
    WHERE status = 'ACTIVE' AND id != ?
  `).get(campaignId || 0);

  const currentCamp = campaignId ? db.prepare('SELECT status FROM facebook_campaigns WHERE id = ?').get(campaignId) : null;
  const willBeActive = newStatus === 'ACTIVE' || (!newStatus && currentCamp?.status === 'ACTIVE');
  const projectedTotal = row.activeTotal + (willBeActive ? budgetNum : 0);

  if (projectedTotal > maxCap) {
    throw new Error(`Total active daily budget (₹${projectedTotal.toFixed(2)}) exceeds maximum approved ceiling of ₹${maxCap.toFixed(2)}/day across all campaigns.`);
  }

  if (projectedTotal > approvedBudget && !adminApproved) {
    throw new Error(`Total active daily budget (₹${projectedTotal.toFixed(2)}) exceeds approved daily budget of ₹${approvedBudget.toFixed(2)}/day. Administrator approval is required before budget increase.`);
  }

  return {
    valid: true,
    projectedTotal,
    approvedBudget,
    maxCap
  };
}

/**
 * Test Live Facebook Graph API Connection
 */
async function testFacebookApiConnection(db) {
  const masterKey = getMasterKey(db);
  const settings = db.prepare('SELECT fb_page_access_token, fb_app_id, fb_app_secret FROM settings WHERE id = 1').get();

  let token = settings?.fb_page_access_token || '';
  if (token.startsWith('enc::')) {
    token = decryptCredential(token, masterKey);
  }

  if (!token || token.trim() === '' || token.includes('your_') || token === 'placeholder') {
    db.prepare(`
      UPDATE production_audit_checks
      SET status = 'Awaiting credentials', detail = 'Meta Page Access Token not configured in Settings', last_checked_at = CURRENT_TIMESTAMP
      WHERE check_key = 'facebook_api'
    `).run();
    return {
      success: false,
      status: 'Awaiting credentials',
      message: 'Meta Page Access Token is not configured. Please enter your Meta System User Access Token in Settings.'
    };
  }

  const graphVersion = getGraphApiVersion(db);

  try {
    const url = getGraphApiUrl(db, `me?fields=id,name&access_token=${encodeURIComponent(token)}`);
    const res = await fetch(url, {
      signal: AbortSignal.timeout(6000)
    });
    const data = await res.json();
    if (res.ok && data.id) {
      db.prepare(`
        UPDATE production_audit_checks
        SET status = 'Tested and verified', detail = ?, last_checked_at = CURRENT_TIMESTAMP
        WHERE check_key = 'facebook_api'
      `).run(`Connected to Meta Page: ${data.name} (ID: ${data.id}) via Graph API ${graphVersion}`);
      return {
        success: true,
        status: 'Tested and verified',
        version: graphVersion,
        pageId: data.id,
        pageName: data.name,
        message: `Successfully connected to Meta Graph API (${graphVersion}) for page: ${data.name} (ID: ${data.id})`
      };
    } else {
      const errMsg = data.error?.message || 'Meta API returned error';
      db.prepare(`
        UPDATE production_audit_checks
        SET status = 'Failed', detail = ?, last_checked_at = CURRENT_TIMESTAMP
        WHERE check_key = 'facebook_api'
      `).run(`Graph API ${graphVersion} error: ${errMsg}`);
      return {
        success: false,
        status: 'Failed',
        version: graphVersion,
        message: `Meta API connection failed (${graphVersion}): ${errMsg}`
      };
    }
  } catch (err) {
    db.prepare(`
      UPDATE production_audit_checks
      SET status = 'Failed', detail = ?, last_checked_at = CURRENT_TIMESTAMP
      WHERE check_key = 'facebook_api'
    `).run(`Graph API ${graphVersion} network error: ${err.message}`);
    return {
      success: false,
      status: 'Failed',
      version: graphVersion,
      message: `Meta API connection network error (${graphVersion}): ${err.message}`
    };
  }
}

/**
 * Test Live Facebook Marketing API Connection (Separately versioned from Graph API)
 */
async function testMarketingApiConnection(db) {
  const masterKey = getMasterKey(db);
  const settings = db.prepare('SELECT fb_page_access_token, fb_ad_account_id, fb_marketing_api_version FROM settings WHERE id = 1').get();

  let token = settings?.fb_page_access_token || '';
  if (token.startsWith('enc::')) {
    token = decryptCredential(token, masterKey);
  }
  const adAccountId = (settings?.fb_ad_account_id || '').trim();
  const mktVersion = getMarketingApiVersion(db);

  if (!token || token.trim() === '' || token.includes('your_') || token === 'placeholder') {
    return {
      success: false,
      status: 'Awaiting credentials',
      version: mktVersion,
      message: `Meta Marketing API (${mktVersion}) requires Page or System User Access Token in Settings.`
    };
  }

  try {
    const endpoint = adAccountId
      ? `${adAccountId.startsWith('act_') ? adAccountId : 'act_' + adAccountId}?fields=id,name,account_status,currency,spend_cap,amount_spent`
      : 'me/adaccounts?fields=id,name,account_status,currency';

    const url = getMarketingApiUrl(db, `${endpoint}&access_token=${encodeURIComponent(token)}`);
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    const data = await res.json();

    if (res.ok) {
      return {
        success: true,
        status: 'Tested and verified',
        version: mktVersion,
        data,
        message: `Successfully connected to Meta Marketing API (${mktVersion}).`
      };
    } else {
      const errMsg = data.error?.message || 'Marketing API returned error';
      return {
        success: false,
        status: 'Failed',
        version: mktVersion,
        error: errMsg,
        message: `Marketing API call failed (${mktVersion}): ${errMsg}`
      };
    }
  } catch (err) {
    return {
      success: false,
      status: 'Failed',
      version: mktVersion,
      error: err.message,
      message: `Marketing API network error (${mktVersion}): ${err.message}`
    };
  }
}

/**
 * Check Real-World Meta Ad Spend vs Internal Budget Caps
 */
function getBudgetSafeguardSummary(db) {
  const settings = db.prepare('SELECT max_daily_budget, approved_daily_budget, budget_admin_approved, fb_ad_account_id FROM settings WHERE id = 1').get();
  const activeCamps = db.prepare("SELECT id, name, daily_budget, status, recommended_test FROM facebook_campaigns WHERE status = 'ACTIVE'").all();
  const pausedCamps = db.prepare("SELECT id, name, daily_budget, status FROM facebook_campaigns WHERE status = 'PAUSED'").all();

  const activeDailyTotal = activeCamps.reduce((sum, c) => sum + Number(c.daily_budget || 0), 0);
  const maxCap = Number(settings?.max_daily_budget || 200.0);
  const approvedBudget = Number(settings?.approved_daily_budget || 100.0);
  const adminApproved = Number(settings?.budget_admin_approved ?? 1);

  return {
    internalActiveTotal: activeDailyTotal,
    approvedDailyBudget: approvedBudget,
    maximumAllowedCap: maxCap,
    adminApproved: !!adminApproved,
    activeCampaignsCount: activeCamps.length,
    pausedCampaignsCount: pausedCamps.length,
    activeCampaigns: activeCamps,
    adAccountId: settings?.fb_ad_account_id || '',
    billingProtectionNotice: 'IMPORTANT: Internal software budget limits govern local campaign activation. To guarantee Meta cannot bill your credit card beyond ₹200/day, you MUST configure an "Account Spending Limit" in Meta Ads Manager (Billing & Payments -> Payment Methods).'
  };
}

/**
 * Calculate Lead Score based on service, intent, urgency & complete details
 */
function calculateLeadScore(lead) {
  let score = 25; // Base score for any inbound lead

  // Completeness check
  if (lead.phone && lead.phone.length >= 10) score += 15;
  if (lead.customer_name && lead.customer_name.length > 2 && lead.customer_name !== 'Walk in Customer') score += 10;
  if (lead.email && lead.email.includes('@')) score += 10;
  if (lead.state && lead.state.trim().length > 0) score += 10;

  // High commercial intent services
  const highIntentServices = ['PAN', 'DSC', 'Passport', 'ITR', 'GST', 'Trade License', 'Loan', 'Insurance'];
  if (highIntentServices.some(s => (lead.service_interested || '').toLowerCase().includes(s.toLowerCase()))) {
    score += 20;
  }

  // Urgency
  if (lead.urgency === 'Urgent') score += 15;
  else if (lead.urgency === 'Normal') score += 5;

  score = Math.min(score, 100);

  let category = 'Cold';
  if (score >= 70) category = 'Hot';
  else if (score >= 40) category = 'Warm';

  return { score, category };
}

/**
 * Process Facebook Lead Ad Submission Event
 */
async function processLeadAdEvent(leadData, db, rawPayload = null) {
  const masterKey = getMasterKey(db);
  const settings = db.prepare('SELECT fb_page_access_token, fb_app_secret, auto_sync_enabled FROM settings WHERE id = 1').get();
  let token = settings?.fb_page_access_token;
  if (token && token.startsWith('enc::')) {
    token = decryptCredential(token, masterKey);
  }

  let customerName = leadData.customer_name || leadData.full_name || '';
  let phone = leadData.phone || leadData.phone_number || '';
  let email = leadData.email || '';
  let state = leadData.state || 'Assam';
  let district = leadData.district || leadData.city || '';
  let serviceInterested = leadData.service_interested || leadData.service || 'Government & Documentation';
  let preferredLanguage = leadData.preferred_language || 'en';
  let campaignName = leadData.campaign_name || leadData.ad_name || 'Facebook Instant Form';
  let campaignId = leadData.campaign_id || '';
  let adId = leadData.ad_id || '';
  let formId = leadData.form_id || '';
  let leadgenId = leadData.leadgen_id || leadData.id || `FB_${Date.now()}`;
  let notes = leadData.notes || 'Captured via Facebook Lead Ads';

  // Webhook Deduplication Protection
  const dedupKey = `FB_LEAD_${leadgenId}`;
  const existingEvent = db.prepare('SELECT id FROM webhook_dedup_events WHERE event_id = ?').get(dedupKey);
  if (existingEvent) {
    return {
      success: true,
      duplicate: true,
      message: `Lead event ${leadgenId} has already been processed and deduplicated`,
      leadgenId
    };
  }

  // If leadgen_id exists and Page Access Token is configured, fetch live field data from Meta Graph API
  if (leadData.leadgen_id && token && !token.includes('placeholder')) {
    try {
      const url = getGraphApiUrl(db, `${leadData.leadgen_id}?access_token=${token}`);
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const metaLead = await res.json();
        if (metaLead.field_data && Array.isArray(metaLead.field_data)) {
          metaLead.field_data.forEach(f => {
            const val = Array.isArray(f.values) ? f.values[0] : f.values;
            const nameLower = (f.name || '').toLowerCase();
            if (nameLower.includes('name')) customerName = val;
            else if (nameLower.includes('phone')) phone = val;
            else if (nameLower.includes('email')) email = val;
            else if (nameLower.includes('state')) state = val;
            else if (nameLower.includes('city') || nameLower.includes('district')) district = val;
            else if (nameLower.includes('service')) serviceInterested = val;
            else if (nameLower.includes('lang')) preferredLanguage = val;
          });
        }
      }
    } catch (err) {
      console.error('[FB_GRAPH_API] Error fetching lead field data:', err.message);
    }
  }

  // Normalize phone
  const cleanPhone = normalizePhone(phone);
  const tenDigit = cleanPhone.slice(-10);

  if (!customerName) customerName = 'Facebook Lead';
  if (!cleanPhone) {
    return { success: false, error: 'Lead phone number is required' };
  }

  // Record dedup key
  try {
    db.prepare('INSERT OR IGNORE INTO webhook_dedup_events (event_id, source) VALUES (?, ?)').run(dedupKey, 'facebook_lead');
  } catch (_) {}

  // Duplicate Check in CRM
  const existingLead = db.prepare(`
    SELECT id, customer_name, status, phone, lead_score
    FROM crm_leads
    WHERE phone = ? OR phone = ? OR phone = ?
    ORDER BY id DESC LIMIT 1
  `).get(phone, cleanPhone, tenDigit);

  let finalLeadId;
  let isDuplicate = 0;

  const { score, category } = calculateLeadScore({
    customer_name: customerName,
    phone: cleanPhone,
    email,
    state,
    service_interested: serviceInterested,
    urgency: 'Normal'
  });

  if (existingLead) {
    isDuplicate = 1;
    finalLeadId = existingLead.id;

    // Log repeat inquiry as interaction
    db.prepare(`
      INSERT INTO crm_lead_interactions (lead_id, interaction_type, notes, staff_name)
      VALUES (?, 'Facebook Lead', ?, 'Meta Webhook')
    `).run(existingLead.id, `Repeat inquiry via Facebook Lead Ad for service: "${serviceInterested}" (Campaign: ${campaignName}). Updated location: ${district}, ${state}.`);

    // Bump score for repeat interest
    const newScore = Math.min(100, (existingLead.lead_score || 20) + 15);
    const newCategory = newScore >= 70 ? 'Hot' : (newScore >= 40 ? 'Warm' : 'Cold');

    db.prepare(`
      UPDATE crm_leads
      SET lead_score = ?, lead_score_category = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(newScore, newCategory, existingLead.id);

  } else {
    // Insert new lead
    const insertStmt = db.prepare(`
      INSERT INTO crm_leads (
        customer_name, phone, email, location, service_interested, source,
        assigned_to, status, priority, expected_value, notes,
        state, district, preferred_language, lead_score, lead_score_category,
        campaign_id, campaign_name, ad_id, ad_name, form_id, fb_leadgen_id,
        is_duplicate, consent_status, urgency
      )
      VALUES (?, ?, ?, ?, ?, 'Facebook', 'Digital Marketing Team', 'New Lead', ?, 500.0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 'Normal')
    `);

    const result = insertStmt.run(
      customerName, cleanPhone, email, `${district ? district + ', ' : ''}${state}`,
      serviceInterested,
      category === 'Hot' ? 'High' : (category === 'Warm' ? 'Medium' : 'Low'),
      notes, state, district, preferredLanguage, score, category,
      campaignId, campaignName, adId, leadData.ad_name || '', formId, leadgenId
    );

    finalLeadId = result.lastInsertRowid;

    // Record initial assignment history
    db.prepare(`
      INSERT INTO crm_lead_assignments (lead_id, assigned_by, assigned_to, notes)
      VALUES (?, 'System (Auto-Assign)', 'Digital Marketing Team', ?)
    `).run(finalLeadId, `Auto-assigned from Facebook Lead Ad: ${campaignName}`);

    // Schedule initial follow-up reminder
    const today = new Date().toISOString().slice(0, 10);
    db.prepare(`
      INSERT INTO crm_follow_ups (
        lead_id, customer_name, customer_phone, service_interested,
        follow_up_date, follow_up_time, title, notes, priority, status, assigned_to
      ) VALUES (?, ?, ?, ?, ?, '11:00', ?, ?, ?, 'Pending', 'Digital Marketing Team')
    `).run(
      finalLeadId, customerName, cleanPhone, serviceInterested,
      today, `Facebook Lead Follow-up - ${serviceInterested}`,
      `Follow up with lead from Facebook form: ${campaignName}`,
      category === 'Hot' ? 'High' : 'Normal'
    );

    // Also register or update customer record with marketing consent
    db.prepare(`
      INSERT INTO customers (name, phone, email, address, location, segment, consent_opt_in, consent_date)
      VALUES (?, ?, ?, ?, ?, 'Portal Client', 1, CURRENT_TIMESTAMP)
      ON CONFLICT(name) DO UPDATE SET
        phone = CASE WHEN customers.phone = '' THEN excluded.phone ELSE customers.phone END,
        email = CASE WHEN customers.email = '' THEN excluded.email ELSE customers.email END,
        location = excluded.location,
        consent_opt_in = 1,
        consent_date = CURRENT_TIMESTAMP
    `).run(customerName, cleanPhone, email, `${district ? district + ', ' : ''}${state}`, state);

    // Log explicit consent entry
    try {
      db.prepare(`
        INSERT INTO customer_consent_logs (phone, action, channel, reason)
        VALUES (?, 'PROMOTIONAL_OPT_IN', 'facebook_lead_form', ?)
      `).run(cleanPhone, `Opt-in consent submitted via Facebook Lead Instant Form (${campaignName})`);
    } catch (_) {}

    // Log interaction
    db.prepare(`
      INSERT INTO crm_lead_interactions (lead_id, interaction_type, notes, staff_name)
      VALUES (?, 'Facebook Lead', ?, 'Meta Webhook')
    `).run(finalLeadId, `Inbound lead captured from Facebook Instant Form for service: "${serviceInterested}" (Campaign: ${campaignName}).`);
  }

  // Update Facebook campaign statistics
  db.prepare(`
    UPDATE facebook_campaigns
    SET leads_count = leads_count + 1,
        qualified_leads_count = qualified_leads_count + (CASE WHEN ? >= 60 THEN 1 ELSE 0 END)
    WHERE service_category = ? OR name = ? OR meta_campaign_id = ?
  `).run(score, serviceInterested, campaignName, campaignId);

  // Send approved WhatsApp welcome greeting if enabled
  const sett = db.prepare('SELECT wa_auto_greeting FROM settings WHERE id = 1').get();
  if (sett?.wa_auto_greeting !== 0) {
    let welcomeMsg = `Hello ${customerName}! 👋 Thank you for connecting with *NITI ENTITY* on Facebook regarding *${serviceInterested}*.\n\nOur team in Assam has received your inquiry. We provide fast, transparent assistance across India. How can we help you proceed today?`;
    if (preferredLanguage === 'hi') {
      welcomeMsg = `नमस्ते ${customerName}! 👋 *NITI ENTITY* से फेसबुक पर *${serviceInterested}* के लिए संपर्क करने हेतु धन्यवाद। हमारी टीम को आपका विवरण मिल गया है। हम किस प्रकार आपकी सहायता कर सकते हैं?`;
    } else if (preferredLanguage === 'as') {
      welcomeMsg = `নমস্কাৰ ${customerName}! 👋 *NITI ENTITY*ৰ সৈতে ফেচবুকত *${serviceInterested}*ৰ বিষয়ে যোগাযোগ কৰাৰ বাবে ধন্যবাদ। আমাৰ দলে আপোনাৰ অনুৰোধ লাভ কৰিছে। আমি আপোনাক কেনেদৰে সহায় কৰিব পাৰোঁ?`;
    }

    try {
      await sendCloudMessage(db, cleanPhone, welcomeMsg);
    } catch (e) {
      console.warn('[WA_AUTO_GREETING_ERROR]', e.message);
    }
  }

  logAudit(db, null, 'FACEBOOK_LEAD_INGEST', 'crm_leads', finalLeadId, {
    customerName,
    phone: cleanPhone,
    service: serviceInterested,
    score,
    category,
    isDuplicate
  });

  return {
    success: true,
    leadId: finalLeadId,
    customerName,
    isDuplicate,
    score,
    category,
    serviceInterested
  };
}

module.exports = {
  getGraphApiVersion,
  getMarketingApiVersion,
  getGraphApiUrl,
  getMarketingApiUrl,
  verifyMetaWebhook,
  verifyWebhookSignature,
  validateCampaignBudget,
  testFacebookApiConnection,
  testMarketingApiConnection,
  getBudgetSafeguardSummary,
  calculateLeadScore,
  processLeadAdEvent
};
