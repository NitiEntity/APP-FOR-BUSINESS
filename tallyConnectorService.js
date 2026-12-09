// tallyConnectorService.js - Permanent Resilient Windows Background Service for TallyPrime
// Connects to local TallyPrime (Port 9000) strictly via loopback.
// Outbound-only authenticated communication to the central web application.
// Never exposes Port 9000 to the public network.

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');

// 1. LOAD CONFIGURATION
const CONFIG_FILE = path.join(__dirname, 'connector_config.json');
let config = {
  centralAppUrl: process.env.CENTRAL_APP_URL || 'http://127.0.0.1:3300',
  connectorToken: process.env.CONNECTOR_TOKEN || '',
  tallyUrl: process.env.TALLY_URL || 'http://127.0.0.1:9000',
  connectorId: process.env.CONNECTOR_ID || `CONN-${os.hostname()}-${crypto.createHash('md5').update(os.hostname()).digest('hex').slice(0, 6)}`,
  pollIntervalSec: parseInt(process.env.POLL_INTERVAL_SEC || '5', 10),
  heartbeatIntervalSec: parseInt(process.env.HEARTBEAT_INTERVAL_SEC || '10', 10),
  version: '2.5.0-production'
};

if (fs.existsSync(CONFIG_FILE)) {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    config = { ...config, ...raw };
  } catch (err) {
    console.warn('[CONNECTOR] Warning: Could not parse connector_config.json:', err.message);
  }
}

// If token not explicitly in config, try reading cloud_sync_token from local database if available
if (!config.connectorToken) {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const localDbPath = path.join(__dirname, 'portal_accounting.db');
    if (fs.existsSync(localDbPath)) {
      const db = new DatabaseSync(localDbPath);
      const s = db.prepare('SELECT cloud_sync_token FROM settings WHERE id = 1').get();
      if (s?.cloud_sync_token) config.connectorToken = s.cloud_sync_token;
      db.close();
    }
  } catch (_) {}
}

let isRunning = false;
let isShuttingDown = false;
let currentTallyState = {
  online: false,
  company: null,
  error: 'Initializing probe...',
  lastChecked: null
};

/**
 * Resilient HTTP client for connector outbound requests
 */
function requestJson(urlStr, options = {}, body = null) {
  return new Promise((resolve, reject) => {
    try {
      const url = new URL(urlStr);
      const isHttps = url.protocol === 'https:';
      const client = isHttps ? https : http;

      const headers = {
        'Accept': 'application/json',
        ...(options.headers || {})
      };

      let bodyData = null;
      if (body) {
        bodyData = typeof body === 'string' ? body : JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(bodyData);
      }

      if (config.connectorToken) {
        headers['Authorization'] = `Bearer ${config.connectorToken}`;
      }

      const req = client.request({
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method: options.method || 'GET',
        headers,
        timeout: options.timeoutMs || 8000
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const parsed = data ? JSON.parse(data) : {};
            resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, data, json: parsed });
          } catch (e) {
            resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, data, json: null });
          }
        });
      });

      req.on('error', err => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`Request timed out to ${urlStr}`));
      });

      if (bodyData) req.write(bodyData);
      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Send raw XML to local TallyPrime (Port 9000 strictly on loopback)
 */
function sendXmlToLocalTally(xmlPayload, timeoutMs = 6000) {
  return new Promise((resolve) => {
    try {
      const url = new URL(config.tallyUrl);
      const req = http.request({
        hostname: url.hostname,
        port: url.port || 9000,
        path: '/',
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml;charset=utf-8',
          'Content-Length': Buffer.byteLength(xmlPayload)
        },
        timeout: timeoutMs
      }, (res) => {
        let responseText = '';
        res.on('data', chunk => responseText += chunk);
        res.on('end', () => {
          const createdMatch = responseText.match(/<CREATED>(\d+)<\/CREATED>/i);
          const alteredMatch = responseText.match(/<ALTERED>(\d+)<\/ALTERED>/i);
          const errorsMatch = responseText.match(/<ERRORS>(\d+)<\/ERRORS>/i);
          const exceptionsMatch = responseText.match(/<EXCEPTIONS>(\d+)<\/EXCEPTIONS>/i);
          const lineErrors = [...responseText.matchAll(/<LINEERROR>(.*?)<\/LINEERROR>/gi)].map(m => m[1]);

          const created = createdMatch ? parseInt(createdMatch[1], 10) : 0;
          const altered = alteredMatch ? parseInt(alteredMatch[1], 10) : 0;
          const errors = errorsMatch ? parseInt(errorsMatch[1], 10) : 0;
          const exceptions = exceptionsMatch ? parseInt(exceptionsMatch[1], 10) : 0;

          resolve({
            success: (created > 0 || altered > 0) && errors === 0 && exceptions === 0,
            created,
            altered,
            errors,
            exceptions,
            errorDetails: lineErrors,
            rawResponse: responseText
          });
        });
      });

      req.on('error', (err) => {
        resolve({
          success: false,
          offline: true,
          error: `TallyPrime connection failed: ${err.message}`
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({
          success: false,
          offline: true,
          error: 'TallyPrime request timed out'
        });
      });

      req.write(xmlPayload);
      req.end();
    } catch (err) {
      resolve({ success: false, offline: true, error: err.message });
    }
  });
}

/**
 * 2. PROBE LOCAL TALLYPRIME STATUS
 */
async function probeTallyPrime() {
  const probeXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>List of Companies</REPORTNAME>
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

  const res = await sendXmlToLocalTally(probeXml, 4000);
  currentTallyState.lastChecked = new Date().toISOString();

  if (res.offline) {
    currentTallyState.online = false;
    currentTallyState.company = null;
    currentTallyState.error = res.error;
    return currentTallyState;
  }

  // Parse company name from response
  const compMatch = res.rawResponse?.match(/<COMPANYNAME>(.*?)<\/COMPANYNAME>/i);
  currentTallyState.online = true;
  currentTallyState.company = compMatch ? compMatch[1].replace(/&amp;/g, '&').trim() : 'Active Company';
  currentTallyState.error = null;
  return currentTallyState;
}

/**
 * 3. SEND HEARTBEAT TO CENTRAL WEB APPLICATION
 */
async function sendHeartbeat() {
  try {
    const payload = {
      connector_id: config.connectorId,
      machine_name: os.hostname(),
      os_platform: `${os.type()} ${os.release()} (${os.arch()})`,
      tally_url: config.tallyUrl,
      tally_status: currentTallyState.online ? 'ONLINE' : 'OFFLINE',
      tally_company: currentTallyState.company || '',
      version: config.version,
      error_message: currentTallyState.error || ''
    };

    const endpoint = `${config.centralAppUrl.replace(/\/+$/, '')}/api/connector/heartbeat`;
    await requestJson(endpoint, { method: 'POST' }, payload);
  } catch (err) {
    // If central app is restarting, ignore transient failure
  }
}

/**
 * 4. PULL JOBS & PROCESS VOUCHERS
 */
async function processClaimedJobs() {
  if (!currentTallyState.online) {
    return; // Don't claim jobs if Tally is offline
  }

  try {
    // Claim jobs from central app
    const claimEndpoint = `${config.centralAppUrl.replace(/\/+$/, '')}/api/connector/jobs/claim`;
    const claimRes = await requestJson(claimEndpoint, { method: 'POST' }, {
      worker_id: config.connectorId,
      limit: 10,
      lease_seconds: 60
    });

    if (!claimRes.ok || !claimRes.json || !Array.isArray(claimRes.json.jobs) || claimRes.json.jobs.length === 0) {
      return;
    }

    const jobs = claimRes.json.jobs;
    console.log(`[CONNECTOR] Claimed ${jobs.length} pending sync job(s) from central server.`);

    for (const job of jobs) {
      if (isShuttingDown) break;

      // Wrap payload in envelope with active company
      let fullXml = job.payload_xml;
      if (!fullXml.includes('<ENVELOPE>')) {
        fullXml = `<ENVELOPE>\n<HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>\n<BODY>\n<IMPORTDATA>\n<REQUESTDESC>\n<REPORTNAME>All Masters</REPORTNAME>\n<STATICVARIABLES><SVCURRENTCOMPANY>${currentTallyState.company || 'Local Company'}</SVCURRENTCOMPANY></STATICVARIABLES>\n</REQUESTDESC>\n<REQUESTDATA>\n<TALLYMESSAGE xmlns:UDF="TallyUDF">\n${fullXml}\n</TALLYMESSAGE>\n</REQUESTDATA>\n</IMPORTDATA>\n</BODY>\n</ENVELOPE>`;
      }

      const tallyRes = await sendXmlToLocalTally(fullXml);

      if (tallyRes.success) {
        // Report job success to central server
        const completeEndpoint = `${config.centralAppUrl.replace(/\/+$/, '')}/api/connector/jobs/complete`;
        await requestJson(completeEndpoint, { method: 'POST' }, {
          job_id: job.id,
          worker_id: config.connectorId,
          result: { created: tallyRes.created, altered: tallyRes.altered }
        });
        console.log(`[CONNECTOR] Job #${job.id} (${job.entity_type} ${job.idempotency_key}) synchronized successfully.`);
      } else {
        const errorMsg = (tallyRes.errorDetails && tallyRes.errorDetails.join(' | ')) || tallyRes.error || 'Tally rejected voucher';
        const failEndpoint = `${config.centralAppUrl.replace(/\/+$/, '')}/api/connector/jobs/fail`;
        await requestJson(failEndpoint, { method: 'POST' }, {
          job_id: job.id,
          worker_id: config.connectorId,
          error: errorMsg,
          retryable: tallyRes.offline === true
        });
        console.warn(`[CONNECTOR] Job #${job.id} failed: ${errorMsg}`);
      }
    }
  } catch (err) {
    console.warn('[CONNECTOR] Error during job processing cycle:', err.message);
  }
}

/**
 * 5. MAIN BACKGROUND WORKER LOOP
 */
async function startConnector() {
  console.log('======================================================================');
  console.log('  BUSINESS CONNECT — PERMANENT TALLYPRIME CONNECTOR BACKGROUND SERVICE');
  console.log(`  Connector ID:    ${config.connectorId}`);
  console.log(`  Local Tally URL: ${config.tallyUrl} (Loopback only)`);
  console.log(`  Central App URL: ${config.centralAppUrl}`);
  console.log(`  Poll Interval:   ${config.pollIntervalSec}s`);
  console.log('======================================================================\n');

  isRunning = true;

  // Initial Probe
  await probeTallyPrime();
  console.log(`[CONNECTOR] Initial Tally Status: ${currentTallyState.online ? 'ONLINE (' + currentTallyState.company + ')' : 'OFFLINE (' + currentTallyState.error + ')'}`);
  await sendHeartbeat();

  let loopCount = 0;
  while (isRunning) {
    try {
      loopCount++;

      // Probe Tally every cycle
      await probeTallyPrime();

      // Send Heartbeat every ~2 cycles
      if (loopCount % 2 === 0) {
        await sendHeartbeat();
      }

      // Process vouchers if Tally is online
      if (currentTallyState.online) {
        await processClaimedJobs();
      }

    } catch (loopErr) {
      console.warn('[CONNECTOR] Loop warning:', loopErr.message);
    }

    // Sleep for pollIntervalSec
    await new Promise(r => setTimeout(r, config.pollIntervalSec * 1000));
  }

  console.log('[CONNECTOR] Background service stopped cleanly.');
}

function stopConnector() {
  console.log('\n[CONNECTOR] Graceful shutdown requested...');
  isShuttingDown = true;
  isRunning = false;
}

process.on('SIGINT', stopConnector);
process.on('SIGTERM', stopConnector);

if (require.main === module) {
  startConnector();
}

module.exports = {
  config,
  probeTallyPrime,
  sendHeartbeat,
  processClaimedJobs,
  startConnector,
  stopConnector
};
