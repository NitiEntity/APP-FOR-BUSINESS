// saasBilling.js - Commercial SaaS Subscription Plans, 14-Day Trial Lifecycle,
// Sandbox Payment Gateway Checkout, Fail-Closed HMAC Webhooks & GST Subscription Invoicing (SAC 998314)
const crypto = require('node:crypto');
const { ensurePlatformSchema, logPlatformAudit } = require('./platformControl');

const SAAS_PLAN_CATALOG = {
  starter: {
    plan_code: 'starter',
    name: 'Starter Plan',
    monthly_price_inr: 499,
    annual_price_inr: 4990,
    seat_limit: 3,
    branch_limit: 1,
    trial_days: 14,
    sac_code: '998314',
    gst_rate: 18,
    features: ['POS Invoicing & GST', 'Built-in Ledger', '1 Branch, 3 Users', 'CSV/GSTR-1 Exports']
  },
  growth: {
    plan_code: 'growth',
    name: 'Growth Business Plan',
    monthly_price_inr: 1499,
    annual_price_inr: 14990,
    seat_limit: 10,
    branch_limit: 5,
    trial_days: 14,
    sac_code: '998314',
    gst_rate: 18,
    features: ['Multi-Branch (5 Branches, 10 Users)', 'CRM, Quotations & Renewals', 'WhatsApp & Lead Growth', 'Universal Accounting Connectors']
  },
  enterprise: {
    plan_code: 'enterprise',
    name: 'Enterprise Multi-Company Plan',
    monthly_price_inr: 3999,
    annual_price_inr: 39990,
    seat_limit: 100,
    branch_limit: 50,
    trial_days: 14,
    sac_code: '998314',
    gst_rate: 18,
    features: ['50 Branches, 100 Users', 'All Connectors + Signed Webhooks', 'Dedicated Support Grants & Audit Vault']
  }
};

function isLivePaymentsEnabled() {
  return process.env.LIVE_PAYMENTS_ENABLED === 'true'
    && Boolean(process.env.BILLING_WEBHOOK_SECRET)
    && Boolean(process.env.RAZORPAY_KEY_SECRET);
}

function getBillingWebhookSecret() {
  return String(process.env.BILLING_WEBHOOK_SECRET || '').trim();
}

function round2(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

function ensureBillingAndSecuritySchema(rawDb) {
  ensurePlatformSchema(rawDb);

  const subCols = rawDb.prepare("PRAGMA table_info('tenant_subscriptions')").all().map(c => c.name);
  if (!subCols.includes('cancelled_at')) {
    rawDb.exec('ALTER TABLE tenant_subscriptions ADD COLUMN cancelled_at TEXT DEFAULT NULL');
  }
  if (!subCols.includes('cancellation_reason')) {
    rawDb.exec("ALTER TABLE tenant_subscriptions ADD COLUMN cancellation_reason TEXT DEFAULT ''");
  }
  if (!subCols.includes('auto_renew')) {
    rawDb.exec('ALTER TABLE tenant_subscriptions ADD COLUMN auto_renew INTEGER NOT NULL DEFAULT 1');
  }
  if (!subCols.includes('payment_mode')) {
    rawDb.exec("ALTER TABLE tenant_subscriptions ADD COLUMN payment_mode TEXT NOT NULL DEFAULT 'sandbox'");
  }
  if (!subCols.includes('is_lifetime_free')) {
    rawDb.exec('ALTER TABLE tenant_subscriptions ADD COLUMN is_lifetime_free INTEGER NOT NULL DEFAULT 0');
  }
  if (!subCols.includes('entitlement_source')) {
    rawDb.exec("ALTER TABLE tenant_subscriptions ADD COLUMN entitlement_source TEXT NOT NULL DEFAULT 'standard'");
  }

  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS subscription_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      invoice_no TEXT UNIQUE NOT NULL,
      plan_code TEXT NOT NULL,
      billing_cycle TEXT NOT NULL DEFAULT 'monthly',
      currency_code TEXT NOT NULL DEFAULT 'INR',
      sac_code TEXT NOT NULL DEFAULT '998314',
      base_amount REAL NOT NULL DEFAULT 0.0,
      gst_rate REAL NOT NULL DEFAULT 18.0,
      cgst_amount REAL NOT NULL DEFAULT 0.0,
      sgst_amount REAL NOT NULL DEFAULT 0.0,
      igst_amount REAL NOT NULL DEFAULT 0.0,
      total_amount REAL NOT NULL DEFAULT 0.0,
      customer_gstin TEXT DEFAULT '',
      place_of_supply TEXT DEFAULT 'Assam',
      payment_gateway TEXT NOT NULL DEFAULT 'sandbox_razorpay',
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'void')),
      gateway_order_id TEXT DEFAULT '',
      gateway_payment_id TEXT DEFAULT '',
      period_start TEXT DEFAULT NULL,
      period_end TEXT DEFAULT NULL,
      paid_at TEXT DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payment_gateway_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      gateway TEXT NOT NULL DEFAULT 'razorpay',
      gateway_event_id TEXT UNIQUE NOT NULL,
      event_type TEXT NOT NULL,
      tenant_id INTEGER DEFAULT NULL,
      invoice_id INTEGER DEFAULT NULL,
      payload_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'processed',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      token_hash TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT DEFAULT NULL,
      requested_ip TEXT DEFAULT '127.0.0.1',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sub_inv_tenant ON subscription_invoices(tenant_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_prt_user ON password_reset_tokens(user_id, expires_at);

    CREATE TABLE IF NOT EXISTS saas_plan_configs (
      plan_code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      monthly_price_inr REAL NOT NULL DEFAULT 0,
      annual_price_inr REAL NOT NULL DEFAULT 0,
      seat_limit INTEGER NOT NULL DEFAULT 3,
      branch_limit INTEGER NOT NULL DEFAULT 1,
      trial_days INTEGER NOT NULL DEFAULT 14,
      sac_code TEXT NOT NULL DEFAULT '998314',
      gst_rate REAL NOT NULL DEFAULT 18,
      is_active INTEGER NOT NULL DEFAULT 1,
      features_json TEXT DEFAULT '[]',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS saas_platform_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      free_trial_enabled INTEGER NOT NULL DEFAULT 1,
      default_trial_days INTEGER NOT NULL DEFAULT 14,
      renewal_reminder_days INTEGER NOT NULL DEFAULT 5,
      public_registration_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const platSettingsCols = rawDb.prepare("PRAGMA table_info('saas_platform_settings')").all().map(c => c.name);
  if (!platSettingsCols.includes('public_registration_enabled')) {
    rawDb.exec('ALTER TABLE saas_platform_settings ADD COLUMN public_registration_enabled INTEGER NOT NULL DEFAULT 0');
  }

  const insPlan = rawDb.prepare(`
    INSERT OR IGNORE INTO saas_plan_configs (
      plan_code, name, monthly_price_inr, annual_price_inr, seat_limit, branch_limit, trial_days, sac_code, gst_rate, is_active, features_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);
  for (const p of Object.values(SAAS_PLAN_CATALOG)) {
    insPlan.run(
      p.plan_code, p.name, p.monthly_price_inr, p.annual_price_inr, p.seat_limit,
      p.branch_limit, p.trial_days, p.sac_code, p.gst_rate, JSON.stringify(p.features || [])
    );
  }
  rawDb.prepare(`
    INSERT OR IGNORE INTO saas_platform_settings (id, free_trial_enabled, default_trial_days, renewal_reminder_days, public_registration_enabled)
    VALUES (1, 1, 14, 5, 0)
  `).run();
}

function getPlanCatalog(rawDb) {
  ensureBillingAndSecuritySchema(rawDb);
  const rows = rawDb.prepare('SELECT * FROM saas_plan_configs WHERE is_active = 1 ORDER BY monthly_price_inr ASC').all();
  const map = {};
  for (const r of rows) {
    let features = [];
    try { features = JSON.parse(r.features_json || '[]'); } catch (_) {}
    map[r.plan_code] = { ...r, features };
  }
  return Object.keys(map).length > 0 ? map : { ...SAAS_PLAN_CATALOG };
}

function getPlatformBillingConfig(rawDb) {
  ensureBillingAndSecuritySchema(rawDb);
  return rawDb.prepare('SELECT id, free_trial_enabled, default_trial_days, renewal_reminder_days, updated_at FROM saas_platform_settings WHERE id = 1').get()
    || { id: 1, free_trial_enabled: 1, default_trial_days: 14, renewal_reminder_days: 5 };
}

function isPublicRegistrationEnabled(rawDb) {
  try {
    ensureBillingAndSecuritySchema(rawDb);
    const row = rawDb.prepare('SELECT public_registration_enabled FROM saas_platform_settings WHERE id = 1').get();
    return Boolean(row && Number(row.public_registration_enabled) === 1);
  } catch (_) {
    return false; // Fail-closed whenever config or column is absent
  }
}

function getPlatformAdminBillingAndSecurityConfig(rawDb) {
  ensureBillingAndSecuritySchema(rawDb);
  return rawDb.prepare(
    'SELECT id, free_trial_enabled, default_trial_days, renewal_reminder_days, public_registration_enabled, updated_at FROM saas_platform_settings WHERE id = 1'
  ).get() || { id: 1, free_trial_enabled: 1, default_trial_days: 14, renewal_reminder_days: 5, public_registration_enabled: 0 };
}

function updatePlanConfig(rawDb, actorUser, planCode, payload = {}, req = null) {
  ensureBillingAndSecuritySchema(rawDb);
  const existing = rawDb.prepare('SELECT * FROM saas_plan_configs WHERE plan_code = ?').get(planCode);
  if (!existing) throw new Error('Plan code not found');

  const name = String(payload.name || existing.name).trim();
  const monthlyPrice = payload.monthly_price_inr !== undefined ? Math.max(0, round2(payload.monthly_price_inr)) : existing.monthly_price_inr;
  const annualPrice = payload.annual_price_inr !== undefined ? Math.max(0, round2(payload.annual_price_inr)) : existing.annual_price_inr;
  const seatLimit = payload.seat_limit !== undefined ? Math.max(1, Math.min(9999, parseInt(payload.seat_limit, 10) || 1)) : existing.seat_limit;
  const branchLimit = payload.branch_limit !== undefined ? Math.max(1, Math.min(999, parseInt(payload.branch_limit, 10) || 1)) : existing.branch_limit;
  const trialDays = payload.trial_days !== undefined ? Math.max(0, Math.min(90, parseInt(payload.trial_days, 10) || 0)) : existing.trial_days;
  const isActive = payload.is_active !== undefined ? (payload.is_active ? 1 : 0) : existing.is_active;

  rawDb.prepare(`
    UPDATE saas_plan_configs
    SET name = ?, monthly_price_inr = ?, annual_price_inr = ?, seat_limit = ?, branch_limit = ?, trial_days = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
    WHERE plan_code = ?
  `).run(name, monthlyPrice, annualPrice, seatLimit, branchLimit, trialDays, isActive, planCode);

  logPlatformAudit(rawDb, {
    actorUser,
    action: 'UPDATE_SAAS_PLAN_CONFIG',
    scope: 'subscription_billing',
    details: { plan_code: planCode, monthlyPrice, annualPrice, seatLimit, branchLimit, trialDays, isActive },
    req
  });
  return rawDb.prepare('SELECT * FROM saas_plan_configs WHERE plan_code = ?').get(planCode);
}

function updatePlatformBillingConfig(rawDb, actorUser, payload = {}, req = null) {
  const cur = getPlatformAdminBillingAndSecurityConfig(rawDb);
  const freeTrialEnabled = payload.free_trial_enabled !== undefined ? (payload.free_trial_enabled ? 1 : 0) : cur.free_trial_enabled;
  const defaultTrialDays = payload.default_trial_days !== undefined ? Math.max(0, Math.min(90, parseInt(payload.default_trial_days, 10) || 0)) : cur.default_trial_days;
  const reminderDays = payload.renewal_reminder_days !== undefined ? Math.max(1, Math.min(30, parseInt(payload.renewal_reminder_days, 10) || 5)) : cur.renewal_reminder_days;
  const publicRegistrationEnabled = payload.public_registration_enabled !== undefined
    ? (payload.public_registration_enabled ? 1 : 0)
    : Number(cur.public_registration_enabled || 0);

  rawDb.prepare(`
    UPDATE saas_platform_settings
    SET free_trial_enabled = ?, default_trial_days = ?, renewal_reminder_days = ?, public_registration_enabled = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = 1
  `).run(freeTrialEnabled, defaultTrialDays, reminderDays, publicRegistrationEnabled);

  logPlatformAudit(rawDb, {
    actorUser,
    action: 'UPDATE_PLATFORM_BILLING_SETTINGS',
    scope: 'subscription_billing',
    details: { freeTrialEnabled, defaultTrialDays, reminderDays, publicRegistrationEnabled },
    req
  });
  return getPlatformAdminBillingAndSecurityConfig(rawDb);
}

function getEffectiveSubscriptionState(rawDb, tenantId) {
  ensureBillingAndSecuritySchema(rawDb);
  let sub = rawDb.prepare('SELECT * FROM tenant_subscriptions WHERE tenant_id = ?').get(tenantId);
  if (!sub) {
    return null;
  }

  const nowIso = new Date().toISOString();
  let effectiveStatus = sub.status || 'active';

  // Owner lifetime-free entitlement never expires and is exempt from recurring billing blocks
  if (Number(sub.is_lifetime_free || 0) === 1 && effectiveStatus === 'lifetime_free') {
    return {
      ...sub,
      is_lifetime_free: 1,
      effective_status: 'lifetime_free',
      trial_days_remaining: 0,
      is_write_blocked: false,
      live_payments_enabled: isLivePaymentsEnabled()
    };
  }

  if (effectiveStatus === 'trial' && sub.trial_ends_at && sub.trial_ends_at <= nowIso) {
    rawDb.prepare("UPDATE tenant_subscriptions SET status = 'expired' WHERE tenant_id = ?").run(tenantId);
    effectiveStatus = 'expired';
    sub = { ...sub, status: 'expired' };
  } else if (effectiveStatus === 'active' && sub.current_period_end && sub.current_period_end <= nowIso) {
    rawDb.prepare("UPDATE tenant_subscriptions SET status = 'past_due' WHERE tenant_id = ?").run(tenantId);
    effectiveStatus = 'past_due';
    sub = { ...sub, status: 'past_due' };
  }

  let trialDaysRemaining = 0;
  if (effectiveStatus === 'trial' && sub.trial_ends_at) {
    trialDaysRemaining = Math.max(0, Math.ceil((new Date(sub.trial_ends_at).getTime() - Date.now()) / 86400000));
  }

  let periodDaysRemaining = null;
  if (effectiveStatus === 'active' && sub.current_period_end) {
    periodDaysRemaining = Math.max(0, Math.ceil((new Date(sub.current_period_end).getTime() - Date.now()) / 86400000));
  }

  const reminderThreshold = getPlatformBillingConfig(rawDb).renewal_reminder_days || 5;
  const daysToExpiry = effectiveStatus === 'trial' ? trialDaysRemaining : periodDaysRemaining;
  const dueSoon = (daysToExpiry !== null && daysToExpiry <= reminderThreshold) || ['expired', 'past_due'].includes(effectiveStatus);
  const renewal_reminder = dueSoon
    ? {
        dueSoon: true,
        daysRemaining: daysToExpiry || 0,
        message: effectiveStatus === 'expired' || effectiveStatus === 'past_due'
          ? 'Your subscription plan needs renewal to keep adding new bills.'
          : `Your plan ends in ${daysToExpiry} day(s). Renew early to avoid interruption.`
      }
    : { dueSoon: false, daysRemaining: daysToExpiry, message: '' };

  return {
    ...sub,
    effective_status: effectiveStatus,
    trial_days_remaining: trialDaysRemaining,
    renewal_reminder,
    is_write_blocked: ['expired', 'past_due', 'cancelled', 'suspended'].includes(effectiveStatus),
    live_payments_enabled: isLivePaymentsEnabled()
  };
}

function enforceSubscriptionStanding(rawDb, tenantId, pathname, method) {
  if (!tenantId || tenantId === 1) return { allowed: true };
  // Never block auth, billing checkout/recovery, or GDPR workspace data export!
  if (
    pathname.startsWith('/api/tenant/billing') ||
    pathname === '/api/tenant/export-workspace' ||
    pathname === '/api/tenant/quotas' ||
    pathname === '/api/tenant/context' ||
    pathname.startsWith('/api/backup/') ||
    pathname.startsWith('/api/auth/')
  ) {
    return { allowed: true };
  }
  const sub = getEffectiveSubscriptionState(rawDb, tenantId);
  if (!sub || !sub.is_write_blocked) return { allowed: true };
  if (method === 'GET' || method === 'HEAD') return { allowed: true };

  return {
    allowed: false,
    status: 402,
    code: 'SUBSCRIPTION_REQUIRED',
    subscriptionStatus: sub.effective_status,
    error: `Workspace subscription is ${sub.effective_status}. Complete billing checkout to resume write operations.`
  };
}

function nextSubscriptionInvoiceNo(rawDb) {
  const d = new Date();
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  const fy = `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
  const count = rawDb.prepare('SELECT COUNT(*) as c FROM subscription_invoices').get().c;
  return `SAAS/${fy}/${String(count + 1).padStart(5, '0')}`;
}

function computeSaasGst(baseAmount, tenantState, platformHomeState = 'Assam', gstRate = 18) {
  const cleanBase = round2(baseAmount);
  const totalTax = round2((cleanBase * gstRate) / 100);
  const sameState = String(tenantState || '').trim().toLowerCase() === String(platformHomeState || 'Assam').trim().toLowerCase();
  const cgst = sameState ? round2(totalTax / 2) : 0;
  const sgst = sameState ? round2(totalTax - cgst) : 0;
  const igst = sameState ? 0 : totalTax;
  return {
    base_amount: cleanBase,
    gst_rate: gstRate,
    cgst_amount: cgst,
    sgst_amount: sgst,
    igst_amount: igst,
    total_amount: round2(cleanBase + totalTax)
  };
}

function createBillingCheckout(rawDb, tenantId, { plan_code = 'growth', billing_cycle = 'monthly', customer_gstin = '', state_name = '' } = {}) {
  ensureBillingAndSecuritySchema(rawDb);
  const catalog = getPlanCatalog(rawDb);
  const plan = catalog[plan_code];
  if (!plan) throw new Error('Invalid subscription plan code');
  const cycle = billing_cycle === 'annual' ? 'annual' : 'monthly';
  const basePrice = cycle === 'annual' ? plan.annual_price_inr : plan.monthly_price_inr;

  const tenant = rawDb.prepare('SELECT id, business_name, gstin, state_name FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  const existingSub = rawDb.prepare('SELECT status, is_lifetime_free FROM tenant_subscriptions WHERE tenant_id = ?').get(tenantId);
  if (existingSub && Number(existingSub.is_lifetime_free || 0) === 1 && existingSub.status === 'lifetime_free') {
    throw new Error('Lifetime Free Owner workspace requires no billing checkout.');
  }

  const posState = String(state_name || tenant.state_name || 'Assam').trim();
  const custGstin = String(customer_gstin || tenant.gstin || '').trim().toUpperCase();
  const tax = computeSaasGst(basePrice, posState, process.env.PLATFORM_HOME_STATE || 'Assam', plan.gst_rate);

  const invoiceNo = nextSubscriptionInvoiceNo(rawDb);
  const orderId = `ord_sbx_${crypto.randomBytes(8).toString('hex')}`;
  const startIso = new Date().toISOString();
  const durationDays = cycle === 'annual' ? 365 : 30;
  const endIso = new Date(Date.now() + durationDays * 86400000).toISOString();

  const ins = rawDb.prepare(`
    INSERT INTO subscription_invoices (
      tenant_id, invoice_no, plan_code, billing_cycle, currency_code, sac_code,
      base_amount, gst_rate, cgst_amount, sgst_amount, igst_amount, total_amount,
      customer_gstin, place_of_supply, payment_gateway, payment_status, gateway_order_id,
      period_start, period_end
    ) VALUES (?, ?, ?, ?, 'INR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
  `).run(
    tenantId, invoiceNo, plan.plan_code, cycle, plan.sac_code,
    tax.base_amount, tax.gst_rate, tax.cgst_amount, tax.sgst_amount, tax.igst_amount, tax.total_amount,
    custGstin, posState, isLivePaymentsEnabled() ? 'razorpay_live' : 'sandbox_gateway', orderId,
    startIso, endIso
  );

  const invoice = rawDb.prepare('SELECT * FROM subscription_invoices WHERE id = ?').get(ins.lastInsertRowid);
  return {
    mode: isLivePaymentsEnabled() ? 'live' : 'sandbox',
    livePaymentsEnabled: isLivePaymentsEnabled(),
    invoice,
    checkout: {
      gateway_order_id: orderId,
      amount_paise: Math.round(tax.total_amount * 100),
      currency: 'INR',
      plan_code: plan.plan_code,
      billing_cycle: cycle
    }
  };
}

function processVerifiedBillingWebhook(rawDb, rawBody, signatureHeader, explicitSecretOverride = null) {
  ensureBillingAndSecuritySchema(rawDb);
  const secret = explicitSecretOverride || getBillingWebhookSecret();
  if (!secret) {
    return { ok: false, status: 401, code: 'WEBHOOK_SECRET_NOT_CONFIGURED', error: 'Billing webhook secret not configured; fail-closed rejection.' };
  }
  const providedSig = String(signatureHeader || '').trim();
  if (!providedSig) {
    return { ok: false, status: 401, code: 'MISSING_SIGNATURE', error: 'Missing gateway webhook signature.' };
  }

  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const cleanProvided = providedSig.replace(/^sha256=/i, '').trim();
  const a = Buffer.from(cleanProvided, 'utf8');
  const b = Buffer.from(expectedHex, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, code: 'INVALID_SIGNATURE', error: 'Gateway HMAC signature mismatch.' };
  }

  let evt = null;
  try {
    evt = JSON.parse(rawBody);
  } catch (_) {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Malformed webhook JSON payload' };
  }

  const eventId = String(evt.event_id || evt.id || '').trim();
  const eventType = String(evt.event || evt.type || '').trim();
  const orderId = String(evt.gateway_order_id || evt.payload?.payment?.entity?.order_id || '').trim();
  const paymentId = String(evt.gateway_payment_id || evt.payload?.payment?.entity?.id || '').trim();
  if (!eventId || !orderId) {
    return { ok: false, status: 400, code: 'MISSING_EVENT_FIELDS', error: 'event_id and gateway_order_id are required.' };
  }

  const existingEvt = rawDb.prepare('SELECT id FROM payment_gateway_events WHERE gateway_event_id = ?').get(eventId);
  if (existingEvt) {
    return { ok: true, status: 200, idempotent: true, message: 'Duplicate gateway event safely ignored.' };
  }

  const invoice = rawDb.prepare('SELECT * FROM subscription_invoices WHERE gateway_order_id = ?').get(orderId);
  if (!invoice) {
    return { ok: false, status: 404, code: 'INVOICE_NOT_FOUND', error: `No subscription invoice matching order ${orderId}` };
  }

  const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');
  const catalog = getPlanCatalog(rawDb);
  const plan = catalog[invoice.plan_code] || catalog.growth || SAAS_PLAN_CATALOG.growth;

  rawDb.exec('BEGIN IMMEDIATE;');
  try {
    rawDb.prepare(`
      INSERT INTO payment_gateway_events (gateway, gateway_event_id, event_type, tenant_id, invoice_id, payload_hash, status)
      VALUES (?, ?, ?, ?, ?, ?, 'processed')
    `).run(invoice.payment_gateway, eventId, eventType || 'payment.captured', invoice.tenant_id, invoice.id, payloadHash);

    if (eventType === 'payment.failed') {
      rawDb.prepare("UPDATE subscription_invoices SET payment_status = 'failed', gateway_payment_id = ? WHERE id = ?").run(paymentId, invoice.id);
    } else {
      rawDb.prepare(`
        UPDATE subscription_invoices
        SET payment_status = 'paid', gateway_payment_id = ?, paid_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(paymentId || `pay_${crypto.randomBytes(6).toString('hex')}`, invoice.id);

      rawDb.prepare(`
        INSERT INTO tenant_subscriptions (tenant_id, plan_code, billing_cycle, seat_limit, branch_limit, status, current_period_end, payment_mode)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
        ON CONFLICT(tenant_id) DO UPDATE SET
          plan_code = excluded.plan_code,
          billing_cycle = excluded.billing_cycle,
          seat_limit = excluded.seat_limit,
          branch_limit = excluded.branch_limit,
          status = 'active',
          current_period_end = excluded.current_period_end,
          cancelled_at = NULL,
          cancellation_reason = ''
      `).run(
        invoice.tenant_id, plan.plan_code, invoice.billing_cycle, plan.seat_limit, plan.branch_limit,
        invoice.period_end, isLivePaymentsEnabled() ? 'live' : 'sandbox'
      );
    }
    rawDb.exec('COMMIT;');
  } catch (err) {
    try { rawDb.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  }

  logPlatformAudit(rawDb, {
    targetTenantId: invoice.tenant_id,
    action: eventType === 'payment.failed' ? 'BILLING_PAYMENT_FAILED' : 'BILLING_PAYMENT_CAPTURED',
    scope: 'subscription_billing',
    details: { invoiceNo: invoice.invoice_no, orderId, paymentId, total: invoice.total_amount }
  });

  return { ok: true, status: 200, invoiceId: invoice.id, invoiceNo: invoice.invoice_no, tenantId: invoice.tenant_id, paymentStatus: eventType === 'payment.failed' ? 'failed' : 'paid' };
}

function changeTenantSubscriptionPlan(rawDb, tenantId, { plan_code, billing_cycle = 'monthly', actorUser = null, req = null }) {
  ensureBillingAndSecuritySchema(rawDb);
  const catalog = getPlanCatalog(rawDb);
  const plan = catalog[plan_code];
  if (!plan) throw new Error('Invalid subscription plan code');

  const currentSub = rawDb.prepare('SELECT status, is_lifetime_free FROM tenant_subscriptions WHERE tenant_id = ?').get(tenantId);
  if (currentSub && Number(currentSub.is_lifetime_free || 0) === 1 && currentSub.status === 'lifetime_free') {
    throw new Error('Lifetime Free Owner workspace cannot be downgraded or billed through self-serve plans.');
  }

  const activeUsers = rawDb.prepare("SELECT COUNT(*) as c FROM users WHERE tenant_id = ? AND is_active = 1 AND platform_role = 'none'").get(tenantId).c;
  const activeBranches = rawDb.prepare('SELECT COUNT(*) as c FROM tenant_branches WHERE tenant_id = ? AND is_active = 1').get(tenantId).c;

  if (activeUsers > plan.seat_limit) {
    throw new Error(`Cannot downgrade to ${plan.name}: workspace currently uses ${activeUsers} active users exceeding ${plan.seat_limit} seat limit.`);
  }
  if (activeBranches > plan.branch_limit) {
    throw new Error(`Cannot downgrade to ${plan.name}: workspace currently uses ${activeBranches} active branches exceeding ${plan.branch_limit} branch limit.`);
  }

  const cycle = billing_cycle === 'annual' ? 'annual' : 'monthly';
  rawDb.prepare(`
    UPDATE tenant_subscriptions
    SET plan_code = ?, billing_cycle = ?, seat_limit = ?, branch_limit = ?
    WHERE tenant_id = ?
  `).run(plan.plan_code, cycle, plan.seat_limit, plan.branch_limit, tenantId);

  logPlatformAudit(rawDb, {
    actorUser,
    targetTenantId: tenantId,
    action: 'TENANT_CHANGE_PLAN',
    scope: 'subscription_billing',
    details: { plan_code: plan.plan_code, billing_cycle: cycle },
    req
  });

  return getEffectiveSubscriptionState(rawDb, tenantId);
}

function cancelTenantSubscription(rawDb, tenantId, { reason = '', actorUser = null, req = null } = {}) {
  ensureBillingAndSecuritySchema(rawDb);
  const currentSub = rawDb.prepare('SELECT status, is_lifetime_free FROM tenant_subscriptions WHERE tenant_id = ?').get(tenantId);
  if (currentSub && Number(currentSub.is_lifetime_free || 0) === 1 && currentSub.status === 'lifetime_free') {
    throw new Error('Lifetime Free Owner workspace has permanent access and cannot be cancelled via billing.');
  }
  rawDb.prepare(`
    UPDATE tenant_subscriptions
    SET status = 'cancelled', auto_renew = 0, cancelled_at = CURRENT_TIMESTAMP, cancellation_reason = ?
    WHERE tenant_id = ?
  `).run(String(reason || 'Cancelled by Business Admin').trim(), tenantId);

  logPlatformAudit(rawDb, {
    actorUser,
    targetTenantId: tenantId,
    action: 'CANCEL_SUBSCRIPTION',
    scope: 'subscription_billing',
    details: { reason },
    req
  });
  return getEffectiveSubscriptionState(rawDb, tenantId);
}

function getTenantBillingSummary(rawDb, tenantId) {
  const subscription = getEffectiveSubscriptionState(rawDb, tenantId);
  const invoices = rawDb.prepare('SELECT * FROM subscription_invoices WHERE tenant_id = ? ORDER BY id DESC LIMIT 30').all(tenantId);
  const catalog = getPlanCatalog(rawDb);

  const activeUsers = rawDb.prepare("SELECT COUNT(*) as c FROM users WHERE tenant_id = ? AND is_active = 1 AND platform_role = 'none'").get(tenantId).c;
  const activeBranches = rawDb.prepare('SELECT COUNT(*) as c FROM tenant_branches WHERE tenant_id = ? AND is_active = 1').get(tenantId).c;

  return {
    subscription,
    plans: Object.values(catalog),
    usage: {
      activeUsers,
      seatLimit: subscription?.seat_limit || 10,
      activeBranches,
      branchLimit: subscription?.branch_limit || 5
    },
    invoices,
    livePaymentsEnabled: isLivePaymentsEnabled()
  };
}

function getSmtpReadiness() {
  return {
    configured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
    hostConfigured: Boolean(process.env.SMTP_HOST),
    port: parseInt(process.env.SMTP_PORT || '587', 10) || 587,
    fromConfigured: Boolean(process.env.SMTP_FROM)
  };
}

function createPasswordResetToken(rawDb, { username, tenant_slug = '', ip = '127.0.0.1' }) {
  ensureBillingAndSecuritySchema(rawDb);
  const cleanUser = String(username || '').trim();
  const cleanSlug = String(tenant_slug || '').trim().toLowerCase();
  if (!cleanUser) return { issued: false };

  let user = null;
  if (cleanSlug) {
    user = rawDb.prepare(`
      SELECT u.id, u.tenant_id, u.username, u.is_active
      FROM users u JOIN tenants t ON u.tenant_id = t.id
      WHERE u.username = ? AND LOWER(t.slug) = ? AND u.is_active = 1 AND (u.platform_role = 'platform_admin' OR t.status = 'active')
    `).get(cleanUser, cleanSlug);
  } else {
    const matches = rawDb.prepare(`
      SELECT u.id, u.tenant_id, u.username, u.is_active
      FROM users u JOIN tenants t ON u.tenant_id = t.id
      WHERE u.username = ? AND u.is_active = 1 AND (u.platform_role = 'platform_admin' OR t.status = 'active')
      LIMIT 2
    `).all(cleanUser);
    if (matches.length === 1) user = matches[0];
  }

  if (!user) return { issued: false };

  const rawToken = 'prt_' + crypto.randomBytes(24).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 15 * 60000).toISOString();

  rawDb.prepare(`
    INSERT INTO password_reset_tokens (tenant_id, user_id, token_hash, expires_at, requested_ip)
    VALUES (?, ?, ?, ?, ?)
  `).run(user.tenant_id, user.id, tokenHash, expiresAt, String(ip || '127.0.0.1'));

  return { issued: true, userId: user.id, tenantId: user.tenant_id, expiresAt, rawToken };
}

function consumePasswordResetToken(rawDb, rawToken, newPassword, validatePasswordStrength, hashPassword) {
  ensureBillingAndSecuritySchema(rawDb);
  if (!rawToken) return { ok: false, status: 400, error: 'Reset token is required.' };
  const pwdCheck = validatePasswordStrength(newPassword || '');
  if (!pwdCheck.valid) return { ok: false, status: 400, error: pwdCheck.error };

  const tokenHash = crypto.createHash('sha256').update(String(rawToken).trim()).digest('hex');
  const nowIso = new Date().toISOString();
  const row = rawDb.prepare('SELECT * FROM password_reset_tokens WHERE token_hash = ?').get(tokenHash);
  if (!row || row.used_at || row.expires_at <= nowIso) {
    return { ok: false, status: 400, error: 'Reset token is invalid or expired.' };
  }

  const { hash, salt } = hashPassword(newPassword);
  rawDb.exec('BEGIN IMMEDIATE;');
  try {
    rawDb.prepare('UPDATE users SET password_hash = ?, salt = ?, failed_login_count = 0, locked_until = NULL, must_change_password = 0 WHERE id = ?').run(hash, salt, row.user_id);
    rawDb.prepare('UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = ?').run(row.id);
    rawDb.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    rawDb.exec('COMMIT;');
  } catch (err) {
    try { rawDb.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  }
  return { ok: true, userId: row.user_id, tenantId: row.tenant_id };
}

module.exports = {
  SAAS_PLAN_CATALOG,
  isLivePaymentsEnabled,
  getBillingWebhookSecret,
  ensureBillingAndSecuritySchema,
  getPlanCatalog,
  getPlatformBillingConfig,
  isPublicRegistrationEnabled,
  getPlatformAdminBillingAndSecurityConfig,
  updatePlanConfig,
  updatePlatformBillingConfig,
  getEffectiveSubscriptionState,
  enforceSubscriptionStanding,
  createBillingCheckout,
  processVerifiedBillingWebhook,
  changeTenantSubscriptionPlan,
  cancelTenantSubscription,
  getTenantBillingSummary,
  getSmtpReadiness,
  createPasswordResetToken,
  consumePasswordResetToken
};
