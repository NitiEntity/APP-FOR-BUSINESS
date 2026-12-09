// platformControl.js - Tier-1 Platform Governance, Subscriptions, Compliance & Consent-Gated Support Grants
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { hashPassword, validatePasswordStrength, logAudit } = require('./auth');
const { ensureMultiTenantControlTables, getTenantContext } = require('./tenantManager');
const { listBackupHistory } = require('./backup_db');

const DB_PATH = process.env.PORTAL_DB_PATH
  ? path.resolve(process.env.PORTAL_DB_PATH)
  : path.join(__dirname, 'portal_accounting.db');

const PLAN_PRESETS = {
  starter: { plan_code: 'starter', seat_limit: 3, branch_limit: 1 },
  growth: { plan_code: 'growth', seat_limit: 10, branch_limit: 5 },
  enterprise: { plan_code: 'enterprise', seat_limit: 100, branch_limit: 50 }
};

function hashGrantToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function ensurePlatformSchema(rawDb) {
  ensureMultiTenantControlTables(rawDb);

  const tenantCols = rawDb.prepare("PRAGMA table_info('tenants')").all().map(c => c.name);
  if (!tenantCols.includes('suspended_reason')) {
    rawDb.exec("ALTER TABLE tenants ADD COLUMN suspended_reason TEXT DEFAULT ''");
  }
  if (!tenantCols.includes('suspended_at')) {
    rawDb.exec("ALTER TABLE tenants ADD COLUMN suspended_at TEXT DEFAULT NULL");
  }
  if (!tenantCols.includes('retention_until')) {
    rawDb.exec("ALTER TABLE tenants ADD COLUMN retention_until TEXT DEFAULT NULL");
  }

  const grantCols = rawDb.prepare("PRAGMA table_info('tenant_support_grants')").all().map(c => c.name);
  if (!grantCols.includes('last_used_at')) {
    rawDb.exec("ALTER TABLE tenant_support_grants ADD COLUMN last_used_at TEXT DEFAULT NULL");
  }
  if (!grantCols.includes('use_count')) {
    rawDb.exec("ALTER TABLE tenant_support_grants ADD COLUMN use_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!grantCols.includes('granted_by_username')) {
    rawDb.exec("ALTER TABLE tenant_support_grants ADD COLUMN granted_by_username TEXT DEFAULT ''");
  }

  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS platform_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER DEFAULT NULL,
      actor_username TEXT NOT NULL DEFAULT 'System',
      target_tenant_id INTEGER DEFAULT NULL,
      action TEXT NOT NULL,
      scope TEXT DEFAULT 'platform',
      grant_id INTEGER DEFAULT NULL,
      details_json TEXT DEFAULT '{}',
      ip_address TEXT DEFAULT '127.0.0.1',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tenant_deletion_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      requested_by_user_id INTEGER NOT NULL,
      reason TEXT DEFAULT '',
      retention_until TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled', 'completed')),
      reviewed_by_platform_user_id INTEGER DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT DEFAULT NULL,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pal_created ON platform_audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pal_target ON platform_audit_logs(target_tenant_id);
    CREATE INDEX IF NOT EXISTS idx_tsg_tenant ON tenant_support_grants(tenant_id, expires_at);
  `);
}

function logPlatformAudit(rawDb, { actorUser = null, targetTenantId = null, action, scope = 'platform', grantId = null, details = {}, req = null }) {
  try {
    ensurePlatformSchema(rawDb);
    const ip = req ? (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1') : '127.0.0.1';
    rawDb.prepare(`
      INSERT INTO platform_audit_logs (actor_user_id, actor_username, target_tenant_id, action, scope, grant_id, details_json, ip_address)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      actorUser?.id || null,
      actorUser?.username || 'System',
      targetTenantId || null,
      String(action || 'PLATFORM_EVENT'),
      String(scope || 'platform'),
      grantId || null,
      typeof details === 'string' ? details : JSON.stringify(details || {}),
      String(ip)
    );
  } catch (_) {}
}

function getPlatformHealthSummary(rawDb) {
  ensurePlatformSchema(rawDb);
  const integrityRow = rawDb.prepare('PRAGMA integrity_check').get();
  const fkViolations = rawDb.prepare('PRAGMA foreign_key_check').all().length;
  let dbSizeBytes = 0;
  try {
    dbSizeBytes = fs.statSync(DB_PATH).size;
  } catch (_) {}

  const tenantCounts = { total: 0, active: 0, suspended: 0, archived: 0, pending_deletion: 0, template: 0 };
  const tRows = rawDb.prepare('SELECT status, COUNT(*) as c FROM tenants GROUP BY status').all();
  for (const r of tRows) {
    tenantCounts[r.status] = (tenantCounts[r.status] || 0) + r.c;
    if (r.status !== 'template') tenantCounts.total += r.c;
  }

  const nowIso = new Date().toISOString();
  const activeSessions = rawDb.prepare('SELECT COUNT(*) as c FROM sessions WHERE expires_at > ?').get(nowIso).c;
  const lockedUsers = rawDb.prepare('SELECT COUNT(*) as c FROM users WHERE locked_until IS NOT NULL AND locked_until > ?').get(nowIso).c;
  const activeGrants = rawDb.prepare('SELECT COUNT(*) as c FROM tenant_support_grants WHERE revoked_at IS NULL AND expires_at > ?').get(nowIso).c;

  let connectorSummary = [];
  try {
    connectorSummary = rawDb.prepare(`
      SELECT provider_id, status, COUNT(*) as count
      FROM sync_jobs
      GROUP BY provider_id, status
      ORDER BY provider_id ASC, status ASC
    `).all();
  } catch (_) {}

  const backups = listBackupHistory(rawDb);
  return {
    database: {
      integrity: integrityRow?.integrity_check || 'unknown',
      fkViolations,
      sizeBytes: dbSizeBytes,
      latestBackup: backups[0] || null,
      backupCount: backups.length
    },
    tenants: tenantCounts,
    security: {
      activeSessions,
      lockedUsers,
      activeSupportGrants: activeGrants
    },
    prerequisites: {
      nodeVersion: process.version,
      nodeEnv: process.env.NODE_ENV || 'development',
      hostBinding: process.env.HOST || '127.0.0.1',
      databaseEngine: 'sqlite_wal',
      postgresqlConfigured: Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith('postgres')),
      postgresqlDriverPresent: false,
      smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
      encryptionKeyEnvSet: Boolean(process.env.APP_ENCRYPTION_KEY && process.env.APP_ENCRYPTION_KEY.length === 64),
      billingWebhookSecretSet: Boolean(process.env.BILLING_WEBHOOK_SECRET),
      livePaymentsEnabled: process.env.LIVE_PAYMENTS_ENABLED === 'true' && Boolean(process.env.BILLING_WEBHOOK_SECRET) && Boolean(process.env.RAZORPAY_KEY_SECRET)
    },
    connectorTelemetry: connectorSummary
  };
}

/**
 * List tenant metadata & operational telemetry WITHOUT exposing financial figures, customer names, or ledgers.
 */
function listPlatformTenants(rawDb) {
  ensurePlatformSchema(rawDb);
  const nowIso = new Date().toISOString();
  const rows = rawDb.prepare(`
    SELECT t.id, t.tenant_uuid, t.slug, t.business_name, t.trade_name, t.country, t.state_name,
           t.industry_type, t.tax_regime, t.accounting_mode, t.accounting_software,
           t.onboarding_completed, t.status, t.suspended_reason, t.suspended_at, t.retention_until, t.created_at,
           ts.plan_code, ts.billing_cycle, ts.seat_limit, ts.branch_limit, ts.status as subscription_status,
           ts.trial_ends_at, ts.current_period_end,
           (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id AND u.is_active = 1 AND u.platform_role = 'none') as active_users,
           (SELECT COUNT(*) FROM tenant_branches b WHERE b.tenant_id = t.id AND b.is_active = 1) as active_branches,
           (SELECT COUNT(*) FROM tenant_modules m WHERE m.tenant_id = t.id AND m.is_enabled = 1) as enabled_modules,
           (SELECT COUNT(*) FROM tenant_support_grants g WHERE g.tenant_id = t.id AND g.revoked_at IS NULL AND g.expires_at > ?) as active_support_grants
    FROM tenants t
    LEFT JOIN tenant_subscriptions ts ON ts.tenant_id = t.id
    WHERE t.status != 'template'
    ORDER BY t.id DESC
  `).all(nowIso);

  return rows.map(r => {
    let failedJobs = 0;
    let openConflicts = 0;
    try {
      failedJobs = rawDb.prepare("SELECT COUNT(*) as c FROM sync_jobs WHERE tenant_id = ? AND status IN ('Failed', 'DeadLetter')").get(r.id).c;
      openConflicts = rawDb.prepare("SELECT COUNT(*) as c FROM sync_conflicts WHERE tenant_id = ? AND resolution_status = 'open'").get(r.id).c;
    } catch (_) {}
    return {
      ...r,
      telemetry: { failedJobs, openConflicts }
    };
  });
}

function getPlatformTenantMetadata(rawDb, tenantId) {
  ensurePlatformSchema(rawDb);
  const tenant = rawDb.prepare(`
    SELECT id, tenant_uuid, slug, business_name, trade_name, legal_type, country, state_name,
           industry_type, tax_regime, accounting_mode, accounting_software, onboarding_completed,
           status, suspended_reason, suspended_at, retention_until, created_at
    FROM tenants WHERE id = ?
  `).get(tenantId);
  if (!tenant || tenant.status === 'template') return null;

  const ctx = getTenantContext(rawDb, tenantId);
  const usersMeta = rawDb.prepare(`
    SELECT id, username, full_name, role, is_active, last_login_at, created_at
    FROM users WHERE tenant_id = ? AND platform_role = 'none' ORDER BY id ASC
  `).all(tenantId);
  const grantsMeta = listTenantSupportGrants(rawDb, tenantId);
  const deletionRequests = rawDb.prepare('SELECT id, reason, retention_until, status, created_at FROM tenant_deletion_requests WHERE tenant_id = ? ORDER BY id DESC').all(tenantId);

  return {
    tenant,
    subscription: ctx.subscription,
    modules: ctx.modules,
    branches: ctx.branches.map(b => ({ id: b.id, branch_code: b.branch_code, branch_name: b.branch_name, state_name: b.state_name, is_head_office: b.is_head_office })),
    users: usersMeta,
    supportGrants: grantsMeta,
    deletionRequests
  };
}

function updateTenantStatus(rawDb, actorUser, tenantId, { status, reason = '', retention_days = 30 }, req = null) {
  ensurePlatformSchema(rawDb);
  const validStatuses = ['active', 'suspended', 'archived', 'pending_deletion'];
  if (!validStatuses.includes(status)) {
    throw new Error(`Invalid status. Must be one of: ${validStatuses.join(', ')}`);
  }
  const tenant = rawDb.prepare('SELECT id, slug, status FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant || tenant.status === 'template') {
    throw new Error('Tenant not found or system template cannot be modified');
  }

  let suspendedAt = null;
  let retentionUntil = null;
  if (status === 'suspended' || status === 'archived' || status === 'pending_deletion') {
    suspendedAt = new Date().toISOString();
  }
  if (status === 'pending_deletion') {
    const days = Math.min(365, Math.max(7, parseInt(retention_days || 30, 10) || 30));
    retentionUntil = new Date(Date.now() + days * 86400000).toISOString();
  }

  rawDb.exec('BEGIN IMMEDIATE;');
  try {
    rawDb.prepare(`
      UPDATE tenants
      SET status = ?, suspended_reason = ?, suspended_at = ?, retention_until = ?
      WHERE id = ?
    `).run(status, String(reason || '').trim(), suspendedAt, retentionUntil, tenantId);

    // Revoke live tenant user sessions & support grants when tenant leaves active status
    if (status !== 'active') {
      rawDb.prepare('DELETE FROM sessions WHERE tenant_id = ?').run(tenantId);
      rawDb.prepare('UPDATE tenant_support_grants SET revoked_at = CURRENT_TIMESTAMP WHERE tenant_id = ? AND revoked_at IS NULL').run(tenantId);
      rawDb.prepare("UPDATE tenant_subscriptions SET status = ? WHERE tenant_id = ?").run(status === 'suspended' ? 'suspended' : 'cancelled', tenantId);
    } else {
      rawDb.prepare("UPDATE tenant_subscriptions SET status = 'active' WHERE tenant_id = ? AND status IN ('suspended', 'cancelled')").run(tenantId);
    }

    rawDb.exec('COMMIT;');
  } catch (err) {
    try { rawDb.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  }

  logPlatformAudit(rawDb, {
    actorUser,
    targetTenantId: tenantId,
    action: `TENANT_STATUS_${status.toUpperCase()}`,
    scope: 'tenant_lifecycle',
    details: { previousStatus: tenant.status, newStatus: status, reason, retentionUntil },
    req
  });

  return rawDb.prepare('SELECT id, slug, business_name, status, suspended_reason, suspended_at, retention_until FROM tenants WHERE id = ?').get(tenantId);
}

function updateTenantSubscription(rawDb, actorUser, tenantId, payload, req = null) {
  ensurePlatformSchema(rawDb);
  const tenant = rawDb.prepare('SELECT id, status FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant || tenant.status === 'template') {
    throw new Error('Tenant not found');
  }

  const preset = PLAN_PRESETS[payload.plan_code] || null;
  const currentSub = rawDb.prepare('SELECT * FROM tenant_subscriptions WHERE tenant_id = ?').get(tenantId) || {
    plan_code: 'growth', billing_cycle: 'monthly', seat_limit: 10, branch_limit: 5, status: 'active'
  };

  const planCode = preset ? preset.plan_code : String(payload.plan_code || currentSub.plan_code || 'growth').trim();
  const billingCycle = ['monthly', 'annual', 'lifetime'].includes(payload.billing_cycle) ? payload.billing_cycle : (currentSub.billing_cycle || 'monthly');
  const seatLimit = payload.seat_limit !== undefined ? Math.max(1, Math.min(9999, parseInt(payload.seat_limit, 10) || 1)) : (preset ? preset.seat_limit : currentSub.seat_limit);
  const branchLimit = payload.branch_limit !== undefined ? Math.max(1, Math.min(999, parseInt(payload.branch_limit, 10) || 1)) : (preset ? preset.branch_limit : currentSub.branch_limit);
  const subStatus = ['trial', 'active', 'past_due', 'suspended', 'cancelled', 'lifetime_free'].includes(payload.status) ? payload.status : (currentSub.status || 'active');
  const isLifetimeFree = subStatus === 'lifetime_free' ? 1 : 0;
  const entitlementSource = isLifetimeFree ? 'owner_grant' : 'standard';

  const subCols = rawDb.prepare("PRAGMA table_info('tenant_subscriptions')").all().map(c => c.name);
  if (!subCols.includes('is_lifetime_free')) {
    rawDb.exec('ALTER TABLE tenant_subscriptions ADD COLUMN is_lifetime_free INTEGER NOT NULL DEFAULT 0');
  }
  if (!subCols.includes('entitlement_source')) {
    rawDb.exec("ALTER TABLE tenant_subscriptions ADD COLUMN entitlement_source TEXT NOT NULL DEFAULT 'standard'");
  }
  if (!subCols.includes('payment_mode')) {
    rawDb.exec("ALTER TABLE tenant_subscriptions ADD COLUMN payment_mode TEXT NOT NULL DEFAULT 'sandbox'");
  }

  rawDb.prepare(`
    INSERT INTO tenant_subscriptions (tenant_id, plan_code, billing_cycle, seat_limit, branch_limit, status, trial_ends_at, current_period_end, is_lifetime_free, entitlement_source, payment_mode)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id) DO UPDATE SET
      plan_code = excluded.plan_code,
      billing_cycle = excluded.billing_cycle,
      seat_limit = excluded.seat_limit,
      branch_limit = excluded.branch_limit,
      status = excluded.status,
      is_lifetime_free = excluded.is_lifetime_free,
      entitlement_source = excluded.entitlement_source,
      payment_mode = excluded.payment_mode,
      trial_ends_at = CASE WHEN excluded.status = 'lifetime_free' THEN NULL ELSE COALESCE(excluded.trial_ends_at, tenant_subscriptions.trial_ends_at) END,
      current_period_end = CASE WHEN excluded.status = 'lifetime_free' THEN NULL ELSE COALESCE(excluded.current_period_end, tenant_subscriptions.current_period_end) END
  `).run(
    tenantId,
    planCode,
    billingCycle,
    seatLimit,
    branchLimit,
    subStatus,
    isLifetimeFree ? null : (payload.trial_ends_at || null),
    isLifetimeFree ? null : (payload.current_period_end || null),
    isLifetimeFree,
    entitlementSource,
    isLifetimeFree ? 'owner_exempt' : 'sandbox'
  );

  logPlatformAudit(rawDb, {
    actorUser,
    targetTenantId: tenantId,
    action: 'UPDATE_TENANT_SUBSCRIPTION',
    scope: 'subscription',
    details: { planCode, billingCycle, seatLimit, branchLimit, status: subStatus },
    req
  });

  return rawDb.prepare('SELECT * FROM tenant_subscriptions WHERE tenant_id = ?').get(tenantId);
}

function issueSupportGrant(rawDb, { tenantId, grantedByUserId, grantedByUsername = '', platformAdminUserId = null, scope = 'read_only', durationMinutes = 60, reason = '' }) {
  ensurePlatformSchema(rawDb);
  const validScope = ['read_only', 'diagnostics'].includes(scope) ? scope : 'read_only';
  const mins = Math.min(1440, Math.max(5, parseInt(durationMinutes || 60, 10) || 60));
  const rawToken = 'sg_' + crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashGrantToken(rawToken);
  const expiresAt = new Date(Date.now() + mins * 60000).toISOString();

  const ins = rawDb.prepare(`
    INSERT INTO tenant_support_grants (
      tenant_id, granted_by_user_id, granted_by_username, platform_admin_user_id,
      scope, reason, token_hash, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(tenantId, grantedByUserId, grantedByUsername, platformAdminUserId, validScope, String(reason || '').trim(), tokenHash, expiresAt);

  const grantId = Number(ins.lastInsertRowid);
  logPlatformAudit(rawDb, {
    actorUser: { id: grantedByUserId, username: grantedByUsername },
    targetTenantId: tenantId,
    action: 'ISSUE_SUPPORT_GRANT',
    scope: validScope,
    grantId,
    details: { durationMinutes: mins, reason, expiresAt }
  });

  return {
    id: grantId,
    tenant_id: tenantId,
    scope: validScope,
    reason: String(reason || '').trim(),
    expires_at: expiresAt,
    grant_token: rawToken // Returned once at creation time
  };
}

function listTenantSupportGrants(rawDb, tenantId) {
  ensurePlatformSchema(rawDb);
  const nowIso = new Date().toISOString();
  const rows = rawDb.prepare(`
    SELECT id, tenant_id, granted_by_user_id, granted_by_username, platform_admin_user_id,
           scope, reason, expires_at, revoked_at, last_used_at, use_count, created_at
    FROM tenant_support_grants
    WHERE tenant_id = ?
    ORDER BY id DESC LIMIT 30
  `).all(tenantId);

  return rows.map(g => ({
    ...g,
    effective_status: g.revoked_at ? 'revoked' : (g.expires_at <= nowIso ? 'expired' : 'active')
  }));
}

function revokeSupportGrant(rawDb, tenantId, grantId, revokedByUser = null, req = null) {
  ensurePlatformSchema(rawDb);
  const g = rawDb.prepare('SELECT id, revoked_at FROM tenant_support_grants WHERE id = ? AND tenant_id = ?').get(grantId, tenantId);
  if (!g) throw new Error('Support grant not found in this tenant workspace');

  if (!g.revoked_at) {
    rawDb.prepare('UPDATE tenant_support_grants SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ?').run(grantId, tenantId);
    logPlatformAudit(rawDb, {
      actorUser: revokedByUser,
      targetTenantId: tenantId,
      action: 'REVOKE_SUPPORT_GRANT',
      scope: 'support_consent',
      grantId,
      details: { grantId },
      req
    });
  }
  return { success: true, grantId, status: 'revoked' };
}

function verifySupportGrantToken(rawDb, rawToken, reqMethod = 'GET') {
  ensurePlatformSchema(rawDb);
  if (!rawToken || !String(rawToken).trim()) {
    return { valid: false, status: 403, code: 'SUPPORT_GRANT_REQUIRED', error: 'Explicit tenant Business Admin consent grant is required to access tenant operational data.' };
  }
  const tokenHash = hashGrantToken(String(rawToken).trim());
  const grant = rawDb.prepare(`
    SELECT g.*, t.status as tenant_status, t.slug as tenant_slug, t.business_name
    FROM tenant_support_grants g
    JOIN tenants t ON g.tenant_id = t.id
    WHERE g.token_hash = ?
  `).get(tokenHash);

  if (!grant) {
    return { valid: false, status: 403, code: 'INVALID_SUPPORT_GRANT', error: 'Support access grant token is invalid.' };
  }
  if (grant.revoked_at) {
    return { valid: false, status: 403, code: 'REVOKED_SUPPORT_GRANT', error: 'Support access grant has been revoked by the Business Admin.' };
  }
  const nowIso = new Date().toISOString();
  if (grant.expires_at <= nowIso) {
    return { valid: false, status: 403, code: 'EXPIRED_SUPPORT_GRANT', error: 'Support access grant has expired.' };
  }
  if (!['active', 'suspended'].includes(grant.tenant_status)) {
    return { valid: false, status: 403, code: 'TENANT_UNAVAILABLE', error: 'Tenant workspace is no longer active for support access.' };
  }
  if (grant.scope === 'read_only' && reqMethod !== 'GET' && reqMethod !== 'HEAD') {
    return { valid: false, status: 403, code: 'SUPPORT_GRANT_READ_ONLY', error: 'Granted support consent scope is read_only; write mutations are blocked.' };
  }

  rawDb.prepare('UPDATE tenant_support_grants SET last_used_at = CURRENT_TIMESTAMP, use_count = use_count + 1 WHERE id = ?').run(grant.id);
  return { valid: true, grant };
}

function buildTenantWorkspaceExport(rawDb, tenantId) {
  ensurePlatformSchema(rawDb);
  const ctx = getTenantContext(rawDb, tenantId);
  if (!ctx) throw new Error('Tenant not found');

  const safeTable = (sql, ...args) => {
    try { return rawDb.prepare(sql).all(...args); } catch (_) { return []; }
  };

  return {
    exported_at: new Date().toISOString(),
    export_version: 'phase5_tenant_portable_archive_v1',
    tenant: ctx.tenant,
    subscription: ctx.subscription,
    branches: ctx.branches,
    modules: ctx.modules,
    settings: safeTable('SELECT * FROM tenant_settings WHERE tenant_id = ?', tenantId)[0] || null,
    users: safeTable('SELECT id, username, full_name, role, email, phone, is_active, created_at FROM users WHERE tenant_id = ? AND platform_role = \'none\'', tenantId),
    customers: safeTable('SELECT * FROM customers WHERE tenant_id = ?', tenantId),
    services: safeTable('SELECT * FROM services WHERE tenant_id = ?', tenantId),
    sales: safeTable('SELECT * FROM sales WHERE tenant_id = ?', tenantId),
    sale_items: safeTable('SELECT * FROM sale_items WHERE tenant_id = ?', tenantId),
    purchases: safeTable('SELECT * FROM purchases WHERE tenant_id = ?', tenantId),
    customer_payments: safeTable('SELECT * FROM customer_payments WHERE tenant_id = ?', tenantId),
    supplier_payments: safeTable('SELECT * FROM supplier_payments WHERE tenant_id = ?', tenantId),
    chart_of_accounts: safeTable('SELECT * FROM chart_of_accounts WHERE tenant_id = ?', tenantId),
    financial_periods: safeTable('SELECT * FROM financial_periods WHERE tenant_id = ?', tenantId),
    journal_entries: safeTable('SELECT * FROM journal_entries WHERE tenant_id = ?', tenantId),
    journal_lines: safeTable('SELECT * FROM journal_lines WHERE tenant_id = ?', tenantId),
    credit_debit_notes: safeTable('SELECT * FROM credit_debit_notes WHERE tenant_id = ?', tenantId),
    audit_logs: safeTable('SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY id DESC LIMIT 500', tenantId)
  };
}

function requestTenantDeletion(rawDb, actorUser, tenantId, { reason = '', retention_days = 30 }, req = null) {
  ensurePlatformSchema(rawDb);
  const days = Math.min(365, Math.max(7, parseInt(retention_days || 30, 10) || 30));
  const retentionUntil = new Date(Date.now() + days * 86400000).toISOString();

  const ins = rawDb.prepare(`
    INSERT INTO tenant_deletion_requests (tenant_id, requested_by_user_id, reason, retention_until, status)
    VALUES (?, ?, ?, ?, 'scheduled')
  `).run(tenantId, actorUser.id, String(reason || '').trim(), retentionUntil);

  updateTenantStatus(rawDb, actorUser, tenantId, { status: 'pending_deletion', reason: `Business Admin deletion request: ${reason}`, retention_days: days }, req);
  logAudit(rawDb, actorUser, 'REQUEST_TENANT_DELETION', 'tenants', String(tenantId), { requestId: ins.lastInsertRowid, retentionUntil }, req);

  return { success: true, requestId: Number(ins.lastInsertRowid), retentionUntil, status: 'pending_deletion' };
}

function createPlatformAdminUser(rawDb, { username, password, full_name = 'Platform Administrator', email = '', phone = '' }) {
  ensurePlatformSchema(rawDb);
  const cleanUser = String(username || '').trim();
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(cleanUser)) {
    throw new Error('Platform admin username must be 3-32 valid characters.');
  }
  const pwdCheck = validatePasswordStrength(password || '');
  if (!pwdCheck.valid) {
    throw new Error(pwdCheck.error);
  }
  const existing = rawDb.prepare('SELECT id FROM users WHERE username = ?').get(cleanUser);
  if (existing) {
    throw new Error(`Username "${cleanUser}" already exists.`);
  }
  const { hash, salt } = hashPassword(password);
  const ins = rawDb.prepare(`
    INSERT INTO users (
      tenant_id, default_branch_id, platform_role, username, password_hash, salt,
      full_name, role, email, phone, is_active, must_change_password
    ) VALUES (1, NULL, 'platform_admin', ?, ?, ?, ?, 'admin', ?, ?, 1, 0)
  `).run(cleanUser, hash, salt, String(full_name || cleanUser).trim(), String(email || '').trim().toLowerCase(), String(phone || '').trim());

  const adminId = Number(ins.lastInsertRowid);
  logPlatformAudit(rawDb, {
    actorUser: { id: adminId, username: cleanUser },
    action: 'PROVISION_PLATFORM_ADMIN',
    scope: 'platform_security',
    details: { username: cleanUser }
  });

  return rawDb.prepare('SELECT id, tenant_id, platform_role, username, full_name, role, email, is_active, created_at FROM users WHERE id = ?').get(adminId);
}

function needsOwnerBootstrap(rawDb) {
  ensurePlatformSchema(rawDb);
  const row = rawDb.prepare("SELECT COUNT(*) as c FROM users WHERE platform_role = 'platform_admin' AND is_active = 1").get();
  return (row?.c || 0) === 0;
}

function grantOwnerLifetimeEntitlement(rawDb, tenantId, actorUser = null, req = null) {
  return updateTenantSubscription(rawDb, actorUser, tenantId, {
    plan_code: 'enterprise',
    billing_cycle: 'lifetime',
    seat_limit: 9999,
    branch_limit: 999,
    status: 'lifetime_free'
  }, req);
}

function bootstrapFirstOwner(rawDb, payload = {}, req = null) {
  ensurePlatformSchema(rawDb);
  if (!needsOwnerBootstrap(rawDb)) {
    throw new Error('Platform Owner has already been initialized.');
  }
  const {
    username,
    password,
    full_name = 'Platform Owner',
    email = '',
    phone = '',
    business_name = '',
    business_username = '',
    state_name = 'Assam',
    gst_regime = 'regular_gst',
    gstin = '',
    industry_type = 'general',
    accounting_mode = 'built_in',
    accounting_software = 'universal'
  } = payload || {};

  const platformAdmin = createPlatformAdminUser(rawDb, {
    username,
    password,
    full_name,
    email,
    phone
  });

  let ownerWorkspace = null;
  if (String(business_name || '').trim()) {
    const { provisionTenant } = require('./tenantManager');
    const bizUsername = String(business_username || `${platformAdmin.username}_biz`).trim();
    const prov = provisionTenant(rawDb, {
      business_name,
      full_name,
      username: bizUsername,
      password,
      email,
      phone,
      state_name,
      gst_regime,
      gstin,
      industry_type,
      accounting_mode,
      accounting_software
    });
    const sub = grantOwnerLifetimeEntitlement(rawDb, prov.tenant.id, platformAdmin, req);
    ownerWorkspace = {
      tenant: prov.tenant,
      branchId: prov.branchId,
      businessUser: prov.user,
      subscription: sub
    };
  }

  logPlatformAudit(rawDb, {
    actorUser: platformAdmin,
    targetTenantId: ownerWorkspace?.tenant?.id || null,
    action: 'BOOTSTRAP_FIRST_OWNER',
    scope: 'platform_security',
    details: {
      platformAdminUsername: platformAdmin.username,
      hasLifetimeWorkspace: Boolean(ownerWorkspace),
      workspaceSlug: ownerWorkspace?.tenant?.slug || null
    },
    req
  });

  return {
    platformAdmin,
    ownerWorkspace
  };
}

module.exports = {
  PLAN_PRESETS,
  ensurePlatformSchema,
  logPlatformAudit,
  getPlatformHealthSummary,
  listPlatformTenants,
  getPlatformTenantMetadata,
  updateTenantStatus,
  updateTenantSubscription,
  grantOwnerLifetimeEntitlement,
  needsOwnerBootstrap,
  bootstrapFirstOwner,
  issueSupportGrant,
  listTenantSupportGrants,
  revokeSupportGrant,
  verifySupportGrantToken,
  buildTenantWorkspaceExport,
  requestTenantDeletion,
  createPlatformAdminUser
};
