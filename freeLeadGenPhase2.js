// freeLeadGenPhase2.js - Phase 2 Free Lead-Generation Growth Engine (Northeast India)
// Zero paid subscriptions, zero unsolicited messages, strict consent & local-only isolation.

const { NORTHEAST_STATES, NORTHEAST_DISTRICTS } = require('./northeastGeo');
const { MULTILINGUAL_ENQUIRY_LABELS } = require('./freeLeadGenPhase3');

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
 * Render public-safe Enquiry Form + Services & Physical Goods Showcase Page (/enquiry)
 * Never exposes internal costs (purchase_price), customer PII, database details, or Tally endpoints.
 */
function renderPublicEnquiryPageHtml(settings = {}, catalogItems = [], queryParams = {}) {
  const shopName = settings.shop_name || 'Our Business';
  const tradeName = settings.trade_name || shopName || 'Business Enquiry Portal';
  const shopPhone = (settings.phone || '').replace(/\D/g, '').slice(-10);
  const shopAddress = settings.address || 'India';

  const services = catalogItems.filter(i => i.item_type !== 'good');
  const goods = catalogItems.filter(i => i.item_type === 'good');

  const prefillRef = escapeHtml(queryParams.ref || '');
  const prefillCampaign = escapeHtml(queryParams.utm_campaign || queryParams.campaign || 'NE_FREE_WEB_PORTAL');
  const prefillSource = escapeHtml(queryParams.utm_source || 'website');
  const prefillMedium = escapeHtml(queryParams.utm_medium || 'enquiry_page');
  const prefillService = escapeHtml(queryParams.service || '');

  const catalogCards = (list, badgeLabel, badgeBg) => list.slice(0, 24).map(item => `
    <div class="card-item" onclick="selectCatalogItem('${escapeHtml(item.name)}', '${escapeHtml(item.item_type || 'service')}', '${escapeHtml(item.category || 'General')}')">
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
        <div style="font-weight:700; color:#0f172a; font-size:13px;">${escapeHtml(item.name)}</div>
        <span style="font-size:10px; font-weight:700; padding:2px 7px; border-radius:99px; ${badgeBg}; white-space:nowrap;">${badgeLabel}</span>
      </div>
      <div style="font-size:11px; color:#64748b; margin-top:4px;">${escapeHtml(item.category || 'General')} &bull; ₹${Number(item.default_gross_price || 0).toFixed(0)}/${escapeHtml(item.unit || 'Svc')}</div>
      <div style="font-size:11px; color:#4f46e5; font-weight:700; margin-top:6px;">Tap to Enquire &rarr;</div>
    </div>
  `).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(shopName)} - Online Services &amp; Goods Enquiry</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #f1f5f9; color: #0f172a; line-height: 1.5; }
    .hero { background: linear-gradient(135deg, #1e1b4b 0%, #312e81 55%, #0f172a 100%); color: #fff; padding: 28px 18px; text-align: center; }
    .hero h1 { font-size: 24px; font-weight: 800; letter-spacing: -0.3px; }
    .hero p { font-size: 13px; color: #cbd5e1; margin-top: 6px; max-width: 680px; margin-left: auto; margin-right: auto; }
    .ne-pills { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 12px; }
    .ne-pill { background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.2); padding: 3px 10px; border-radius: 99px; font-size: 11px; font-weight: 600; color: #e2e8f0; }
    .container { max-width: 1080px; margin: 22px auto; padding: 0 16px 40px 16px; display: grid; grid-template-columns: 1.15fr 1fr; gap: 22px; align-items: start; }
    @media (max-width: 860px) { .container { grid-template-columns: 1fr; } }
    .panel { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 20px; box-shadow: 0 4px 12px rgba(15,23,42,0.04); }
    .panel-title { font-size: 16px; font-weight: 800; color: #1e1b4b; margin-bottom: 12px; }
    .tabs { display: flex; gap: 8px; margin-bottom: 14px; }
    .tab-btn { flex: 1; padding: 9px 12px; border: 1px solid #cbd5e1; border-radius: 9px; background: #f8fafc; font-weight: 700; font-size: 12px; cursor: pointer; color: #334155; }
    .tab-btn.active { background: #4f46e5; color: #fff; border-color: #4f46e5; }
    .catalog-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; max-height: 520px; overflow-y: auto; padding-right: 4px; }
    .card-item { border: 1px solid #e2e8f0; border-radius: 10px; padding: 11px; cursor: pointer; background: #f8fafc; transition: all 0.15s; }
    .card-item:hover { border-color: #4f46e5; background: #eef2ff; transform: translateY(-1px); }
    .form-group { margin-bottom: 12px; }
    .form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    @media (max-width: 520px) { .form-row { grid-template-columns: 1fr; } }
    label { display: block; font-size: 11.5px; font-weight: 700; color: #334155; margin-bottom: 4px; }
    input, select, textarea { width: 100%; padding: 9px 11px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; background: #fff; color: #0f172a; }
    input:focus, select:focus, textarea:focus { outline: none; border-color: #4f46e5; box-shadow: 0 0 0 3px rgba(79,70,229,0.12); }
    .consent-box { display: flex; gap: 8px; align-items: flex-start; background: #fffbeb; border: 1px solid #fde68a; padding: 10px; border-radius: 8px; font-size: 11.5px; color: #78350f; margin-bottom: 12px; cursor: pointer; }
    .consent-box input { width: auto; margin-top: 2px; }
    .submit-btn { width: 100%; background: #4f46e5; color: #fff; border: none; padding: 12px; border-radius: 10px; font-size: 14px; font-weight: 800; cursor: pointer; }
    .submit-btn:hover { background: #4338ca; }
    .wa-direct-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; width: 100%; margin-top: 10px; background: #16a34a; color: #fff; padding: 11px; border-radius: 10px; font-weight: 700; font-size: 13px; text-decoration: none; }
    .hidden { display: none !important; }
    .alert-ok { background: #ecfdf5; border: 1px solid #6ee7b7; color: #065f46; padding: 14px; border-radius: 10px; font-size: 13px; }
    .alert-err { background: #fef2f2; border: 1px solid #fca5a5; color: #991b1b; padding: 10px; border-radius: 8px; font-size: 12px; margin-bottom: 10px; }
    .hp-wrap { position: absolute; left: -9999px; opacity: 0; height: 0; overflow: hidden; }
  </style>
</head>
<body>
  <header class="hero">
    <h1>${escapeHtml(tradeName)}</h1>
    <p>Online Services, Tax &amp; Statutory Assistance, Counter Stationery &amp; Commercial Supplies${shopAddress ? ' &bull; ' + escapeHtml(shopAddress) : ''}</p>
    <div class="ne-pills" style="margin-top:10px;">
      <span class="ne-pill" style="background:#4f46e5; color:#fff;">English</span>
    </div>
  </header>

  <main class="container">
    <!-- Left: Services & Physical Goods Catalog -->
    <section class="panel">
      <div class="panel-title">Browse Services &amp; Physical Goods</div>
      <div class="tabs">
        <button type="button" id="btn-tab-services" class="tab-btn active" onclick="switchCatalogTab('services')">Online &amp; Portal Services (${services.length})</button>
        <button type="button" id="btn-tab-goods" class="tab-btn" onclick="switchCatalogTab('goods')">Physical Goods &amp; Printing (${goods.length})</button>
      </div>
      <div id="catalog-services" class="catalog-grid">
        ${catalogCards(services, 'Online / Portal', 'background:#e0e7ff; color:#3730a3;')}
      </div>
      <div id="catalog-goods" class="catalog-grid hidden">
        ${catalogCards(goods, 'Local Goods', 'background:#dcfce7; color:#166534;')}
      </div>
    </section>

    <!-- Right: Zero-Cost Protected Lead Capture Form -->
    <section class="panel">
      <div class="panel-title" id="pub-lbl-form-title">Request Free Quote / Service Assistance</div>
      <div id="enquiry-err" class="alert-err hidden"></div>
      <div id="enquiry-ok" class="alert-ok hidden">
        <div style="font-weight:800; font-size:15px; margin-bottom:4px;">Enquiry Submitted Successfully!</div>
        <p id="enquiry-ok-msg">Our support desk will contact you shortly.</p>
        <a id="enquiry-wa-continue" href="#" target="_blank" class="wa-direct-btn">Continue on Free WhatsApp Business App</a>
      </div>

      <form id="public-enquiry-form" onsubmit="submitPublicEnquiry(event)">
        <div class="hp-wrap" aria-hidden="true">
          <label>Leave empty</label>
          <input type="text" id="pub-hp" name="website_hp" tabindex="-1" autocomplete="off">
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="pub-name" id="pub-lbl-name">Your Full Name *</label>
            <input type="text" id="pub-name" required placeholder="e.g. Ankur Das">
          </div>
          <div class="form-group">
            <label for="pub-phone" id="pub-lbl-phone">10-Digit Mobile / WhatsApp *</label>
            <input type="tel" id="pub-phone" required placeholder="98XXXXXXXX" maxlength="13">
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="pub-state" id="pub-lbl-state">State *</label>
            <select id="pub-state" onchange="updatePublicDistricts()">
              <option value="All India" selected>All India / Select State</option>
              ${NORTHEAST_STATES.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
              <option value="Other">Other State</option>
            </select>
          </div>
          <div class="form-group">
            <label for="pub-district" id="pub-lbl-district">District / City *</label>
            <select id="pub-district" required></select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="pub-service" id="pub-lbl-service">Service or Product Interested *</label>
            <input type="text" id="pub-service" required value="${prefillService}" placeholder="e.g. PAN Card / GST / Copier Paper">
          </div>
          <div class="form-group">
            <label for="pub-delivery" id="pub-lbl-delivery">Preferred Delivery Mode</label>
            <select id="pub-delivery">
              <option value="online">Online / WhatsApp Remote Delivery</option>
              <option value="local">Local Counter Pickup / Delivery</option>
            </select>
          </div>
        </div>

        <div class="form-row">
          <div class="form-group">
            <label for="pub-email">Email (Optional)</label>
            <input type="email" id="pub-email" placeholder="you@example.com">
          </div>
          <div class="form-group">
            <label for="pub-ref">Referral Code (Optional)</label>
            <input type="text" id="pub-ref" value="${prefillRef}" placeholder="e.g. REF-...">
          </div>
        </div>

        <input type="hidden" id="pub-lang" value="${escapeHtml(queryParams.lang || 'en')}">
        <input type="hidden" id="pub-item-type" value="">
        <input type="hidden" id="pub-category" value="">
        <input type="hidden" id="pub-utm-source" value="${prefillSource}">
        <input type="hidden" id="pub-utm-medium" value="${prefillMedium}">
        <input type="hidden" id="pub-utm-campaign" value="${prefillCampaign}">

        <div class="form-group">
          <label for="pub-notes">Requirement Details / Quantity</label>
          <textarea id="pub-notes" rows="2" placeholder="Describe documents needed or item quantity..."></textarea>
        </div>

        <label class="consent-box">
          <input type="checkbox" id="pub-consent">
          <span id="pub-lbl-consent">I explicitly opt in to receive occasional service/offer updates via WhatsApp (optional; unchecked = reply for this enquiry only).</span>
        </label>

        <button type="submit" id="pub-btn-submit" class="submit-btn">Submit Free Enquiry</button>
      </form>

      ${shopPhone ? `<a href="https://wa.me/91${shopPhone}?text=${encodeURIComponent('Hello ' + shopName + ', I have an enquiry.')}" target="_blank" id="pub-wa-direct" class="wa-direct-btn">
        Chat Directly on WhatsApp Business App (+91 ${shopPhone})
      </a>` : `<span id="pub-wa-direct" class="wa-direct-btn" style="background:#64748b; cursor:default;">Configure your Business Phone in Settings to enable direct WhatsApp chat</span>`}
    </section>
  </main>

  <script>
    const NE_DISTRICTS = ${JSON.stringify(NORTHEAST_DISTRICTS)};
    const ENQUIRY_I18N = ${JSON.stringify(MULTILINGUAL_ENQUIRY_LABELS)};

    function setEnquiryLanguage(lang) {
      const t = ENQUIRY_I18N[lang] || ENQUIRY_I18N.en;
      document.getElementById('pub-lang').value = lang;
      document.getElementById('pub-lbl-form-title').innerText = t.formTitle;
      document.getElementById('pub-lbl-name').innerText = t.nameLabel;
      document.getElementById('pub-lbl-phone').innerText = t.phoneLabel;
      document.getElementById('pub-lbl-state').innerText = t.stateLabel;
      document.getElementById('pub-lbl-district').innerText = t.districtLabel;
      document.getElementById('pub-lbl-service').innerText = t.serviceLabel;
      document.getElementById('pub-lbl-delivery').innerText = t.deliveryLabel;
      document.getElementById('pub-lbl-consent').innerText = t.consentText;
      document.getElementById('pub-btn-submit').innerText = t.submitBtn;
      document.getElementById('pub-wa-direct').innerText = t.waDirect + ' (+91 ${shopPhone})';
    }

    function updatePublicDistricts() {
      const st = document.getElementById('pub-state').value;
      const distSel = document.getElementById('pub-district');
      const list = NE_DISTRICTS[st] || [];
      distSel.innerHTML = list.map(d => '<option value="' + d.replace(/"/g, '&quot;') + '">' + d + '</option>').join('') +
        '<option value="Other">Other District / City</option>';
    }

    function switchCatalogTab(tab) {
      document.getElementById('catalog-services').classList.toggle('hidden', tab !== 'services');
      document.getElementById('catalog-goods').classList.toggle('hidden', tab !== 'goods');
      document.getElementById('btn-tab-services').classList.toggle('active', tab === 'services');
      document.getElementById('btn-tab-goods').classList.toggle('active', tab === 'goods');
    }

    function selectCatalogItem(name, itemType, category) {
      document.getElementById('pub-service').value = name;
      document.getElementById('pub-item-type').value = itemType;
      document.getElementById('pub-category').value = category;
      document.getElementById('pub-delivery').value = (itemType === 'good') ? 'local' : 'online';
      document.getElementById('pub-name').focus();
    }

    async function submitPublicEnquiry(e) {
      e.preventDefault();
      const errEl = document.getElementById('enquiry-err');
      const okEl = document.getElementById('enquiry-ok');
      errEl.classList.add('hidden');
      okEl.classList.add('hidden');

      const payload = {
        name: document.getElementById('pub-name').value.trim(),
        phone: document.getElementById('pub-phone').value.trim(),
        email: document.getElementById('pub-email').value.trim(),
        state: document.getElementById('pub-state').value,
        district: document.getElementById('pub-district').value,
        service_interested: document.getElementById('pub-service').value.trim(),
        item_type: document.getElementById('pub-item-type').value,
        category: document.getElementById('pub-category').value,
        delivery_type: document.getElementById('pub-delivery').value,
        referral_code: document.getElementById('pub-ref').value.trim(),
        utm_source: document.getElementById('pub-utm-source').value,
        utm_medium: document.getElementById('pub-utm-medium').value,
        utm_campaign: document.getElementById('pub-utm-campaign').value,
        notes: document.getElementById('pub-notes').value.trim(),
        preferred_language: document.getElementById('pub-lang').value || 'en',
        marketing_consent: document.getElementById('pub-consent').checked ? 1 : 0,
        website_hp: document.getElementById('pub-hp').value
      };

      try {
        const res = await fetch('/api/leads/website', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          errEl.innerText = data.error || 'Could not submit enquiry. Please check your mobile number.';
          errEl.classList.remove('hidden');
          return;
        }
        document.getElementById('enquiry-ok-msg').innerText =
          (data.duplicate ? 'Your repeat enquiry has been updated! ' : 'Thank you! Reference Lead #' + (data.leadId || 'New') + ' registered. ') +
          'You may optionally message us directly on WhatsApp below.';
        const waMsg = encodeURIComponent('Hello ${escapeHtml(shopName)}, I submitted an enquiry for ' + payload.service_interested + ' from ' + payload.district + ', ' + payload.state + '. Name: ' + payload.name);
        document.getElementById('enquiry-wa-continue').href = 'https://wa.me/91${shopPhone}?text=' + waMsg;
        okEl.classList.remove('hidden');
        document.getElementById('public-enquiry-form').reset();
        updatePublicDistricts();
      } catch (err) {
        errEl.innerText = 'Network error submitting enquiry: ' + err.message;
        errEl.classList.remove('hidden');
      }
    }

    updatePublicDistricts();
  </script>
</body>
</html>`;
}

/**
 * Generate zero-cost Google Apps Script to bridge Google Forms -> CRM
 */
function generateGoogleAppsScript(webhookToken = '<YOUR_WEBHOOK_TOKEN>', endpointUrl = 'http://127.0.0.1:3300/api/leads/google-forms') {
  return `// =========================================================================
// BUSINESS CONNECT - FREE GOOGLE FORMS -> CRM BRIDGE SCRIPT
// Paste in Google Form -> Script Editor (Apps Script) & Add Trigger:
// Event Type: On form submit | Zero Cost | Automatic CRM Lead Capture
// =========================================================================

var CRM_WEBHOOK_URL = "${endpointUrl}";
var CRM_WEBHOOK_TOKEN = "${webhookToken}";

function onFormSubmit(e) {
  if (!e || !e.namedValues) return;
  var nv = e.namedValues;
  var pick = function(keys) {
    for (var i = 0; i < keys.length; i++) {
      if (nv[keys[i]] && nv[keys[i]][0]) return String(nv[keys[i]][0]).trim();
    }
    return "";
  };

  var consentRaw = pick(["Marketing Consent", "WhatsApp Updates", "Consent"]).toLowerCase();
  var hasConsent = (consentRaw === "yes" || consentRaw === "i agree" || consentRaw === "opt-in");

  var payload = {
    name: pick(["Full Name", "Name", "Customer Name", "Your Name"]) || "Google Form Respondent",
    phone: pick(["Mobile Number", "Phone", "Phone Number", "WhatsApp Number"]),
    email: pick(["Email", "Email Address"]),
    state: pick(["State", "Region"]) || "",
    district: pick(["District", "City", "Town"]),
    service: pick(["Service Interested", "Product or Service", "Service", "Requirement"]) || "General Enquiry",
    delivery_type: pick(["Delivery Mode"]).toLowerCase().indexOf("local") >= 0 ? "local" : "online",
    referral_code: pick(["Referral Code"]),
    utm_campaign: "FREE_GFORMS_ONLINE",
    notes: pick(["Notes", "Details", "Message"]) || "Submitted via Google Forms",
    marketing_consent: hasConsent
  };

  var options = {
    method: "post",
    contentType: "application/json",
    headers: { "X-Webhook-Token": CRM_WEBHOOK_TOKEN },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  var resp = UrlFetchApp.fetch(CRM_WEBHOOK_URL, options);
  Logger.log("CRM Response (" + resp.getResponseCode() + "): " + resp.getContentText());
}
`;
}

/**
 * Generate Local SEO Pack & Schema
 */
function generateNortheastSeoPack(settings = {}) {
  const shopName = settings.gbp_business_name || settings.shop_name || 'Your Business Name';
  const phone = settings.phone || '';
  const bizState = settings.state_name || '';

  const stateKeywords = NORTHEAST_STATES.map(st => ({
    state: st,
    primary_districts: (NORTHEAST_DISTRICTS[st] || []).slice(0, 4),
    services_keywords: [
      `Online PAN Card & Passport Assistance ${st}`,
      `GST Registration & ITR e-Filing ${st}`,
      `Class 3 Digital Signature Token (DSC) ${st}`,
      `Government Portal & Certificate Helpdesk ${st}`
    ],
    goods_note: 'Counter pickup & dispatch support available on enquiry'
  }));

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: shopName,
    telephone: phone,
    address: {
      '@type': 'PostalAddress',
      streetAddress: settings.address || '',
      addressRegion: bizState,
      addressCountry: 'IN'
    },
    areaServed: bizState ? [{ '@type': 'State', name: bizState }] : [{ '@type': 'Country', name: 'India' }],
    knowsAbout: [
      'Passport Seva Assistance',
      'Income Tax Return Filing',
      'GST Registration',
      'Class 3 Digital Signature Certificate',
      'Office Stationery & Printing Goods'
    ]
  };

  return {
    shopName,
    statesCovered: NORTHEAST_STATES,
    stateKeywords,
    jsonLd
  };
}

/**
 * Render Free WhatsApp Business App click-to-chat links for a lead
 * Strictly blocked if lead.opt_out === 1. Never dispatches messages automatically.
 */
function buildQuickRepliesForLead(lead, templates = [], baseUrl = 'http://127.0.0.1:3300') {
  if (!lead) return { blocked: true, reason: 'Lead not found', replies: [] };
  if (lead.opt_out === 1) {
    return {
      blocked: true,
      reason: 'Prospect has opted out (STOP). Unsolicited messages are strictly blocked.',
      replies: []
    };
  }

  const digits = String(lead.whatsapp_number || lead.phone || '').replace(/\D/g, '').slice(-10);
  if (digits.length < 10) {
    return { blocked: true, reason: 'No valid 10-digit WhatsApp/mobile number on lead.', replies: [] };
  }

  const refLink = lead.referral_code
    ? `${baseUrl}/enquiry?ref=${encodeURIComponent(lead.referral_code)}`
    : `${baseUrl}/enquiry`;

  const replies = templates.map(t => {
    const isPromo = (t.category || '').toLowerCase().includes('promo') || (t.category || '').toLowerCase().includes('referral');
    const requiresPromoConsent = isPromo && lead.marketing_consent !== 1;
    const text = String(t.content || '')
      .replace(/\{\{name\}\}/g, lead.customer_name || 'Customer')
      .replace(/\{\{service\}\}/g, lead.service_interested || 'our services')
      .replace(/\{\{state\}\}/g, lead.state || '')
      .replace(/\{\{referral_link\}\}/g, refLink);

    return {
      template_id: t.id,
      title: t.title,
      category: t.category,
      language: 'en',
      is_promotional: isPromo,
      requires_consent_warning: requiresPromoConsent,
      text,
      wa_link: requiresPromoConsent ? null : `https://wa.me/91${digits}?text=${encodeURIComponent(text)}`
    };
  });

  return { blocked: false, phone: `91${digits}`, replies };
}

/**
 * Resolve & attribute a referral code cleanly onto a newly created lead and increment counter
 */
function applyReferralAttribution(db, leadId, rawCode = '') {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code || !leadId) return null;
  const ref = db.prepare('SELECT id, referrer_name, referral_code FROM crm_referrals WHERE UPPER(referral_code) = ? AND is_active = 1').get(code);
  if (!ref) return null;

  db.prepare('UPDATE crm_leads SET referral_code = ?, referred_by = ? WHERE id = ?')
    .run(ref.referral_code, ref.referrer_name, leadId);
  db.prepare('UPDATE crm_referrals SET referred_leads_count = referred_leads_count + 1 WHERE id = ?')
    .run(ref.id);
  return ref;
}

/**
 * Increment referral conversion count when a referred lead converts to a customer
 */
function markReferralConverted(db, lead) {
  if (!lead || !lead.referral_code) return;
  db.prepare('UPDATE crm_referrals SET converted_count = converted_count + 1 WHERE UPPER(referral_code) = ?')
    .run(String(lead.referral_code).trim().toUpperCase());
}

module.exports = {
  renderPublicEnquiryPageHtml,
  generateGoogleAppsScript,
  generateNortheastSeoPack,
  buildQuickRepliesForLead,
  applyReferralAttribution,
  markReferralConverted
};
