// cloudSyncAgent.js - Resilient Local Windows Synchronization Agent for NITI ENTITY Cloud Gateway
// Connects through outbound HTTPS only. Port 9000 and 3300 are NEVER exposed to the public internet.
// Suitable for running as a standalone process, Windows Background Service, or Scheduled Startup Task.

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const dns = require('node:dns');
const { DatabaseSync } = require('node:sqlite');
const { syncFromCloudGateway } = require('./cloudGateway');
const { getMasterKey, decryptCredential } = require('./cryptoUtils');

// Load .env file if present
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  try {
    const lines = fs.readFileSync(envFile, 'utf8').split('\n');
    for (const l of lines) {
      const trimmed = l.trim();
      if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
        const idx = trimmed.indexOf('=');
        const k = trimmed.slice(0, idx).trim();
        const v = trimmed.slice(idx + 1).trim();
        if (!process.env[k]) process.env[k] = v;
      }
    }
  } catch (_) {}
}

// Fallback to Google / Cloudflare public DNS if local resolver fails
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch (_) {}

const DB_PATH = process.env.PORTAL_DB_PATH || path.join(__dirname, 'portal_accounting.db');

let isAgentRunning = false;
let isShuttingDown = false;
let currentLoopTimer = null;
let activeSyncPromise = null;

// Exponential backoff configuration for network outages
const DEFAULT_INTERVAL_SEC = 5;
const MAX_BACKOFF_SEC = 60;
let currentBackoffSec = DEFAULT_INTERVAL_SEC;

function maskSecret(secret) {
  if (!secret || typeof secret !== 'string') return '[NOT_CONFIGURED]';
  const clean = secret.trim();
  if (clean.length <= 8) return '****';
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

/**
 * Load and validate agent configuration from environment and database
 */
function getAgentConfig(database) {
  let dbSettings = {};
  try {
    dbSettings = database.prepare(`
      SELECT cloud_mode_enabled, cloud_gateway_url, cloud_sync_token,
             auto_sync_interval_sec, cloud_last_pull_timestamp
      FROM settings WHERE id = 1
    `).get() || {};
  } catch (_) {}

  const envGatewayUrl = (process.env.CLOUD_GATEWAY_URL || '').trim();
  const envSyncToken = (process.env.CLOUD_SYNC_TOKEN || '').trim();

  const gatewayUrl = (envGatewayUrl || dbSettings.cloud_gateway_url || '').trim();
  let token = (envSyncToken || dbSettings.cloud_sync_token || '').trim();

  if (token.startsWith('enc::')) {
    try {
      const masterKey = getMasterKey(database);
      token = decryptCredential(token, masterKey);
    } catch (_) {}
  }

  const workerId = (process.env.CLOUD_WORKER_ID || `win-${os.hostname() || 'agent'}`).slice(0, 32);
  const intervalSec = Math.max(3, parseInt(process.env.CLOUD_POLL_INTERVAL_SEC || dbSettings.auto_sync_interval_sec || '5', 10));

  // Determine active state: enabled if environment credentials provided OR enabled in settings
  const enabled = (envGatewayUrl !== '' && envSyncToken !== '') || Number(dbSettings.cloud_mode_enabled || 0) === 1;

  // Security enforcement: Outbound HTTPS only for remote gateways (non-localhost)
  const isLocalHost = gatewayUrl.includes('localhost') || gatewayUrl.includes('127.0.0.1') || gatewayUrl.includes('::1');
  const isHttps = gatewayUrl.startsWith('https://');
  const isSecurityCompliant = isLocalHost || isHttps;

  return {
    enabled,
    gatewayUrl,
    token,
    workerId,
    intervalSec,
    isLocalHost,
    isHttps,
    isSecurityCompliant,
    lastPull: dbSettings.cloud_last_pull_timestamp || null
  };
}

/**
 * Run a single synchronization cycle
 */
async function runSyncCycle(database, options = {}) {
  const config = getAgentConfig(database);

  if (!config.enabled && !options.force) {
    return {
      status: 'DISABLED',
      message: 'Cloud Gateway synchronization is currently disabled in Settings.',
      pulledCount: 0,
      processedCount: 0
    };
  }

  if (!config.gatewayUrl || !config.token) {
    return {
      status: 'AWAITING_CREDENTIALS',
      message: 'Cloud Gateway URL or Sync Bearer Token is missing. Configure via environment or Settings.',
      pulledCount: 0,
      processedCount: 0
    };
  }

  if (!config.isSecurityCompliant) {
    const errMsg = 'Security Policy Violation: Remote Cloud Gateway URL must use secure HTTPS ("https://..."). Insecure HTTP is prohibited.';
    console.error(`[CLOUD_SYNC_AGENT] ${errMsg}`);
    return {
      status: 'SECURITY_ERROR',
      error: errMsg,
      pulledCount: 0,
      processedCount: 0
    };
  }

  try {
    activeSyncPromise = syncFromCloudGateway(database, {
      gatewayUrl: config.gatewayUrl,
      syncToken: config.token,
      workerId: config.workerId,
      timeoutMs: options.timeoutMs || 8000
    });

    const result = await activeSyncPromise;
    activeSyncPromise = null;

    if (result.error) {
      const isNetworkError = result.error.includes('fetch failed') ||
        result.error.includes('ECONNREFUSED') ||
        result.error.includes('ENOTFOUND') ||
        result.error.includes('ETIMEDOUT') ||
        result.error.includes('timed out');

      return {
        status: isNetworkError ? 'NETWORK_OFFLINE' : 'GATEWAY_ERROR',
        error: isNetworkError ? 'Cloud Gateway connection offline or unreachable' : result.error,
        isNetworkError,
        pulledCount: 0,
        processedCount: 0
      };
    }

    if (result.active) {
      // Successful cycle: reset exponential backoff to normal interval
      currentBackoffSec = config.intervalSec;
      return {
        status: 'SUCCESS',
        pulledCount: result.pulledCount || 0,
        processedCount: result.processedCount || 0,
        failedCount: result.failedCount || 0,
        lastPull: result.lastPull
      };
    }

    return {
      status: result.mode || 'LOCAL_MODE',
      message: result.message || 'Cycle completed',
      pulledCount: 0,
      processedCount: 0
    };

  } catch (err) {
    activeSyncPromise = null;
    const isNetworkError = err.name === 'TypeError' ||
      err.message.includes('fetch failed') ||
      err.message.includes('ECONNREFUSED') ||
      err.message.includes('ENOTFOUND') ||
      err.message.includes('ETIMEDOUT');

    return {
      status: isNetworkError ? 'NETWORK_OFFLINE' : 'EXECUTION_ERROR',
      error: isNetworkError ? 'Cloud Gateway connection offline or unreachable' : err.message,
      isNetworkError,
      pulledCount: 0,
      processedCount: 0
    };
  }
}

/**
 * Start the continuous polling loop
 */
function startSyncAgent(dbPath = DB_PATH) {
  if (isAgentRunning) {
    console.log('[CLOUD_SYNC_AGENT] Agent is already running.');
    return;
  }

  isAgentRunning = true;
  isShuttingDown = false;

  console.log('======================================================================');
  console.log('  NITI ENTITY — Windows Local Cloud Synchronization Agent');
  console.log('  Architecture: Secure Outbound HTTPS Polling (Port 9000 & 3300 Protected)');
  console.log('======================================================================');

  const database = new DatabaseSync(dbPath);

  // Startup Database Integrity Check
  const integrity = database.prepare('PRAGMA integrity_check(1);').get()?.integrity_check;
  if (integrity !== 'ok') {
    console.error(`[FATAL] Local SQLite database integrity check failed on startup: ${integrity}`);
    process.exit(1);
  }
  console.log(`[CLOUD_SYNC_AGENT] Local database verified: "${integrity}".`);

  const initialConfig = getAgentConfig(database);
  console.log(`[CLOUD_SYNC_AGENT] Gateway URL: "${initialConfig.gatewayUrl || '[NOT_CONFIGURED]'}"`);
  console.log(`[CLOUD_SYNC_AGENT] Bearer Token: ${maskSecret(initialConfig.token)}`);
  console.log(`[CLOUD_SYNC_AGENT] Worker ID: "${initialConfig.workerId}"`);
  console.log(`[CLOUD_SYNC_AGENT] Normal Polling Interval: ${initialConfig.intervalSec}s`);

  if (!initialConfig.isSecurityCompliant && initialConfig.gatewayUrl) {
    console.error('[CLOUD_SYNC_AGENT] WARNING: Remote Cloud Gateway must use HTTPS!');
  }

  const pollCycle = async () => {
    if (isShuttingDown) return;

    const res = await runSyncCycle(database);

    if (res.status === 'SUCCESS') {
      currentBackoffSec = initialConfig.intervalSec; // reset backoff on success
      if (res.pulledCount > 0) {
        console.log(`[CLOUD_SYNC_AGENT] ${new Date().toLocaleTimeString()} — Pulled: ${res.pulledCount}, Processed: ${res.processedCount}, Failed: ${res.failedCount}`);
      }
    } else if (res.status === 'NETWORK_OFFLINE') {
      currentBackoffSec = Math.min(currentBackoffSec * 2, MAX_BACKOFF_SEC);
      console.warn(`[CLOUD_SYNC_AGENT] ${new Date().toLocaleTimeString()} — Cloud Gateway offline/unreachable. Exponential backoff retry in ${currentBackoffSec}s...`);
    } else if (res.status === 'GATEWAY_ERROR') {
      currentBackoffSec = Math.min(currentBackoffSec * 2, MAX_BACKOFF_SEC);
      console.warn(`[CLOUD_SYNC_AGENT] ${new Date().toLocaleTimeString()} — Gateway response: ${res.error}. Retrying in ${currentBackoffSec}s...`);
    } else if (res.status === 'AWAITING_CREDENTIALS') {
      console.log(`[CLOUD_SYNC_AGENT] ${new Date().toLocaleTimeString()} — Awaiting Cloud Gateway credentials in Settings...`);
    }

    if (!isShuttingDown) {
      currentLoopTimer = setTimeout(pollCycle, currentBackoffSec * 1000);
    }
  };

  // Run initial cycle immediately
  pollCycle();

  // Graceful shutdown handling
  const shutdown = async (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[CLOUD_SYNC_AGENT] ${signal} received. Initiating graceful shutdown...`);

    if (currentLoopTimer) {
      clearTimeout(currentLoopTimer);
      currentLoopTimer = null;
    }

    if (activeSyncPromise) {
      console.log('[CLOUD_SYNC_AGENT] Awaiting completion of active synchronization batch...');
      try {
        await activeSyncPromise;
      } catch (_) {}
    }

    try {
      database.close();
      console.log('[CLOUD_SYNC_AGENT] Local database connection closed safely.');
    } catch (_) {}

    isAgentRunning = false;
    console.log('[CLOUD_SYNC_AGENT] Windows Synchronization Agent stopped cleanly.');
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// CLI Support
if (require.main === module) {
  const args = process.argv.slice(2);
  const isOnce = args.includes('--once');
  const isStatus = args.includes('--status');

  if (isStatus) {
    const db = new DatabaseSync(DB_PATH);
    const cfg = getAgentConfig(db);
    console.log('======================================================================');
    console.log('  NITI ENTITY — Windows Local Cloud Synchronization Agent Status');
    console.log('======================================================================');
    console.log(`  Enabled:            ${cfg.enabled ? 'YES' : 'NO'}`);
    console.log(`  Gateway URL:        ${cfg.gatewayUrl || '[NOT_CONFIGURED]'}`);
    console.log(`  Sync Token:         ${maskSecret(cfg.token)}`);
    console.log(`  Worker ID:          ${cfg.workerId}`);
    console.log(`  Polling Interval:   ${cfg.intervalSec}s`);
    console.log(`  Security Compliant: ${cfg.isSecurityCompliant ? 'YES (HTTPS / Localhost)' : 'NO (Insecure HTTP to remote)'}`);
    console.log(`  Last Pull Time:     ${cfg.lastPull || 'Never'}`);
    db.close();
    process.exit(0);
  }

  if (isOnce) {
    const db = new DatabaseSync(DB_PATH);
    console.log('[CLOUD_SYNC_AGENT] Running single synchronization cycle (--once)...');
    runSyncCycle(db, { force: true }).then((res) => {
      console.log('[CLOUD_SYNC_AGENT] Cycle result:', res);
      db.close();
      process.exit(res.status === 'SUCCESS' || res.status === 'LOCAL_MODE' ? 0 : 1);
    }).catch((err) => {
      console.error('[CLOUD_SYNC_AGENT] Error:', err.message);
      db.close();
      process.exit(1);
    });
  } else {
    startSyncAgent();
  }
}

module.exports = {
  getAgentConfig,
  runSyncCycle,
  startSyncAgent,
  maskSecret
};
