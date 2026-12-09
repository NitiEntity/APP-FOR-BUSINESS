# NITI ENTITY — PHASE 10.2.5 FORENSIC AUDIT & IMPLEMENTATION REPORT
## Sub-Second Lease Precision (julianday) & NACK Transaction Verification
**Reference:** `NE-CLOUDGATEWAY-PHASE10.2.5`  
**Execution Date:** November 7, 2026  
**Status:** **READY FOR FINAL REVIEW**

---

## 1. EXECUTIVE SUMMARY

Pursuant to directive `NE-CLOUDGATEWAY-PHASE10.2.5`, an exhaustive read-only forensic inspection of SQLite lease comparison semantics and NACK transaction integrity was conducted across the NITI ENTITY cloud gateway codebase.

### Key Forensic Findings
1. **Demonstrated SQLite Millisecond Truncation Defect in `datetime()`:**  
   The audit conclusively demonstrated that SQLite's built-in `datetime(...)` function strips fractional seconds, normalizing timestamps to `YYYY-MM-DD HH:MM:SS`. Under the Phase 10.2.4 predicate `datetime(lease_until) <= datetime('now')`, an event leased until `14:16:20.900Z` evaluated as expired at `14:16:20.100Z` because `'2026-11-07 14:16:20' <= '2026-11-07 14:16:20'` is `TRUE`. This caused visibility leases to expire **up to 899 milliseconds prematurely**, creating a race window where concurrent workers could steal valid in-flight events.
2. **Empirical Validation of `julianday()` Precision:**  
   Across 1,001 controlled step tests from `-500ms` to `+500ms` and 606 multi-year leap-year/boundary tests, `julianday(lease_until) <= julianday('now')` exhibited **zero floating-point precision errors**, strictly preserving sub-second lease boundaries.
3. **Inventory Discrepancy Resolved:**  
   The Phase 10.2.4 report's reference to "eight occurrences" was verified: exactly 8 SQL comparisons exist across production files. In the 10.2.4 report text, lines 924 and 925 in `server.js` were combined into bullet point #5, giving the appearance of 7 points for 8 queries. All 8 locations have now been inventoried and upgraded to `julianday()`.
4. **NACK Transaction Atomicity & Claim Ownership:**  
   Full audit of `POST /api/cloud-gateway/nack` in `server.js` and `nackCloudEvent` in `cloudGateway.js` verified that `BEGIN IMMEDIATE;` protects the entire read-check-update sequence. Missing, null, empty, expired, or superseded tokens are rejected; genuine processing failures increment atomically once; and quarantine occurs strictly at 5 genuine failures.

### Test & Data Protection Summary
- **Verified Pre-Fix Backup:** `backups/phase10_2_5_pre_fix/portal_accounting_pre_fix_10_2_5_2026_11_07_14_58_20.db` (SHA-256: `5292f8bb36fe09697bedf062cc6df96a5f49665a67de353bc474db5262832a53`, 516,096 bytes).
- **Master Verification Suite (`scratch/test_phase10_2_5_master_suite.js`):** **18 / 18 PASSED (100%)**
- **Phase 10.2.4 Regression Suite (`scratch/test_phase10_2_4_all_20_tests.js`):** **20 / 20 PASSED (100%)**
- **Phase 10.2.2 Invariant Suite (`scratch/test_phase10_2_2_all_17_tests.js`):** **17 / 17 PASSED (100%)**
- **Zero Genuine Business Records Modified:** Sales = 6, Customers = 19, Customer Payments = 2, Services = 78.
- **Port Isolation:** Port 3300 loopback only; Port 9000 no listener. Zero WAN exposure.

---

## 2. AUDIT 1 — MILLISECOND LEASE PRECISION

### 2.1 Demonstration of the Early Expiration Defect
In SQLite, JavaScript UTC strings formatted as `YYYY-MM-DDTHH:MM:SS.sssZ` are parsed by `datetime(...)` into `YYYY-MM-DD HH:MM:SS`. The millisecond component `.sss` is discarded:
```javascript
// SQLite Runtime Output:
datetime('2026-11-07T14:16:20.900Z') => '2026-11-07 14:16:20'
datetime('2026-11-07T14:16:20.100Z') => '2026-11-07 14:16:20'
```
When evaluating `datetime(lease_until) <= datetime('now')`:
At `now = 14:16:20.100Z`, a lease expiring at `14:16:20.900Z` (800ms in the future) evaluated:
```sql
'2026-11-07 14:16:20' <= '2026-11-07 14:16:20' -- TRUE (1)
```
**Conclusion:** Under `datetime(...)`, every lease was treated as expired the very instant the current clock entered the same whole second, expiring up to 999ms prematurely!

### 2.2 Controlled Timestamp Test Results
An isolated in-memory test suite (`scratch/audit_detailed_cases.js`) executed the 8 mandatory test cases against the SQLite runtime:

| Test Case | Lease Expiration (`lease_until`) | Simulated Current Time (`now`) | `datetime(...) <=` (Phase 10.2.4) | `julianday(...) <=` (Phase 10.2.5) | Required Behavior | Verdict |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Case 1** | `14:16:20.900Z` | `14:16:20.100Z` (800ms early) | `TRUE` (Defect!) | **`FALSE`** (Active) | Must NOT be expired | **PASS** |
| **Case 2** | `14:16:20.900Z` | `14:16:20.899Z` (1ms early) | `TRUE` (Defect!) | **`FALSE`** (Active) | Must NOT be expired | **PASS** |
| **Case 3** | `14:16:20.900Z` | `14:16:20.900Z` (Exact match) | `TRUE` | **`TRUE`** (Expired) | Boundary documented | **PASS** |
| **Case 4** | `14:16:20.900Z` | `14:16:20.901Z` (1ms after) | `TRUE` | **`TRUE`** (Expired) | Must be expired | **PASS** |
| **Case 5A**| `2026-11-07T00:00:00.100Z` | `2026-11-06T23:59:59.950Z` | `FALSE` | **`FALSE`** (Active) | Must NOT be expired | **PASS** |
| **Case 5B**| `2026-11-07T00:00:00.100Z` | `2026-11-07T00:00:00.150Z` | `TRUE` | **`TRUE`** (Expired) | Must be expired | **PASS** |
| **Case 6** | `NULL` | `14:16:20.100Z` | `0` (Safe) | **`0`** (Safe) | Must not be treated as reclaimable | **PASS** |
| **Case 7** | `14:16:20.900Z` | `14:16:20.100Z` vs `14:16:20.901Z` | Reclaimed early | **Protected until .901Z** | Worker lease isolated | **PASS** |
| **Case 8** | Multi-lease queue stats | `14:16:20.500Z` | Disagreed | **Active: 1, Expired: 1** | Stats reflect precision | **PASS** |

### 2.3 Evaluation of `julianday()` Precision vs Alternatives
- **`julianday(timestring)`**: Standard SQLite function since v3.0+. Converts dates to IEEE 754 64-bit floating point Julian Day numbers. One millisecond corresponds to approximately $1.1574 \times 10^{-8}$ days. In SQLite's 53-bit mantissa (~15–17 decimal digits), Julian Day ~2,461,352 preserves up to 9–10 decimal places of fractional day precision, providing reliable sub-millisecond resolution.
- **Empirical Validation:** 1,001 consecutive 1ms offset tests (`scratch/test_millisecond_steps.js`) and 606 leap-year/cross-year boundary tests produced **0 errors**.
- **Alternative `strftime('%Y-%m-%d %H:%M:%f', ...)`**: Also exact, but requires string formatting allocations. `julianday()` computes directly in C doubles and is universally compatible across all SQLite environments.

---

## 3. AUDIT 2 — COMPLETE LEASE PREDICATE INVENTORY

Every occurrence of lease queries across the production codebase was cataloged and verified:

| # | File Path | Line | Predicate SQL Expression | Expired / Active | Precision Status | Test Covering Occurrence |
| :---: | :--- | :---: | :--- | :---: | :---: | :--- |
| **1** | `cloud_gateway_service/server.js` | 300 | `status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now')` | Expired (Health) | Sub-second (julianday) | Suite 10.2.5 Test 9; Suite 10.2.4 Test 1 |
| **2** | `cloud_gateway_service/server.js` | 301 | `status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) > julianday('now')` | Active (Health) | Sub-second (julianday) | Suite 10.2.5 Test 9; Suite 10.2.4 Test 1 |
| **3** | `cloud_gateway_service/server.js` | 447 | `status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now'))` | Expired (Fetch candidates) | Sub-second (julianday) | Suite 10.2.5 Test 10, 12; Suite 10.2.4 Test 2, 7 |
| **4** | `cloud_gateway_service/server.js` | 466 | `status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now'))` | Expired (Claim CAS) | Sub-second (julianday) | Suite 10.2.5 Test 10, 11; Suite 10.2.2 Test 1, 6 |
| **5** | `cloud_gateway_service/server.js` | 940 | `status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now'))` | Expired (Stats pending) | Sub-second (julianday) | Suite 10.2.5 Test 18; Suite 10.2.4 Test 1 |
| **6** | `cloud_gateway_service/server.js` | 941 | `status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) > julianday('now')` | Active (Stats leased) | Sub-second (julianday) | Suite 10.2.5 Test 18; Suite 10.2.4 Test 1 |
| **7** | `cloudGateway.js` | 67 | `status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now'))` | Expired (Local pull candidates) | Sub-second (julianday) | Suite 10.2.5 Test 7; Suite 10.2.2 Test 2 |
| **8** | `cloudGateway.js` | 87 | `status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now'))` | Expired (Local claim CAS) | Sub-second (julianday) | Suite 10.2.5 Test 7; Suite 10.2.2 Test 6 |

**Verification:** No raw string comparisons (`lease_until <= ?`) and no truncated comparisons (`datetime(lease_until) <= ?`) remain in any production file.

---

## 4. AUDIT 3 — NACK TRANSACTION AND CLAIM OWNERSHIP

The implementation of `POST /api/cloud-gateway/nack` in [`cloud_gateway_service/server.js`](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/cloud_gateway_service/server.js#L625-L750) and `nackCloudEvent` in [`cloudGateway.js`](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/cloudGateway.js#L187-L260) was audited against all 9 safety criteria:

1. **Bearer Authentication Before State Modification:**  
   `authenticateAgent(req)` executes immediately upon request receipt. Non-matching or missing tokens return HTTP 401 before any database statements are prepared or executed.
2. **Rejection of Invalid Claim Tokens:**  
   Missing, null, empty string, non-string, or whitespace tokens are rejected with HTTP 400 `{ ok: false, error: 'claim_token is required and must be a non-empty string', rejected: 1 }`.
3. **Event Existence & Status Check:**  
   Queries `cloud_inbound_events`. If event is not found, returns HTTP 404. If event status is not `LEASED` (e.g. `PENDING`, `ACKNOWLEDGED`, `DEAD_LETTER`), returns HTTP 409 with current status and rejects.
4. **Active Claim Match:**  
   Compares caller's `claim_token` with `row.claim_token`. Mismatch returns HTTP 409 `{ ok: false, error: 'Invalid or superseded claim token', rejected: 1 }`.
5. **Lease Validity Check:**  
   Evaluates `expiryTime = new Date(row.lease_until).getTime()`. If `expiryTime <= Date.now()`, returns HTTP 409 `{ ok: false, error: 'Claim token has expired' }`.
6. **Immediate Transaction Boundaries:**  
   In both `server.js` and `cloudGateway.js`, `db.exec('BEGIN IMMEDIATE;')` is invoked **before** reading the row. The entire read, token verification, expiration check, failure count calculation, and update execute within this transaction, guaranteeing isolation against concurrent workers.
7. **Atomic Conditional CAS Update:**  
   The SQL update enforces `WHERE id = ? AND status = 'LEASED' AND claim_token = ?`. If changes equal 0, rollback occurs and a concurrency rejection is returned. Duplicate NACK calls cannot increment `processing_failure_count` twice.
8. **Superseded Worker Isolation:**  
   When a lease expires and another worker claims the event, a new UUID `claim_token` is generated. Any subsequent NACK from the old worker is rejected under Rule 4.
9. **Dead-Letter Quarantine Boundary:**  
   - If `newFailureCount >= 5`: event transitions to `status = 'DEAD_LETTER'`, `dead_letter_at = CURRENT_TIMESTAMP`, and `claim_token = ''`.
   - If `newFailureCount < 5`: event transitions to `status = 'PENDING'`, `claim_token = ''`, and `lease_until = NULL`, allowing clean redelivery.

---

## 5. COMPREHENSIVE TEST RESULTS

### 5.1 Master Phase 10.2.5 Test Suite (`scratch/test_phase10_2_5_master_suite.js`)
```text
======================================================================
  NITI ENTITY — PHASE 10.2.5 MASTER VERIFICATION SUITE
  Sub-Second Lease Precision (julianday) & NACK Transaction Audit
======================================================================

--- PART 1: CONTROLLED TIMESTAMP PRECISION TESTS (TESTS 1 - 8) ---
  PASS [√] Test 1: 800ms before expiry is NOT expired (lease_until: 2026-11-07T14:16:20.900Z, now: 2026-11-07T14:16:20.100Z, expired: false)
  PASS [√] Test 2: 1ms before expiry is NOT expired (lease_until: 2026-11-07T14:16:20.900Z, now: 2026-11-07T14:16:20.899Z, expired: false)
  PASS [√] Test 3: Exact boundary at 14:16:20.900 is expired under <= (boundary evaluated to: true)
  PASS [√] Test 4: 1ms after expiry is expired (lease_until: 2026-11-07T14:16:20.900Z, now: 2026-11-07T14:16:20.901Z, expired: true)
  PASS [√] Test 5: UTC midnight transition handles millisecond precision (Before: false, After: true)
  PASS [√] Test 6: NULL lease is never reclaimable (exp for NULL: false)
  PASS [√] Test 7: Worker alpha lease protected from reclamation until exact subsecond expiry (Eligible at .100: 0, Eligible at .901: 1)
  PASS [√] Test 8: Active and expired lease statistics agree with subsecond precision (Active: 1, Expired: 1)

--- PART 2: LIVE GATEWAY HTTP & TRANSACTION AUDIT (TESTS 9 - 18) ---
  PASS [√] Test 9: Health endpoint reports Version 1.0.4 (Version: 1.0.4)
  PASS [√] Test 10: Event claimed with ISO-8601 UTC lease timestamp (LeaseUntil: 2026-11-07T15:03:48.346Z)
  PASS [√] Test 11: Active lease cannot be claimed by concurrent worker (Intruder claimed: false)
  PASS [√] Test 12: Expired lease reclaimed by new worker with new claim_token (OldToken: 313b5a1c, NewToken: 1ab47c03)
  PASS [√] Test 13: Old superseded claim token rejected on NACK (Rejected: 1)
  PASS [√] Test 14: Active worker successfully renews lease (New lease_until: 2026-11-07T15:04:03.379Z)
  PASS [√] Test 15: Expired lease cannot be renewed (Status: 409, Error: Visibility lease has already expired. Re-claim required.)
  PASS [√] Test 16: Genuine NACK resets to PENDING with cleared token & failure_count=1 (Status: PENDING, Failures: 1)
  PASS [√] Test 17: Exactly 5 genuine failures triggers DEAD_LETTER quarantine (Status: DEAD_LETTER, Failures: 5)
  PASS [√] Test 18: Stats endpoint accurately reflects queue state (DeadLetter: 1, Pending: 0)

======================================================================
  PHASE 10.2.5 RESULTS: 18 / 18 PASSED (0 FAILED)
======================================================================
```

### 5.2 Phase 10.2.4 & Phase 10.2.2 Regression Verification
- **Phase 10.2.4 (20 Tests):** `20 / 20 PASSED (0 FAILED)`
- **Phase 10.2.2 (17 Tests):** `17 / 17 PASSED (0 FAILED)`

---

## 6. DATA PROTECTION & ENVIRONMENT ISOLATION AUDIT

```text
======================================================================
  NITI ENTITY — POST PHASE 10.2.5 DATA INTEGRITY & AUDIT REPORT
======================================================================

LIVE DATABASE STATUS:
- Path: portal_accounting.db
- Size: 516,096 bytes
- PRAGMA integrity_check: ok
- Genuine Sales Records: 6 (Baseline: 6)
- Genuine Customer Records: 19 (Baseline: 19)
- Genuine Payment Records: 2 (Baseline: 2)
- Genuine Service Records: 78 (Baseline: 78)
- Cloud Inbound Events: 12 (Isolated queue events)

PRE-FIX BACKUP STATUS:
- Path: backups\phase10_2_5_pre_fix\portal_accounting_pre_fix_10_2_5_2026_11_07_14_58_20.db
- Size: 516,096 bytes
- SHA-256: 5292f8bb36fe09697bedf062cc6df96a5f49665a67de353bc474db5262832a53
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

## 7. FINAL STATUS & VERIFICATION SIGN-OFF

All defects identified in the forensic audit have been resolved, verified, and regression-tested. Zero genuine business records or Tally vouchers were modified. Ports 3300 and 9000 remain isolated.

```text
======================================================================
  STATUS: READY FOR FINAL REVIEW
======================================================================
```

*In compliance with strict instructions, all actions are halted. Standing by for your review and approval before proceeding.*
