// whatsappCloud.js - Official Meta WhatsApp Cloud API Client, Webhooks & Compliance Engine
const { logAudit } = require('./auth');
const { getMasterKey, decryptCredential } = require('./cryptoUtils');

const DEFAULT_WA_API_VERSION = 'v22.0';
const GRAPH_API_BASE = 'https://graph.facebook.com';

/**
 * Get configured WhatsApp Cloud API Version (defaults to v22.0)
 */
function getWhatsAppApiVersion(db) {
  try {
    const s = db.prepare('SELECT wa_cloud_api_version FROM settings WHERE id = 1').get();
    return (s?.wa_cloud_api_version || DEFAULT_WA_API_VERSION).trim();
  } catch (_) {
    return DEFAULT_WA_API_VERSION;
  }
}

/**
 * Build URL for WhatsApp Cloud API calls
 */
function getWhatsAppApiUrl(db, endpoint) {
  const version = getWhatsAppApiVersion(db);
  const clean = endpoint.startsWith('/') ? endpoint.slice(1) : endpoint;
  return `${GRAPH_API_BASE}/${version}/${clean}`;
}

function normalizePhone(phone) {
  if (!phone) return '';
  const digits = String(phone).replace(/[^0-9]/g, '');
  if (digits.length === 10) return '91' + digits;
  if (digits.length === 11 && digits.startsWith('0')) return '91' + digits.substring(1);
  return digits;
}

/**
 * Test Live WhatsApp Cloud API Connection
 */
async function testWhatsAppApiConnection(db) {
  const masterKey = getMasterKey(db);
  const settings = db.prepare('SELECT wa_phone_number_id, wa_access_token, wa_business_account_id FROM settings WHERE id = 1').get();

  let token = settings?.wa_access_token || '';
  if (token.startsWith('enc::')) {
    token = decryptCredential(token, masterKey);
  }
  const phoneId = settings?.wa_phone_number_id || '';

  if (!phoneId || !token || token.trim() === '' || token.includes('your_') || token === 'placeholder') {
    try {
      db.prepare(`
        UPDATE production_audit_checks
        SET status = 'Awaiting credentials', detail = 'WhatsApp Phone Number ID or Access Token not configured in Settings', last_checked_at = CURRENT_TIMESTAMP
        WHERE check_key = 'whatsapp_cloud_api'
      `).run();
    } catch (_) {}
    return {
      success: false,
      status: 'Awaiting credentials',
      message: 'WhatsApp Phone Number ID or Access Token not configured. Please enter your Meta System User Token in Settings.'
    };
  }

  const waVersion = getWhatsAppApiVersion(db);

  try {
    const url = getWhatsAppApiUrl(db, `${encodeURIComponent(phoneId)}?fields=verified_name,code_verification_status,display_phone_number,quality_rating&access_token=${encodeURIComponent(token)}`);
    const res = await fetch(url, {
      signal: AbortSignal.timeout(6000)
    });
    const data = await res.json();
    if (res.ok && data.id) {
      const detailStr = `Verified: ${data.verified_name || 'Business'} (${data.display_phone_number || phoneId}), Quality: ${data.quality_rating || 'GREEN'} [API ${waVersion}]`;
      try {
        db.prepare(`
          UPDATE production_audit_checks
          SET status = 'Tested and verified', detail = ?, last_checked_at = CURRENT_TIMESTAMP
          WHERE check_key = 'whatsapp_cloud_api'
        `).run(detailStr);
      } catch (_) {}

      return {
        success: true,
        status: 'Tested and verified',
        version: waVersion,
        verifiedName: data.verified_name,
        displayPhone: data.display_phone_number,
        qualityRating: data.quality_rating,
        message: `Successfully connected to WhatsApp Cloud API (${waVersion}): ${detailStr}`
      };
    } else {
      const errMsg = data.error?.message || 'Meta API returned error';
      try {
        db.prepare(`
          UPDATE production_audit_checks
          SET status = 'Failed', detail = ?, last_checked_at = CURRENT_TIMESTAMP
          WHERE check_key = 'whatsapp_cloud_api'
        `).run(`WhatsApp API ${waVersion} error: ${errMsg}`);
      } catch (_) {}

      return {
        success: false,
        status: 'Failed',
        version: waVersion,
        message: `WhatsApp API connection failed (${waVersion}): ${errMsg}`
      };
    }
  } catch (err) {
    try {
      db.prepare(`
        UPDATE production_audit_checks
        SET status = 'Failed', detail = ?, last_checked_at = CURRENT_TIMESTAMP
        WHERE check_key = 'whatsapp_cloud_api'
      `).run(`WhatsApp API ${waVersion} network error: ${err.message}`);
    } catch (_) {}

    return {
      success: false,
      status: 'Failed',
      version: waVersion,
      message: `WhatsApp API connection network error (${waVersion}): ${err.message}`
    };
  }
}

/**
 * Send an outbound message via WhatsApp Cloud API
 */
async function sendCloudMessage(db, recipientPhone, messageBody, templateName = '', mediaUrl = '') {
  const normPhone = normalizePhone(recipientPhone);
  if (!normPhone) {
    return { success: false, error: 'Invalid recipient phone number' };
  }

  // 1. Compliance Check: verify customer has not opted out
  const isTransactional = templateName === 'Invoice_Receipt' || templateName === 'Welcome';
  const isServiceOrReply = !templateName || templateName === 'Service_Request_Confirmation' || templateName === 'Service_Status_Update' || templateName === 'Quotation_Shared' || templateName === 'Direct_Reply' || isTransactional;
  
  const customer = db.prepare(`
    SELECT id, name, consent_opt_in, opt_out_date
    FROM customers
    WHERE phone = ? OR phone = ? OR phone LIKE ?
    ORDER BY id DESC LIMIT 1
  `).get(recipientPhone, normPhone.slice(-10), `%${normPhone.slice(-10)}%`);

  const latestConsentLog = db.prepare(`
    SELECT action
    FROM customer_consent_logs
    WHERE phone = ? OR phone = ? OR phone LIKE ?
    ORDER BY id DESC LIMIT 1
  `).get(recipientPhone, normPhone.slice(-10), `%${normPhone.slice(-10)}%`);

  // Explicit opt-out check: customer opted out (STOP)
  const isExplicitlyOptedOut = (customer && customer.consent_opt_in === 0) || (latestConsentLog && latestConsentLog.action === 'OPT_OUT');

  if (isExplicitlyOptedOut) {
    return {
      success: false,
      optedOut: true,
      error: `Customer ${customer?.name || recipientPhone} has opted out of WhatsApp notifications (STOP command received).`
    };
  }

  // Strict compliance: promotional marketing campaigns REQUIRE explicit promotional opt-in
  const isPromotional = templateName === 'Broadcast' || templateName === 'Promotional';
  if (isPromotional) {
    const hasPromotionalConsent = customer && customer.consent_opt_in === 1 && latestConsentLog?.action === 'PROMOTIONAL_OPT_IN';
    if (!hasPromotionalConsent) {
      return {
        success: false,
        optedOut: true,
        error: `Customer ${customer?.name || recipientPhone} does not have promotional marketing consent (awaiting explicit YES PROMO opt-in).`
      };
    }
  }

  const masterKey = getMasterKey(db);
  const settings = db.prepare('SELECT wa_phone_number_id, wa_access_token FROM settings WHERE id = 1').get();
  const phoneId = settings?.wa_phone_number_id;
  let token = settings?.wa_access_token;
  if (token && token.startsWith('enc::')) {
    token = decryptCredential(token, masterKey);
  }

  // Insert message into DB
  const insertStmt = db.prepare(`
    INSERT INTO whatsapp_messages (phone_number, direction, message_body, template_name, media_url, status)
    VALUES (?, 'outbound', ?, ?, ?, ?)
  `);

  if (!phoneId || !token || token.includes('placeholder')) {
    // API not configured yet: log as local outbound and generate Click-to-Chat fallback link
    const clickToChatUrl = `https://api.whatsapp.com/send?phone=${normPhone}&text=${encodeURIComponent(messageBody)}`;
    const msgResult = insertStmt.run(normPhone, messageBody, templateName, mediaUrl, 'sent_via_link');
    return {
      success: true,
      mode: 'link_fallback',
      messageId: msgResult.lastInsertRowid,
      clickToChatUrl,
      note: 'Cloud API credentials not set in Settings; using direct click-to-chat dispatch.'
    };
  }

  // Send via Meta Graph API
  const url = getWhatsAppApiUrl(db, `${phoneId}/messages`);
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: normPhone,
    type: 'text',
    text: { preview_url: true, body: messageBody }
  };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (res.ok && data.messages && data.messages.length > 0) {
      const metaMsgId = data.messages[0].id;
      insertStmt.run(normPhone, messageBody, templateName, mediaUrl, 'sent');
      db.prepare("UPDATE whatsapp_messages SET meta_message_id = ? WHERE id = (SELECT MAX(id) FROM whatsapp_messages)").run(metaMsgId);
      return { success: true, mode: 'cloud_api', metaMsgId };
    } else {
      const errDetail = (data.error && data.error.message) || JSON.stringify(data);
      insertStmt.run(normPhone, messageBody, templateName, mediaUrl, 'failed');
      return { success: false, error: errDetail };
    }
  } catch (err) {
    insertStmt.run(normPhone, messageBody, templateName, mediaUrl, 'failed');
    return { success: false, error: err.message };
  }
}

/**
 * Check if current time is within configured Indian Business Hours (IST = UTC+5:30)
 */
function isWithinBusinessHours(db) {
  try {
    const s = db.prepare('SELECT business_hours_start, business_hours_end, business_days FROM settings WHERE id = 1').get();
    const start = s?.business_hours_start || '09:00';
    const end = s?.business_hours_end || '19:00';
    const daysStr = s?.business_days || 'Mon,Tue,Wed,Thu,Fri,Sat';
    const allowedDays = daysStr.split(',').map(d => d.trim().toLowerCase());

    const now = new Date();
    // Indian Standard Time (UTC+5:30)
    const istOffset = 5.5 * 60 * 60 * 1000;
    const istDate = new Date(now.getTime() + istOffset);

    const dayNames = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const currentDay = dayNames[istDate.getUTCDay()];

    if (!allowedDays.includes(currentDay)) {
      return false;
    }

    const currentHours = String(istDate.getUTCHours()).padStart(2, '0');
    const currentMinutes = String(istDate.getUTCMinutes()).padStart(2, '0');
    const currentTimeStr = `${currentHours}:${currentMinutes}`;

    return currentTimeStr >= start && currentTimeStr <= end;
  } catch (_) {
    return true; // Default to open on error
  }
}

/**
 * Handle incoming Meta Webhook verification (GET /api/whatsapp/webhook)
 */
function handleWebhookVerification(queryParams, db) {
  const getParam = (key) => (typeof queryParams?.get === 'function' ? queryParams.get(key) : (queryParams ? queryParams[key] : ''));
  const mode = getParam('hub.mode');
  const token = getParam('hub.verify_token');
  const challenge = getParam('hub.challenge');

  const settings = db.prepare('SELECT wa_webhook_verify_token FROM settings WHERE id = 1').get();
  const configuredToken = String(settings?.wa_webhook_verify_token || '').trim();

  if (mode === 'subscribe' && configuredToken && token === configuredToken) {
    try {
      db.prepare(`
        UPDATE production_audit_checks
        SET status = 'Tested and verified', detail = 'WhatsApp Webhook verification handshake verified successfully', last_checked_at = CURRENT_TIMESTAMP
        WHERE check_key = 'whatsapp_webhook'
      `).run();
    } catch (_) {}
    return { verified: true, challenge };
  }
  return { verified: false };
}

/**
 * Handle incoming Meta Webhook events (POST /api/whatsapp/webhook)
 */
async function handleWebhookEvent(body, db, onNewInboundMessage = null) {
  if (body.object !== 'whatsapp_business_account') {
    return { handled: false, reason: 'Not a whatsapp_business_account' };
  }

  const entries = body.entry || [];
  for (const entry of entries) {
    const changes = entry.changes || [];
    for (const change of changes) {
      const value = change.value;
      if (!value) continue;

      // 1. Process Status Callbacks (delivered, read, failed)
      if (value.statuses && Array.isArray(value.statuses)) {
        for (const st of value.statuses) {
          const metaMsgId = st.id;
          const status = st.status; // 'sent', 'delivered', 'read', 'failed'
          db.prepare('UPDATE whatsapp_messages SET status = ? WHERE meta_message_id = ?').run(status, metaMsgId);
        }
      }

      // 2. Process Inbound Messages
      if (value.messages && Array.isArray(value.messages)) {
        for (const msg of value.messages) {
          const fromPhone = normalizePhone(msg.from);
          const metaMsgId = msg.id;

          // Webhook Deduplication Protection
          const dedupKey = `WA_MSG_${metaMsgId}`;
          const existingEvent = db.prepare('SELECT id FROM webhook_dedup_events WHERE event_id = ?').get(dedupKey);
          if (existingEvent) {
            continue; // Deduplicate retry event
          }
          try {
            db.prepare('INSERT OR IGNORE INTO webhook_dedup_events (event_id, source) VALUES (?, ?)').run(dedupKey, 'whatsapp_inbound');
          } catch (_) {}

          let bodyText = '';
          if (msg.type === 'text' && msg.text) {
            bodyText = msg.text.body;
          } else if (msg.type === 'button') {
            bodyText = msg.button.text;
          } else if (msg.type === 'interactive') {
            bodyText = msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || '[Interactive Reply]';
          } else {
            bodyText = `[Attachment: ${msg.type}]`;
          }

          const cleanText = bodyText.trim().toUpperCase();

          // -------------------------------------------------------------
          // Compliance Enforcement: STOP / START / YES PROMO
          // -------------------------------------------------------------
          if (cleanText === 'STOP' || cleanText === 'UNSUBSCRIBE' || cleanText === 'OPT OUT' || cleanText === 'OPTOUT') {
            // Customer explicitly opts out of promotional messages
            const existingCust = db.prepare('SELECT id FROM customers WHERE phone = ? OR phone = ? OR phone LIKE ?').get(fromPhone, fromPhone.slice(-10), `%${fromPhone.slice(-10)}%`);
            let custId = existingCust?.id;
            if (existingCust) {
              db.prepare('UPDATE customers SET consent_opt_in = 0, opt_out_date = CURRENT_TIMESTAMP WHERE id = ?').run(existingCust.id);
            } else {
              const resIns = db.prepare('INSERT INTO customers (name, phone, consent_opt_in, opt_out_date) VALUES (?, ?, 0, CURRENT_TIMESTAMP)')
                .run(`Client ${fromPhone.slice(-4)}`, fromPhone);
              custId = resIns.lastInsertRowid;
            }

            try {
              db.prepare(`
                INSERT INTO customer_consent_logs (customer_id, phone, action, channel, reason)
                VALUES (?, ?, 'OPT_OUT', 'whatsapp', ?)
              `).run(custId || null, fromPhone, cleanText);
            } catch (_) {}

            logAudit(db, null, 'WHATSAPP_OPT_OUT', 'customer', fromPhone, { reason: cleanText });

            // Auto-reply confirmation of opt-out
            await sendCloudMessage(db, fromPhone, 'You have successfully unsubscribed from promotional messages from Niti Entity. Reply START for service support or YES PROMO to re-subscribe.');

          } else if (cleanText === 'START' || cleanText === 'SUBSCRIBE') {
            // IMPORTANT: START enables transactional conversations ONLY.
            // Under Indian DLT & WhatsApp Business policy, START must NOT automatically restore promotional marketing consent without a valid new opt-in!
            const existingCust = db.prepare('SELECT id FROM customers WHERE phone = ? OR phone = ? OR phone LIKE ?').get(fromPhone, fromPhone.slice(-10), `%${fromPhone.slice(-10)}%`);
            let custId = existingCust?.id;
            if (existingCust) {
              db.prepare('UPDATE customers SET consent_opt_in = 0, opt_out_date = NULL WHERE id = ?').run(existingCust.id);
            } else {
              const resIns = db.prepare('INSERT INTO customers (name, phone, consent_opt_in, opt_out_date) VALUES (?, ?, 0, NULL)')
                .run(`Client ${fromPhone.slice(-4)}`, fromPhone);
              custId = resIns.lastInsertRowid;
            }

            try {
              db.prepare(`
                INSERT INTO customer_consent_logs (customer_id, phone, action, channel, reason)
                VALUES (?, ?, 'TRANSACTIONAL_ENABLED', 'whatsapp', 'User resumed service conversations with START (promotional consent remains withheld)')
              `).run(custId || null, fromPhone);
            } catch (_) {}

            logAudit(db, null, 'WHATSAPP_TRANSACTIONAL_RESUME', 'customer', fromPhone, { reason: cleanText });

            await sendCloudMessage(db, fromPhone, 'Welcome back to NITI ENTITY! Transactional assistance and customer inquiries are now active. Note: To receive promotional announcements, offers, and discounts, please reply explicitly with: YES PROMO');

          } else if (cleanText === 'YES PROMO' || cleanText === 'OPT IN PROMO' || cleanText === 'PROMO YES') {
            // Explicit opt-in for promotional marketing
            const existingCust = db.prepare('SELECT id FROM customers WHERE phone = ? OR phone = ? OR phone LIKE ?').get(fromPhone, fromPhone.slice(-10), `%${fromPhone.slice(-10)}%`);
            let custId = existingCust?.id;
            if (existingCust) {
              db.prepare('UPDATE customers SET consent_opt_in = 1, consent_date = CURRENT_TIMESTAMP, opt_out_date = NULL WHERE id = ?').run(existingCust.id);
            } else {
              const resIns = db.prepare('INSERT INTO customers (name, phone, consent_opt_in, consent_date, opt_out_date) VALUES (?, ?, 1, CURRENT_TIMESTAMP, NULL)')
                .run(`Client ${fromPhone.slice(-4)}`, fromPhone);
              custId = resIns.lastInsertRowid;
            }

            try {
              db.prepare(`
                INSERT INTO customer_consent_logs (customer_id, phone, action, channel, reason)
                VALUES (?, ?, 'PROMOTIONAL_OPT_IN', 'whatsapp', 'User sent explicit opt-in keyword')
              `).run(custId || null, fromPhone);
            } catch (_) {}

            logAudit(db, null, 'WHATSAPP_PROMOTIONAL_OPT_IN', 'customer', fromPhone, { reason: cleanText });

            await sendCloudMessage(db, fromPhone, 'Thank you! You are now subscribed to verified business promotions and special updates from NITI ENTITY. You can reply STOP at any time to opt out.');
          }

          // Extract interactive details if present
          let interactiveType = '';
          let interactivePayload = '';
          if (msg.type === 'interactive' && msg.interactive) {
            interactiveType = msg.interactive.type || '';
            if (msg.interactive.button_reply) {
              interactivePayload = msg.interactive.button_reply.id || '';
            } else if (msg.interactive.list_reply) {
              interactivePayload = msg.interactive.list_reply.id || '';
            }
          }

          // Match customer & CRM lead
          const cleanPhone = fromPhone;
          const tenDigit = cleanPhone.slice(-10);

          let customer = db.prepare("SELECT id, name, consent_opt_in FROM customers WHERE phone = ? OR phone = ? OR phone LIKE ? ORDER BY id DESC LIMIT 1").get(cleanPhone, tenDigit, `%${tenDigit}%`);
          let lead = db.prepare("SELECT id, customer_name, status, lead_score FROM crm_leads WHERE phone = ? OR phone = ? OR phone = ? ORDER BY id DESC LIMIT 1").get(fromPhone, cleanPhone, tenDigit);

          let custName = customer?.name || lead?.customer_name || msg.profile?.name || `WhatsApp Client (${tenDigit.slice(-4)})`;

          // If no lead exists and no customer exists, create a new CRM lead with source 'WhatsApp'
          if (!lead && !customer) {
            const insLead = db.prepare(`
              INSERT INTO crm_leads (
                customer_name, phone, location, state, district,
                service_interested, source, assigned_to, status, priority,
                expected_value, notes, lead_score, lead_score_category, consent_status
              ) VALUES (?, ?, 'Assam', 'Assam', '', 'WhatsApp Inquiry', 'WhatsApp', 'WhatsApp Sales Agent', 'New Lead', 'Normal', 500.0, ?, 30, 'Cold', 1)
            `).run(custName, cleanPhone, `Initial WhatsApp message: ${bodyText}`);

            const newLeadId = insLead.lastInsertRowid;
            lead = { id: newLeadId, customer_name: custName, status: 'New Lead', lead_score: 30 };

            // Record initial assignment
            db.prepare(`
              INSERT INTO crm_lead_assignments (lead_id, assigned_by, assigned_to, notes)
              VALUES (?, 'System (Auto-Assign)', 'WhatsApp Sales Agent', 'Inbound WhatsApp inquiry auto-routed')
            `).run(newLeadId);

            // Schedule initial follow-up reminder
            const today = new Date().toISOString().slice(0, 10);
            db.prepare(`
              INSERT INTO crm_follow_ups (
                lead_id, customer_name, customer_phone, service_interested,
                follow_up_date, follow_up_time, title, notes, priority, status, assigned_to
              ) VALUES (?, ?, ?, 'WhatsApp Inquiry', ?, '10:00', 'WhatsApp Inquiry Follow-up', ?, 'Normal', 'Pending', 'WhatsApp Sales Agent')
            `).run(newLeadId, custName, cleanPhone, today, `Follow up on incoming WhatsApp message: "${bodyText.slice(0, 80)}"`);
          }

          // Upsert whatsapp_conversations record
          const existingConv = db.prepare('SELECT phone_number, unread_count, status, assigned_to FROM whatsapp_conversations WHERE phone_number = ?').get(cleanPhone);
          const currentUnread = (existingConv?.unread_count || 0) + 1;
          const convStatus = existingConv?.status === 'Closed' ? 'Open' : (existingConv?.status || 'New');
          const convAssigned = existingConv?.assigned_to || 'WhatsApp Sales Agent';

          db.prepare(`
            INSERT INTO whatsapp_conversations (
              phone_number, customer_name, lead_id, status, assigned_to,
              unread_count, last_message_body, last_message_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(phone_number) DO UPDATE SET
              customer_name = COALESCE(excluded.customer_name, whatsapp_conversations.customer_name),
              lead_id = COALESCE(excluded.lead_id, whatsapp_conversations.lead_id),
              status = excluded.status,
              unread_count = excluded.unread_count,
              last_message_body = excluded.last_message_body,
              last_message_at = CURRENT_TIMESTAMP
          `).run(cleanPhone, custName, lead?.id || null, convStatus, convAssigned, currentUnread, bodyText);

          // Store inbound message with rich metadata
          db.prepare(`
            INSERT INTO whatsapp_messages (
              phone_number, direction, message_body, status, meta_message_id,
              lead_id, customer_id, media_type, interactive_type, interactive_payload
            ) VALUES (?, 'inbound', ?, 'received', ?, ?, ?, ?, ?, ?)
          `).run(cleanPhone, bodyText, metaMsgId, lead?.id || null, customer?.id || null, msg.type || 'text', interactiveType, interactivePayload);

          // Business Hours & Auto-Reply Evaluation
          const inBusinessHours = isWithinBusinessHours(db);
          const isComplianceKeyword = ['STOP', 'UNSUBSCRIBE', 'OPT OUT', 'OPTOUT', 'START', 'SUBSCRIBE', 'YES PROMO', 'OPT IN PROMO'].includes(cleanText);

          if (!inBusinessHours && !isComplianceKeyword) {
            const settings = db.prepare('SELECT off_hours_auto_reply FROM settings WHERE id = 1').get();
            if (Number(settings?.off_hours_auto_reply ?? 1) === 1) {
              // Throttle off-hours reply to once every 12 hours per number
              const recentOffHours = db.prepare("SELECT id FROM whatsapp_messages WHERE phone_number = ? AND direction = 'outbound' AND template_name = 'Off_Hours_Auto_Reply' AND created_at > datetime('now', '-12 hours')").get(cleanPhone);
              if (!recentOffHours) {
                const offHoursNotice = `Hello! 👋 Thank you for contacting NITI ENTITY.\n\nOur office hours are Mon–Sat 9:00 AM – 7:00 PM IST.\nWe have received your message and an executive will assist you as soon as our office opens at 9:00 AM.\n\nFor urgent portal inquiries, please reply with your service details or appointment preference. 🙏`;
                await sendCloudMessage(db, cleanPhone, offHoursNotice, 'Off_Hours_Auto_Reply');
              }
            }
          }

          // Trigger webhook callback for automation / CRM lead generation
          if (typeof onNewInboundMessage === 'function') {
            await onNewInboundMessage({ fromPhone: cleanPhone, bodyText, metaMsgId, msg, leadId: lead?.id, customerId: customer?.id });
          }
        }
      }
    }
  }

  return { handled: true };
}

/**
 * Execute a promotional campaign broadcast with rate limiting & compliance checks
 */
async function executeCampaign(db, campaignId) {
  const campaign = db.prepare('SELECT * FROM whatsapp_campaigns WHERE id = ?').get(campaignId);
  if (!campaign) return { success: false, error: 'Campaign not found' };

  let audienceQuery = "SELECT id, name, phone, segment FROM customers WHERE consent_opt_in = 1 AND phone != ''";
  const params = [];
  if (campaign.target_segment && campaign.target_segment !== 'All') {
    audienceQuery += ' AND segment = ?';
    params.push(campaign.target_segment);
  }

  const recipients = db.prepare(audienceQuery).all(...params);
  if (recipients.length === 0) {
    db.prepare("UPDATE whatsapp_campaigns SET status = 'Completed', total_recipients = 0 WHERE id = ?").run(campaignId);
    return { success: true, recipients: 0, sent: 0, message: 'No eligible opted-in contacts found' };
  }

  db.prepare("UPDATE whatsapp_campaigns SET status = 'Running', total_recipients = ? WHERE id = ?").run(recipients.length, campaignId);

  let sent = 0;
  for (const c of recipients) {
    const personalizedBody = campaign.message_body
      .replace(/{{customer_name}}/gi, c.name)
      .replace(/{CustomerName}/gi, c.name);

    await sendCloudMessage(db, c.phone, personalizedBody, campaign.template_name);
    sent++;

    // Small delay to respect WhatsApp rate limits
    await new Promise(r => setTimeout(r, 60));
  }

  db.prepare("UPDATE whatsapp_campaigns SET status = 'Completed', sent_count = ? WHERE id = ?").run(sent, campaignId);
  return { success: true, recipients: recipients.length, sent };
}

module.exports = {
  getWhatsAppApiVersion,
  getWhatsAppApiUrl,
  sendCloudMessage,
  handleWebhookVerification,
  handleWebhookEvent,
  executeCampaign,
  testWhatsAppApiConnection,
  normalizePhone,
  isWithinBusinessHours
};
