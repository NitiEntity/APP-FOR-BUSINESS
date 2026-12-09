// cloudGateway.js - Public HTTPS Webhook Gateway & Cloud Relay Client
// Protects TallyPrime port 9000 by using authenticated Outbound HTTPS Pull ONLY.
const https = require('node:https');
const http = require('node:http');
const dns = require('node:dns');
const crypto = require('node:crypto');
const { verifyMetaSignature } = require('./cryptoUtils');
const { processLeadAdEvent } = require('./facebookService');
const { handleWebhookEvent } = require('./whatsappCloud');
const { processBotMessage } = require('./whatsappBot');
const { triggerAutomation } = require('./automation');

function resilientDnsLookup(hostname, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }
  dns.lookup(hostname, options, (err, address, family) => {
    if (!err && address) {
      return callback(null, address, family);
    }
    try {
      const resolver = new dns.Resolver();
      resolver.setServers(['8.8.8.8', '1.1.1.1']);
      resolver.resolve4(hostname, (resErr, addrs) => {
        if (!resErr && addrs && addrs.length > 0) {
          if (options && options.all) {
            return callback(null, addrs.map(a => ({ address: a, family: 4 })));
          }
          return callback(null, addrs[0], 4);
        }
        callback(err || resErr);
      });
    } catch (_) {
      callback(err);
    }
  });
}

function resilientFetch(urlStr, options = {}) {
  return new Promise((resolve, reject) => {
    try {
      const url = new URL(urlStr);
      const isHttps = url.protocol === 'https:';
      const client = isHttps ? https : http;
      const reqOptions = {
        method: options.method || 'GET',
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        headers: options.headers || {},
        lookup: isHttps ? resilientDnsLookup : undefined
      };

      const req = client.request(reqOptions, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            json: async () => JSON.parse(data),
            text: async () => data
          });
        });
      });

      req.on('error', reject);

      if (options.signal) {
        options.signal.addEventListener('abort', () => {
          req.destroy(new Error('Request aborted / timed out'));
        });
      }

      if (options.body) {
        req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
      }
      req.end();
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * Handle incoming Meta Webhook GET verification on Cloud Gateway
 */
function handleCloudWebhookVerification(queryParams, configuredVerifyToken) {
  const getParam = (key) => (typeof queryParams?.get === 'function' ? queryParams.get(key) : (queryParams ? queryParams[key] : ''));
  const mode = getParam('hub.mode');
  const token = getParam('hub.verify_token');
  const challenge = getParam('hub.challenge');

  if (mode === 'subscribe' && token === configuredVerifyToken) {
    return { verified: true, challenge };
  }
  return { verified: false };
}

/**
 * Ingest inbound webhook event on Cloud Gateway
 */
function ingestCloudWebhookEvent(database, source, rawBody, signatureHeader, appSecret) {
  // Validate HMAC signature if secret is configured
  if (appSecret) {
    const sigCheck = verifyMetaSignature(rawBody, signatureHeader, appSecret);
    if (!sigCheck.valid) {
      return { success: false, error: `Invalid HMAC signature: ${sigCheck.reason}` };
    }
  }

  const eventId = `EVT_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  try {
    database.prepare(`
      INSERT INTO cloud_inbound_events (event_source, event_id, payload_json, signature, pulled_by_local)
      VALUES (?, ?, ?, ?, 0)
    `).run(source, eventId, rawBody, signatureHeader || '');

    return { success: true, eventId };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * Fetch unpulled cloud events (Called by local agent with Bearer token)
 * Phase 10.2.2 RD-01: Implements 60s visibility lease & unique claim token
 */
function pullCloudEvents(database, authToken, configuredToken, limit = 25, workerId = 'local-worker', leaseSeconds = 60) {
  if (!configuredToken || authToken !== configuredToken) {
    return { success: false, error: 'Unauthorized: Invalid cloud sync bearer token', status: 401 };
  }

  const candidates = database.prepare(`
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

  const claimedEvents = [];
  const now = Date.now();
  const leaseUntilIso = new Date(now + (leaseSeconds * 1000)).toISOString();

  const claimStmt = database.prepare(`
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
    const res = claimStmt.run(token, workerId, leaseUntilIso, evt.id);
    if (res.changes > 0) {
      claimedEvents.push({
        ...evt,
        claim_token: token,
        claimed_by: workerId,
        lease_until: leaseUntilIso,
        delivery_count: (evt.delivery_count || 0) + 1,
        processing_failure_count: evt.processing_failure_count || 0
      });
    }
  }

  return { success: true, events: claimedEvents, count: claimedEvents.length };
}

/**
 * Acknowledge processed cloud events
 * Phase 10.2.2 RD-01: Validates claim_token, idempotent duplicate handling, rejects superseded tokens
 */
function acknowledgeCloudEvents(database, claimsOrIds, authToken, configuredToken) {
  if (!configuredToken || authToken !== configuredToken) {
    return { success: false, error: 'Unauthorized: Invalid cloud sync bearer token', status: 401 };
  }

  let claims = [];
  if (Array.isArray(claimsOrIds)) {
    if (claimsOrIds.length > 0 && typeof claimsOrIds[0] === 'object' && claimsOrIds[0] !== null) {
      claims = claimsOrIds;
    } else {
      claims = claimsOrIds.map(id => ({ id, claim_token: null }));
    }
  } else if (claimsOrIds && typeof claimsOrIds === 'object') {
    if (Array.isArray(claimsOrIds.claims)) {
      claims = claimsOrIds.claims;
    } else if (claimsOrIds.id) {
      claims = [claimsOrIds];
    } else if (Array.isArray(claimsOrIds.eventIds)) {
      claims = claimsOrIds.eventIds.map(id => ({ id, claim_token: null }));
    }
  }

  if (claims.length === 0) {
    return { success: true, acknowledged: 0, rejected: 0 };
  }

  let count = 0;
  let rejected = 0;
  let alreadyAcked = 0;

  for (const claim of claims) {
    const id = claim.id;
    const token = claim.claim_token;

    const row = database.prepare('SELECT id, status, claim_token FROM cloud_inbound_events WHERE id = ? OR event_id = ?').get(id, String(id));
    if (!row) {
      rejected++;
      continue;
    }
    if (row.status === 'ACKNOWLEDGED') {
      alreadyAcked++;
      count++;
      continue;
    }
    if (token) {
      if (row.claim_token !== token || row.status !== 'LEASED') {
        rejected++;
        continue;
      }
      const res = database.prepare(`
        UPDATE cloud_inbound_events
        SET pulled_by_local = 1, status = 'ACKNOWLEDGED', processed_at = CURRENT_TIMESTAMP
        WHERE id = ? AND claim_token = ? AND status = 'LEASED'
      `).run(row.id, token);
      if (res.changes > 0) count++;
      else rejected++;
    } else {
      const res = database.prepare(`
        UPDATE cloud_inbound_events
        SET pulled_by_local = 1, status = 'ACKNOWLEDGED', processed_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status != 'DEAD_LETTER'
      `).run(row.id);
      if (res.changes > 0) count++;
      else rejected++;
    }
  }

  return { success: true, acknowledged: count, rejected, already_acknowledged: alreadyAcked };
}

/**
 * Report genuine processing failure (NACK)
 * Phase 10.2.4: Strict claim_token validation, atomic status check, lease expiration check
 */
function nackCloudEvent(database, id, claimToken, error, authToken, configuredToken) {
  if (!configuredToken || authToken !== configuredToken) {
    return { success: false, error: 'Unauthorized: Invalid cloud sync bearer token', status: 401 };
  }

  const token = (typeof claimToken === 'string') ? claimToken.trim() : '';
  if (!id || !token) {
    return { success: false, error: 'claim_token is required and must be a non-empty string' };
  }

  database.exec('BEGIN IMMEDIATE;');
  try {
    const row = database.prepare('SELECT id, event_id, status, claim_token, lease_until, processing_failure_count FROM cloud_inbound_events WHERE id = ? OR event_id = ?').get(id, String(id));
    if (!row) {
      database.exec('ROLLBACK;');
      return { success: false, error: 'Event not found' };
    }

    if (row.status !== 'LEASED') {
      database.exec('ROLLBACK;');
      return { success: false, error: `Cannot NACK event in status: ${row.status}` };
    }

    if (row.claim_token !== token) {
      database.exec('ROLLBACK;');
      return { success: false, error: 'Invalid or superseded claim token' };
    }

    const now = Date.now();
    const expiryTime = row.lease_until ? new Date(row.lease_until).getTime() : 0;
    if (expiryTime <= now) {
      database.exec('ROLLBACK;');
      return { success: false, error: 'Claim token has expired' };
    }

    const newFailureCount = (row.processing_failure_count || 0) + 1;
    const errDesc = String(error || 'Processing error').slice(0, 1000);

    if (newFailureCount >= 5) {
      const res = database.prepare(`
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

      database.exec('COMMIT;');
      if (res.changes > 0) {
        return { success: true, status: 'DEAD_LETTER', processing_failure_count: newFailureCount, quarantined: true };
      } else {
        return { success: false, error: 'Concurrent state change during NACK' };
      }
    } else {
      const res = database.prepare(`
        UPDATE cloud_inbound_events
        SET status = 'PENDING',
            processing_failure_count = ?,
            last_error = ?,
            last_error_at = CURRENT_TIMESTAMP,
            claim_token = '',
            lease_until = NULL
        WHERE id = ? AND status = 'LEASED' AND claim_token = ?
      `).run(newFailureCount, errDesc, row.id, token);

      database.exec('COMMIT;');
      if (res.changes > 0) {
        return { success: true, status: 'PENDING', processing_failure_count: newFailureCount, quarantined: false };
      } else {
        return { success: false, error: 'Concurrent state change during NACK' };
      }
    }
  } catch (err) {
    database.exec('ROLLBACK;');
    throw err;
  }
}

/**
 * Renew visibility lease for active claim
 */
function renewCloudLease(database, id, claimToken, extensionSeconds = 60, authToken, configuredToken) {
  if (!configuredToken || authToken !== configuredToken) {
    return { success: false, error: 'Unauthorized: Invalid cloud sync bearer token', status: 401 };
  }

  database.exec('BEGIN IMMEDIATE;');
  try {
    const row = database.prepare('SELECT id, status, claim_token, lease_until FROM cloud_inbound_events WHERE (id = ? OR event_id = ?)').get(id, String(id));
    if (!row) {
      database.exec('ROLLBACK;');
      return { success: false, error: 'Event not found' };
    }
    if (row.claim_token !== claimToken) {
      database.exec('ROLLBACK;');
      return { success: false, error: 'Invalid or superseded claim token' };
    }
    if (row.status !== 'LEASED') {
      database.exec('ROLLBACK;');
      return { success: false, error: `Event in status ${row.status}` };
    }

    const now = Date.now();
    if (new Date(row.lease_until).getTime() <= now) {
      database.exec('ROLLBACK;');
      return { success: false, error: 'Visibility lease has already expired' };
    }

    const newLeaseUntil = new Date(now + (extensionSeconds * 1000)).toISOString();
    const res = database.prepare(`
      UPDATE cloud_inbound_events
      SET lease_until = ?
      WHERE id = ? AND claim_token = ? AND status = 'LEASED'
    `).run(newLeaseUntil, row.id, claimToken);

    database.exec('COMMIT;');
    if (res.changes > 0) {
      return { success: true, id: row.id, claim_token: claimToken, lease_until: newLeaseUntil };
    } else {
      return { success: false, error: 'Concurrent state change during lease renewal' };
    }
  } catch (err) {
    database.exec('ROLLBACK;');
    throw err;
  }
}

/**
 * Local Windows Agent Outbound Pull Client
 * Connects outbound to configured Cloud Gateway URL, fetches events, and processes them locally.
 * Enforces outbound HTTPS only for remote gateways and uses secure environment or DB credentials.
 */
async function syncFromCloudGateway(database, options = {}) {
  const settings = database.prepare('SELECT cloud_mode_enabled, cloud_gateway_url, cloud_sync_token FROM settings WHERE id = 1').get();

  const envGatewayUrl = (process.env.CLOUD_GATEWAY_URL || options.gatewayUrl || '').trim();
  const envSyncToken = (process.env.CLOUD_SYNC_TOKEN || options.syncToken || '').trim();

  // Mode check: active if explicitly enabled in settings OR if environment credentials are provided
  const isEnabled = Number(settings?.cloud_mode_enabled || 0) === 1 || envGatewayUrl !== '';
  if (!isEnabled) {
    return { mode: 'LOCAL_MODE', active: false, message: 'Cloud integration mode is disabled. Running in Local Windows Mode.' };
  }

  const gatewayUrl = (envGatewayUrl || settings?.cloud_gateway_url || '').trim();
  let token = (envSyncToken || settings?.cloud_sync_token || '').trim();

  if (token.startsWith('enc::')) {
    try {
      const { getMasterKey, decryptCredential } = require('./cryptoUtils');
      const masterKey = getMasterKey(database);
      token = decryptCredential(token, masterKey);
    } catch (_) {}
  }

  if (!gatewayUrl) {
    return { mode: 'CLOUD_MODE', active: false, message: 'Cloud gateway URL not configured.' };
  }

  // Security enforcement: Outbound HTTPS only for remote gateways (non-localhost)
  const isLocalHost = gatewayUrl.includes('localhost') || gatewayUrl.includes('127.0.0.1') || gatewayUrl.includes('::1');
  if (!isLocalHost && !gatewayUrl.startsWith('https://')) {
    return {
      mode: 'CLOUD_MODE',
      active: false,
      error: 'Security violation: Remote Cloud Gateway URL must use secure HTTPS ("https://..."). Insecure HTTP is prohibited.'
    };
  }

  const workerId = (process.env.CLOUD_WORKER_ID || options.workerId || 'local-windows-node').slice(0, 32);

  try {
    const pullUrl = `${gatewayUrl.replace(/\/$/, '')}/api/cloud-gateway/events?limit=25&worker_id=${encodeURIComponent(workerId)}`;
    const res = await resilientFetch(pullUrl, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout( options.timeoutMs || 8000 )
    });

    if (!res.ok) {
      return { mode: 'CLOUD_MODE', active: false, error: `Cloud Gateway returned HTTP ${res.status}` };
    }

    const data = await res.json();
    const events = data.events || [];
    const successfulClaims = [];
    const failedClaims = [];
    const processedIds = [];

    for (const evt of events) {
      try {
        const payload = JSON.parse(evt.payload_json);
        if (evt.event_source === 'facebook_lead') {
          if (payload.entry && Array.isArray(payload.entry)) {
            for (const entry of payload.entry) {
              const changes = entry.changes || [];
              for (const change of changes) {
                if (change.field === 'leadgen' && change.value) {
                  await processLeadAdEvent(change.value, database, payload);
                }
              }
            }
          } else {
            await processLeadAdEvent(payload, database, evt.payload_json);
          }
        } else if (evt.event_source === 'whatsapp_webhook') {
          await handleWebhookEvent(payload, database, async ({ fromPhone, bodyText }) => {
            try {
              if (typeof processBotMessage === 'function') {
                await processBotMessage(database, fromPhone, bodyText);
              }
            } catch (botErr) {
              console.error('[CLOUD_PULL_BOT_ERROR]', botErr.message);
            }
            try {
              if (typeof triggerAutomation === 'function') {
                const existingCust = database.prepare('SELECT id FROM customers WHERE phone = ? OR phone = ?').get(fromPhone, fromPhone.slice(-10));
                await triggerAutomation(database, 'whatsapp_inbound', {
                  fromPhone,
                  bodyText,
                  is_existing_customer: !!existingCust
                });
              }
            } catch (autoErr) {
              console.error('[CLOUD_PULL_AUTOMATION_ERROR]', autoErr.message);
            }
          });
        }
        successfulClaims.push({ id: evt.id, claim_token: evt.claim_token });
        processedIds.push(evt.id);
      } catch (e) {
        console.error('[CLOUD_PULL_EVENT_ERROR]', e.message);
        failedClaims.push({ id: evt.id, claim_token: evt.claim_token, error: e.message });
      }
    }

    // Acknowledge successfully processed events with claim tokens
    if (successfulClaims.length > 0) {
      const ackUrl = `${gatewayUrl.replace(/\/$/, '')}/api/cloud-gateway/ack`;
      await resilientFetch(ackUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ claims: successfulClaims, eventIds: processedIds }),
        signal: AbortSignal.timeout(6000)
      });
    }

    // Report genuine local processing failures (NACK)
    if (failedClaims.length > 0) {
      const nackUrl = `${gatewayUrl.replace(/\/$/, '')}/api/cloud-gateway/nack`;
      try {
        await resilientFetch(nackUrl, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ failures: failedClaims }),
          signal: AbortSignal.timeout(6000)
        });
      } catch (nackErr) {
        console.error('[CLOUD_NACK_ERROR]', nackErr.message);
      }
    }

    database.prepare('UPDATE settings SET cloud_last_pull_timestamp = CURRENT_TIMESTAMP WHERE id = 1').run();

    return {
      mode: 'CLOUD_MODE',
      active: true,
      pulledCount: events.length,
      processedCount: processedIds.length,
      failedCount: failedClaims.length,
      lastPull: new Date().toISOString()
    };
  } catch (err) {
    return { mode: 'CLOUD_MODE', active: false, error: err.message };
  }
}

module.exports = {
  resilientFetch,
  handleCloudWebhookVerification,
  ingestCloudWebhookEvent,
  pullCloudEvents,
  acknowledgeCloudEvents,
  nackCloudEvent,
  renewCloudLease,
  syncFromCloudGateway
};
