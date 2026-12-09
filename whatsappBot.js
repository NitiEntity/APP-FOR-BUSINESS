// whatsappBot.js - Automated Greeting, AI Qualification Assistant & Human Takeover Engine
const { normalizePhone, sendCloudMessage } = require('./whatsappCloud');
const { calculateLeadScore } = require('./facebookService');
const { logAudit } = require('./auth');

const SERVICE_MENU_CATEGORIES = {
  '1': 'Government Services',
  '2': 'PAN & Passport',
  '3': 'Printing & Documentation',
  '4': 'Insurance & Financial Services',
  '5': 'GST & ITR',
  '6': 'Travel & Ticket Booking',
  '7': 'Vehicle Services',
  '8': 'Other Enquiries'
};

const MENU_TEXT = `Hello! 👋 Welcome to our Customer Support Desk.

Thank you for contacting us.

How can we assist you today?

1. Government Services
2. PAN & Passport
3. Printing & Documentation
4. Insurance & Financial Services
5. GST & ITR
6. Travel & Ticket Booking
7. Vehicle Services
8. Other Enquiries

Please reply with the number (1-8) of your required service.`;

function getStaffAssignmentForCategory(cat) {
  const c = (cat || '').toLowerCase();
  if (c.includes('gst') || c.includes('itr') || c.includes('financial')) return 'Senior Relationship Manager';
  if (c.includes('pan') || c.includes('passport') || c.includes('printing')) return 'Front Desk Specialist';
  if (c.includes('travel') || c.includes('ticket')) return 'Telecalling Executive';
  if (c.includes('government') || c.includes('vehicle')) return 'Online Portal Team';
  return 'WhatsApp Sales Agent';
}

function generateServiceRequestNo(db) {
  const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const prefix = `SR-${todayStr}-`;
  const latest = db.prepare("SELECT request_no FROM service_requests WHERE request_no LIKE ? ORDER BY id DESC LIMIT 1").get(`${prefix}%`);
  let seq = 1;
  if (latest && latest.request_no) {
    const parts = latest.request_no.split('-');
    const lastSeq = parseInt(parts[2], 10);
    if (!isNaN(lastSeq)) seq = lastSeq + 1;
  }
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

/**
 * Handle incoming WhatsApp message through the conversational bot
 */
async function processBotMessage(db, fromPhone, rawMessageText) {
  const normPhone = normalizePhone(fromPhone);
  const text = (rawMessageText || '').trim();
  const textUpper = text.toUpperCase();

  // 1. Immediate Compliance: STOP / START
  if (textUpper === 'STOP' || textUpper === 'UNSUBSCRIBE' || textUpper === 'OPT OUT') {
    db.prepare(`
      UPDATE customers SET consent_opt_in = 0, opt_out_date = CURRENT_TIMESTAMP
      WHERE phone = ? OR phone = ?
    `).run(normPhone, normPhone.slice(-10));
    await sendCloudMessage(db, normPhone, 'You have unsubscribed from updates. Reply START anytime to re-subscribe.');
    return { action: 'OPT_OUT' };
  }

  if (textUpper === 'START' || textUpper === 'SUBSCRIBE') {
    db.prepare(`
      UPDATE customers SET consent_opt_in = 1, consent_date = CURRENT_TIMESTAMP, opt_out_date = NULL
      WHERE phone = ? OR phone = ?
    `).run(normPhone, normPhone.slice(-10));
    await sendCloudMessage(db, normPhone, 'Thank you! You have re-subscribed to service notifications.');
    return { action: 'OPT_IN' };
  }

  // 2. Fetch or initialize conversation state
  let conv = db.prepare('SELECT * FROM whatsapp_conversations WHERE phone_number = ?').get(normPhone);
  if (!conv) {
    db.prepare(`
      INSERT INTO whatsapp_conversations (phone_number, stage, human_takeover)
      VALUES (?, 'INIT', 0)
    `).run(normPhone);
    conv = { phone_number: normPhone, stage: 'INIT', human_takeover: 0, customer_name: '', state: '', district: '', selected_service_category: '' };
  }

  // 3. Human Takeover Check: if human agent is active, pause automated bot replies
  if (conv.human_takeover === 1) {
    return { action: 'HUMAN_TAKEOVER_ACTIVE', message: 'Bot paused for human agent conversation' };
  }

  // Check Settings if bot is enabled
  const settings = db.prepare('SELECT wa_ai_bot_enabled, wa_auto_greeting, wa_auto_qualification FROM settings WHERE id = 1').get();
  if (settings?.wa_ai_bot_enabled === 0) {
    return { action: 'BOT_DISABLED' };
  }

  // 4. Conversation Flow State Machine
  // -------------------------------------------------------------
  // STAGE A: INIT or RESET -> Send Official Greeting Menu
  // -------------------------------------------------------------
  if (conv.stage === 'INIT' || textUpper === 'HI' || textUpper === 'HELLO' || textUpper === 'MENU') {
    db.prepare(`
      UPDATE whatsapp_conversations
      SET stage = 'AWAITING_SERVICE_CHOICE', last_message_at = CURRENT_TIMESTAMP
      WHERE phone_number = ?
    `).run(normPhone);

    await sendCloudMessage(db, normPhone, MENU_TEXT);
    return { action: 'SENT_MENU' };
  }

  // -------------------------------------------------------------
  // STAGE B: AWAITING_SERVICE_CHOICE -> User picks 1-8 or types category
  // -------------------------------------------------------------
  if (conv.stage === 'AWAITING_SERVICE_CHOICE') {
    let chosenCat = null;
    const cleanNum = text.replace(/[^0-9]/g, '');

    if (SERVICE_MENU_CATEGORIES[cleanNum]) {
      chosenCat = SERVICE_MENU_CATEGORIES[cleanNum];
    } else {
      for (const [k, v] of Object.entries(SERVICE_MENU_CATEGORIES)) {
        if (text.toLowerCase().includes(v.toLowerCase()) || v.toLowerCase().includes(text.toLowerCase())) {
          chosenCat = v;
          break;
        }
      }
    }

    if (chosenCat) {
      db.prepare(`
        UPDATE whatsapp_conversations
        SET selected_service_category = ?, stage = 'AWAITING_LOCATION', last_message_at = CURRENT_TIMESTAMP
        WHERE phone_number = ?
      `).run(chosenCat, normPhone);

      const reply = `Thank you! You selected *${chosenCat}*.\n\nTo provide you with the most accurate procedure and government fee schedule, which *State and District* are you contacting us from?\n*(e.g., Guwahati, Assam or Kolkata, West Bengal)*`;
      await sendCloudMessage(db, normPhone, reply);
      return { action: 'QUALIFIED_SERVICE', category: chosenCat };
    } else {
      await sendCloudMessage(db, normPhone, `Please reply with a valid option (1 to 8) to select your service, or type "MENU" to see the list again.`);
      return { action: 'INVALID_MENU_CHOICE' };
    }
  }

  // -------------------------------------------------------------
  // STAGE C: AWAITING_LOCATION -> Capture State & District
  // -------------------------------------------------------------
  if (conv.stage === 'AWAITING_LOCATION') {
    let state = 'Assam';
    let district = text;

    // Detect known states
    const indianStates = ['Assam', 'West Bengal', 'Bihar', 'Meghalaya', 'Arunachal Pradesh', 'Tripura', 'Nagaland', 'Manipur', 'Mizoram', 'Delhi', 'Maharashtra', 'Uttar Pradesh', 'Karnataka', 'Tamil Nadu'];
    for (const s of indianStates) {
      if (text.toLowerCase().includes(s.toLowerCase())) {
        state = s;
        district = text.replace(new RegExp(s, 'gi'), '').replace(/[^a-zA-Z\s]/g, '').trim() || district;
        break;
      }
    }

    db.prepare(`
      UPDATE whatsapp_conversations
      SET state = ?, district = ?, stage = 'AWAITING_DETAILS', last_message_at = CURRENT_TIMESTAMP
      WHERE phone_number = ?
    `).run(state, district, normPhone);

    const reply = `Got it! Location recorded: *${district ? district + ', ' : ''}${state}*.\n\nCould you please reply with your *Full Name* and briefly describe what you need help with?\n*(e.g., Bhargov Phukan - Need Class 3 DSC token for tender)*`;
    await sendCloudMessage(db, normPhone, reply);
    return { action: 'CAPTURED_LOCATION', state, district };
  }

  // -------------------------------------------------------------
  // STAGE D: AWAITING_DETAILS -> Name & Specific Request
  // -------------------------------------------------------------
  if (conv.stage === 'AWAITING_DETAILS') {
    let custName = text.split('-')[0].split(',')[0].trim();
    if (custName.length > 40 || custName.length < 2) custName = `WhatsApp Client (${normPhone.slice(-4)})`;
    const details = text.length > custName.length ? text.slice(custName.length).replace(/^[-,\s]+/, '').trim() : `Inquiry for ${conv.selected_service_category || 'Portal Service'}`;

    db.prepare(`
      UPDATE whatsapp_conversations
      SET customer_name = ?, notes = ?, stage = 'AWAITING_DATE', last_message_at = CURRENT_TIMESTAMP
      WHERE phone_number = ?
    `).run(custName, details, normPhone);

    const askDateReply = `Thank you, *${custName}*! 👍\n\nWhat is your *preferred appointment or completion date* for this service?\n*(e.g., "Tomorrow", "Next Monday", "2026-11-15", or "Immediate / Urgent")*`;
    await sendCloudMessage(db, normPhone, askDateReply);
    return { action: 'AWAITING_DATE', customer_name: custName, details };
  }

  // -------------------------------------------------------------
  // STAGE E: AWAITING_DATE -> Preferred Date -> Create Service Request & Lead
  // -------------------------------------------------------------
  if (conv.stage === 'AWAITING_DATE') {
    const preferredDate = text.trim();
    const custName = conv.customer_name || `WhatsApp Client (${normPhone.slice(-4)})`;
    const serviceName = conv.selected_service_category || 'Portal Service';
    const details = conv.notes || `Inquiry for ${serviceName}`;
    const assignedStaff = getStaffAssignmentForCategory(serviceName);

    // 1. Create or update customer
    let cust = db.prepare("SELECT id, name FROM customers WHERE phone = ? OR phone = ?").get(normPhone, normPhone.slice(-10));
    let custId;
    if (cust) {
      custId = cust.id;
    } else {
      const insCust = db.prepare(`
        INSERT INTO customers (name, phone, location, segment, consent_opt_in)
        VALUES (?, ?, ?, 'Portal Client', 1)
        ON CONFLICT(name) DO UPDATE SET phone = excluded.phone, consent_opt_in = 1
      `).run(custName, normPhone, conv.state || 'Assam');
      custId = insCust.lastInsertRowid;
    }

    // 2. Create or update CRM lead
    const existingLead = db.prepare('SELECT id, lead_score FROM crm_leads WHERE phone = ? OR phone = ?').get(normPhone, normPhone.slice(-10));
    let leadId;
    const { score, category } = calculateLeadScore({
      customer_name: custName,
      phone: normPhone,
      state: conv.state || 'Assam',
      service_interested: serviceName,
      urgency: preferredDate.toLowerCase().includes('urgent') || preferredDate.toLowerCase().includes('immediate') ? 'Immediate' : 'Normal'
    });

    if (existingLead) {
      leadId = existingLead.id;
      db.prepare(`
        UPDATE crm_leads
        SET customer_name = ?, service_interested = ?, state = ?, district = ?,
            lead_score = ?, lead_score_category = ?, status = 'Interested', updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(custName, serviceName, conv.state, conv.district, score, category, leadId);
    } else {
      const ins = db.prepare(`
        INSERT INTO crm_leads (
          customer_name, phone, location, state, district, service_interested, source,
          assigned_to, status, priority, expected_value, notes, lead_score, lead_score_category, consent_status
        ) VALUES (?, ?, ?, ?, ?, ?, 'WhatsApp', ?, 'Interested', 'High', 500.0, ?, ?, ?, 1)
      `).run(
        custName, normPhone, `${conv.district ? conv.district + ', ' : ''}${conv.state}`,
        conv.state, conv.district, serviceName, assignedStaff,
        `Details: ${details}. Preferred Date: ${preferredDate}`, score, category
      );
      leadId = ins.lastInsertRowid;

      db.prepare(`
        INSERT INTO crm_lead_assignments (lead_id, assigned_by, assigned_to, notes)
        VALUES (?, 'System (Auto-Assign)', ?, 'Service request intake via WhatsApp')
      `).run(leadId, assignedStaff);
    }

    // 3. Generate unique Service Request Number
    const requestNo = generateServiceRequestNo(db);
    const historyLog = [
      {
        timestamp: new Date().toISOString(),
        action: 'CREATED',
        by: 'WhatsApp Bot',
        status: 'New',
        note: `Self-service intake via WhatsApp. Preferred date: ${preferredDate}`
      }
    ];

    // 4. Insert Service Request
    const insReq = db.prepare(`
      INSERT INTO service_requests (
        request_no, customer_id, customer_name, customer_phone, service_name,
        details, preferred_date, priority, assigned_to, status, source, lead_id, history_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'New', 'WhatsApp', ?, ?)
    `).run(
      requestNo, custId, custName, normPhone, serviceName,
      details, preferredDate, score >= 70 ? 'High' : 'Normal', assignedStaff, leadId, JSON.stringify(historyLog)
    );
    const requestId = insReq.lastInsertRowid;

    // 5. Update conversation state
    db.prepare(`
      UPDATE whatsapp_conversations
      SET stage = 'SERVICE_REQUEST_ACTIVE', lead_id = ?, last_message_at = CURRENT_TIMESTAMP
      WHERE phone_number = ?
    `).run(leadId, normPhone);

    // 6. Send Confirmation Message
    const confirmationMsg = `*SERVICE REQUEST CONFIRMATION* 📑\n\n` +
      `Dear *${custName}*,\n` +
      `Your service request has been registered successfully!\n` +
      `----------------------------------------\n` +
      `Reference No: *${requestNo}*\n` +
      `Service: *${serviceName}*\n` +
      `Preferred Date: *${preferredDate}*\n` +
      `Assigned Officer: *${assignedStaff}*\n` +
      `Status: *New (In Queue)*\n` +
      `----------------------------------------\n` +
      `Our executive will review your details and contact you shortly. Reply below anytime to add documents or type "HUMAN" to connect with staff.`;

    await sendCloudMessage(db, normPhone, confirmationMsg, 'Service_Request_Confirmation');
    logAudit(db, null, 'CREATE_SERVICE_REQUEST', 'service_requests', requestId, { request_no: requestNo, customer: custName, service: serviceName });

    return { action: 'SERVICE_REQUEST_CREATED', requestNo, requestId, leadId };
  }

  // -------------------------------------------------------------
  // STAGE F: BOT_ACTIVE / SERVICE_REQUEST_ACTIVE -> FAQ or Status Check
  // -------------------------------------------------------------
  if (textUpper.startsWith('STATUS') || textUpper.startsWith('TRACK')) {
    const latestReq = db.prepare('SELECT * FROM service_requests WHERE customer_phone = ? ORDER BY id DESC LIMIT 1').get(normPhone);
    if (latestReq) {
      const statusMsg = `*SERVICE REQUEST STATUS* 🔍\n\n` +
        `Ref: *${latestReq.request_no}*\n` +
        `Service: *${latestReq.service_name}*\n` +
        `Current Status: *${latestReq.status}*\n` +
        `Assigned To: *${latestReq.assigned_to}*\n` +
        `${latestReq.internal_notes ? `Notes: ${latestReq.internal_notes}\n` : ''}` +
        `Registered on: ${latestReq.created_at.slice(0, 10)}\n\n` +
        `Need help? Type "HUMAN" to speak directly with an officer.`;
      await sendCloudMessage(db, normPhone, statusMsg);
      return { action: 'STATUS_CHECKED', requestNo: latestReq.request_no };
    }
  }

  if (textUpper === 'HUMAN' || textUpper === 'AGENT' || textUpper === 'CALL' || textUpper === 'TALK') {
    db.prepare("UPDATE whatsapp_conversations SET human_takeover = 1, stage = 'HUMAN_TAKEOVER' WHERE phone_number = ?").run(normPhone);
    await sendCloudMessage(db, normPhone, `Automated bot has been paused. An executive will respond to your messages personally shortly. 🙏`);
    return { action: 'HUMAN_TAKEOVER_INITIATED' };
  }

  // Answer FAQs using services catalog & prices
  const faqReply = generateGroundedFaqResponse(db, text, conv);
  await sendCloudMessage(db, normPhone, faqReply);
  return { action: 'AI_FAQ_REPLIED' };
}

/**
 * Generate accurate answers grounded exclusively in the business service database
 */
function generateGroundedFaqResponse(db, query, conv) {
  const qLower = query.toLowerCase();

  // Search services catalog
  const services = db.prepare(`
    SELECT name, default_gross_price, gst_rate, sac_code, category
    FROM services
    WHERE is_active = 1
  `).all();

  const matched = services.filter(s => {
    const sName = s.name.toLowerCase();
    const words = qLower.split(' ').filter(w => w.length > 2);
    return words.some(w => sName.includes(w));
  });

  if (matched.length > 0) {
    const s = matched[0];
    return `*${s.name}*\n\n` +
           `• *Standard Service Charge:* ₹${s.default_gross_price} (GST Inclusive)\n` +
           `• *Category:* ${s.category}\n` +
           `• *HSN/SAC Code:* ${s.sac_code}\n\n` +
           `To proceed with this service, reply with "YES" or share your documents directly here.`;
  }

  if (qLower.includes('document') || qLower.includes('paper') || qLower.includes('proof')) {
    return `*General Document Requirements:*\n\n` +
           `• *PAN Card:* Aadhaar Card + Mobile number for OTP.\n` +
           `• *Passport:* Aadhaar Card, PAN/Voter ID, Education/Birth Certificate.\n` +
           `• *Class 3 DSC Token:* PAN Card, Aadhaar Card, Email, Active Mobile number.\n` +
           `• *Trade License:* Municipal Holding/NOC, Rent Agreement, Utility Bill.\n` +
           `• *Certificates:* Address proof, ID copy, Passport photo.\n\n` +
           `Which service documents would you like specific guidance on?`;
  }

  if (qLower.includes('time') || qLower.includes('hour') || qLower.includes('address') || qLower.includes('where')) {
    const s = db.prepare('SELECT shop_name, address, phone, business_hours_start, business_hours_end FROM settings WHERE id = 1').get() || {};
    return `*${s.shop_name || 'Office'} Details:*\n\n` +
           `📍 *Location:* ${s.address || 'India'}\n` +
           `⏰ *Working Hours:* Monday to Saturday: ${s.business_hours_start || '09:00'} – ${s.business_hours_end || '19:00'}\n` +
           `📞 *Helpline / WhatsApp:* ${s.phone || 'Active on this chat.'}\n\n` +
           `We assist clients online and in person.`;
  }

  return `Thank you for your message! Our team has noted your question: "${query}".\n\nA representative will review and reply with full details shortly. (Type "MENU" anytime to select another service).`;
}

module.exports = {
  processBotMessage,
  SERVICE_MENU_CATEGORIES,
  MENU_TEXT,
  generateServiceRequestNo,
  getStaffAssignmentForCategory
};
