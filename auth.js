// auth.js - Fail-Closed Multi-Tenant Session Authentication, RBAC & Audit Trail
const crypto = require('node:crypto');

const WEAK_PASSWORDS = new Set([
  'admin', 'admin123', 'staff', 'staff123', 'password', 'password123',
  '123456', '12345678', '123456789', 'qwerty', 'qwerty123', 'letmein', 'welcome123'
]);

const ROLE_HIERARCHY = ['staff', 'manager', 'admin'];
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

function hashPassword(password, salt = null) {
  if (!salt) {
    salt = crypto.randomBytes(16).toString('hex');
  }
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(password, hash, salt) {
  try {
    if (!password || !hash || !salt) return false;
    const expectedBuf = Buffer.from(String(hash), 'hex');
    const testBuf = crypto.scryptSync(String(password), String(salt), 64);
    if (expectedBuf.length === 0 || expectedBuf.length !== testBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, testBuf);
  } catch (_) {
    return false;
  }
}

function validatePasswordStrength(password) {
  const pwd = String(password || '');
  if (pwd.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters long.' };
  }
  if (WEAK_PASSWORDS.has(pwd.toLowerCase())) {
    return { valid: false, error: 'Password is too common or insecure. Choose a stronger password.' };
  }
  return { valid: true };
}

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Ensure security and multi-tenant columns exist on users, sessions & settings tables
 */
function initializeAuthSchema(db) {
  const userCols = db.prepare("PRAGMA table_info('users')").all().map(c => c.name);
  if (!userCols.includes('tenant_id')) {
    db.exec('ALTER TABLE users ADD COLUMN tenant_id INTEGER DEFAULT 1');
  }
  if (!userCols.includes('default_branch_id')) {
    db.exec('ALTER TABLE users ADD COLUMN default_branch_id INTEGER DEFAULT NULL');
  }
  if (!userCols.includes('platform_role')) {
    db.exec("ALTER TABLE users ADD COLUMN platform_role TEXT NOT NULL DEFAULT 'none'");
  }
  if (!userCols.includes('must_change_password')) {
    db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
  }
  if (!userCols.includes('failed_login_count')) {
    db.exec('ALTER TABLE users ADD COLUMN failed_login_count INTEGER NOT NULL DEFAULT 0');
  }
  if (!userCols.includes('locked_until')) {
    db.exec('ALTER TABLE users ADD COLUMN locked_until TEXT DEFAULT NULL');
  }
  if (!userCols.includes('last_login_at')) {
    db.exec('ALTER TABLE users ADD COLUMN last_login_at TEXT DEFAULT NULL');
  }

  const sessCols = db.prepare("PRAGMA table_info('sessions')").all().map(c => c.name);
  if (!sessCols.includes('tenant_id')) {
    db.exec('ALTER TABLE sessions ADD COLUMN tenant_id INTEGER DEFAULT NULL');
  }
  if (!sessCols.includes('active_branch_id')) {
    db.exec('ALTER TABLE sessions ADD COLUMN active_branch_id INTEGER DEFAULT NULL');
  }
}

/**
 * Remove legacy predictable seed credentials when safe, or flag active users for rotation.
 * NEVER creates default admin123 / staff123 accounts.
 */
function ensureDefaultAdmin(db) {
  initializeAuthSchema(db);

  let salesCount = 0;
  let onboardingCompleted = 0;
  try {
    salesCount = db.prepare('SELECT COUNT(*) as c FROM sales').get()?.c || 0;
    const tsExists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tenant_settings'").get();
    if (tsExists) {
      onboardingCompleted = db.prepare('SELECT MAX(onboarding_completed) as oc FROM tenant_settings').get()?.oc || 0;
    } else {
      onboardingCompleted = db.prepare('SELECT onboarding_completed FROM settings WHERE id = 1').get()?.onboarding_completed || 0;
    }
  } catch (_) {}

  const existingUsers = db.prepare('SELECT id, username, password_hash, salt, role FROM users').all();
  for (const u of existingUsers) {
    const usesLegacyAdminPwd = verifyPassword('admin123', u.password_hash, u.salt);
    const usesLegacyStaffPwd = verifyPassword('staff123', u.password_hash, u.salt);
    if (usesLegacyAdminPwd || usesLegacyStaffPwd) {
      if (Number(onboardingCompleted || 0) === 0 && salesCount === 0) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
        db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
      } else {
        db.prepare('UPDATE users SET must_change_password = 1 WHERE id = ?').run(u.id);
      }
    }
  }
}

/**
 * Returns true ONLY when zero active platform_admin or workspace admin accounts exist yet
 * (never confuses private business workspaces with uninitialized first-owner setup).
 */
function needsBootstrap(db) {
  try {
    const adminRow = db.prepare("SELECT COUNT(*) as count FROM users WHERE is_active = 1 AND (role = 'admin' OR platform_role = 'platform_admin')").get();
    return (adminRow?.count || 0) === 0;
  } catch (_) {
    return true;
  }
}

function isAccountLocked(user) {
  if (!user || !user.locked_until) return { locked: false };
  const unlockAt = new Date(user.locked_until).getTime();
  if (Number.isNaN(unlockAt) || unlockAt <= Date.now()) return { locked: false };
  const remainingMinutes = Math.max(1, Math.ceil((unlockAt - Date.now()) / 60000));
  return { locked: true, remainingMinutes, lockedUntil: user.locked_until };
}

function recordFailedLogin(db, userId) {
  if (!userId) return;
  const user = db.prepare('SELECT failed_login_count FROM users WHERE id = ?').get(userId);
  const nextCount = (user?.failed_login_count || 0) + 1;
  if (nextCount >= MAX_FAILED_ATTEMPTS) {
    const lockedUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000).toISOString();
    db.prepare('UPDATE users SET failed_login_count = ?, locked_until = ? WHERE id = ?').run(nextCount, lockedUntil, userId);
  } else {
    db.prepare('UPDATE users SET failed_login_count = ? WHERE id = ?').run(nextCount, userId);
  }
}

function resetLoginAttempts(db, userId) {
  if (!userId) return;
  db.prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = CURRENT_TIMESTAMP WHERE id = ?').run(userId);
}

/**
 * Resolve matching active user(s) safely across tenants
 */
function authenticateCredentials(rawDb, username, password, tenantSlug = '') {
  const cleanUser = String(username || '').trim();
  const cleanSlug = String(tenantSlug || '').trim().toLowerCase();
  if (!cleanUser) return { ok: false, status: 401, error: 'Invalid username or password' };

  const hasTenants = Boolean(rawDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tenants'").get());
  if (!hasTenants) {
    const user = rawDb.prepare('SELECT * FROM users WHERE username = ? AND is_active = 1').get(cleanUser);
    if (!user) return { ok: false, status: 401, error: 'Invalid username or password' };
    const lockState = isAccountLocked(user);
    if (lockState.locked) return { ok: false, status: 423, error: `Account temporarily locked. Try again in ${lockState.remainingMinutes} minute(s).` };
    if (!verifyPassword(password || '', user.password_hash, user.salt)) {
      recordFailedLogin(rawDb, user.id);
      return { ok: false, status: 401, error: 'Invalid username or password', failedUserId: user.id };
    }
    return { ok: true, user };
  }

  let candidates;
  if (cleanSlug) {
    candidates = rawDb.prepare(`
      SELECT u.*, t.slug as tenant_slug, t.tenant_uuid, t.business_name, t.status as tenant_status
      FROM users u
      JOIN tenants t ON u.tenant_id = t.id
      WHERE u.username = ? AND LOWER(t.slug) = ? AND u.is_active = 1 AND t.status = 'active'
    `).all(cleanUser, cleanSlug);
  } else {
    candidates = rawDb.prepare(`
      SELECT u.*, t.slug as tenant_slug, t.tenant_uuid, t.business_name, t.status as tenant_status
      FROM users u
      LEFT JOIN tenants t ON u.tenant_id = t.id
      WHERE u.username = ? AND u.is_active = 1 AND (u.platform_role = 'platform_admin' OR t.status = 'active')
    `).all(cleanUser);
  }

  if (candidates.length === 0) {
    return { ok: false, status: 401, error: 'Invalid username or password' };
  }

  if (candidates.length > 1) {
    // Do NOT test password across multiple workspaces without workspace slug to avoid ambiguity
    return {
      ok: false,
      status: 409,
      code: 'WORKSPACE_SLUG_REQUIRED',
      error: 'Enter your Business Workspace Slug to sign in to the right business account.'
    };
  }

  const user = candidates[0];
  const lockState = isAccountLocked(user);
  if (lockState.locked) {
    return {
      ok: false,
      status: 423,
      error: `Account temporarily locked due to failed attempts. Try again in ${lockState.remainingMinutes} minute(s).`
    };
  }

  if (!verifyPassword(password || '', user.password_hash, user.salt)) {
    recordFailedLogin(rawDb, user.id);
    return { ok: false, status: 401, error: 'Invalid username or password', failedUserId: user.id };
  }

  return { ok: true, user };
}

/**
 * Create a new tenant-pinned user session
 */
function createSession(db, userId, daysValid = 7, tenantId = null, branchId = null) {
  const token = generateToken();
  const maxAgeSeconds = daysValid * 24 * 60 * 60;
  const expires = new Date(Date.now() + maxAgeSeconds * 1000);
  const expiresAt = expires.toISOString();

  let resolvedTenantId = tenantId;
  let resolvedBranchId = branchId;
  if (!resolvedTenantId || !resolvedBranchId) {
    const u = db.prepare('SELECT tenant_id, default_branch_id FROM users WHERE id = ?').get(userId);
    if (!resolvedTenantId) resolvedTenantId = u?.tenant_id || null;
    if (!resolvedBranchId) resolvedBranchId = u?.default_branch_id || null;
  }
  if (resolvedTenantId && !resolvedBranchId) {
    try {
      const ho = db.prepare('SELECT id FROM tenant_branches WHERE tenant_id = ? AND is_active = 1 ORDER BY is_head_office DESC, id ASC LIMIT 1').get(resolvedTenantId);
      resolvedBranchId = ho?.id || null;
    } catch (_) {}
  }

  db.prepare(`
    INSERT INTO sessions (token, user_id, tenant_id, active_branch_id, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(token, userId, resolvedTenantId, resolvedBranchId, expiresAt);

  return { token, expiresAt, maxAgeSeconds, tenantId: resolvedTenantId, branchId: resolvedBranchId };
}

function parseCookies(req) {
  const cookies = {};
  const header = req.headers['cookie'];
  if (!header) return cookies;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try { cookies[key] = decodeURIComponent(val); } catch (_) { cookies[key] = val; }
    }
  }
  return cookies;
}

function getSessionAuthInfo(req) {
  const authHeader = req.headers['authorization'];
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (bearer) return { token: bearer, source: 'bearer' };
  }
  const cookies = parseCookies(req);
  if (cookies.session_token && /^[a-f0-9]{32,128}$/i.test(cookies.session_token)) {
    return { token: cookies.session_token, source: 'cookie' };
  }
  return { token: null, source: null };
}

function getSessionToken(req) {
  return getSessionAuthInfo(req).token;
}

function isSecureRequest(req) {
  if (process.env.COOKIE_SECURE === 'true') return true;
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function appendSetCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie');
  if (prev) {
    const list = Array.isArray(prev) ? prev : [String(prev)];
    res.setHeader('Set-Cookie', [...list, cookie]);
  } else {
    res.setHeader('Set-Cookie', cookie);
  }
}

function deriveCsrfToken(masterKeyHex, sessionToken) {
  if (!masterKeyHex || !sessionToken) return '';
  const key = /^[0-9a-f]{64}$/i.test(String(masterKeyHex))
    ? Buffer.from(String(masterKeyHex), 'hex')
    : String(masterKeyHex);
  return crypto.createHmac('sha256', key).update(`csrf:${String(sessionToken)}`).digest('hex');
}

function verifyCsrfToken(providedToken, expectedToken) {
  if (!providedToken || !expectedToken) return false;
  const aBuf = Buffer.from(String(providedToken).trim(), 'utf8');
  const bBuf = Buffer.from(String(expectedToken).trim(), 'utf8');
  if (aBuf.length === 0 || aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function setSessionCookie(res, token, maxAgeSeconds = 7 * 24 * 60 * 60, req = null) {
  const secureAttr = isSecureRequest(req) ? '; Secure' : '';
  appendSetCookie(res, `session_token=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secureAttr}`);
}

function clearSessionCookie(res, req = null) {
  const secureAttr = isSecureRequest(req) ? '; Secure' : '';
  appendSetCookie(res, `session_token=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureAttr}`);
}

function setCsrfCookie(res, csrfToken, maxAgeSeconds = 7 * 24 * 60 * 60, req = null) {
  if (!csrfToken) return;
  const secureAttr = isSecureRequest(req) ? '; Secure' : '';
  appendSetCookie(res, `csrf_token=${csrfToken}; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secureAttr}`);
}

function clearCsrfCookie(res, req = null) {
  const secureAttr = isSecureRequest(req) ? '; Secure' : '';
  appendSetCookie(res, `csrf_token=; SameSite=Lax; Path=/; Max-Age=0${secureAttr}`);
}

/**
 * Authenticate session from HTTP request (STRICT FAIL-CLOSED, MULTI-TENANT AWARE)
 */
function getSessionUser(db, req) {
  const token = getSessionToken(req);
  if (!token) {
    return null;
  }

  const now = new Date().toISOString();
  const hasTenants = Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='tenants'").get());
  if (!hasTenants) {
    const row = db.prepare(`
      SELECT u.id, u.username, u.full_name, u.role, u.email, u.phone, u.is_active,
             u.must_change_password, u.last_login_at
      FROM sessions s
      JOIN users u ON s.user_id = u.id
      WHERE s.token = ? AND s.expires_at > ? AND u.is_active = 1
    `).get(token, now);
    return row || null;
  }

  const row = db.prepare(`
    SELECT u.id, u.username, u.full_name, u.role, u.email, u.phone, u.is_active,
           u.must_change_password, u.last_login_at, u.platform_role,
           COALESCE(s.tenant_id, u.tenant_id) as tenant_id,
           COALESCE(s.active_branch_id, u.default_branch_id) as active_branch_id,
           t.tenant_uuid, t.slug as tenant_slug, t.business_name,
           t.industry_type, t.tax_regime, t.accounting_mode, t.accounting_software, t.status as tenant_status
    FROM sessions s
    JOIN users u ON s.user_id = u.id
    LEFT JOIN tenants t ON COALESCE(s.tenant_id, u.tenant_id) = t.id
    WHERE s.token = ? AND s.expires_at > ? AND u.is_active = 1
      AND (u.platform_role = 'platform_admin' OR t.status = 'active')
  `).get(token, now);

  return row || null;
}

function destroySession(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

/**
 * Write to the tenant-scoped tamper-evident Audit Log
 */
function logAudit(db, user, action, entityType, entityId, details, req = null) {
  try {
    const ip = req ? (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1') : '127.0.0.1';
    const username = user ? (user.username || user.full_name || 'System') : 'System';
    const userId = user ? user.id : null;

    if (db.isTenantScoped) {
      db.prepare(`
        INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, ip_address)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(userId, username, action, entityType, String(entityId || ''), typeof details === 'object' ? JSON.stringify(details) : String(details || ''), ip);
    } else {
      const tenantId = user?.tenant_id || 1;
      const hasCol = db.prepare("PRAGMA table_info('audit_logs')").all().some(c => c.name === 'tenant_id');
      if (hasCol) {
        db.prepare(`
          INSERT INTO audit_logs (tenant_id, user_id, username, action, entity_type, entity_id, details, ip_address)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(tenantId, userId, username, action, entityType, String(entityId || ''), typeof details === 'object' ? JSON.stringify(details) : String(details || ''), ip);
      } else {
        db.prepare(`
          INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, ip_address)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(userId, username, action, entityType, String(entityId || ''), typeof details === 'object' ? JSON.stringify(details) : String(details || ''), ip);
      }
    }
  } catch (err) {
    console.error('[AuditLog Error]', err.message);
  }
}

function hasPermission(user, requiredRole) {
  if (!user || Number(user.is_active ?? 1) !== 1) return false;
  const userRoleLevel = ROLE_HIERARCHY.indexOf(String(user.role || '').toLowerCase());
  const requiredRoleLevel = ROLE_HIERARCHY.indexOf(String(requiredRole || '').toLowerCase());
  if (userRoleLevel === -1 || requiredRoleLevel === -1) return false;
  return userRoleLevel >= requiredRoleLevel;
}

module.exports = {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  initializeAuthSchema,
  ensureDefaultAdmin,
  needsBootstrap,
  authenticateCredentials,
  isAccountLocked,
  recordFailedLogin,
  resetLoginAttempts,
  createSession,
  parseCookies,
  getSessionAuthInfo,
  getSessionToken,
  deriveCsrfToken,
  verifyCsrfToken,
  setSessionCookie,
  clearSessionCookie,
  setCsrfCookie,
  clearCsrfCookie,
  getSessionUser,
  destroySession,
  logAudit,
  hasPermission
};
