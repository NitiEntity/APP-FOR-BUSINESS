// cloud_gateway_service/server.js
// Production-Ready, Hardened Cloud Gateway Relay Server for NITI ENTITY
// Protects TallyPrime port 9000 & local Windows machine by receiving Meta webhooks
// in the cloud and buffering them for authenticated outbound pull by the local agent.
// Phase 10.2.1 Hardening: Fail-Closed HMAC, Strict Production Secret Validation & Dead-Letter Queue

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// ==============================================================
// 1. CONFIGURATION & PRODUCTION VALIDATION (FIX 2)
// ==============================================================
const PORT = parseInt(process.env.PORT || '8080', 10);
const NODE_ENV = (process.env.NODE_ENV || 'development').trim();
const IS_PRODUCTION = NODE_ENV === 'production';

function isPlaceholderSecret(val) {
  if (!val || typeof val !== 'string') return true;
  const s = val.trim().toLowerCase();
  const knownPlaceholders = [
    'niti_sync_secret_token_default',
    'niti_entity_verify_token_2026',
    'your_meta_app_secret_here',
    'placeholder',
    'change_me',
    'changeme',
    'secret',
    'test',
    'default',
    '12345678',
    'admin'
  ];
  return knownPlaceholders.some(p => s.includes(p)) || s.length < 16;
}

function validateProductionSecrets(env = process.env) {
  const isProd = (env.NODE_ENV || '').trim() === 'production';
  const errors = [];

  const fbSecret = (env.FB_APP_SECRET || '').trim();
  const waToken = (env.WA_VERIFY_TOKEN || '').trim();
  const syncToken = (env.CLOUD_SYNC_TOKEN || '').trim();

  if (isProd) {
    if (!fbSecret) {
      errors.push('FB_APP_SECRET is required in production.');
    } else if (isPlaceholderSecret(fbSecret)) {
      errors.push('FB_APP_SECRET contains an insecure default or placeholder value.');
    }

    if (!waToken) {
      errors.push('WA_VERIFY_TOKEN is required in production.');
    } else if (isPlaceholderSecret(waToken)) {
      errors.push('WA_VERIFY_TOKEN contains an insecure default or placeholder value.');
    }

    if (!syncToken) {
      errors.push('CLOUD_SYNC_TOKEN is required in production.');
    } else if (isPlaceholderSecret(syncToken)) {
      errors.push('CLOUD_SYNC_TOKEN contains an insecure default or placeholder value.');
    }
  }

  return { valid: errors.length === 0, errors };
}

// In production, enforce hard validation on boot
if (IS_PRODUCTION) {
  const validation = validateProductionSecrets(process.env);
  if (!validation.valid) {
    console.error('[FATAL] Production startup rejected due to insecure secret configuration:');
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    // Never expose secret values in stdout or logs!
    process.exit(1);
  }
}

const WA_VERIFY_TOKEN = (process.env.WA_VERIFY_TOKEN || (IS_PRODUCTION ? '' : 'test_wa_verify_token_default_12345')).trim();
const FB_VERIFY_TOKEN = (process.env.FB_VERIFY_TOKEN || WA_VERIFY_TOKEN).trim();
const FB_APP_SECRET = (process.env.FB_APP_SECRET || '').trim();
const CLOUD_SYNC_TOKEN = (process.env.CLOUD_SYNC_TOKEN || (IS_PRODUCTION ? '' : 'test_cloud_sync_token_default_12345')).trim();

// ==============================================================
// 1.1 STORAGE PATH RESOLUTION & SAFEGUARDS (PHASE 10.2.7)
// ==============================================================
function resolveAndValidateGatewayStorage(env = process.env) {
  const isProd = (env.NODE_ENV || '').trim() === 'production';
  const configuredDir = (env.GATEWAY_DATA_DIR || env.DATA_DIR || '').trim();

  let targetDir = configuredDir;

  if (isProd) {
    if (!configuredDir) {
      throw new Error('[FATAL] Storage configuration error: DATA_DIR or GATEWAY_DATA_DIR must be explicitly configured in production (e.g. DATA_DIR=/data). Silent fallback to ephemeral storage is strictly prohibited.');
    }
  } else {
    if (!targetDir) {
      targetDir = path.join(__dirname, 'data');
    }
  }

  const resolvedDir = path.resolve(targetDir);

  // Requirement 8: Prevent accidental use of the main accounting database
  const mainDbName = 'portal_accounting.db';
  if (resolvedDir.toLowerCase().endsWith(mainDbName.toLowerCase()) || path.basename(resolvedDir).toLowerCase() === mainDbName.toLowerCase()) {
    throw new Error(`[FATAL] Safety barrier violation: GATEWAY_DATA_DIR cannot target or match the main accounting database (${mainDbName}).`);
  }

  // Confirm / create directory safely when permitted
  if (!fs.existsSync(resolvedDir)) {
    try {
      fs.mkdirSync(resolvedDir, { recursive: true });
    } catch (mkdirErr) {
      throw new Error(`[FATAL] Storage directory creation failed for "${resolvedDir}": ${mkdirErr.message}`);
    }
  }

  // Confirm directory is writable
  const probeFile = path.join(resolvedDir, `.write_probe_${Date.now()}_${process.pid}.tmp`);
  try {
    fs.writeFileSync(probeFile, 'probe');
    fs.unlinkSync(probeFile);
  } catch (writeErr) {
    throw new Error(`[FATAL] Storage directory is not writable at "${resolvedDir}": ${writeErr.message}`);
  }

  // Confirm database file resolves inside the directory
  const dbFile = path.resolve(resolvedDir, 'gateway.db');
  const relativeCheck = path.relative(resolvedDir, dbFile);
  if (relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) {
    throw new Error(`[FATAL] Path traversal safety violation: Database file does not resolve inside "${resolvedDir}".`);
  }

  if (path.basename(dbFile).toLowerCase() === mainDbName.toLowerCase()) {
    throw new Error(`[FATAL] Safety barrier violation: Gateway database cannot be named ${mainDbName}.`);
  }

  return { dataDir: resolvedDir, dbFile };
}

function acquireSingleInstanceLock(dataDir) {
  const lockPath = path.join(dataDir, '.gateway_instance.lock');
  try {
    if (fs.existsSync(lockPath)) {
      const lockContent = fs.readFileSync(lockPath, 'utf8').trim();
      const existingPid = parseInt(lockContent, 10);
      if (existingPid && existingPid !== process.pid) {
        let isRunning = false;
        try {
          process.kill(existingPid, 0);
          isRunning = true;
        } catch (_) {
          isRunning = false;
        }
        if (isRunning) {
          throw new Error(`[FATAL] Multi-instance collision detected: Another gateway instance (PID ${existingPid}) is currently running with storage at "${dataDir}". SQLite single-instance requirement violated.`);
        }
      }
    }
    fs.writeFileSync(lockPath, String(process.pid), { flag: 'w' });
    return lockPath;
  } catch (err) {
    if (err.message.includes('Multi-instance collision detected')) {
      throw err;
    }
    console.warn(`[WARN] Instance lock creation: ${err.message}`);
    return null;
  }
}

function releaseSingleInstanceLock(dataDir) {
  const lockPath = path.join(dataDir, '.gateway_instance.lock');
  try {
    if (fs.existsSync(lockPath)) {
      const lockContent = fs.readFileSync(lockPath, 'utf8').trim();
      if (parseInt(lockContent, 10) === process.pid) {
        fs.unlinkSync(lockPath);
      }
    }
  } catch (_) {}
}

let storageConfig;
try {
  storageConfig = resolveAndValidateGatewayStorage(process.env);
} catch (storageErr) {
  console.error(storageErr.message);
  if (require.main === module || IS_PRODUCTION) {
    process.exit(1);
  }
  throw storageErr;
}

const DATA_DIR = storageConfig.dataDir;
const DB_FILE = storageConfig.dbFile;

// Acquire single-instance lock on storage
acquireSingleInstanceLock(DATA_DIR);

const db = new DatabaseSync(DB_FILE);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

// Graceful shutdown state tracking
let isShuttingDown = false;
let activeRequestsCount = 0;
let shutdownPromise = null;

function gracefulShutdown(signal = 'SIGTERM', graceTimeoutMs = 8000) {
  if (shutdownPromise) {
    console.log(`[SHUTDOWN] ${signal} received while shutdown is already in progress. Ignoring duplicate signal.`);
    return shutdownPromise;
  }

  isShuttingDown = true;
  console.log(`[SHUTDOWN] ${signal} received. Initiating graceful shutdown lifecycle (grace period: ${graceTimeoutMs}ms)...`);

  shutdownPromise = new Promise((resolve) => {
    const startTime = Date.now();
    const interval = setInterval(() => {
      const elapsed = Date.now() - startTime;
      if (activeRequestsCount <= 0 || elapsed >= graceTimeoutMs) {
        clearInterval(interval);

        if (server && server.listening) {
          server.close((err) => {
            if (err) console.error('[SHUTDOWN] Error closing HTTP server listener:', err.message);
            else console.log('[SHUTDOWN] HTTP listener closed.');
          });
        }

        if (activeRequestsCount > 0) {
          console.warn(`[SHUTDOWN] Grace period (${graceTimeoutMs}ms) expired with ${activeRequestsCount} active request(s). Proceeding to flush storage.`);
        } else {
          console.log('[SHUTDOWN] All active requests finished safely.');
        }

        try {
          if (db) {
            console.log('[SHUTDOWN] Checkpointing SQLite WAL...');
            db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
            console.log('[SHUTDOWN] SQLite WAL successfully checkpointed.');
            db.close();
            console.log('[SHUTDOWN] SQLite database closed.');
          }
        } catch (dbErr) {
          console.error('[SHUTDOWN] Error during database shutdown checkpoint/close:', dbErr.message);
        }

        releaseSingleInstanceLock(DATA_DIR);
        console.log('[SHUTDOWN] Graceful shutdown lifecycle completed cleanly.');
        resolve();
      }
    }, 100);
  });

  return shutdownPromise;
}

// ==============================================================
// 2. DATABASE SCHEMA INITIALIZATION & MIGRATIONS (FIX 4)
// ==============================================================
db.exec(`
  CREATE TABLE IF NOT EXISTS cloud_inbound_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_source TEXT NOT NULL, -- 'whatsapp_webhook', 'facebook_lead'
    event_id TEXT UNIQUE NOT NULL,
    payload_json TEXT NOT NULL,
    signature TEXT,
    pulled_by_local INTEGER DEFAULT 0,
    pull_count INTEGER DEFAULT 0,
    delivery_count INTEGER DEFAULT 0,
    processing_failure_count INTEGER DEFAULT 0,
    status TEXT DEFAULT 'PENDING', -- 'PENDING', 'LEASED', 'ACKNOWLEDGED', 'DEAD_LETTER'
    claim_token TEXT DEFAULT '',
    claimed_by TEXT DEFAULT '',
    lease_until TEXT,
    last_error TEXT DEFAULT '',
    last_error_at TEXT,
    dead_letter_at TEXT,
    pulled_at TEXT,
    processed_at TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_gateway_pulled ON cloud_inbound_events(pulled_by_local, status);
  CREATE INDEX IF NOT EXISTS idx_gateway_source ON cloud_inbound_events(event_source);
  CREATE INDEX IF NOT EXISTS idx_gateway_status ON cloud_inbound_events(status);

  CREATE TABLE IF NOT EXISTS rate_limit_hits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    hit_timestamp INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rate_ip ON rate_limit_hits(ip, endpoint, hit_timestamp);

  CREATE TABLE IF NOT EXISTS gateway_audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    details TEXT,
    ip TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

// Safe Migration: ensure new columns exist if migrating an existing database file
try {
  const tableInfo = db.prepare('PRAGMA table_info(cloud_inbound_events)').all();
  const colNames = new Set(tableInfo.map(c => c.name));

  if (!colNames.has('pull_count')) {
    db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN pull_count INTEGER DEFAULT 0;');
  }
  if (!colNames.has('delivery_count')) {
    db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN delivery_count INTEGER DEFAULT 0;');
  }
  if (!colNames.has('processing_failure_count')) {
    db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN processing_failure_count INTEGER DEFAULT 0;');
  }
  if (!colNames.has('status')) {
    db.exec("ALTER TABLE cloud_inbound_events ADD COLUMN status TEXT DEFAULT 'PENDING';");
  }
  if (!colNames.has('claim_token')) {
    db.exec("ALTER TABLE cloud_inbound_events ADD COLUMN claim_token TEXT DEFAULT '';");
  }
  if (!colNames.has('claimed_by')) {
    db.exec("ALTER TABLE cloud_inbound_events ADD COLUMN claimed_by TEXT DEFAULT '';");
  }
  if (!colNames.has('lease_until')) {
    db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN lease_until TEXT;');
  }
  if (!colNames.has('last_error')) {
    db.exec("ALTER TABLE cloud_inbound_events ADD COLUMN last_error TEXT DEFAULT '';");
  }
  if (!colNames.has('last_error_at')) {
    db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN last_error_at TEXT;');
  }
  if (!colNames.has('dead_letter_at')) {
    db.exec('ALTER TABLE cloud_inbound_events ADD COLUMN dead_letter_at TEXT;');
  }

  db.exec('CREATE INDEX IF NOT EXISTS idx_gateway_lease ON cloud_inbound_events(status, lease_until);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_gateway_claim ON cloud_inbound_events(claim_token);');
} catch (_) {}

// ==============================================================
// 2.1 DATABASE INTEGRITY VALIDATION & STARTUP RECOVERY (BATCH 4)
// ==============================================================
function validateDatabaseIntegrity(database) {
  try {
    const row = database.prepare('PRAGMA integrity_check(1);').get();
    const result = row?.integrity_check;
    if (result !== 'ok') {
      throw new Error(`[FATAL] Database integrity check failed: ${result}`);
    }
    return result;
  } catch (err) {
    throw new Error(`[FATAL] Database integrity check error: ${err.message}`);
  }
}

function recoverStartupState(database) {
  // Step 1: Validate database integrity on boot
  validateDatabaseIntegrity(database);

  // Step 2: Recover expired leases back to PENDING
  // Only leases whose lease_until has passed (julianday(lease_until) <= julianday('now')) are reset.
  // Active leases are preserved to avoid duplicate processing.
  // Unacknowledged events are strictly preserved; no events are deleted during recovery.
  const recoverStmt = database.prepare(`
    UPDATE cloud_inbound_events
    SET status = 'PENDING', claim_token = '', claimed_by = '', lease_until = NULL
    WHERE status = 'LEASED'
      AND lease_until IS NOT NULL
      AND julianday(lease_until) <= julianday('now')
  `);
  const recoverResult = recoverStmt.run();

  const counts = database.prepare(`
    SELECT
      SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) as pending,
      SUM(CASE WHEN status = 'LEASED' AND (lease_until IS NULL OR julianday(lease_until) > julianday('now')) THEN 1 ELSE 0 END) as active_leased,
      SUM(CASE WHEN status = 'ACKNOWLEDGED' THEN 1 ELSE 0 END) as acknowledged,
      SUM(CASE WHEN status = 'DEAD_LETTER' THEN 1 ELSE 0 END) as dead_letter,
      COUNT(*) as total
    FROM cloud_inbound_events
  `).get() || { pending: 0, active_leased: 0, acknowledged: 0, dead_letter: 0, total: 0 };

  console.log(`[STARTUP RECOVERY] Database integrity: "ok". Expired leases recovered to PENDING: ${recoverResult.changes}`);
  console.log(`[STARTUP RECOVERY] Preserved queue state: ${counts.pending || 0} pending, ${counts.active_leased || 0} active leased, ${counts.acknowledged || 0} acknowledged, ${counts.dead_letter || 0} dead-letter (Total: ${counts.total || 0})`);

  return {
    integrity: 'ok',
    recoveredExpiredLeases: recoverResult.changes,
    counts
  };
}

// Execute startup validation & recovery
try {
  recoverStartupState(db);
} catch (startupErr) {
  console.error(startupErr.message);
  if (require.main === module || IS_PRODUCTION) {
    process.exit(1);
  }
}

// ==============================================================
// 3. SECURITY & CRYPTO HELPERS (FIX 1: FAIL-CLOSED HMAC)
// ==============================================================
function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  // STRICT FAIL-CLOSED: Missing App Secret must reject requests
  if (!appSecret || typeof appSecret !== 'string' || appSecret.trim() === '') {
    return { valid: false, reason: 'FB_APP_SECRET not configured on server (fail-closed)' };
  }
  if (!signatureHeader || typeof signatureHeader !== 'string') {
    return { valid: false, reason: 'x-hub-signature-256 header missing' };
  }

  try {
    const parts = signatureHeader.split('=');
    if (parts.length !== 2 || parts[0] !== 'sha256') {
      return { valid: false, reason: 'Invalid signature algorithm (sha256 required)' };
    }

    const providedSignature = parts[1].trim();
    if (!/^[0-9a-fA-F]{64}$/.test(providedSignature)) {
      return { valid: false, reason: 'Malformed signature hex digest' };
    }

    // Compute HMAC-SHA256 digest on exact raw request body
    const hmac = crypto.createHmac('sha256', appSecret);
    const expectedDigest = hmac.update(rawBody).digest('hex');

    const expectedBuf = Buffer.from(expectedDigest, 'hex');
    const providedBuf = Buffer.from(providedSignature, 'hex');

    if (expectedBuf.length !== providedBuf.length) {
      return { valid: false, reason: 'Signature buffer length mismatch' };
    }

    // Constant-time comparison to prevent side-channel timing attacks
    const match = crypto.timingSafeEqual(expectedBuf, providedBuf);
    return { valid: match, reason: match ? 'OK' : 'HMAC mismatch' };
  } catch (err) {
    return { valid: false, reason: err.message };
  }
}

function checkRateLimit(ip, limit = 120, windowMs = 60000, endpoint = 'webhook') {
  const cleanIp = String(ip || 'unknown').split(',')[0].trim();
  const now = Date.now();
  const windowStart = now - windowMs;

  try {
    db.prepare('INSERT INTO rate_limit_hits (ip, endpoint, hit_timestamp) VALUES (?, ?, ?)').run(cleanIp, endpoint, now);
    const row = db.prepare('SELECT COUNT(*) as hit_count FROM rate_limit_hits WHERE ip = ? AND endpoint = ? AND hit_timestamp >= ?').get(cleanIp, endpoint, windowStart);

    // Probabilistic cleanup (2% chance)
    if (Math.random() < 0.02) {
      db.prepare('DELETE FROM rate_limit_hits WHERE hit_timestamp < ?').run(now - (windowMs * 5));
    }

    return (row?.hit_count || 0) <= limit;
  } catch (_) {
    return true; // Fail-open on transient DB lock
  }
}

function parseRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 5 * 1024 * 1024) { // 5MB limit
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
  });
  res.end(body);
}

function getAppSecret() {
  return (process.env.FB_APP_SECRET || FB_APP_SECRET || '').trim();
}

function getSyncToken() {
  return (process.env.CLOUD_SYNC_TOKEN || CLOUD_SYNC_TOKEN || '').trim();
}

function getWaVerifyToken() {
  return (process.env.WA_VERIFY_TOKEN || WA_VERIFY_TOKEN || '').trim();
}

function getFbVerifyToken() {
  return (process.env.FB_VERIFY_TOKEN || FB_VERIFY_TOKEN || getWaVerifyToken()).trim();
}

function authenticateAgent(req) {
  const authHeader = req.headers['authorization'] || '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  const configured = getSyncToken();
  return Boolean(configured && token && token === configured);
}

// ==============================================================
// 4. HTTP REQUEST ROUTER
// ==============================================================
const server = http.createServer(async (req, res) => {
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;
  const method = req.method;

  // Track active request count for bounded graceful shutdown
  activeRequestsCount++;
  let activeDecremented = false;
  const decrementActive = () => {
    if (!activeDecremented) {
      activeDecremented = true;
      activeRequestsCount = Math.max(0, activeRequestsCount - 1);
    }
  };
  res.on('finish', decrementActive);
  res.on('close', decrementActive);

  // If shutting down: refuse new requests and event claims
  if (isShuttingDown) {
    res.setHeader('Retry-After', '5');
    res.setHeader('Connection', 'close');
    if (pathname === '/' || pathname === '/health') {
      return sendJson(res, 503, {
        status: 'shutting_down',
        service: 'NITI ENTITY Cloud Gateway Relay',
        version: '1.0.5',
        message: 'Gateway is currently shutting down. Operations suspended.'
      });
    }
    return sendJson(res, 503, {
      error: 'Service Unavailable: Gateway is undergoing graceful shutdown',
      status: 'shutting_down'
    });
  }

  // Rate Limiting
  if (!checkRateLimit(clientIp, 300, 60000, pathname.startsWith('/api/cloud-gateway') ? 'sync' : 'webhook')) {
    return sendJson(res, 429, { error: 'Rate limit exceeded. Please retry later.' });
  }

  // -------------------------------------------------------------
  // Health & Monitoring (TASK 1: Safe storage status & non-sensitive path)
  // -------------------------------------------------------------
  if ((pathname === '/' || pathname === '/health') && method === 'GET') {
    const pendingCount = db.prepare("SELECT COUNT(*) as count FROM cloud_inbound_events WHERE pulled_by_local = 0 AND (status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now')))").get()?.count || 0;
    const leasedCount = db.prepare("SELECT COUNT(*) as count FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) > julianday('now')").get()?.count || 0;
    const deadLetterCount = db.prepare("SELECT COUNT(*) as count FROM cloud_inbound_events WHERE status = 'DEAD_LETTER'").get()?.count || 0;
    const acknowledgedCount = db.prepare("SELECT COUNT(*) as count FROM cloud_inbound_events WHERE status = 'ACKNOWLEDGED'").get()?.count || 0;
    const totalCount = db.prepare('SELECT COUNT(*) as count FROM cloud_inbound_events').get()?.count || 0;

    let dbIntegrity = 'ok';
    try {
      dbIntegrity = db.prepare('PRAGMA integrity_check(1);').get()?.integrity_check || 'ok';
    } catch (_) {
      dbIntegrity = 'unknown';
    }

    let journalMode = 'wal';
    try {
      journalMode = db.prepare('PRAGMA journal_mode;').get()?.journal_mode || 'wal';
    } catch (_) {}

    return sendJson(res, 200, {
      status: isShuttingDown ? 'shutting_down' : 'healthy',
      service: 'NITI ENTITY Cloud Gateway Relay',
      version: '1.0.5',
      uptime_seconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      storage: {
        database_file: path.basename(DB_FILE),
        journal_mode: journalMode,
        storage_writable: true,
        integrity: dbIntegrity
      },
      queue: {
        pending_events: pendingCount,
        leased_events: leasedCount,
        dead_letter_events: deadLetterCount,
        acknowledged_events: acknowledgedCount,
        total_events: totalCount
      }
    });
  }

  // -------------------------------------------------------------
  // Readiness Endpoint (GET /ready or GET /api/ready) (BATCH 4)
  // -------------------------------------------------------------
  if ((pathname === '/ready' || pathname === '/api/ready') && method === 'GET') {
    if (isShuttingDown) {
      return sendJson(res, 503, {
        status: 'not_ready',
        ready: false,
        service: 'NITI ENTITY Cloud Gateway Relay',
        reason: 'Gateway is undergoing graceful shutdown'
      });
    }

    let isDbHealthy = false;
    let integrityResult = 'unknown';
    try {
      integrityResult = db.prepare('PRAGMA integrity_check(1);').get()?.integrity_check;
      isDbHealthy = (integrityResult === 'ok');
    } catch (e) {
      isDbHealthy = false;
      integrityResult = e.message;
    }

    if (!isDbHealthy) {
      return sendJson(res, 503, {
        status: 'not_ready',
        ready: false,
        service: 'NITI ENTITY Cloud Gateway Relay',
        reason: `Database integrity check failed: ${integrityResult}`
      });
    }

    return sendJson(res, 200, {
      status: 'ready',
      ready: true,
      service: 'NITI ENTITY Cloud Gateway Relay',
      version: '1.0.5',
      storage: {
        database_file: path.basename(DB_FILE),
        writable: true,
        integrity: integrityResult
      },
      timestamp: new Date().toISOString()
    });
  }

  // -------------------------------------------------------------
  // Meta Webhook Verification Handshake (GET /api/whatsapp/webhook)
  // -------------------------------------------------------------
  if (pathname === '/api/whatsapp/webhook' && method === 'GET') {
    const mode = urlObj.searchParams.get('hub.mode');
    const token = urlObj.searchParams.get('hub.verify_token');
    const challenge = urlObj.searchParams.get('hub.challenge');

    if (mode === 'subscribe' && token && token === getWaVerifyToken()) {
      db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('WA_VERIFY_SUCCESS', 'WhatsApp Webhook verification handshake verified', ?)").run(clientIp);
      res.writeHead(200, {
        'Content-Type': 'text/plain',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(challenge);
    }

    db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('WA_VERIFY_FAILED', 'Verification token mismatch', ?)").run(clientIp);
    return sendJson(res, 403, { error: 'Webhook verification token mismatch' });
  }

  // -------------------------------------------------------------
  // Meta Webhook Verification Handshake (GET /api/facebook/webhook)
  // -------------------------------------------------------------
  if (pathname === '/api/facebook/webhook' && method === 'GET') {
    const mode = urlObj.searchParams.get('hub.mode');
    const token = urlObj.searchParams.get('hub.verify_token');
    const challenge = urlObj.searchParams.get('hub.challenge');

    if (mode === 'subscribe' && token && token === getFbVerifyToken()) {
      db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('FB_VERIFY_SUCCESS', 'Facebook Webhook verification handshake verified', ?)").run(clientIp);
      res.writeHead(200, {
        'Content-Type': 'text/plain',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(challenge);
    }

    db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('FB_VERIFY_FAILED', 'Facebook token mismatch', ?)").run(clientIp);
    return sendJson(res, 403, { error: 'Meta Facebook webhook verification failed' });
  }

  // -------------------------------------------------------------
  // Meta Inbound WhatsApp Events (POST /api/whatsapp/webhook)
  // -------------------------------------------------------------
  if (pathname === '/api/whatsapp/webhook' && method === 'POST') {
    try {
      const rawBody = await parseRawBody(req);
      const signature = req.headers['x-hub-signature-256'] || '';

      // Validate HMAC-SHA256 signature (FAIL-CLOSED)
      const sigResult = verifyMetaSignature(rawBody, signature, getAppSecret());
      if (!sigResult.valid) {
        db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('WA_SIGNATURE_FAILED', ?, ?)").run(sigResult.reason, clientIp);
        return sendJson(res, 401, { error: `Invalid Meta signature: ${sigResult.reason}` });
      }

      const eventId = `WA_EVT_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      db.prepare(`
        INSERT INTO cloud_inbound_events (event_source, event_id, payload_json, signature, pulled_by_local, pull_count, delivery_count, processing_failure_count, status)
        VALUES ('whatsapp_webhook', ?, ?, ?, 0, 0, 0, 0, 'PENDING')
      `).run(eventId, rawBody, signature);

      return sendJson(res, 200, { status: 'EVENT_RECEIVED', event_id: eventId });
    } catch (err) {
      db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('WA_INGEST_ERROR', ?, ?)").run(err.message, clientIp);
      return sendJson(res, 500, { error: 'Internal ingestion error' });
    }
  }

  // -------------------------------------------------------------
  // Meta Inbound Facebook Leads (POST /api/facebook/webhook)
  // -------------------------------------------------------------
  if (pathname === '/api/facebook/webhook' && method === 'POST') {
    try {
      const rawBody = await parseRawBody(req);
      const signature = req.headers['x-hub-signature-256'] || '';

      // Validate HMAC-SHA256 signature (FAIL-CLOSED)
      const sigResult = verifyMetaSignature(rawBody, signature, getAppSecret());
      if (!sigResult.valid) {
        db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('FB_SIGNATURE_FAILED', ?, ?)").run(sigResult.reason, clientIp);
        return sendJson(res, 401, { error: `Invalid Meta signature: ${sigResult.reason}` });
      }

      const eventId = `FB_EVT_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      db.prepare(`
        INSERT INTO cloud_inbound_events (event_source, event_id, payload_json, signature, pulled_by_local, pull_count, delivery_count, processing_failure_count, status)
        VALUES ('facebook_lead', ?, ?, ?, 0, 0, 0, 0, 'PENDING')
      `).run(eventId, rawBody, signature);

      return sendJson(res, 200, { status: 'EVENT_RECEIVED', event_id: eventId });
    } catch (err) {
      db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('FB_INGEST_ERROR', ?, ?)").run(err.message, clientIp);
      return sendJson(res, 500, { error: 'Internal ingestion error' });
    }
  }

  // -------------------------------------------------------------
  // Local Agent Outbound Event Pull (GET /api/cloud-gateway/events)
  // Phase 10.2.2 RD-01: Atomic 60-Second Visibility Lease & Claim Token
  // -------------------------------------------------------------
  if (pathname === '/api/cloud-gateway/events' && method === 'GET') {
    if (!authenticateAgent(req)) {
      return sendJson(res, 401, { error: 'Unauthorized: Invalid cloud sync bearer token' });
    }

    const limit = Math.min(parseInt(urlObj.searchParams.get('limit') || '25', 10), 100);
    const leaseSeconds = Math.max(1, Math.min(parseInt(urlObj.searchParams.get('lease_seconds') || '60', 10), 600));
    const workerId = (urlObj.searchParams.get('worker_id') || req.headers['x-worker-id'] || clientIp).trim();

    // Atomic claim within SQLite transaction
    db.exec('BEGIN IMMEDIATE;');
    let claimedEvents = [];
    try {
      // Find candidate unacknowledged events that are PENDING or have an EXPIRED lease
      // Exclude DEAD_LETTER events and events with >= 5 genuine processing failures
      // Phase 10.2.5: Sub-second precision julianday(lease_until) <= julianday('now')
      const candidates = db.prepare(`
        SELECT id, event_source, event_id, payload_json, signature, delivery_count, processing_failure_count, created_at
        FROM cloud_inbound_events
        WHERE pulled_by_local = 0
          AND status != 'DEAD_LETTER'
          AND processing_failure_count < 5
          AND (
            status = 'PENDING'
            OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now'))
          )
        ORDER BY id ASC LIMIT ?
      `).all(limit);

      const now = Date.now();
      const leaseUntilIso = new Date(now + (leaseSeconds * 1000)).toISOString();

      const claimStmt = db.prepare(`
        UPDATE cloud_inbound_events
        SET status = 'LEASED',
            claim_token = ?,
            claimed_by = ?,
            lease_until = ?,
            delivery_count = delivery_count + 1,
            pull_count = pull_count + 1,
            pulled_at = CURRENT_TIMESTAMP
        WHERE id = ? AND (
          status = 'PENDING'
          OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now'))
        )
      `);

      for (const evt of candidates) {
        const token = crypto.randomUUID();
        const resClaim = claimStmt.run(token, workerId, leaseUntilIso, evt.id);
        if (resClaim.changes > 0) {
          claimedEvents.push({
            id: evt.id,
            event_source: evt.event_source,
            event_id: evt.event_id,
            payload_json: evt.payload_json,
            signature: evt.signature,
            delivery_count: evt.delivery_count + 1,
            processing_failure_count: evt.processing_failure_count,
            claim_token: token,
            claimed_by: workerId,
            lease_until: leaseUntilIso,
            created_at: evt.created_at
          });
        }
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      return sendJson(res, 500, { error: 'Failed to claim events', details: err.message });
    }

    if (claimedEvents.length > 0) {
      db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('EVENTS_CLAIMED', ?, ?)").run(
        `Worker ${workerId} claimed ${claimedEvents.length} event(s) with ${leaseSeconds}s visibility lease`,
        clientIp
      );
    }

    return sendJson(res, 200, {
      success: true,
      count: claimedEvents.length,
      events: claimedEvents
    });
  }

  // -------------------------------------------------------------
  // Local Agent Event Acknowledgment (POST /api/cloud-gateway/ack)
  // Phase 10.2.2 RD-01: Validates Claim Token, Idempotent, Rejects Superseded
  // -------------------------------------------------------------
  if (pathname === '/api/cloud-gateway/ack' && method === 'POST') {
    if (!authenticateAgent(req)) {
      return sendJson(res, 401, { error: 'Unauthorized: Invalid cloud sync bearer token' });
    }

    try {
      const rawBody = await parseRawBody(req);
      const b = JSON.parse(rawBody || '{}');

      let claims = [];
      if (Array.isArray(b.claims)) {
        claims = b.claims;
      } else if (b.id && b.claim_token) {
        claims = [{ id: b.id, claim_token: b.claim_token }];
      } else if (Array.isArray(b.eventIds)) {
        claims = b.eventIds.map(id => ({ id, claim_token: null }));
      }

      if (claims.length === 0) {
        return sendJson(res, 200, { success: true, acknowledged: 0, rejected: 0 });
      }

      let acknowledgedCount = 0;
      let rejectedCount = 0;
      let alreadyAcknowledgedCount = 0;
      const rejections = [];

      for (const claim of claims) {
        const id = claim.id;
        const token = claim.claim_token;

        const row = db.prepare('SELECT id, event_id, status, claim_token, lease_until FROM cloud_inbound_events WHERE id = ? OR event_id = ?').get(id, String(id));

        if (!row) {
          rejectedCount++;
          rejections.push({ id, reason: 'Event not found' });
          continue;
        }

        // Harmless duplicate acknowledgment: already acknowledged
        if (row.status === 'ACKNOWLEDGED') {
          alreadyAcknowledgedCount++;
          acknowledgedCount++;
          continue;
        }

        // If claim token is provided, strictly enforce matching token
        if (token) {
          if (row.claim_token !== token) {
            rejectedCount++;
            rejections.push({ id, reason: 'Invalid or superseded claim token' });
            continue;
          }
          if (row.status !== 'LEASED') {
            rejectedCount++;
            rejections.push({ id, reason: `Cannot acknowledge event in status: ${row.status}` });
            continue;
          }

          const resUpdate = db.prepare(`
            UPDATE cloud_inbound_events
            SET pulled_by_local = 1,
                status = 'ACKNOWLEDGED',
                processed_at = CURRENT_TIMESTAMP
            WHERE id = ? AND claim_token = ? AND status = 'LEASED'
          `).run(row.id, token);

          if (resUpdate.changes > 0) {
            acknowledgedCount++;
          } else {
            rejectedCount++;
            rejections.push({ id, reason: 'Acknowledgment write failed' });
          }
        } else {
          // Legacy fallback without claim_token
          const resUpdate = db.prepare(`
            UPDATE cloud_inbound_events
            SET pulled_by_local = 1,
                status = 'ACKNOWLEDGED',
                processed_at = CURRENT_TIMESTAMP
            WHERE id = ? AND status != 'DEAD_LETTER'
          `).run(row.id);

          if (resUpdate.changes > 0) {
            acknowledgedCount++;
          } else {
            rejectedCount++;
          }
        }
      }

      if (acknowledgedCount > 0) {
        db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('EVENTS_ACKNOWLEDGED', ?, ?)").run(
          `Acknowledged ${acknowledgedCount} event(s) (${alreadyAcknowledgedCount} already acked, ${rejectedCount} rejected)`,
          clientIp
        );
      }

      return sendJson(res, 200, {
        success: true,
        acknowledged: acknowledgedCount,
        rejected: rejectedCount,
        already_acknowledged: alreadyAcknowledgedCount,
        rejections
      });
    } catch (err) {
      return sendJson(res, 400, { error: 'Invalid JSON body', details: err.message });
    }
  }

  // -------------------------------------------------------------
  // Local Agent Failure Report (NACK) (POST /api/cloud-gateway/nack)
  // Phase 10.2.4: Strict Claim-Token Validation, Atomic Race Protection & Non-Leased Protection
  // -------------------------------------------------------------
  if (pathname === '/api/cloud-gateway/nack' && method === 'POST') {
    if (!authenticateAgent(req)) {
      return sendJson(res, 401, { error: 'Unauthorized: Invalid cloud sync bearer token' });
    }

    try {
      const rawBody = await parseRawBody(req);
      const b = JSON.parse(rawBody || '{}');

      let failures = [];
      if (Array.isArray(b.failures)) {
        failures = b.failures;
      } else if (b.id !== undefined && b.id !== null) {
        failures = [{ id: b.id, claim_token: b.claim_token, error: b.error || 'Unknown processing failure' }];
      }

      if (failures.length === 0) {
        return sendJson(res, 400, { error: 'Missing failure information' });
      }

      let nackedCount = 0;
      let quarantinedCount = 0;
      let rejectedCount = 0;
      const results = [];

      for (const f of failures) {
        const id = f.id;
        const rawToken = f.claim_token;
        const token = (typeof rawToken === 'string') ? rawToken.trim() : '';
        const errDesc = String(f.error || 'Local processing error').slice(0, 1000);

        // Strict Rules 2 & 3: Valid ID and non-empty claim_token string required
        if (!id || !token) {
          rejectedCount++;
          results.push({ id, success: false, reason: 'claim_token is required and must be a non-empty string' });
          continue;
        }

        db.exec('BEGIN IMMEDIATE;');
        try {
          const row = db.prepare('SELECT id, event_id, status, claim_token, lease_until, processing_failure_count FROM cloud_inbound_events WHERE id = ? OR event_id = ?').get(id, String(id));

          // Strict Rule 4: Event must exist
          if (!row) {
            db.exec('ROLLBACK;');
            rejectedCount++;
            results.push({ id, success: false, reason: 'Event not found' });
            continue;
          }

          // Strict Rule 5: Status must be LEASED
          if (row.status !== 'LEASED') {
            db.exec('ROLLBACK;');
            rejectedCount++;
            results.push({ id, success: false, reason: `Cannot NACK event in status: ${row.status}` });
            continue;
          }

          // Strict Rules 6 & 8: Token must match active claim token exactly (not superseded)
          if (row.claim_token !== token) {
            db.exec('ROLLBACK;');
            rejectedCount++;
            results.push({ id, success: false, reason: 'Invalid or superseded claim token' });
            continue;
          }

          // Strict Rule 7: Claim must not have expired (normalized UTC comparison)
          const now = Date.now();
          const expiryTime = row.lease_until ? new Date(row.lease_until).getTime() : 0;
          if (expiryTime <= now) {
            db.exec('ROLLBACK;');
            rejectedCount++;
            results.push({ id, success: false, reason: 'Claim token has expired' });
            continue;
          }

          const newFailureCount = row.processing_failure_count + 1;

          if (newFailureCount >= 5) {
            // Quarantine to DEAD_LETTER strictly on 5th genuine processing failure
            const resUpdate = db.prepare(`
              UPDATE cloud_inbound_events
              SET status = 'DEAD_LETTER',
                  processing_failure_count = ?,
                  last_error = ?,
                  last_error_at = CURRENT_TIMESTAMP,
                  dead_letter_at = CURRENT_TIMESTAMP,
                  claim_token = '',
                  lease_until = NULL
              WHERE id = ? AND status = 'LEASED' AND claim_token = ?
            `).run(newFailureCount, `Quarantined: Exceeded maximum processing failures (5). Last error: ${errDesc}`, row.id, token);

            if (resUpdate.changes > 0) {
              db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('DEAD_LETTER_QUARANTINE', ?, ?)").run(
                `Quarantined event ${row.event_id} (ID: ${row.id}) after 5 genuine processing failures. Error: ${errDesc}`,
                clientIp
              );
              quarantinedCount++;
              results.push({ id: row.id, event_id: row.event_id, status: 'DEAD_LETTER', processing_failure_count: newFailureCount });
            } else {
              rejectedCount++;
              results.push({ id: row.id, success: false, reason: 'Concurrent state change during NACK' });
            }
          } else {
            // Reset to PENDING for subsequent redelivery attempt
            const resUpdate = db.prepare(`
              UPDATE cloud_inbound_events
              SET status = 'PENDING',
                  processing_failure_count = ?,
                  last_error = ?,
                  last_error_at = CURRENT_TIMESTAMP,
                  claim_token = '',
                  lease_until = NULL
              WHERE id = ? AND status = 'LEASED' AND claim_token = ?
            `).run(newFailureCount, errDesc, row.id, token);

            if (resUpdate.changes > 0) {
              db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('EVENT_PROCESSING_FAILURE', ?, ?)").run(
                `Recorded genuine processing failure ${newFailureCount}/5 for event ${row.event_id} (ID: ${row.id}). Error: ${errDesc}`,
                clientIp
              );
              nackedCount++;
              results.push({ id: row.id, event_id: row.event_id, status: 'PENDING', processing_failure_count: newFailureCount });
            } else {
              rejectedCount++;
              results.push({ id: row.id, success: false, reason: 'Concurrent state change during NACK' });
            }
          }

          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          rejectedCount++;
          results.push({ id, success: false, reason: err.message });
        }
      }

      return sendJson(res, 200, {
        success: true,
        nacked: nackedCount,
        quarantined: quarantinedCount,
        rejected: rejectedCount,
        results
      });
    } catch (err) {
      return sendJson(res, 400, { error: 'Invalid JSON body', details: err.message });
    }
  }

  // -------------------------------------------------------------
  // Lease Renewal (POST /api/cloud-gateway/lease/renew)
  // Phase 10.2.2 RD-01: Extends Active Visibility Lease for Long-Running Processing
  // -------------------------------------------------------------
  if (pathname === '/api/cloud-gateway/lease/renew' && method === 'POST') {
    if (!authenticateAgent(req)) {
      return sendJson(res, 401, { error: 'Unauthorized: Invalid cloud sync bearer token' });
    }

    try {
      const rawBody = await parseRawBody(req);
      const b = JSON.parse(rawBody || '{}');
      const id = b.id || b.eventId;
      const token = (b.claim_token || '').trim();
      const extensionSeconds = Math.max(5, Math.min(parseInt(b.extension_seconds || '60', 10), 300));

      if (!id || !token) {
        return sendJson(res, 400, { error: 'Both id and claim_token are required for lease renewal' });
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        const row = db.prepare('SELECT id, event_id, status, claim_token, lease_until FROM cloud_inbound_events WHERE (id = ? OR event_id = ?)').get(id, String(id));

        if (!row) {
          db.exec('ROLLBACK;');
          return sendJson(res, 404, { error: 'Event not found' });
        }

        if (row.claim_token !== token) {
          db.exec('ROLLBACK;');
          return sendJson(res, 409, { error: 'Invalid or superseded claim token' });
        }

        if (row.status !== 'LEASED') {
          db.exec('ROLLBACK;');
          return sendJson(res, 409, { error: `Cannot renew lease for event in status: ${row.status}` });
        }

        const now = Date.now();
        const currentExpiry = new Date(row.lease_until).getTime();
        if (currentExpiry <= now) {
          db.exec('ROLLBACK;');
          return sendJson(res, 409, { error: 'Visibility lease has already expired. Re-claim required.' });
        }

        const newLeaseUntil = new Date(now + (extensionSeconds * 1000)).toISOString();
        const resUpdate = db.prepare(`
          UPDATE cloud_inbound_events
          SET lease_until = ?
          WHERE id = ? AND claim_token = ? AND status = 'LEASED'
        `).run(newLeaseUntil, row.id, token);

        if (resUpdate.changes === 0) {
          db.exec('ROLLBACK;');
          return sendJson(res, 409, { error: 'Concurrent state change during lease renewal' });
        }

        db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('LEASE_RENEWED', ?, ?)").run(
          `Extended lease by ${extensionSeconds}s for event ${row.event_id} (ID: ${row.id})`,
          clientIp
        );

        db.exec('COMMIT;');
        return sendJson(res, 200, {
          success: true,
          id: row.id,
          event_id: row.event_id,
          claim_token: token,
          lease_until: newLeaseUntil,
          extension_seconds: extensionSeconds
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    } catch (err) {
      return sendJson(res, 400, { error: 'Invalid JSON body', details: err.message });
    }
  }

  // -------------------------------------------------------------
  // Dead-Letter Queue Inspection (GET /api/cloud-gateway/dead-letter)
  // -------------------------------------------------------------
  if (pathname === '/api/cloud-gateway/dead-letter' && method === 'GET') {
    if (!authenticateAgent(req)) {
      return sendJson(res, 401, { error: 'Unauthorized: Invalid cloud sync bearer token' });
    }

    const limit = Math.min(parseInt(urlObj.searchParams.get('limit') || '50', 10), 100);
    const dlEvents = db.prepare(`
      SELECT id, event_source, event_id, payload_json, signature, delivery_count, processing_failure_count, status, last_error, dead_letter_at, created_at
      FROM cloud_inbound_events
      WHERE status = 'DEAD_LETTER'
      ORDER BY id DESC LIMIT ?
    `).all(limit);

    return sendJson(res, 200, {
      success: true,
      dead_letter_count: dlEvents.length,
      events: dlEvents
    });
  }

  // -------------------------------------------------------------
  // Manual Replay of Quarantined Event (POST /api/cloud-gateway/dead-letter/replay)
  // -------------------------------------------------------------
  if (pathname === '/api/cloud-gateway/dead-letter/replay' && method === 'POST') {
    if (!authenticateAgent(req)) {
      return sendJson(res, 401, { error: 'Unauthorized: Invalid cloud sync bearer token' });
    }

    try {
      const rawBody = await parseRawBody(req);
      const b = JSON.parse(rawBody || '{}');
      const eventId = b.eventId || b.id;

      if (!eventId) {
        return sendJson(res, 400, { error: 'eventId is required for replay' });
      }

      const target = db.prepare("SELECT * FROM cloud_inbound_events WHERE (id = ? OR event_id = ?) AND status = 'DEAD_LETTER'").get(eventId, String(eventId));
      if (!target) {
        return sendJson(res, 404, { error: 'Dead-letter event not found' });
      }

      // Safe replay reset:
      db.prepare(`
        UPDATE cloud_inbound_events
        SET status = 'PENDING',
            processing_failure_count = 0,
            pulled_by_local = 0,
            claim_token = '',
            claimed_by = '',
            lease_until = NULL,
            last_error = 'Manual replay requested by administrator'
        WHERE id = ?
      `).run(target.id);

      db.prepare("INSERT INTO gateway_audit_logs (event_type, details, ip) VALUES ('DEAD_LETTER_MANUAL_REPLAY', ?, ?)").run(
        `Event ${target.event_id} (ID: ${target.id}) reset to PENDING by administrator`,
        clientIp
      );

      return sendJson(res, 200, {
        success: true,
        replayed: true,
        event_id: target.event_id,
        message: 'Event reset to PENDING status for local sync ingestion'
      });
    } catch (err) {
      return sendJson(res, 400, { error: 'Invalid JSON body', details: err.message });
    }
  }

  // -------------------------------------------------------------
  // Gateway Stats & Queue Metrics (GET /api/cloud-gateway/stats)
  // -------------------------------------------------------------
  if (pathname === '/api/cloud-gateway/stats' && method === 'GET') {
    if (!authenticateAgent(req)) {
      return sendJson(res, 401, { error: 'Unauthorized: Invalid cloud sync bearer token' });
    }

    const pending = db.prepare("SELECT COUNT(*) as cnt FROM cloud_inbound_events WHERE pulled_by_local = 0 AND (status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now')))").get()?.cnt || 0;
    const leased = db.prepare("SELECT COUNT(*) as cnt FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) > julianday('now')").get()?.cnt || 0;
    const deadLetter = db.prepare("SELECT COUNT(*) as cnt FROM cloud_inbound_events WHERE status = 'DEAD_LETTER'").get()?.cnt || 0;
    const processed = db.prepare("SELECT COUNT(*) as cnt FROM cloud_inbound_events WHERE status = 'ACKNOWLEDGED'").get()?.cnt || 0;
    const total = db.prepare('SELECT COUNT(*) as cnt FROM cloud_inbound_events').get()?.cnt || 0;
    const lastEvent = db.prepare('SELECT created_at, event_source FROM cloud_inbound_events ORDER BY id DESC LIMIT 1').get();
    const lastProcessed = db.prepare('SELECT processed_at FROM cloud_inbound_events WHERE processed_at IS NOT NULL ORDER BY id DESC LIMIT 1').get();

    return sendJson(res, 200, {
      pending_count: pending,
      unpulled_count: pending, // backwards compatibility alias
      leased_count: leased,
      dead_letter_count: deadLetter,
      acknowledged_count: processed,
      processed_count: processed, // backwards compatibility alias
      total_events: total,
      last_event_time: lastEvent?.created_at || null,
      last_event_source: lastEvent?.event_source || null,
      last_processed_time: lastProcessed?.processed_at || null
    });
  }

  // Fallthrough 404
  return sendJson(res, 404, { error: 'Route not found on NITI ENTITY Cloud Gateway' });
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[NITI_CLOUD_GATEWAY] Running on port ${PORT} (Database: ${DB_FILE})`);
    console.log(`[NITI_CLOUD_GATEWAY] Environment: ${NODE_ENV}. Version: 1.0.5. Fail-closed HMAC & Dead-Letter Queue active.`);
  });

  process.on('SIGTERM', () => {
    gracefulShutdown('SIGTERM').then(() => process.exit(0));
  });

  process.on('SIGINT', () => {
    gracefulShutdown('SIGINT').then(() => process.exit(0));
  });
}

module.exports = {
  server,
  db,
  DATA_DIR,
  DB_FILE,
  resolveAndValidateGatewayStorage,
  acquireSingleInstanceLock,
  releaseSingleInstanceLock,
  gracefulShutdown,
  isShuttingDown: () => isShuttingDown,
  verifyMetaSignature,
  validateProductionSecrets,
  isPlaceholderSecret,
  recoverStartupState,
  validateDatabaseIntegrity
};
