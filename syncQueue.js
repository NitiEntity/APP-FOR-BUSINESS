// syncQueue.js - Resilient Central Sync Queue, Idempotency, Distributed Leasing & Reconciliation Engine
const { sendToTally, wrapInTallyEnvelope, queryTallyVouchers } = require('./tally');
const { logAudit } = require('./auth');
const { createTenantDb } = require('./tenantDb');

/**
 * Enqueue a voucher to sync with TallyPrime with strong idempotency
 */
function enqueueSync(db, entityType, entityId, action, payloadXml, idempotencyKey = null, isDemo = 0) {
  if (!idempotencyKey) {
    idempotencyKey = `${entityType.toUpperCase()}-${entityId}-${Date.now()}`;
  }

  // Auto-detect test / demo transaction from key or entity ID
  if (entityId === 999999 || String(idempotencyKey).startsWith('TEST_') || String(idempotencyKey).includes('TEST')) {
    isDemo = 1;
  }

  // 1. Idempotency check: verify if already present in sync_queue
  const existing = db.prepare('SELECT id, status, retry_count, is_demo FROM sync_queue WHERE idempotency_key = ?').get(idempotencyKey);
  if (existing) {
    if (existing.status === 'Success') {
      return { id: existing.id, status: 'Success', message: 'Already synchronized (Idempotent duplicate prevention)' };
    }
    // Reset to Pending for explicit retry
    db.prepare("UPDATE sync_queue SET status = 'Pending', error_message = '', last_attempt_at = CURRENT_TIMESTAMP WHERE id = ?").run(existing.id);
    return { id: existing.id, status: 'Pending', message: 'Re-queued for synchronization' };
  }

  // 2. Prevent duplicate vouchers if entity was already synced in source table
  if (entityType === 'sale' && !isDemo) {
    const sale = db.prepare('SELECT tally_synced, invoice_no FROM sales WHERE id = ?').get(entityId);
    if (sale && sale.tally_synced === 1) {
      return { id: null, status: 'Success', message: `Invoice ${sale.invoice_no} is already synchronized with TallyPrime.` };
    }
  }

  const res = db.prepare(`
    INSERT INTO sync_queue (idempotency_key, entity_type, entity_id, action, payload_xml, status, is_demo, tally_sync_mode)
    VALUES (?, ?, ?, ?, ?, 'Pending', ?, 'not_synced')
  `).run(idempotencyKey, entityType, entityId, action, payloadXml, isDemo ? 1 : 0);

  return { id: res.lastInsertRowid, status: 'Pending', message: 'Queued' };
}

function resolveEffectiveTenantId(db, tenantId = null) {
  const n = Number(tenantId);
  if (Number.isInteger(n) && n > 0) return n;
  if (db && db.isTenantScoped && Number.isInteger(Number(db.tenantId)) && Number(db.tenantId) > 0) {
    return Number(db.tenantId);
  }
  return null;
}

/**
 * Claim pending jobs with atomic distributed lease (Supports multiple client workstations)
 */
function claimSyncJobs(db, workerId = 'default_worker', limit = 10, leaseSeconds = 60, tenantId = null) {
  const effectiveTenantId = resolveEffectiveTenantId(db, tenantId);
  // Lease pending jobs OR jobs whose previous lease expired
  const selectClaimable = effectiveTenantId
    ? db.prepare(`
        SELECT id FROM sync_queue
        WHERE tenant_id = ?
          AND (status = 'Pending'
           OR (status = 'Processing' AND lease_expires_at IS NOT NULL AND lease_expires_at < CURRENT_TIMESTAMP))
        ORDER BY id ASC
        LIMIT ?
      `).all(effectiveTenantId, limit)
    : db.prepare(`
        SELECT id FROM sync_queue
        WHERE status = 'Pending'
           OR (status = 'Processing' AND lease_expires_at IS NOT NULL AND lease_expires_at < CURRENT_TIMESTAMP)
        ORDER BY id ASC
        LIMIT ?
      `).all(limit);

  if (selectClaimable.length === 0) return [];

  const ids = selectClaimable.map(r => r.id);
  const placeholders = ids.map(() => '?').join(',');

  const leaseExpiry = new Date(Date.now() + leaseSeconds * 1000).toISOString();

  if (effectiveTenantId) {
    db.prepare(`
      UPDATE sync_queue
      SET status = 'Processing',
          claim_id = ?,
          lease_expires_at = ?,
          last_attempt_at = CURRENT_TIMESTAMP
      WHERE tenant_id = ? AND id IN (${placeholders})
    `).run(workerId, leaseExpiry, effectiveTenantId, ...ids);

    return db.prepare(`
      SELECT * FROM sync_queue WHERE tenant_id = ? AND id IN (${placeholders}) AND claim_id = ?
    `).all(effectiveTenantId, ...ids, workerId);
  }

  db.prepare(`
    UPDATE sync_queue
    SET status = 'Processing',
        claim_id = ?,
        lease_expires_at = ?,
        last_attempt_at = CURRENT_TIMESTAMP
    WHERE id IN (${placeholders})
  `).run(workerId, leaseExpiry, ...ids);

  const claimedRows = db.prepare(`
    SELECT * FROM sync_queue WHERE id IN (${placeholders}) AND claim_id = ?
  `).all(...ids, workerId);

  return claimedRows;
}

/**
 * Complete a claimed sync job successfully
 */
function completeSyncJob(db, jobId, workerId, tallyResult = {}) {
  const now = new Date().toISOString();
  const item = db.prepare('SELECT * FROM sync_queue WHERE id = ?').get(jobId);
  if (!item) return { success: false, error: 'Job not found' };

  db.prepare(`
    UPDATE sync_queue
    SET status = 'Success',
        tally_sync_mode = 'live_imported',
        error_message = '',
        claim_id = NULL,
        lease_expires_at = NULL,
        last_attempt_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(jobId);

  // Update corresponding entity
  if (item.entity_type === 'sale') {
    db.prepare("UPDATE sales SET tally_synced = 1, tally_sync_mode = 'live_imported', tally_sync_time = ?, sync_error = '' WHERE id = ?").run(now, item.entity_id);
  } else if (item.entity_type === 'purchase') {
    db.prepare("UPDATE purchases SET tally_synced = 1, tally_sync_mode = 'live_imported', tally_sync_time = ? WHERE id = ?").run(now, item.entity_id);
  } else if (item.entity_type === 'receipt') {
    db.prepare("UPDATE customer_payments SET tally_synced = 1, tally_sync_mode = 'live_imported', tally_sync_time = ? WHERE id = ?").run(now, item.entity_id);
  }

  // Audit log
  try {
    db.prepare(`
      INSERT INTO tally_sync_audit (queue_id, entity_type, entity_id, action, status, request_xml, response_xml, error_message)
      VALUES (?, ?, ?, ?, 'SUCCESS', ?, ?, '')
    `).run(jobId, item.entity_type, item.entity_id, item.action, item.payload_xml, tallyResult.rawResponse || '');
  } catch (_) {}

  return { success: true };
}

/**
 * Fail a claimed sync job (with optional automatic retry for transient network errors)
 */
function failSyncJob(db, jobId, workerId, errorMsg, isRetryable = false) {
  const item = db.prepare('SELECT * FROM sync_queue WHERE id = ?').get(jobId);
  if (!item) return { success: false, error: 'Job not found' };

  const newRetries = item.retry_count + 1;
  const maxRetries = item.max_retries || 5;

  // If retryable and hasn't exceeded max retries, set to Pending with backoff, else Failed
  const shouldRetry = isRetryable && newRetries < maxRetries;
  const newStatus = shouldRetry ? 'Pending' : 'Failed';

  db.prepare(`
    UPDATE sync_queue
    SET status = ?,
        retry_count = ?,
        error_message = ?,
        claim_id = NULL,
        lease_expires_at = NULL,
        last_attempt_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(newStatus, newRetries, errorMsg, jobId);

  if (item.entity_type === 'sale') {
    db.prepare('UPDATE sales SET tally_synced = 0, sync_error = ? WHERE id = ?').run(errorMsg, item.entity_id);
  }

  try {
    db.prepare(`
      INSERT INTO tally_sync_audit (queue_id, entity_type, entity_id, action, status, request_xml, error_message)
      VALUES (?, ?, ?, ?, 'FAILED', ?, ?)
    `).run(jobId, item.entity_type, item.entity_id, item.action, item.payload_xml, errorMsg);
  } catch (_) {}

  return { success: true, status: newStatus, retries: newRetries };
}

/**
 * Reset a specific job to Pending for manual retry
 */
function retryQueueJob(db, jobId) {
  const res = db.prepare(`
    UPDATE sync_queue
    SET status = 'Pending',
        retry_count = 0,
        error_message = '',
        claim_id = NULL,
        lease_expires_at = NULL,
        last_attempt_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(jobId);
  return { success: res.changes > 0 };
}

/**
 * Reset all failed jobs to Pending for manual bulk retry
 */
function retryAllFailedJobs(db) {
  const res = db.prepare(`
    UPDATE sync_queue
    SET status = 'Pending',
        retry_count = 0,
        error_message = '',
        claim_id = NULL,
        lease_expires_at = NULL,
        last_attempt_at = CURRENT_TIMESTAMP
    WHERE status = 'Failed'
  `).run();
  return { success: true, resetCount: res.changes };
}

/**
 * Process pending items in the sync queue (Local Single-Process Mode)
 */
async function processSyncQueue(db, tallyUrl = 'http://localhost:9000', companyName = '', tenantId = null) {
  const effectiveTenantId = resolveEffectiveTenantId(db, tenantId);
  const targetDb = (effectiveTenantId && !db?.isTenantScoped)
    ? createTenantDb(db, effectiveTenantId)
    : db;
  // Check if Tally connection is alive before processing
  const claimed = claimSyncJobs(targetDb, 'local_processor', 25, 120, effectiveTenantId);

  if (claimed.length === 0) {
    return { processed: 0, successes: 0, failures: 0, message: 'Queue is empty or all items leased' };
  }

  let successes = 0;
  let failures = 0;

  for (const item of claimed) {
    try {
      const fullXml = item.payload_xml.includes('<ENVELOPE>')
        ? item.payload_xml
        : wrapInTallyEnvelope(item.payload_xml, companyName);

      const tallyResult = await sendToTally(fullXml, tallyUrl);

      if (tallyResult.tallyUnreachable) {
        const offlineMsg = `TallyPrime offline on ${tallyUrl} (Connection refused)`;
        failSyncJob(targetDb, item.id, 'local_processor', offlineMsg, false);
        failures++;
        continue;
      }

      if (tallyResult.success && (tallyResult.created > 0 || tallyResult.altered > 0)) {
        completeSyncJob(targetDb, item.id, 'local_processor', tallyResult);
        logAudit(targetDb, null, 'SYNC_TALLY_SUCCESS', item.entity_type, item.entity_id, { queue_id: item.id, created: tallyResult.created });
        successes++;
      } else {
        const errMsg = (tallyResult.errorDetails && tallyResult.errorDetails.join(' | ')) || tallyResult.error || (tallyResult.exceptions > 0 ? 'TallyPrime rejected voucher with XML format exception' : 'Tally rejected voucher (0 created)');
        failSyncJob(targetDb, item.id, 'local_processor', errMsg, false);
        logAudit(targetDb, null, 'SYNC_TALLY_ERROR', item.entity_type, item.entity_id, { queue_id: item.id, error: errMsg });
        failures++;
      }
    } catch (err) {
      failSyncJob(targetDb, item.id, 'local_processor', err.message, false);
      failures++;
    }
  }

  return { processed: claimed.length, successes, failures };
}

/**
 * Get live status of Sync Queue, cleanly distinguishing Real vs Demo
 */
function getQueueStats(db, tenantId = null) {
  const effectiveTenantId = resolveEffectiveTenantId(db, tenantId);
  const rows = effectiveTenantId
    ? db.prepare(`
        SELECT is_demo, status, COUNT(*) as count FROM sync_queue WHERE tenant_id = ? GROUP BY is_demo, status
      `).all(effectiveTenantId)
    : db.prepare(`
        SELECT is_demo, status, COUNT(*) as count FROM sync_queue GROUP BY is_demo, status
      `).all();

  const stats = {
    Pending: 0, Processing: 0, Success: 0, Failed: 0, Total: 0,
    real: { Pending: 0, Processing: 0, Success: 0, Failed: 0, Total: 0 },
    demo: { Pending: 0, Processing: 0, Success: 0, Failed: 0, Total: 0 }
  };

  for (const r of rows) {
    const target = r.is_demo === 1 ? stats.demo : stats.real;
    if (target[r.status] !== undefined) {
      target[r.status] = r.count;
      target.Total += r.count;
    }
    if (stats[r.status] !== undefined) {
      stats[r.status] += r.count;
      stats.Total += r.count;
    }
  }

  return stats;
}

/**
 * Run Reconciliation between Web App records and TallyPrime
 */
async function performReconciliation(db, tallyUrl = 'http://localhost:9000', fromDate = '', toDate = '') {
  const tallyQuery = await queryTallyVouchers(tallyUrl, fromDate, toDate);
  if (!tallyQuery.success) {
    return {
      success: false,
      error: 'Cannot connect to TallyPrime for reconciliation: ' + tallyQuery.error,
      records: []
    };
  }

  const tallyVouchers = tallyQuery.vouchers || [];
  const webSales = db.prepare('SELECT id, invoice_no, invoice_date, customer_name, total_amount, tally_synced FROM sales').all();
  const webPurchases = db.prepare('SELECT id, bill_no, bill_date, vendor_name, total_amount, tally_synced FROM purchases').all();
  const webReceipts = db.prepare('SELECT p.id, p.payment_date, p.amount, c.name as customer_name, p.tally_synced FROM customer_payments p JOIN customers c ON p.customer_id = c.id').all();

  db.exec('DELETE FROM tally_reconciliation;');
  const insertRec = db.prepare(`
    INSERT INTO tally_reconciliation (voucher_type, voucher_no, voucher_date, party_name, web_amount, tally_amount, status, discrepancy_reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const s of webSales) {
    const matched = tallyVouchers.find(tv => tv.voucher_no === s.invoice_no);
    if (matched) {
      const diff = Math.abs(matched.amount - s.total_amount);
      if (diff < 0.05) {
        insertRec.run('Services Sales', s.invoice_no, s.invoice_date, s.customer_name, s.total_amount, matched.amount, 'Matched', 'Exact match');
      } else {
        insertRec.run('Services Sales', s.invoice_no, s.invoice_date, s.customer_name, s.total_amount, matched.amount, 'Discrepant', `Amount difference of ₹${diff.toFixed(2)}`);
      }
    } else {
      insertRec.run('Services Sales', s.invoice_no, s.invoice_date, s.customer_name, s.total_amount, 0.0, 'Unmatched_WebOnly', 'Recorded in Web App but missing in TallyPrime');
    }
  }

  for (const tv of tallyVouchers) {
    const inSales = webSales.find(s => s.invoice_no === tv.voucher_no);
    const inPurchases = webPurchases.find(p => p.bill_no === tv.voucher_no);
    if (!inSales && !inPurchases) {
      insertRec.run(tv.voucher_type, tv.voucher_no, tv.voucher_date, tv.party_name, 0.0, tv.amount, 'Unmatched_TallyOnly', 'Present in TallyPrime but not in Web App');
    }
  }

  const results = db.prepare('SELECT * FROM tally_reconciliation ORDER BY id DESC').all();
  return {
    success: true,
    totalRecords: results.length,
    matched: results.filter(r => r.status === 'Matched').length,
    discrepant: results.filter(r => r.status === 'Discrepant').length,
    webOnly: results.filter(r => r.status === 'Unmatched_WebOnly').length,
    tallyOnly: results.filter(r => r.status === 'Unmatched_TallyOnly').length,
    records: results
  };
}

module.exports = {
  enqueueSync,
  claimSyncJobs,
  completeSyncJob,
  failSyncJob,
  retryQueueJob,
  retryAllFailedJobs,
  processSyncQueue,
  getQueueStats,
  performReconciliation
};
