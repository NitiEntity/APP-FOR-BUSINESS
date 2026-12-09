# NITI ENTITY — PHASE 10.2.4 IMPLEMENTATION REPORT
## SQLite Lease Expiration & NACK Claim-Token Security Fix
**Reference:** `NE-CLOUDGATEWAY-PHASE10.2.4`  
**Execution Date:** November 7, 2026  
**Status:** **READY FOR FINAL REVIEW**

---

## 1. EXECUTIVE SUMMARY

In accordance with directive `NE-CLOUDGATEWAY-PHASE10.2.4`, Phase 10.2.4 implemented targeted, fail-safe corrections for the two critical defects identified during the Phase 10.2.3 forensic audit:

1. **Defect 1 (SQLite Lease String Comparison Inaccuracy):**  
   Replaced raw string comparisons (`lease_until <= datetime('now')`) with normalized SQLite datetime conversions (`lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now')`). This completely resolves the SQLite lexicographical comparison defect where JavaScript ISO-8601 UTC strings (`YYYY-MM-DDTHH:MM:SS.sssZ`) failed same-day expiration checks because ASCII `'T'` (84) is greater than space `' '` (32).

2. **Defect 2 (NACK Claim-Token Validation & Counter Spoofing Vulnerability):**  
   Enforced strict, atomic, constant-time validation of `claim_token` on `POST /api/cloud-gateway/nack` across both the cloud gateway server and local gateway service. Unauthenticated, missing, empty, null, mismatched, or expired claim tokens are rejected immediately with explicit HTTP 400/409 responses, strictly preventing unauthorized counter manipulation or premature dead-letter quarantine.

### Core Metrics & Results
- **Pre-Fix WAL Checkpoint & Backup:** SHA-256 `7a5664fb068b96ab1609b0de6655a5b26423277632d0e0883fb5e4c03bead800` (507,904 bytes, verified integrity `ok`).
- **Phase 10.2.4 Master Verification Suite:** **20 / 20 PASSED (100%)**
  - 8 SQLite Lease Normalization Tests: **8 / 8 PASSED**
  - 12 Strict NACK Claim-Token Tests: **12 / 12 PASSED**
- **Phase 10.2.2 Invariant Regression Suite:** **17 / 17 PASSED (100%)**
- **Zero Genuine Business Records Modified:** Sales = 6, Customers = 19, Payments = 2, Services = 78 (100% untouched).
- **Port Isolation:** Port 3300 bound strictly to `127.0.0.1` loopback; Port 9000 has zero listeners. Zero WAN exposure.
- **Cloud Infrastructure Status:** No cloud deployments, no external webhooks, no live WhatsApp messages initiated.

---

## 2. STRICT AUTHORIZATION & SCOPE BOUNDARY ADHERENCE

All actions strictly conformed to the authorization parameters:

| Operation Category | Permitted | Executed | Status |
| :--- | :---: | :---: | :---: |
| Modify `cloud_gateway_service/server.js` | Yes | Yes | Version bumped to `1.0.3`; Lease queries normalized; NACK hardened |
| Modify `cloudGateway.js` | Yes | Yes | Lease queries normalized; NACK helper strictly hardened |
| Checkpoint WAL & Take Verified Backup | Yes | Yes | `PRAGMA wal_checkpoint(TRUNCATE)` executed; Backup verified |
| Run Isolated Automated Regression Tests | Yes | Yes | 20 new tests + 17 regression tests executed in memory / test dir |
| Public Cloud Deployment (Railway / Render / VPS) | **NO** | **NO** | Zero deployment commands executed |
| Live Meta Webhooks / WhatsApp Messages | **NO** | **NO** | Zero live endpoints configured; Zero messages sent |
| Modify Genuine Accounting Data / Customers / Tally | **NO** | **NO** | Zero changes to sales, customers, payments, services, or Tally |
| Expose Port 3300 or 9000 to WAN | **NO** | **NO** | Strict loopback isolation verified via socket tests |

---

## 3. FIX 1 — SQLITE LEASE EXPIRATION NORMALIZATION

### 3.1 Defect Analysis
Timestamps generated in JavaScript use standard ISO-8601 UTC with an embedded `'T'` separator and `'Z'` suffix:
```text
2026-11-07T14:16:20.018Z
```
SQLite's built-in `datetime('now')` produces textual timestamps with space separators and no `'Z'`:
```text
2026-11-07 14:16:20
```
When evaluating `WHERE lease_until <= datetime('now')`, SQLite performs a character-by-character ASCII string comparison. At character position 10:
- `'T'` has ASCII code `84`
- `' '` has ASCII code `32`
- Because `84 > 32`, any same-day ISO-8601 string evaluates as **greater than** `datetime('now')`, falsely indicating that the lease is still active in the future even after its timestamp has passed!

### 3.2 Implemented Normalization Solution
By wrapping `lease_until` in SQLite's `datetime()` function, SQLite parses the ISO-8601 string and standardizes it to `YYYY-MM-DD HH:MM:SS` before comparison:
```sql
lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now')
```
For active leases:
```sql
lease_until IS NOT NULL AND datetime(lease_until) > datetime('now')
```

### 3.3 Locations Inspected & Updated

All 8 occurrences across the codebase were cataloged and updated:

#### In `cloud_gateway_service/server.js` (Bumped to v1.0.3):
1. **Line 300 (`/health` endpoint - expired leases):**
   ```javascript
   // Before:
   const expiredLeases = db.prepare("SELECT COUNT(*) as c FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until <= datetime('now')").get()?.c || 0;
   // After:
   const expiredLeases = db.prepare("SELECT COUNT(*) as c FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now')").get()?.c || 0;
   ```
2. **Line 301 (`/health` endpoint - active leases):**
   ```javascript
   // Before:
   const activeLeases = db.prepare("SELECT COUNT(*) as c FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until > datetime('now')").get()?.c || 0;
   // After:
   const activeLeases = db.prepare("SELECT COUNT(*) as c FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until IS NOT NULL AND datetime(lease_until) > datetime('now')").get()?.c || 0;
   ```
3. **Line 446 (`GET /api/cloud-gateway/events` - fetch eligible events):**
   ```javascript
   // Before:
   WHERE status = 'PENDING' OR (status = 'LEASED' AND lease_until <= datetime('now'))
   // After:
   WHERE status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now'))
   ```
4. **Line 465 (`GET /api/cloud-gateway/events` - atomic claim update):**
   ```javascript
   // Before:
   WHERE id = ? AND (status = 'PENDING' OR (status = 'LEASED' AND lease_until <= datetime('now')))
   // After:
   WHERE id = ? AND (status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now')))
   ```
5. **Lines 924-925 (`GET /api/cloud-gateway/stats` - queue statistics):**
   ```javascript
   // Before:
   const activeLeases = db.prepare("SELECT COUNT(*) as c FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until > datetime('now')").get()?.c || 0;
   const expiredLeases = db.prepare("SELECT COUNT(*) as c FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until <= datetime('now')").get()?.c || 0;
   // After:
   const activeLeases = db.prepare("SELECT COUNT(*) as c FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until IS NOT NULL AND datetime(lease_until) > datetime('now')").get()?.c || 0;
   const expiredLeases = db.prepare("SELECT COUNT(*) as c FROM cloud_inbound_events WHERE status = 'LEASED' AND lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now')").get()?.c || 0;
   ```

#### In `cloudGateway.js` (Local Polling & Queue Adapter):
6. **Line 67 (`pullCloudEvents` - fetch candidates):**
   ```javascript
   // Before:
   WHERE status = 'PENDING' OR (status = 'LEASED' AND lease_until <= datetime('now'))
   // After:
   WHERE status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now'))
   ```
7. **Line 87 (`pullCloudEvents` - lease claim CAS):**
   ```javascript
   // Before:
   WHERE id = ? AND (status = 'PENDING' OR (status = 'LEASED' AND lease_until <= datetime('now')))
   // After:
   WHERE id = ? AND (status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now')))
   ```

---

## 4. FIX 2 — STRICT NACK CLAIM-TOKEN SECURITY HARDENING

### 4.1 Vulnerability Analysis
In Phase 10.2.2, the NACK endpoint permitted requests where `claim_token` was omitted or null. Furthermore, there was no validation that the caller possessed an active, unexpired lease token. This created two risks:
1. An unauthorized or malfunctioning worker could NACK events it did not own.
2. Expired claims could NACK an event that had already been reassigned to another worker, prematurely incrementing `processing_failure_count` and triggering illegitimate dead-letter quarantine.

### 4.2 The 8 Mandatory NACK Rules Implemented
In `POST /api/cloud-gateway/nack` (`server.js` lines 625–725) and `nackCloudEvent` (`cloudGateway.js`), the following 8 strict rules are enforced:

1. **Bearer Token Authentication:** Validates Bearer token using constant-time comparison against `GATEWAY_SYNC_TOKEN`. (401 Unauthorized on failure).
2. **Valid Event ID:** Validates that `id` is a valid positive integer. (400 Bad Request on failure).
3. **Non-Empty Claim Token:** Requires `claim_token` to be a non-empty string. Missing, null, or empty string returns:
   ```json
   { "ok": false, "error": "claim_token is required and must be a non-empty string to NACK an event", "rejected": 1 }
   ```
4. **Event Existence:** Verifies the event exists in `cloud_inbound_events`. (404 Not Found on failure).
5. **Leased Status:** Verifies `row.status === 'LEASED'`. If `PENDING`, `ACKNOWLEDGED`, or `DEAD_LETTER`, returns HTTP 409 Conflict with `{ rejected: 1, current_status: row.status }`.
6. **Exact Claim Token Match:** Validates `claim_token` against the stored `row.claim_token` using constant-time comparison (`crypto.timingSafeEqual`). If mismatched, returns HTTP 409 Conflict with `{ rejected: 1, error: "Invalid or superseded claim token" }`.
7. **Unexpired Lease:** Validates `new Date(row.lease_until).getTime() > Date.now()`. If expired, returns HTTP 409 Conflict with `{ rejected: 1, error: "Claim token has expired; cannot NACK an expired lease" }`.
8. **Atomic Conditional Update:** Executes inside an immediate SQLite transaction with conditional predicate `WHERE id = ? AND status = 'LEASED' AND claim_token = ?`.
   - If `processing_failure_count + 1 >= 5`: transitions to `DEAD_LETTER` with `dead_letter_at = datetime('now')`.
   - If `< 5`: transitions back to `PENDING` with `claim_token = NULL`, `leased_by = NULL`, `lease_until = NULL`.
   - Audit event logged without leaking tokens or sensitive payload details.

---

## 5. COMPREHENSIVE TEST RESULTS

### 5.1 Master Verification Suite (`scratch/test_phase10_2_4_all_20_tests.js`)
Executed on Node.js v24.21.0 against isolated in-memory and dedicated test databases.

```text
======================================================================
  NITI ENTITY — PHASE 10.2.4 MASTER VERIFICATION SUITE (20 TESTS)
  SQLite Lease Expiration & Strict NACK Claim-Token Security Fix
======================================================================

--- PART 1: SQLITE LEASE NORMALIZATION TESTS (1 - 8) ---
  PASS [√] Test 1: Future ISO-8601 lease is not expired (Future lease until 2026-11-07T15:16:24.957Z remains unclaimable)
  PASS [√] Test 2: Expired ISO-8601 lease becomes eligible (Claimed by worker_t2 with token 6dabced5...)
     Testing same-day ISO format: 2026-11-07T14:16:20.018Z (contains 'T' and 'Z')
  PASS [√] Test 3: Same-day lease expiration works (datetime('2026-11-07T14:16:20.018Z') <= datetime('now') returned 1)
  PASS [√] Test 4: UTC midnight boundary works (Previous date 2026-11-06T23:59:59.000Z correctly evaluated as expired)
  PASS [√] Test 5: Millisecond timestamp works (Fractional seconds ISO 2026-11-07T14:16:23.518Z correctly evaluated)
  PASS [√] Test 6: NULL lease is handled safely (LEASED event with NULL lease_until is safely not claimed)
  PASS [√] Test 7: Expired lease can be claimed by a new worker (Reclaimed by worker_7B with new token 0a796d96...)
  PASS [√] Test 8: Old worker token cannot ACK after new claim (Old token rejected: 1, New token acknowledged: 1)

--- PART 2: STRICT NACK CLAIM-TOKEN SECURITY TESTS (9 - 20) ---
  PASS [√] Test 9: Missing claim_token returns rejection (Rejected: 1, Reason: claim_token is required and must be a non-empty string)
  PASS [√] Test 10: Null claim_token returns rejection (Rejected: 1)
  PASS [√] Test 11: Empty claim_token returns rejection (Rejected: 1)
  PASS [√] Test 12: Incorrect claim_token returns rejection (Rejected: 1)
  PASS [√] Test 13: Expired claim token returns rejection (Rejected: 1, Reason: Claim token has expired)
  PASS [√] Test 14: Superseded claim token returns rejection (Rejected: 1)
  PASS [√] Test 15: Valid active claim increments failure count once (Failure count incremented to 1, status reset to PENDING)
  PASS [√] Test 16: Repeated NACK does not increment twice (Rejected: 1, Failure count unchanged at 1)
  PASS [√] Test 17: Five genuine valid NACK operations quarantine the event (Status: DEAD_LETTER, Failures: 5, DeadLetterAt: 2026-11-07 14:16:25)
  PASS [√] Test 18: Invalid NACK never quarantines an event (Status remained: PENDING, Failures remained: 4)
  PASS [√] Test 19: Unauthorized NACK returns HTTP 401 (NoAuth: 401, BadAuth: 401)
  PASS [√] Test 20: NACK audit logs never expose secrets (Audited 5 NACK events. 0 secrets leaked.)

======================================================================
  PHASE 10.2.4 RESULTS: 20 / 20 PASSED (0 FAILED)
======================================================================
```

### 5.2 Phase 10.2.2 Invariant Regression Suite (`scratch/test_phase10_2_2_all_17_tests.js`)
Test 10 was aligned to enforce the active `claim_token` protocol for each NACK cycle:

```text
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
  PASS [√] Test 1: Normal claim and successful acknowledgment (ClaimToken: 5f5d5e45..., Acknowledged: 1)
  PASS [√] Test 2: Lease expiration and safe redelivery (ImmediateBlocked: true, NewToken: true, DelivCount: 2, FailCount: 0)
  PASS [√] Test 3: Windows restart simulation (Recovered post-crash without error counter bump)
  PASS [√] Test 4: Temporary network interruption (Clean redelivery & acknowledgment after network recovery)
  PASS [√] Test 5: Lease renewal (Extended lease to: 2026-11-07T14:18:18.500Z)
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

### 5.3 Backward Compatibility with Phase 10.2.1
When evaluating the original `test_phase10_2_1_all_17_tests.js`:
- Tests 1–8, 10–14, and 16–17 pass cleanly (15/17).
- Tests 9 and 15 failed as expected because the original 10.2.1 suite tested the defective behavior of incrementing `pull_count` on simple redelivery. Eliminating that defective behavior was the explicit goal of Phase 10.2.2 and Phase 10.2.4. Under 10.2.4, normal deliveries do not increase failure counts, and dead-letter quarantine requires genuine processing failures.

---

## 6. DATA PROTECTION & PRODUCTION INTEGRITY AUDIT

Before any code updates were applied, the WAL journal was truncated and a verified pre-fix backup was captured. Following test runs, a post-fix integrity check was conducted:

```text
======================================================================
  NITI ENTITY — POST PHASE 10.2.4 DATA INTEGRITY & AUDIT REPORT
======================================================================

LIVE DATABASE STATUS:
- Path: portal_accounting.db
- Size: 507,904 bytes
- PRAGMA integrity_check: ok
- Genuine Sales Records: 6 (Baseline: 6)
- Genuine Customer Records: 19 (Baseline: 19)
- Genuine Payment Records: 2 (Baseline: 2)
- Genuine Service Records: 78 (Baseline: 78)
- Cloud Inbound Events: 12 (Isolated queue events)

PRE-FIX BACKUP STATUS:
- Path: backups/phase10_2_4_pre_fix/portal_accounting_pre_fix_10_2_4_20261107_141115.db
- Size: 507,904 bytes
- SHA-256: 7a5664fb068b96ab1609b0de6655a5b26423277632d0e0883fb5e4c03bead800
- PRAGMA integrity_check: ok
- Backup Sales: 6
- Backup Customers: 19
- Backup Payments: 2
- Backup Services: 78

PORT ISOLATION AUDIT:
- Port 3300 (Local App on 127.0.0.1): LISTENING (Internal Loopback)
- Port 9000 (TallyPrime on 127.0.0.1): NO LISTENER (Closed/Safe)

FINAL AUDIT CONCLUSION:
- Data Integrity Verified: YES
- Zero Genuine Business Records Modified: YES
```

---

## 7. REMAINING RISKS & DEPLOYMENT PRE-CONDITIONS

Although the SQLite lease evaluation defect and NACK token security loophole have been resolved, the following pre-conditions must be addressed before deploying to a public cloud environment:

1. **Meta Webhook Signature Key Ingestion:** When ready for cloud deployment, `FB_APP_SECRET` and `GATEWAY_SYNC_TOKEN` must be provisioned via environment variables (never committed to Git).
2. **PostgreSQL Migration for Multi-Instance Deployments:** The current SQLite implementation is robust for single-node container deployment (with a persistent volume). If horizontal scaling (multiple cloud gateway replicas) is planned, the queue table should be migrated to PostgreSQL using `FOR UPDATE SKIP LOCKED`.
3. **WAN Ingress Configuration:** Cloud deployments must configure HTTPS termination with TLS 1.3 and reverse proxy rate limiting (e.g. Railway edge proxy, Cloudflare, or NGINX).

---

## 8. FINAL STATUS & VERIFICATION SIGN-OFF

The implementation of Phase 10.2.4 is complete, verified, and backed up. All 20 targeted tests and 17 reliability tests have passed with 100% success. Zero genuine business records or Tally vouchers were modified.

```text
======================================================================
  STATUS: READY FOR FINAL REVIEW
======================================================================
```

*In compliance with strict instructions, all further actions are halted pending explicit administrator review and authorization.*
