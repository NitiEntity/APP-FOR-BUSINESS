// automation.js - Event-Driven Configurable Business Automation Rules Engine
const { sendCloudMessage, normalizePhone } = require('./whatsappCloud');
const { enqueueSync } = require('./syncQueue');
const { buildSaleVoucherXml, buildReceiptVoucherXml } = require('./tally');

/**
 * Trigger business automations for a given event
 */
async function triggerAutomation(db, eventTrigger, payload) {
  try {
    const rules = db.prepare(`
      SELECT * FROM automation_rules
      WHERE event_trigger = ? AND is_active = 1
    `).all(eventTrigger);

    if (rules.length === 0) return;

    for (const rule of rules) {
      let conditions = {};
      let actions = [];

      try {
        conditions = JSON.parse(rule.conditions_json || '{}');
        actions = JSON.parse(rule.actions_json || '[]');
      } catch (e) {
        console.error(`[Automation] Invalid JSON in rule ${rule.name}:`, e.message);
        continue;
      }

      // Check conditions
      if (!matchConditions(conditions, payload)) {
        continue;
      }

      // Execute each action
      for (const act of actions) {
        try {
          await executeAction(db, act, payload, rule);
          db.prepare(`
            INSERT INTO automation_logs (rule_id, rule_name, event_trigger, status, details)
            VALUES (?, ?, ?, 'Success', ?)
          `).run(rule.id, rule.name, eventTrigger, JSON.stringify({ action: act.action, payload_id: payload.id || payload.phone || '' }));
        } catch (actErr) {
          console.error(`[Automation Action Failed] Rule ${rule.name}:`, actErr.message);
          db.prepare(`
            INSERT INTO automation_logs (rule_id, rule_name, event_trigger, status, details)
            VALUES (?, ?, ?, 'Failed', ?)
          `).run(rule.id, rule.name, eventTrigger, JSON.stringify({ error: actErr.message }));
        }
      }
    }
  } catch (err) {
    console.error(`[Automation Error] Trigger ${eventTrigger}:`, err.message);
  }
}

function matchConditions(conditions, payload) {
  for (const [key, val] of Object.entries(conditions)) {
    if (val === 'Any' || val === undefined || val === null) continue;
    if (key === 'has_phone' && val === true) {
      if (!payload.customer_phone && !payload.phone) return false;
    } else if (key === 'is_new_customer' && val === true) {
      if (payload.is_existing_customer) return false;
    } else if (payload[key] !== undefined && payload[key] !== val) {
      return false;
    }
  }
  return true;
}

async function executeAction(db, actionDef, payload, rule) {
  const settings = db.prepare('SELECT * FROM settings WHERE id = 1').get() || {};
  const shopName = settings.shop_name || 'Your Business';

  switch (actionDef.action) {
    case 'send_whatsapp_welcome': {
      const phone = payload.phone || payload.customer_phone;
      const name = payload.customer_name || 'Valued Client';
      if (!phone) break;
      const msg = `*Welcome to ${shopName}!* 👋\n\nHello *${name}*,\nThank you for reaching out regarding *${payload.service_interested || 'our services'}*. Our team is reviewing your requirements and will assist you shortly.\n\n📍 Office: ${settings.address || 'Registered Office'}\n📞 Helpline: ${settings.phone || 'Support Desk'}`;
      await sendCloudMessage(db, phone, msg, 'Welcome');
      break;
    }

    case 'create_lead_task': {
      db.prepare(`
        INSERT INTO crm_tasks (title, customer_name, customer_phone, service_name, priority, notes)
        VALUES (?, ?, ?, ?, 'High', ?)
      `).run(
        `Follow-up: ${payload.customer_name}`,
        payload.customer_name,
        payload.phone || payload.customer_phone || '',
        payload.service_interested || 'Portal Inquiry',
        actionDef.note || 'Follow up with lead on phone / WhatsApp'
      );
      break;
    }

    case 'queue_whatsapp_invoice': {
      const phone = payload.customer_phone;
      if (!phone) break;
      const total = Number(payload.total_amount).toFixed(2);
      const msg = `*${shopName} - TAX INVOICE RECEIPT*\nInv No: *${payload.invoice_no}*\nDate: ${payload.invoice_date}\nAmount: *₹${total}* (GST Inclusive)\nPayment Mode: ${payload.payment_mode}\n\nThank you for choosing ${shopName}!`;
      await sendCloudMessage(db, phone, msg, 'Invoice_Receipt');

      // Auto-trigger Google Review Booster if enabled
      if (settings.gbp_auto_review_request === 1) {
        try {
          const { generateReviewUrl, getReviewWhatsAppMessage } = require('./gbpService');
          const reviewUrl = settings.gbp_review_url || generateReviewUrl(settings.gbp_place_id, settings.gbp_cid, shopName);
          let serviceName = payload.service_name || '';
          if (!serviceName && payload.id) {
            const item = db.prepare('SELECT service_name FROM sale_items WHERE sale_id = ? LIMIT 1').get(payload.id);
            if (item) serviceName = item.service_name;
          }
          const reviewMsg = getReviewWhatsAppMessage(payload.customer_name, serviceName, reviewUrl, shopName, settings.phone);
          db.prepare(`
            INSERT INTO gbp_reviews (sale_id, customer_name, customer_phone, service_name, status)
            VALUES (?, ?, ?, ?, 'sent')
          `).run(payload.id || null, payload.customer_name || 'Customer', phone, serviceName);
          await sendCloudMessage(db, phone, reviewMsg, 'Google_Review_Request');
        } catch (e) {
          console.error('[Automation] Google Review Request auto-dispatch error:', e.message);
        }
      }
      break;
    }

    case 'queue_tally_sync': {
      const xml = buildSaleVoucherXml(payload, settings, null, db);
      enqueueSync(db, 'sale', payload.id, 'Create', xml, `SALE-${payload.id}-${payload.invoice_no}`, payload.is_demo || 0);
      break;
    }

    case 'send_renewal_whatsapp': {
      const phone = payload.customer_phone;
      if (!phone) break;
      const msg = `*${shopName} - SERVICE EXPIRATION ALERT*\nDear *${payload.customer_name}*,\nYour *${payload.service_name}* will expire on *${payload.expiry_date}*.\n\nPlease visit our center or reply here to renew on time.\n*${shopName}*`;
      await sendCloudMessage(db, phone, msg, 'Renewal_Alert');
      break;
    }

    case 'create_crm_task': {
      db.prepare(`
        INSERT INTO crm_tasks (title, customer_name, customer_phone, service_name, priority, due_date, notes)
        VALUES (?, ?, ?, ?, 'High', ?, ?)
      `).run(
        actionDef.title || `Task: ${payload.service_name}`,
        payload.customer_name,
        payload.customer_phone || payload.phone || '',
        payload.service_name || 'Portal Service',
        payload.expiry_date || null,
        payload.notes || ''
      );
      break;
    }

    case 'create_lead_from_whatsapp': {
      const phone = payload.fromPhone;
      const existing = db.prepare('SELECT id FROM crm_leads WHERE phone = ? OR phone = ?').get(phone, phone.slice(-10));
      if (!existing) {
        db.prepare(`
          INSERT INTO crm_leads (customer_name, phone, service_interested, source, notes, status, priority)
          VALUES (?, ?, 'WhatsApp Inquiry', 'WhatsApp', ?, 'New', 'Medium')
        `).run(`WhatsApp Client (${phone.slice(-4)})`, phone, `Inbound message: "${payload.bodyText}"`);
      }
      break;
    }

    default:
      console.log(`[Automation] Unknown action type: ${actionDef.action}`);
  }
}

module.exports = {
  triggerAutomation
};
