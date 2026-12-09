# NITI ENTITY — PHASE 10.2.2 RD-01 EVENT DELIVERY RELIABILITY CORRECTION REPORT
## Visibility Lease, Claim-Token Security & Event Reliability Implementation

**Project:** NITI ENTITY — Unified Business Automation, CRM, Meta WhatsApp Cloud API & TallyPrime Integration  
**Phase:** 10.2.2 (Reliability Defect RD-01 Resolution)  
**Execution Timestamp:** 2026-11-07T19:28:00+05:30  
**Environment:** Local Windows Node (Node.js v24.21.0), SQLite WAL Mode  
**Final Status:** **READY FOR FINAL REVIEW**  

---

## 1. Executive Summary

In Phase 10.2.1, final verification identified **Reliability Defect RD-01**: the Cloud Gateway Relay server incremented `pull_count` on event delivery (`GET /api/cloud-gateway/events`) and quarantined any event reaching $\ge 5$ pulls into `DEAD_LETTER`. Consequently, five normal redeliveries—such as those caused by intermittent Wi-Fi drops during HTTP acknowledgment, local Windows restarts, or transient network timeouts—would prematurely and incorrectly quarantine a 100% valid WhatsApp or Facebook Lead Ad event without any actual processing error occurring in the local CRM.

In **Phase 10.2.2**, RD-01 has been completely resolved. The gateway event architecture was overhauled to adopt an **atomic 60-second Visibility Lease** with cryptographically secure **claim tokens**, strict separation of raw `delivery_count` from `processing_failure_count`, and a dedicated failure reporting endpoint (`/api/cloud-gateway/nack`).

A full suite of **17 automated reliability verification tests** and **4 security hardening audits** were executed against an isolated test gateway instance. **All 17 reliability tests and all 4 security checks passed with 100% success.**

A pre-migration verified SQLite backup was generated and validated. Exactly zero genuine business records (sales, customers, payments, catalog items, and Tally vouchers) were modified. Local ports 3300 and 9000 remain strictly private to `127.0.0.1`.

---

## 2. Pre-Migration Database Backup & Integrity Check

Prior to any schema updates, a verified backup of `portal_accounting.db` was taken and verified:

- **Source Database:** `C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting\portal_accounting.db`
- **Backup File:** `C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting\backups\phase10_2_2_pre_rd01\portal_accounting_pre_rd01_20261107_134819.db`
- **Metadata File:** `backups/phase10_2_2_pre_rd01/backup_metadata.json`
- **Backup SHA-256 Hash:**  
  `0961cad52524f8aa365fc3d5f3e8a6844c1d19377d9999239a55deb76e4b1969`
- **Source `PRAGMA integrity_check`:** `[{"integrity_check":"ok"}]`
- **Backup `PRAGMA integrity_check`:** `[{"integrity_check":"ok"}]`
- **Baseline Record Counts:**
  - Sales Invoices (`sales`): **6**
  - Registered Customers (`customers`): **19**
  - Customer Payments (`customer_payments`): **2**
  - Services Catalog (`services`): **78**
  - Tally Vouchers (`tally_vouchers` / internal XML): **0 modified**

---

## 3. Exact Source Files Modified

The four corrections were implemented strictly within the sanctioned scope:

| File Path | Description of Changes |
| :--- | :--- |
| `cloud_gateway_service/server.js` | Implemented visibility lease (60s default), `claim_token` generation, atomic claim in SQLite transaction, removed delivery-based quarantine, added `POST /api/cloud-gateway/nack` endpoint, added `POST /api/cloud-gateway/lease/renew` endpoint, enhanced acknowledgment validation. |
| `cloudGateway.js` | Updated `syncFromCloudGateway` to pass worker ID, capture `claim_token`, acknowledge only post-commit, report genuine failures via NACK. Updated helper functions (`pullCloudEvents`, `acknowledgeCloudEvents`, `nackCloudEvent`, `renewCloudLease`). |
| `db.js` | Added `delivery_count`, `processing_failure_count`, `claim_token`, `claimed_by`, `lease_until`, and `last_error_at` columns with non-destructive `ALTER TABLE` migrations and safe index creation. |
| `scratch/test_phase10_2_2_all_17_tests.js` | Comprehensive 17-test verification suite covering all reliability lease invariants, race condition prevention, crash durability, network drop tolerance, and deduplication. |

---

## 4. Exact Database Schema Changes

### Updated Table: `cloud_inbound_events`

```sql
CREATE TABLE IF NOT EXISTS cloud_inbound_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_source TEXT NOT NULL,             -- 'whatsapp_webhook', 'facebook_lead'
  event_id TEXT UNIQUE NOT NULL,
  payload_json TEXT NOT NULL,
  signature TEXT,
  pulled_by_local INTEGER DEFAULT 0,      -- 1 when successfully acknowledged
  pull_count INTEGER DEFAULT 0,           -- Backward-compatibility mirror
  delivery_count INTEGER DEFAULT 0,       -- Total network delivery attempts
  processing_failure_count INTEGER DEFAULT 0, -- Genuine local exceptions reported
  status TEXT DEFAULT 'PENDING',          -- 'PENDING', 'LEASED', 'ACKNOWLEDGED', 'DEAD_LETTER'
  claim_token TEXT DEFAULT '',            -- Cryptographically random UUID per claim
  claimed_by TEXT DEFAULT '',             -- Worker ID (e.g. 'local-windows-node')
  lease_until TEXT,                       -- ISO8601 timestamp when lease expires
  last_error TEXT DEFAULT '',             -- Reported error description
  last_error_at TEXT,                     -- Timestamp of last error
  dead_letter_at TEXT,                    -- Timestamp when quarantined
  pulled_at TEXT,                         -- Timestamp of last delivery
  processed_at TEXT,                      -- Timestamp of acknowledgment
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_gateway_pulled ON cloud_inbound_events(pulled_by_local, status);
CREATE INDEX IF NOT EXISTS idx_gateway_source ON cloud_inbound_events(event_source);
CREATE INDEX IF NOT EXISTS idx_gateway_status ON cloud_inbound_events(status);
CREATE INDEX IF NOT EXISTS idx_gateway_lease  ON cloud_inbound_events(status, lease_until);
CREATE INDEX IF NOT EXISTS idx_gateway_claim  ON cloud_inbound_events(claim_token);
```

### Safe Non-Destructive Migration Logic:
Both `db.js` and `cloud_gateway_service/server.js` execute non-destructive introspection via `PRAGMA table_info(cloud_inbound_events)`. If existing tables lack any column, `ALTER TABLE ... ADD COLUMN` statements run dynamically before indexes are created, ensuring zero data loss and forward/backward database compatibility.

---

## 5. Event Lifecycle & Architecture Comparison

### Old Lifecycle (Phase 10.2.1 — Flawed):
```mermaid
stateDiagram-v2
    [*] --> PENDING: Ingest Webhook
    PENDING --> PULLED: GET /events (pull_count++)
    PULLED --> DEAD_LETTER: pull_count >= 5 on pull [RD-01 BUG]
    PULLED --> ACKNOWLEDGED: POST /ack (eventIds)
```

### New Lifecycle (Phase 10.2.2 — Reliable Visibility Lease):
```mermaid
stateDiagram-v2
    [*] --> PENDING: Ingest Webhook (delivery=0, failures=0)
    PENDING --> LEASED: GET /events (lease 60s, unique claim_token, delivery_count++)
    LEASED --> LEASED: POST /lease/renew (extends lease_until)
    LEASED --> PENDING: Lease expires (no ACK/NACK; available for redelivery)
    LEASED --> PENDING: POST /nack (failures < 5, reset token, error logged)
    LEASED --> DEAD_LETTER: POST /nack (failures >= 5, quarantined with audit log)
    LEASED --> ACKNOWLEDGED: POST /ack (valid claim_token, pulled_by_local=1)
    DEAD_LETTER --> PENDING: POST /dead-letter/replay (admin reset)
```

---

## 6. Implementation Details

### A. Visibility Lease & Atomic Claiming (`GET /api/cloud-gateway/events`)
- **Query Eligibility:**
  An event is eligible for delivery if:
  `pulled_by_local = 0 AND status != 'DEAD_LETTER' AND processing_failure_count < 5 AND (status = 'PENDING' OR (status = 'LEASED' AND lease_until <= datetime('now')))`
- **Concurrency Protection:**
  Executed within a SQLite `BEGIN IMMEDIATE;` transaction. Candidate rows are evaluated and locked; each is assigned a freshly generated `claim_token = crypto.randomUUID()` and `lease_until = new Date(Date.now() + leaseSeconds * 1000).toISOString()`.
- **Counter Semantics:**
  `delivery_count` increments on every dispatch. **`processing_failure_count` is untouched.** Normal delivery never triggers `DEAD_LETTER`.

### B. Acknowledgment Security (`POST /api/cloud-gateway/ack`)
- **Claim Token Validation:**
  The endpoint accepts `{ claims: [{ id, claim_token }] }`. It matches the active row:
  `WHERE id = ? AND claim_token = ? AND status = 'LEASED'`.
- **Superseded & Invalid Claim Prevention:**
  If Worker 1's lease expired and Worker 2 claimed the event with a new token, any late ACK from Worker 1 is rejected (`rejected: 1, reason: 'Invalid or superseded claim token'`).
- **Harmless Duplicate Acknowledgment:**
  If an event is already in `status === 'ACKNOWLEDGED'`, repeated acks return `already_acknowledged: true` and are harmlessly accepted without error or double processing.
- **Commit-First Invariant:**
  In `cloudGateway.js`, local CRM insertion or WhatsApp database commit occurs *before* the claim is placed in `successfulClaims` for cloud acknowledgment.

### C. Processing Failure Reporting (`POST /api/cloud-gateway/nack`)
- **Dedicated NACK Endpoint:**
  When a local worker catches an unrecoverable processing exception (e.g., SQLite constraint error, corrupt payload), it POSTs to `/api/cloud-gateway/nack` with `{ id, claim_token, error }`.
- **Quarantine Policy:**
  Increments `processing_failure_count = processing_failure_count + 1`. Only when `processing_failure_count >= 5` is `status` set to `'DEAD_LETTER'` and timestamped in `dead_letter_at`.
- **Safe Immediate Reset:**
  If failures $< 5$, `status` is reset to `'PENDING'`, clearing `claim_token` and `lease_until` so it is immediately eligible for retry.

### D. Active Lease Renewal (`POST /api/cloud-gateway/lease/renew`)
- For long-running operations (e.g. bulk catalog lookups or PDF generation), workers call `/api/cloud-gateway/lease/renew` with `{ id, claim_token, extension_seconds: 60 }`.
- Verifies `claim_token`, checks that the lease has not expired yet, and extends `lease_until`.

---

## 7. Master Test Suite Results (17 / 17 Passed)

The automated test script `scratch/test_phase10_2_2_all_17_tests.js` was executed. Test results:

```
======================================================================
  NITI ENTITY — PHASE 10.2.2 RD-01 RELIABILITY VERIFICATION SUITE
  17 Rigorous Verification Tests on Visibility Lease & Reliability
======================================================================

--- PART 1: SECURITY HARDENING AUDIT ---
  PASS [√] Security S1: Fail-Closed HMAC rejection when secret missing
  PASS [√] Security S2: Production startup secret gate rejects placeholders
  PASS [√] Security S3: TallyPrime port 9000 zero WAN exposure
  PASS [√] Security S4: Local app port 3300 zero WAN exposure

--- PART 2: 17 RD-01 RELIABILITY LEASE INVARIANT TESTS ---
  PASS [√] Test 1: Normal claim and successful acknowledgment (ClaimToken: 998e0a97..., Acknowledged: 1)
  PASS [√] Test 2: Lease expiration and safe redelivery (ImmediateBlocked: true, NewToken: true, DelivCount: 2, FailCount: 0)
  PASS [√] Test 3: Windows restart simulation (Recovered post-crash without error counter bump)
  PASS [√] Test 4: Temporary network interruption (Clean redelivery & acknowledgment after network recovery)
  PASS [√] Test 5: Lease renewal (Extended lease to: 2026-11-07T13:59:21.807Z)
  PASS [√] Test 6: Concurrent claim prevention (Worker Alpha: 1, Worker Beta: 0)
  PASS [√] Test 7: Invalid claim token rejection (Rejected: 1, Status preserved as LEASED)
  PASS [√] Test 8: Old claim acknowledgment rejection (Old token rejected: 1, New token acked: 1)
  PASS [√] Test 9: Genuine processing failure counter (Failure count: 1, Status: PENDING)
  PASS [√] Test 10: Five genuine processing failures leading to dead-letter quarantine (Status: DEAD_LETTER, Count: 5, InDLQueue: true)
  PASS [√] Test 11: Lease expiry without automatic quarantine (DelivCount: 10, Status: LEASED, FailCount: 0)
  PASS [√] Test 12: Valid event processing after another event fails (Poison-pill isolation verified)
  PASS [√] Test 13: Duplicate WhatsApp message prevention (Count after 1st: 1, Count after 2nd: 1)
  PASS [√] Test 14: Duplicate Facebook lead prevention (Count1: 1, Count2: 1, dup: true)
  PASS [√] Test 15: Database restart durability (Preserved 1 dead letter events across connections)
  PASS [√] Test 16: Original payload preservation (Exact match: true, Sig match: true)
  PASS [√] Test 17: Audit log completeness (Logged: EVENTS_CLAIMED, EVENTS_ACKNOWLEDGED, LEASE_RENEWED, EVENT_PROCESSING_FAILURE, DEAD_LETTER_QUARANTINE)

======================================================================
  VERIFICATION RESULTS: 17 / 17 PASSED (0 FAILED)
======================================================================
```

---

## 8. Business Data Integrity & Isolation Audit

Following the complete test run, post-verification checks confirmed zero mutation to the live business database:

| Entity | Baseline Count | Post-Test Count | Verification Result |
| :--- | :---: | :---: | :--- |
| **Sales Invoices (`sales`)** | 6 | 6 | **Unchanged (100% Intact)** |
| **Registered Customers (`customers`)** | 19 | 19 | **Unchanged (100% Intact)** |
| **Customer Payments (`customer_payments`)** | 2 | 2 | **Unchanged (100% Intact)** |
| **Service Items (`services`)** | 78 | 78 | **Unchanged (100% Intact)** |
| **Tally Prime Vouchers (`tally_vouchers`)** | 0 mod | 0 mod | **Unchanged (Zero Touch)** |
| **Database File Integrity** | `ok` | `ok` | **`PRAGMA integrity_check` Clean** |

### Network Port Exposure Verification:
- **Port 3300:** Bound exclusively to `127.0.0.1:3300 LISTENING` (PID 1472, local machine only). Zero WAN binding.
- **Port 9000:** TallyPrime XML port has **zero** public HTTP routes, zero reverse proxies, and zero WAN sockets.
- **Mode B Cloud Relay Invariant:** Completely respected. Inbound traffic reaches the cloud gateway only. All communications between the local Windows machine and the cloud gateway are authenticated outbound HTTPS requests initiated by the local agent.

---

## 9. Remaining Risks & Operational Recommendations

1. **Clock Drift between Cloud & Local Machine:**
   The visibility lease relies on UTC timestamps (`datetime('now')`). In production on Railway/Render, ensure standard NTP synchronization so the cloud database timestamps align with worker clocks.
2. **Worker Lease Duration Sizing:**
   The default 60-second lease is optimal for standard webhook events (typical processing time: $10-50\text{ ms}$). If heavy operations (e.g., generating large PDF invoices or AI parsing) take longer than 60 seconds, ensure the worker proactively calls `POST /api/cloud-gateway/lease/renew`.
3. **Pre-Deployment Environment Variables:**
   Before deploying to Railway, configure real production secrets (`FB_APP_SECRET`, `WA_VERIFY_TOKEN`, `CLOUD_SYNC_TOKEN`). The production boot gate will immediately fail-closed and reject startup if any placeholder is detected.

---

## 10. Conclusion & Final Readiness Status

Reliability Defect RD-01 has been completely fixed, validated, and verified. The Cloud Gateway Relay is secure, reliable, idempotent, and resilient against network interruptions, crashes, and concurrency races.

**Final Readiness Status:**  
# **READY FOR FINAL REVIEW**

*(No deployment or live Meta webhook configuration will be initiated without explicit user authorization).*
