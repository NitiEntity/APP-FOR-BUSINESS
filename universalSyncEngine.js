// universalSyncEngine.js - Provider-Agnostic Accounting Connector Registry,
// Encrypted Credential Vault, Outbox Queue (`sync_jobs`), Conflict Resolver & HMAC Webhook Dispatcher
const crypto = require('node:crypto');
const { getMasterKey, encryptCredential, decryptCredential, maskSecret } = require('./cryptoUtils');
const { testTallyConnection, sendToTally, wrapInTallyEnvelope } = require('./tally');

const PROVIDER_CAPABILITIES = {
  universal: {
    id: 'universal',
    transportType: 'native',
    capabilityTier: 'LIVE_NATIVE',
    badgeText: 'Native Live',
    livePushSupported: true,
    fileExportSupported: true,
    webhookSupported: false,
    oauthReady: false
  },
  tally: {
    id: 'tally',
    transportType: 'local_agent',
    capabilityTier: 'LOCAL_AGENT_LIVE',
    badgeText: 'Local XML Agent (9000)',
    livePushSupported: true,
    fileExportSupported: true,
    webhookSupported: false,
    oauthReady: false
  },
  universal_erp: {
    id: 'universal_erp',
    transportType: 'webhook',
    capabilityTier: 'WEBHOOK_LIVE',
    badgeText: 'Live HMAC Webhook + Pack',
    livePushSupported: true,
    fileExportSupported: true,
    webhookSupported: true,
    oauthReady: false
  },
  zoho_books: {
    id: 'zoho_books',
    transportType: 'oauth_rest',
    capabilityTier: 'ADAPTER_AND_FILE_EXPORT',
    badgeText: 'OAuth Mapper + CSV Pack',
    livePushSupported: false,
    fileExportSupported: true,
    webhookSupported: false,
    oauthReady: true
  },
  quickbooks: {
    id: 'quickbooks',
    transportType: 'oauth_rest',
    capabilityTier: 'ADAPTER_AND_FILE_EXPORT',
    badgeText: 'QBO Mapper + .IIF/CSV',
    livePushSupported: false,
    fileExportSupported: true,
    webhookSupported: false,
    oauthReady: true
  },
  xero: {
    id: 'xero',
    transportType: 'oauth_rest',
    capabilityTier: 'ADAPTER_AND_FILE_EXPORT',
    badgeText: 'Xero Mapper + CSV Pack',
    livePushSupported: false,
    fileExportSupported: true,
    webhookSupported: false,
    oauthReady: true
  },
  busy: {
    id: 'busy',
    transportType: 'file_export',
    capabilityTier: 'FILE_EXPORT_READY',
    badgeText: 'File Export Pack',
    livePushSupported: false,
    fileExportSupported: true,
    webhookSupported: false,
    oauthReady: false
  },
  marg_erp: {
    id: 'marg_erp',
    transportType: 'file_export',
    capabilityTier: 'FILE_EXPORT_READY',
    badgeText: 'File Export Pack',
    livePushSupported: false,
    fileExportSupported: true,
    webhookSupported: false,
    oauthReady: false
  },
  vyapar: {
    id: 'vyapar',
    transportType: 'file_export',
    capabilityTier: 'FILE_EXPORT_READY',
    badgeText: 'File Export Pack',
    livePushSupported: false,
    fileExportSupported: true,
    webhookSupported: false,
    oauthReady: false
  },
  cleartax_gst: {
    id: 'cleartax_gst',
    transportType: 'file_export',
    capabilityTier: 'FILE_EXPORT_READY',
    badgeText: 'GSTR-1 JSON & CSV',
    livePushSupported: false,
    fileExportSupported: true,
    webhookSupported: false,
    oauthReady: false
  }
};

function ensureUniversalSyncSchema(rawDb) {
  rawDb.exec(`
    CREATE TABLE IF NOT EXISTS tenant_connectors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      provider_id TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      transport_type TEXT NOT NULL DEFAULT 'native',
      encrypted_credentials_json TEXT DEFAULT '',
      ledger_mapping_json TEXT NOT NULL DEFAULT '{}',
      sync_direction TEXT NOT NULL DEFAULT 'push' CHECK (sync_direction IN ('push', 'pull', 'bidirectional')),
      is_active INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'configured', -- 'configured', 'connected', 'needs_credentials', 'error'
      last_test_at TEXT DEFAULT NULL,
      last_test_detail TEXT DEFAULT '',
      last_sync_at TEXT DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tenant_id, provider_id),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sync_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      connector_id INTEGER DEFAULT NULL,
      provider_id TEXT NOT NULL DEFAULT 'universal',
      idempotency_key TEXT NOT NULL,
      entity_type TEXT NOT NULL, -- 'sale', 'purchase', 'receipt', 'payment', 'credit_note', 'debit_note', 'journal'
      entity_id INTEGER NOT NULL,
      action TEXT NOT NULL DEFAULT 'Create',
      payload_json TEXT NOT NULL DEFAULT '{}',
      payload_xml TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Processing', 'Synced', 'ExportReady', 'Failed', 'DeadLetter', 'Conflict')),
      external_ref_id TEXT DEFAULT '',
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 5,
      next_retry_at TEXT DEFAULT NULL,
      error_message TEXT DEFAULT '',
      claim_id TEXT DEFAULT NULL,
      lease_expires_at TEXT DEFAULT NULL,
      last_attempt_at TEXT DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tenant_id, idempotency_key),
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sync_conflicts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      connector_id INTEGER DEFAULT NULL,
      provider_id TEXT NOT NULL DEFAULT 'universal',
      job_id INTEGER DEFAULT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      local_snapshot_json TEXT NOT NULL DEFAULT '{}',
      external_snapshot_json TEXT NOT NULL DEFAULT '{}',
      conflict_reason TEXT DEFAULT '',
      resolution_status TEXT NOT NULL DEFAULT 'open' CHECK (resolution_status IN ('open', 'keep_local', 'accept_external', 'ignored')),
      resolved_by INTEGER DEFAULT NULL,
      resolved_at TEXT DEFAULT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_tc_tenant ON tenant_connectors(tenant_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_sj_tenant_status ON sync_jobs(tenant_id, status, next_retry_at);
    CREATE INDEX IF NOT EXISTS idx_sc_tenant_status ON sync_conflicts(tenant_id, resolution_status);
  `);
}

function getDefaultLedgerMapping(rawDb, tenantId) {
  const ts = rawDb.prepare('SELECT * FROM tenant_settings WHERE tenant_id = ?').get(tenantId) || {};
  return {
    sales_ledger: ts.sales_ledger || 'Sales Services',
    sales_goods_ledger: ts.sales_goods_ledger || 'Sales Goods',
    purchase_ledger: ts.purchase_ledger || 'Purchase Services',
    output_cgst_ledger: ts.output_cgst_ledger || 'Output CGST',
    output_sgst_ledger: ts.output_sgst_ledger || 'Output SGST',
    output_igst_ledger: ts.output_igst_ledger || 'Output IGST',
    input_cgst_ledger: ts.input_cgst_ledger || 'Input CGST',
    input_sgst_ledger: ts.input_sgst_ledger || 'Input SGST',
    input_igst_ledger: ts.input_igst_ledger || 'Input IGST',
    cash_ledger: ts.cash_ledger || 'Cash',
    bank_ledger: ts.bank_ledger || 'Bank Account',
    upi_ledger: ts.upi_ledger || 'UPI Clearing',
    tally_url: ts.tally_url || 'http://127.0.0.1:9000',
    tally_company: ts.tally_company || ts.shop_name || ''
  };
}

function decryptConnectorSecrets(rawDb, connectorRow) {
  if (!connectorRow || !connectorRow.encrypted_credentials_json) return {};
  try {
    const rawStr = connectorRow.encrypted_credentials_json;
    const jsonStr = rawStr.startsWith('enc::')
      ? decryptCredential(rawStr, getMasterKey(rawDb))
      : rawStr;
    return JSON.parse(jsonStr || '{}');
  } catch (_) {
    return {};
  }
}

function maskConnectorRow(rawDb, row) {
  const secrets = decryptConnectorSecrets(rawDb, row);
  let mapping = {};
  try { mapping = JSON.parse(row.ledger_mapping_json || '{}'); } catch (_) {}
  const cap = PROVIDER_CAPABILITIES[row.provider_id] || PROVIDER_CAPABILITIES.universal;

  return {
    id: row.id,
    tenant_id: row.tenant_id,
    provider_id: row.provider_id,
    display_name: row.display_name || row.provider_id,
    transport_type: row.transport_type,
    capability: cap,
    sync_direction: row.sync_direction,
    is_active: Boolean(row.is_active),
    status: row.status,
    ledger_mapping: mapping,
    last_test_at: row.last_test_at,
    last_test_detail: row.last_test_detail,
    last_sync_at: row.last_sync_at,
    credentials: {
      webhook_url: secrets.webhook_url || '',
      webhook_secret_configured: Boolean(secrets.webhook_secret),
      webhook_secret_masked: secrets.webhook_secret ? maskSecret(secrets.webhook_secret) : '',
      api_token_configured: Boolean(secrets.api_token),
      api_token_masked: secrets.api_token ? maskSecret(secrets.api_token) : '',
      client_id_configured: Boolean(secrets.client_id),
      client_secret_configured: Boolean(secrets.client_secret),
      organization_id: secrets.organization_id || '',
      tally_url: secrets.tally_url || mapping.tally_url || 'http://127.0.0.1:9000',
      tally_company: secrets.tally_company || mapping.tally_company || ''
    }
  };
}

function ensureDefaultConnectorForTenant(rawDb, tenantId) {
  ensureUniversalSyncSchema(rawDb);
  const ts = rawDb.prepare('SELECT accounting_software, accounting_webhook_url, shop_name FROM tenant_settings WHERE tenant_id = ?').get(tenantId) || {};
  const providerId = PROVIDER_CAPABILITIES[ts.accounting_software] ? ts.accounting_software : 'universal';
  const existing = rawDb.prepare('SELECT id FROM tenant_connectors WHERE tenant_id = ? AND provider_id = ?').get(tenantId, providerId);
  if (existing) return existing.id;

  const cap = PROVIDER_CAPABILITIES[providerId];
  const mapping = getDefaultLedgerMapping(rawDb, tenantId);
  let encryptedCreds = '';
  if (ts.accounting_webhook_url) {
    encryptedCreds = encryptCredential(JSON.stringify({ webhook_url: ts.accounting_webhook_url }), getMasterKey(rawDb));
  }

  const ins = rawDb.prepare(`
    INSERT INTO tenant_connectors (
      tenant_id, provider_id, display_name, transport_type, encrypted_credentials_json,
      ledger_mapping_json, sync_direction, is_active, status
    ) VALUES (?, ?, ?, ?, ?, ?, 'push', 1, 'configured')
  `).run(tenantId, providerId, ts.shop_name ? `${providerId} (${ts.shop_name})` : providerId, cap.transportType, encryptedCreds, JSON.stringify(mapping));
  return Number(ins.lastInsertRowid);
}

function isAllowedWebhookUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

function configureTenantConnector(rawDb, tenantId, payload) {
  ensureUniversalSyncSchema(rawDb);
  const providerId = String(payload.provider_id || payload.accounting_software || 'universal').trim();
  const cap = PROVIDER_CAPABILITIES[providerId];
  if (!cap) throw new Error(`Unsupported accounting provider: ${providerId}`);

  const existing = rawDb.prepare('SELECT * FROM tenant_connectors WHERE tenant_id = ? AND provider_id = ?').get(tenantId, providerId);
  const prevSecrets = existing ? decryptConnectorSecrets(rawDb, existing) : {};
  let prevMapping = existing ? (() => { try { return JSON.parse(existing.ledger_mapping_json || '{}'); } catch (_) { return {}; } })() : getDefaultLedgerMapping(rawDb, tenantId);

  const nextSecrets = { ...prevSecrets };
  const credIn = payload.credentials || {};
  if (credIn.webhook_url !== undefined) {
    const wUrl = String(credIn.webhook_url || '').trim();
    if (wUrl && !isAllowedWebhookUrl(wUrl)) {
      throw new Error('Webhook URL must use HTTPS (or http://127.0.0.1 / localhost for local testing).');
    }
    nextSecrets.webhook_url = wUrl;
  }
  if (credIn.webhook_secret && !String(credIn.webhook_secret).includes('•')) {
    nextSecrets.webhook_secret = String(credIn.webhook_secret).trim();
  }
  if (credIn.api_token && !String(credIn.api_token).includes('•')) {
    nextSecrets.api_token = String(credIn.api_token).trim();
  }
  if (credIn.client_id !== undefined && !String(credIn.client_id).includes('•')) {
    nextSecrets.client_id = String(credIn.client_id).trim();
  }
  if (credIn.client_secret && !String(credIn.client_secret).includes('•')) {
    nextSecrets.client_secret = String(credIn.client_secret).trim();
  }
  if (credIn.organization_id !== undefined) nextSecrets.organization_id = String(credIn.organization_id).trim();
  if (credIn.tally_url !== undefined) nextSecrets.tally_url = String(credIn.tally_url).trim();
  if (credIn.tally_company !== undefined) nextSecrets.tally_company = String(credIn.tally_company).trim();

  if (payload.ledger_mapping && typeof payload.ledger_mapping === 'object') {
    prevMapping = { ...prevMapping, ...payload.ledger_mapping };
  }

  const encrypted = encryptCredential(JSON.stringify(nextSecrets), getMasterKey(rawDb));
  const syncDirection = ['push', 'pull', 'bidirectional'].includes(payload.sync_direction) ? payload.sync_direction : 'push';

  rawDb.exec('BEGIN IMMEDIATE;');
  try {
    // Mark chosen provider as the active connector for this tenant
    rawDb.prepare('UPDATE tenant_connectors SET is_active = 0 WHERE tenant_id = ?').run(tenantId);
    if (existing) {
      rawDb.prepare(`
        UPDATE tenant_connectors
        SET transport_type = ?, encrypted_credentials_json = ?, ledger_mapping_json = ?,
            sync_direction = ?, is_active = 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND tenant_id = ?
      `).run(cap.transportType, encrypted, JSON.stringify(prevMapping), syncDirection, existing.id, tenantId);
    } else {
      rawDb.prepare(`
        INSERT INTO tenant_connectors (
          tenant_id, provider_id, display_name, transport_type, encrypted_credentials_json,
          ledger_mapping_json, sync_direction, is_active, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'configured')
      `).run(tenantId, providerId, payload.display_name || providerId, cap.transportType, encrypted, JSON.stringify(prevMapping), syncDirection);
    }

    // Mirror active provider & optional webhook URL cleanly into tenant_settings & tenants
    rawDb.prepare(`
      UPDATE tenant_settings
      SET accounting_software = ?,
          accounting_webhook_url = COALESCE(?, accounting_webhook_url),
          tally_url = COALESCE(?, tally_url),
          tally_company = COALESCE(?, tally_company)
      WHERE tenant_id = ?
    `).run(
      providerId,
      nextSecrets.webhook_url || null,
      nextSecrets.tally_url || null,
      nextSecrets.tally_company || null,
      tenantId
    );
    rawDb.prepare('UPDATE tenants SET accounting_software = ? WHERE id = ?').run(providerId, tenantId);
    rawDb.exec('COMMIT;');
  } catch (err) {
    try { rawDb.exec('ROLLBACK;'); } catch (_) {}
    throw err;
  }

  const row = rawDb.prepare('SELECT * FROM tenant_connectors WHERE tenant_id = ? AND provider_id = ?').get(tenantId, providerId);
  return maskConnectorRow(rawDb, row);
}

/**
 * Dispatch an HMAC-SHA256 signed JSON event to a configured ERP webhook URL
 */
async function sendSignedWebhook(webhookUrl, webhookSecret, eventEnvelope) {
  if (!isAllowedWebhookUrl(webhookUrl)) {
    throw new Error('Blocked insecure webhook URL');
  }
  const rawBody = JSON.stringify(eventEnvelope);
  const timestamp = new Date().toISOString();
  const headers = {
    'Content-Type': 'application/json',
    'X-PortalLedger-Event': `${eventEnvelope.entity_type}.${eventEnvelope.action}`,
    'X-PortalLedger-Delivery': String(eventEnvelope.idempotency_key || ''),
    'X-PortalLedger-Timestamp': timestamp
  };
  if (webhookSecret) {
    const sig = crypto.createHmac('sha256', webhookSecret).update(`${timestamp}.${rawBody}`).digest('hex');
    headers['X-PortalLedger-Signature'] = `sha256=${sig}`;
    headers['X-PortalLedger-Signature-V1'] = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: rawBody,
      signal: controller.signal
    });
    const text = await res.text();
    return { status: res.status, ok: res.ok, body: text };
  } finally {
    clearTimeout(timeout);
  }
}

async function testConnectorConnection(rawDb, tenantId, providerId = null) {
  ensureUniversalSyncSchema(rawDb);
  const connId = ensureDefaultConnectorForTenant(rawDb, tenantId);
  const row = providerId
    ? rawDb.prepare('SELECT * FROM tenant_connectors WHERE tenant_id = ? AND provider_id = ?').get(tenantId, providerId)
    : rawDb.prepare('SELECT * FROM tenant_connectors WHERE tenant_id = ? AND is_active = 1 LIMIT 1').get(tenantId) ||
      rawDb.prepare('SELECT * FROM tenant_connectors WHERE id = ?').get(connId);

  if (!row) throw new Error('Connector configuration not found for this tenant.');
  const secrets = decryptConnectorSecrets(rawDb, row);
  const cap = PROVIDER_CAPABILITIES[row.provider_id] || PROVIDER_CAPABILITIES.universal;
  let result = { success: false, provider_id: row.provider_id, capabilityTier: cap.capabilityTier };

  if (row.provider_id === 'universal') {
    const coaCount = rawDb.prepare('SELECT COUNT(*) as c FROM chart_of_accounts WHERE tenant_id = ? AND is_active = 1').get(tenantId).c;
    result = { success: true, status: 'connected', provider_id: 'universal', capabilityTier: cap.capabilityTier, detail: `Native SQLite Double-Entry Ledger active (${coaCount} COA accounts).` };
  } else if (row.provider_id === 'tally') {
    const tallyUrl = secrets.tally_url || 'http://127.0.0.1:9000';
    const probe = await testTallyConnection(tallyUrl);
    result = {
      success: Boolean(probe.online),
      status: probe.online ? 'connected' : 'needs_credentials',
      provider_id: 'tally',
      capabilityTier: cap.capabilityTier,
      detail: probe.online
        ? `Connected to TallyPrime at ${tallyUrl}${probe.company ? ` (${probe.company})` : ''}`
        : (probe.error || `TallyPrime offline at ${tallyUrl}`)
    };
  } else if (row.provider_id === 'universal_erp') {
    if (!secrets.webhook_url) {
      result = { success: false, status: 'needs_credentials', provider_id: 'universal_erp', capabilityTier: cap.capabilityTier, detail: 'Configure a webhook URL first (or use Accounting Export Packs).' };
    } else {
      try {
        const res = await sendSignedWebhook(secrets.webhook_url, secrets.webhook_secret || '', {
          event: 'connector.ping',
          tenant_id: tenantId,
          provider_id: 'universal_erp',
          entity_type: 'system',
          action: 'Ping',
          idempotency_key: `PING-${tenantId}-${Date.now()}`,
          timestamp: new Date().toISOString()
        });
        result = {
          success: res.ok,
          status: res.ok ? 'connected' : 'error',
          provider_id: 'universal_erp',
          capabilityTier: cap.capabilityTier,
          httpStatus: res.status,
          detail: res.ok ? `Signed HMAC webhook delivered (HTTP ${res.status})` : `Webhook returned HTTP ${res.status}`
        };
      } catch (err) {
        result = { success: false, status: 'error', provider_id: 'universal_erp', capabilityTier: cap.capabilityTier, detail: err.message };
      }
    }
  } else if (cap.oauthReady) {
    const hasOAuth = Boolean(secrets.client_id && (secrets.api_token || secrets.client_secret));
    result = {
      success: true,
      status: hasOAuth ? 'configured' : 'needs_credentials',
      provider_id: row.provider_id,
      capabilityTier: cap.capabilityTier,
      detail: hasOAuth
        ? `${row.provider_id} OAuth credentials vaulted & encrypted; structured CSV/JSON mapper ready.`
        : `File export packs ready for ${row.provider_id}; supply OAuth credentials when activating cloud push.`
    };
  } else {
    result = {
      success: true,
      status: 'configured',
      provider_id: row.provider_id,
      capabilityTier: cap.capabilityTier,
      detail: `File-based import pack (${cap.badgeText}) ready for download.`
    };
  }

  rawDb.prepare(`
    UPDATE tenant_connectors
    SET status = ?, last_test_at = CURRENT_TIMESTAMP, last_test_detail = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND tenant_id = ?
  `).run(result.status || 'configured', result.detail || '', row.id, tenantId);

  return result;
}

/**
 * Enqueue a canonical accounting entity event into universal `sync_jobs` outbox
 */
function enqueueUniversalSync(rawDb, tenantId, {
  entityType,
  entityId,
  action = 'Create',
  payloadJson = {},
  payloadXml = '',
  idempotencyKey = null
}) {
  ensureUniversalSyncSchema(rawDb);
  const ts = rawDb.prepare('SELECT accounting_mode, accounting_software FROM tenant_settings WHERE tenant_id = ?').get(tenantId) || {};
  const mode = ts.accounting_mode || 'built_in';
  const providerId = ts.accounting_software || 'universal';

  // Skip external queueing when tenant runs purely built-in native ledger (unless provider != universal)
  if (mode === 'built_in' && providerId === 'universal') {
    return { skipped: true, reason: 'built_in_native_mode' };
  }

  const connId = ensureDefaultConnectorForTenant(rawDb, tenantId);
  const key = idempotencyKey || `${providerId.toUpperCase()}-${entityType.toUpperCase()}-${entityId}-${action.toUpperCase()}`;

  const existing = rawDb.prepare('SELECT id, status FROM sync_jobs WHERE tenant_id = ? AND idempotency_key = ?').get(tenantId, key);
  if (existing) {
    if (existing.status === 'Synced') {
      return { id: existing.id, status: 'Synced', message: 'Already synchronized (idempotent)' };
    }
    rawDb.prepare("UPDATE sync_jobs SET status = 'Pending', next_retry_at = NULL, error_message = '' WHERE id = ? AND tenant_id = ?").run(existing.id, tenantId);
    return { id: existing.id, status: 'Pending', message: 'Re-queued' };
  }

  const ins = rawDb.prepare(`
    INSERT INTO sync_jobs (
      tenant_id, connector_id, provider_id, idempotency_key, entity_type, entity_id,
      action, payload_json, payload_xml, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending')
  `).run(tenantId, connId, providerId, key, entityType, entityId, action, JSON.stringify(payloadJson || {}), payloadXml || '');

  return { id: Number(ins.lastInsertRowid), status: 'Pending', provider_id: providerId, idempotency_key: key };
}

function claimSyncJobsUniversal(rawDb, tenantId, workerId = 'saas_worker', limit = 10, leaseSeconds = 60) {
  ensureUniversalSyncSchema(rawDb);
  const nowIso = new Date().toISOString();
  const candidates = rawDb.prepare(`
    SELECT id FROM sync_jobs
    WHERE tenant_id = ?
      AND (
        (status IN ('Pending', 'Failed') AND (next_retry_at IS NULL OR next_retry_at <= ?))
        OR (status = 'Processing' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?)
      )
    ORDER BY id ASC LIMIT ?
  `).all(tenantId, nowIso, nowIso, limit);

  if (!candidates.length) return [];
  const ids = candidates.map(r => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const leaseUntil = new Date(Date.now() + leaseSeconds * 1000).toISOString();

  rawDb.prepare(`
    UPDATE sync_jobs
    SET status = 'Processing', claim_id = ?, lease_expires_at = ?, last_attempt_at = CURRENT_TIMESTAMP
    WHERE tenant_id = ? AND id IN (${placeholders})
  `).run(workerId, leaseUntil, tenantId, ...ids);

  return rawDb.prepare(`
    SELECT * FROM sync_jobs WHERE tenant_id = ? AND id IN (${placeholders}) AND claim_id = ?
  `).all(tenantId, ...ids, workerId);
}

function recordSyncConflict(rawDb, tenantId, {
  connectorId = null,
  providerId = 'universal',
  jobId = null,
  entityType,
  entityId,
  localSnapshot = {},
  externalSnapshot = {},
  reason = ''
}) {
  ensureUniversalSyncSchema(rawDb);
  const ins = rawDb.prepare(`
    INSERT INTO sync_conflicts (
      tenant_id, connector_id, provider_id, job_id, entity_type, entity_id,
      local_snapshot_json, external_snapshot_json, conflict_reason, resolution_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')
  `).run(tenantId, connectorId, providerId, jobId, entityType, entityId, JSON.stringify(localSnapshot), JSON.stringify(externalSnapshot), reason);

  if (jobId) {
    rawDb.prepare("UPDATE sync_jobs SET status = 'Conflict', error_message = ?, claim_id = NULL, lease_expires_at = NULL WHERE id = ? AND tenant_id = ?")
      .run(reason || 'Conflict requires resolution', jobId, tenantId);
  }
  return Number(ins.lastInsertRowid);
}

function resolveSyncConflict(rawDb, tenantId, conflictId, resolutionStatus, resolvedBy = null) {
  if (!['keep_local', 'accept_external', 'ignored'].includes(resolutionStatus)) {
    throw new Error('Invalid resolution status (keep_local | accept_external | ignored)');
  }
  const c = rawDb.prepare('SELECT * FROM sync_conflicts WHERE id = ? AND tenant_id = ?').get(conflictId, tenantId);
  if (!c) throw new Error('Sync conflict not found');

  rawDb.prepare(`
    UPDATE sync_conflicts
    SET resolution_status = ?, resolved_by = ?, resolved_at = CURRENT_TIMESTAMP
    WHERE id = ? AND tenant_id = ?
  `).run(resolutionStatus, resolvedBy, conflictId, tenantId);

  if (c.job_id) {
    if (resolutionStatus === 'keep_local') {
      rawDb.prepare("UPDATE sync_jobs SET status = 'Pending', next_retry_at = NULL, error_message = '' WHERE id = ? AND tenant_id = ?").run(c.job_id, tenantId);
    } else {
      rawDb.prepare("UPDATE sync_jobs SET status = 'Synced', error_message = '' WHERE id = ? AND tenant_id = ?").run(c.job_id, tenantId);
    }
  }
  return { success: true, conflictId, resolutionStatus };
}

function failUniversalJob(rawDb, tenantId, jobId, errorMsg) {
  const job = rawDb.prepare('SELECT * FROM sync_jobs WHERE id = ? AND tenant_id = ?').get(jobId, tenantId);
  if (!job) return;
  const retries = (job.retry_count || 0) + 1;
  const maxRetries = job.max_retries || 5;
  const dead = retries >= maxRetries;
  const delaySec = Math.min(3600, 30 * Math.pow(2, retries - 1));
  const nextRetry = dead ? null : new Date(Date.now() + delaySec * 1000).toISOString();

  rawDb.prepare(`
    UPDATE sync_jobs
    SET status = ?, retry_count = ?, next_retry_at = ?, error_message = ?, claim_id = NULL, lease_expires_at = NULL
    WHERE id = ? AND tenant_id = ?
  `).run(dead ? 'DeadLetter' : 'Failed', retries, nextRetry, String(errorMsg || 'Sync failed'), jobId, tenantId);
}

/**
 * Process claimed outbox sync jobs per tenant using active provider adapter
 */
async function processUniversalSyncJobs(rawDb, tenantId) {
  ensureUniversalSyncSchema(rawDb);
  const claimed = claimSyncJobsUniversal(rawDb, tenantId, `worker-t${tenantId}`, 10, 60);
  if (!claimed.length) return { processed: 0, synced: 0, exportReady: 0, failed: 0, conflicts: 0 };

  const stats = { processed: claimed.length, synced: 0, exportReady: 0, failed: 0, conflicts: 0 };
  for (const job of claimed) {
    const conn = job.connector_id
      ? rawDb.prepare('SELECT * FROM tenant_connectors WHERE id = ? AND tenant_id = ?').get(job.connector_id, tenantId)
      : rawDb.prepare('SELECT * FROM tenant_connectors WHERE tenant_id = ? AND provider_id = ?').get(tenantId, job.provider_id);
    const secrets = decryptConnectorSecrets(rawDb, conn);
    const cap = PROVIDER_CAPABILITIES[job.provider_id] || PROVIDER_CAPABILITIES.universal;

    try {
      if (job.provider_id === 'universal') {
        rawDb.prepare("UPDATE sync_jobs SET status = 'Synced', external_ref_id = ?, claim_id = NULL, lease_expires_at = NULL WHERE id = ? AND tenant_id = ?")
          .run(`NATIVE-${job.entity_type.toUpperCase()}-${job.entity_id}`, job.id, tenantId);
        stats.synced++;
      } else if (job.provider_id === 'universal_erp') {
        if (!secrets.webhook_url) {
          // No live webhook URL configured -> mark ExportReady for CSV/JSON bundle pickup
          rawDb.prepare("UPDATE sync_jobs SET status = 'ExportReady', claim_id = NULL, lease_expires_at = NULL WHERE id = ? AND tenant_id = ?").run(job.id, tenantId);
          stats.exportReady++;
        } else {
          let payloadParsed = {};
          try { payloadParsed = JSON.parse(job.payload_json || '{}'); } catch (_) {}
          const whRes = await sendSignedWebhook(secrets.webhook_url, secrets.webhook_secret || '', {
            event: `${job.entity_type}.${job.action.toLowerCase()}`,
            tenant_id: tenantId,
            provider_id: 'universal_erp',
            entity_type: job.entity_type,
            entity_id: job.entity_id,
            action: job.action,
            idempotency_key: job.idempotency_key,
            payload: payloadParsed
          });
          if (whRes.status === 409) {
            let extSnap = {};
            try { extSnap = JSON.parse(whRes.body || '{}'); } catch (_) {}
            recordSyncConflict(rawDb, tenantId, {
              connectorId: conn?.id || null,
              providerId: 'universal_erp',
              jobId: job.id,
              entityType: job.entity_type,
              entityId: job.entity_id,
              localSnapshot: payloadParsed,
              externalSnapshot: extSnap,
              reason: 'Remote ERP returned 409 Conflict'
            });
            stats.conflicts++;
          } else if (whRes.ok) {
            rawDb.prepare("UPDATE sync_jobs SET status = 'Synced', external_ref_id = ?, error_message = '', claim_id = NULL, lease_expires_at = NULL WHERE id = ? AND tenant_id = ?")
              .run(`WEBHOOK-${whRes.status}-${Date.now()}`, job.id, tenantId);
            rawDb.prepare('UPDATE tenant_connectors SET last_sync_at = CURRENT_TIMESTAMP WHERE id = ? AND tenant_id = ?').run(conn.id, tenantId);
            stats.synced++;
          } else {
            failUniversalJob(rawDb, tenantId, job.id, `Webhook HTTP ${whRes.status}: ${whRes.body.slice(0, 140)}`);
            stats.failed++;
          }
        }
      } else if (job.provider_id === 'tally') {
        const tallyUrl = secrets.tally_url || 'http://127.0.0.1:9000';
        const xmlBody = job.payload_xml || '';
        if (!xmlBody) {
          rawDb.prepare("UPDATE sync_jobs SET status = 'ExportReady', claim_id = NULL, lease_expires_at = NULL WHERE id = ? AND tenant_id = ?").run(job.id, tenantId);
          stats.exportReady++;
        } else {
          const tRes = await sendToTally(tallyUrl, wrapInTallyEnvelope(xmlBody, secrets.tally_company || ''));
          if (tRes.success) {
            rawDb.prepare("UPDATE sync_jobs SET status = 'Synced', external_ref_id = 'TALLY_XML_OK', error_message = '', claim_id = NULL, lease_expires_at = NULL WHERE id = ? AND tenant_id = ?").run(job.id, tenantId);
            stats.synced++;
          } else {
            failUniversalJob(rawDb, tenantId, job.id, tRes.error || 'TallyPrime unreachable');
            stats.failed++;
          }
        }
      } else if (cap.fileExportSupported) {
        // File-export / OAuth-ready adapters without active cloud push mark jobs ready for clean formatted download
        rawDb.prepare("UPDATE sync_jobs SET status = 'ExportReady', claim_id = NULL, lease_expires_at = NULL WHERE id = ? AND tenant_id = ?").run(job.id, tenantId);
        stats.exportReady++;
      }
    } catch (err) {
      failUniversalJob(rawDb, tenantId, job.id, err.message);
      stats.failed++;
    }
  }
  return stats;
}

function getUniversalSyncStats(rawDb, tenantId) {
  ensureUniversalSyncSchema(rawDb);
  const counts = { Pending: 0, Processing: 0, Synced: 0, ExportReady: 0, Failed: 0, DeadLetter: 0, Conflict: 0 };
  const rows = rawDb.prepare('SELECT status, COUNT(*) as c FROM sync_jobs WHERE tenant_id = ? GROUP BY status').all(tenantId);
  for (const r of rows) counts[r.status] = r.c;
  const openConflicts = rawDb.prepare("SELECT COUNT(*) as c FROM sync_conflicts WHERE tenant_id = ? AND resolution_status = 'open'").get(tenantId).c;
  return { counts, openConflicts };
}

module.exports = {
  PROVIDER_CAPABILITIES,
  ensureUniversalSyncSchema,
  ensureDefaultConnectorForTenant,
  configureTenantConnector,
  maskConnectorRow,
  testConnectorConnection,
  enqueueUniversalSync,
  claimSyncJobsUniversal,
  processUniversalSyncJobs,
  recordSyncConflict,
  resolveSyncConflict,
  failUniversalJob,
  getUniversalSyncStats
};
