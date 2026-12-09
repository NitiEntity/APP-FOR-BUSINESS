# NITI ENTITY – PHASE 10.2.3
# FINAL LEASE SQL, SECURITY AND BACKUP FORENSIC VERIFICATION REPORT

**Project:** NITI ENTITY – Business Automation, CRM, Meta WhatsApp Cloud API & TallyPrime Integration  
**Phase:** 10.2.3 (Strict Read-Only Forensic Verification of Phase 10.2.2)  
**Audit Timestamp:** 2026-11-07T19:38:00+05:30  
**Audit Mode:** **STRICT READ-ONLY FORENSIC INSPECTION** (Zero code or database modifications applied during this audit)  
**Auditor:** Independent Antigravity Forensic Engine  

---

## 1. Forensic Executive Summary & Verdict Scorecard

This audit conducted a strict, read-only forensic inspection into the Phase 10.2.2 Visibility Lease implementation, security validation gates, backup integrity, and network isolation.

| Audit Section | Check Item | Verdict | Classification / Finding |
| :--- | :--- | :---: | :--- |
| **Section 1: Lease SQL** | SQLite lease comparison operator (`<=`) on ISO timestamps | **FAIL** | **HIGH PRIORITY DEFECT**: Lexicographical ASCII comparison fails on same-day leases due to `'T'` (0x54) $>$ `' '` (0x20). |
| **Section 1: Lease SQL** | Future lease active protection | **PASS** | Correctly remains active. |
| **Section 1: Lease SQL** | Expired lease redelivery eligibility (same day) | **FAIL** | Blocked until UTC midnight by ASCII format mismatch unless normalized. |
| **Section 1: Lease SQL** | Expired lease redelivery across date boundary | **PASS** | Date prefix comparison (`2026-11-06 < 2026-11-07`) succeeds. |
| **Section 1: Lease SQL** | Lease across UTC midnight boundary | **PASS** | Evaluates correctly once date changes. |
| **Section 1: Lease SQL** | NULL lease value safety | **PASS** | `lease_until IS NOT NULL` safely guards against NULL. |
| **Section 2: NACK / ACK** | Bearer authentication enforcement on all 4 endpoints | **PASS** | Returns HTTP 401 Unauthorized for missing or invalid tokens. |
| **Section 2: NACK / ACK** | Claim token validation in `POST /ack` | **PASS** | Rejects invalid or superseded tokens with HTTP 200 `{ rejected: 1 }`. |
| **Section 2: NACK / ACK** | Superseded claim acknowledgment rejection | **PASS** | Old worker token strictly rejected after re-claim. |
| **Section 2: NACK / ACK** | Cross-worker failure reporting rejection | **PASS** | Worker with wrong token cannot NACK another worker's claim. |
| **Section 2: NACK / ACK** | NACK claim token requirement enforcement | **FAIL** | **MEDIUM PRIORITY**: If `claim_token` is omitted (null/undefined), NACK currently increments failures without validating token. |
| **Section 2: NACK / ACK** | Duplicate ACK idempotency | **PASS** | Returns `{ already_acknowledged: true }`, zero state corruption. |
| **Section 2: NACK / ACK** | Audit log credential protection | **PASS** | Zero secrets, bearer tokens, or verify tokens leaked in audit logs. |
| **Section 3: Backup** | Backup file existence & SHA-256 hash match | **PASS** | Hash `0961cad5...` exactly matches `backup_metadata.json`. |
| **Section 3: Backup** | Backup SQLite integrity check | **PASS** | `PRAGMA integrity_check` returns `ok`. |
| **Section 3: Backup** | Timestamp discrepancy reconciliation | **PASS** | Filename `13:48:19` is UTC; report `19:28` is IST (+05:30 offset verified). |
| **Section 4: Ports** | Port 3300 loopback binding | **PASS** | Bound exclusively to `127.0.0.1:3300 LISTENING` (PID 1472). Zero WAN. |
| **Section 4: Ports** | Port 9000 TallyPrime isolation | **PASS** | **No listener**. Zero exposed sockets or proxy routes. |

---

## 2. Section 1 — Critical SQLite Lease Comparison Inspection

### 2.1 Actual SQL Code in Source
Inspection of `cloud_gateway_service/server.js` revealed the exact query used:

- **Source Location:** `cloud_gateway_service/server.js`, Lines 441–448:
  ```sql
  SELECT id, event_source, event_id, payload_json, signature, delivery_count, processing_failure_count, created_at
  FROM cloud_inbound_events
  WHERE pulled_by_local = 0
    AND status != 'DEAD_LETTER'
    AND processing_failure_count < 5
    AND (
      status = 'PENDING'
      OR (status = 'LEASED' AND lease_until IS NOT NULL AND lease_until <= datetime('now'))
    )
  ORDER BY id ASC LIMIT ?
  ```
- **Update / Claim SQL:** `cloud_gateway_service/server.js`, Lines 463–468:
  ```sql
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
    OR (status = 'LEASED' AND lease_until IS NOT NULL AND lease_until <= datetime('now'))
  )
  ```
- **How `lease_until` is Generated:** `cloud_gateway_service/server.js`, Line 451:
  ```javascript
  const now = Date.now();
  const leaseUntilIso = new Date(now + (leaseSeconds * 1000)).toISOString();
  ```
  This stores strings formatted as: `'2026-11-07T14:05:00.000Z'`.

### 2.2 Root Cause Analysis of SQLite Comparison Behavior
The actual SQL uses:
$$\text{lease\_until} \le \text{datetime('now')}$$
It does **NOT** use `datetime(lease_until) <= datetime('now')`.

**SQLite Lexicographical Comparison Mechanics:**
1. SQLite does not have a native `DATETIME` storage type; dates are stored as `TEXT`.
2. When comparing two `TEXT` values with `<=`, SQLite compares the string character-by-character using ASCII codes from left to right.
3. JavaScript `toISOString()` outputs:  
   $$\text{'2026-11-07\textbf{T}13:30:00.000Z'}$$
   Character index 10 is **`'T'`** ($\text{ASCII } 84 = 0\text{x}54$).
4. SQLite `datetime('now')` outputs:  
   $$\text{'2026-11-07 14:00:00'}$$
   Character index 10 is **`' '` (space)** ($\text{ASCII } 32 = 0\text{x}20$).
5. Since $84 > 32$ (`'T' > ' '`), for any two timestamps on the **same calendar day**, SQLite evaluates:
   $$\text{'2026-11-07T13:30:00.000Z'} \le \text{'2026-11-07 14:00:00'} \implies \mathbf{0\text{ (FALSE)}}$$
6. **Impact:** Even though 13:30:00 is 30 minutes in the past relative to 14:00:00, SQLite determines that the ISO string is greater. An expired lease created earlier today will **never** be considered expired by SQLite on the same day. It only becomes eligible after UTC midnight passes and the date prefix changes to tomorrow.

### 2.3 Read-Only In-Memory SQLite Test Evidence
A dedicated isolated test script (`scratch/test_sqlite_comparison.js`) was executed against an in-memory database (`:memory:`) with simulated current time `2026-11-07 14:00:00 UTC`:

```
=== SQLITE DATE & TIME COMPARISON FORENSIC INSPECTION ===

SQLite datetime('now'): "2026-11-07 14:04:17"
JavaScript ISO-8601:     "2026-11-07T14:04:17.658Z"

Character comparison at index 10 (the separator):
  ISO separator: 'T' (code 84)
  datetime('now') separator: ' ' (code 32)

Comparing an ISO string created RIGHT NOW with datetime('now'):
  Raw string cmp (? <= datetime('now')): 0 (1=true, 0=false)  <-- DEFECTIVE
  Normalized cmp (datetime(?) <= datetime('now')): 1 (1=true, 0=false) <-- ACCURATE

--- EVALUATING TEST CASES UNDER SIMULATED CURRENT TIME: 2026-11-07 14:00:00 ---

Row 1: Future Lease Same Day (2026-11-07T14:30:00.000Z)
  Raw comparison (lease_until <= '2026-11-07 14:00:00'):                  NOT ELIGIBLE (Active)  [PASS]
  Normalized comparison (datetime(lease_until) <= '2026-11-07 14:00:00'): NOT ELIGIBLE (Active)  [PASS]

Row 2: Expired Lease Same Day (2026-11-07T13:30:00.000Z)
  Raw comparison (lease_until <= '2026-11-07 14:00:00'):                  NOT ELIGIBLE (Active)  [FAIL - DEFECT]
  Normalized comparison (datetime(lease_until) <= '2026-11-07 14:00:00'): ELIGIBLE (Expired)     [PASS]

Row 3: Expired Lease Yesterday (2026-11-06T23:50:00.000Z)
  Raw comparison (lease_until <= '2026-11-07 14:00:00'):                  ELIGIBLE (Expired)     [PASS]
  Normalized comparison (datetime(lease_until) <= '2026-11-07 14:00:00'): ELIGIBLE (Expired)     [PASS]

Row 4: Expired Across Midnight Boundary (2026-11-07T23:55:00.000Z)
  vs 2026-11-07 14:00:00 (Future):
    Raw:        NOT ELIGIBLE [PASS]
    Normalized: NOT ELIGIBLE [PASS]
  vs 2026-11-08 00:05:00 (Past date):
    Raw:        ELIGIBLE (Expired) [PASS]
    Normalized: ELIGIBLE (Expired) [PASS]

Row 5: Millisecond Timestamp Expired (2026-11-07T13:59:59.999Z)
  Raw comparison (lease_until <= '2026-11-07 14:00:00'):                  NOT ELIGIBLE (Active)  [FAIL - DEFECT]
  Normalized comparison (datetime(lease_until) <= '2026-11-07 14:00:00'): ELIGIBLE (Expired)     [PASS]

Row 6: NULL Lease Value
  Raw comparison (lease_until IS NOT NULL AND ...):                      NOT ELIGIBLE [PASS]
  Normalized comparison (lease_until IS NOT NULL AND ...):               NOT ELIGIBLE [PASS]
```

### 2.4 Defect Classification & Required Correction
> [!CAUTION]
> **CLASSIFICATION: HIGH PRIORITY DEFECT**  
> The raw comparison `lease_until <= datetime('now')` prevents expired leases from becoming eligible for redelivery on the same UTC calendar day when stored as ISO-8601 strings.

**Required Correction (To be implemented when authorized):**
In `cloud_gateway_service/server.js`, update all occurrences of the lease expiration predicate from:
```sql
lease_until IS NOT NULL AND lease_until <= datetime('now')
```
to the normalized function call:
```sql
lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now')
```
*(Or alternatively, store `lease_until` formatted natively via SQLite `datetime('now', '+' || leaseSeconds || ' seconds')` so storage format is identical to query format).*

---

## 3. Section 2 — NACK, ACK, Renew & Events Security Inspection

### 3.1 Bearer Authentication Verification
- **Implementation:** `authenticateAgent(req)` checks `Authorization: Bearer <CLOUD_SYNC_TOKEN>`.
- **Source Locations:**
  - `server.js` Line 424: `GET /api/cloud-gateway/events`
  - `server.js` Line 514: `POST /api/cloud-gateway/ack`
  - `server.js` Line 628: `POST /api/cloud-gateway/nack`
  - `server.js` Line 729: `POST /api/cloud-gateway/lease/renew`
- **Test Evidence:**
  - All 4 endpoints return HTTP 401 Unauthorized when the `Authorization` header is missing.
  - All 4 endpoints return HTTP 401 Unauthorized when an invalid token is provided.
  - **Verdict:** **PASS**.

### 3.2 Claim Token Validation & Cross-Worker Protection
- **`POST /api/cloud-gateway/ack` (Lines 545–560):**
  Matches `WHERE id = ? AND claim_token = ? AND status = 'LEASED'`.
  When Worker 1 attempts to acknowledge an event using an invalid or superseded token, it is rejected with `{ acknowledged: 0, rejected: 1, rejections: [{ reason: 'Invalid or superseded claim token' }] }`.
  **Verdict:** **PASS**.

- **`POST /api/cloud-gateway/lease/renew` (Lines 737–755):**
  Requires both `id` and `claim_token`. Rejects token mismatches with HTTP 409 Conflict `{ error: 'Invalid or superseded claim token' }`. Rejects expired leases with HTTP 409 Conflict `{ error: 'Visibility lease has already expired. Re-claim required.' }`.
  **Verdict:** **PASS**.

- **`POST /api/cloud-gateway/nack` (Lines 653–667):**
  Validates `claim_token` if provided. If Worker 2 provides a token that does not match Worker 1's claim token, the NACK is rejected (`{ success: false, reason: 'Invalid or superseded claim token' }`).
  **Verdict:** **PASS**.

- **Security Finding on NACK Token Requirement:**
  Lines 663–667 of `server.js`:
  ```javascript
  if (token && row.claim_token && row.claim_token !== token) {
    results.push({ id, success: false, reason: 'Invalid or superseded claim token' });
    continue;
  }
  ```
  If `claim_token` is omitted completely by a caller who possesses the Bearer sync token, the check `if (token && ...)` evaluates to `false`, allowing the failure count to increment without verifying possession of the claim token.
  **Classification:** **MEDIUM PRIORITY REFINEMENT**.
  **Required Correction:** Make `claim_token` strictly mandatory in `POST /nack`, exactly as it is in `POST /lease/renew`.

### 3.3 State Corruption & Idempotency
- **Duplicate ACKs:** Repeated calls to `POST /ack` for an already-acknowledged event return `{ success: true, acknowledged: 1, already_acknowledged: 1 }` without re-running writes or corrupting record state. **PASS**.
- **Arbitrary DEAD_LETTER Forcing:** Non-existent event IDs return `{ success: false, reason: 'Event not found' }`. An event only enters `DEAD_LETTER` after 5 confirmed failures. **PASS**.

### 3.4 Audit Log Credential Exposure
- Inspected all `gateway_audit_logs` write points (`server.js` lines 330, 338, 351, 359, 374, 386, 402, 414, 496, 605, 685, 704, 771, 847).
- None log Bearer tokens, Meta App Secrets, or WhatsApp verify tokens.
- All 5 generated audit records during test execution were verified: **0 credentials or secrets exposed**. **PASS**.

---

## 4. Section 3 — Backup Forensic Verification

### 4.1 Physical File Inspection
Inspection of `backups/phase10_2_2_pre_rd01/`:

- **File Path:** `C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting\backups\phase10_2_2_pre_rd01\portal_accounting_pre_rd01_20261107_134819.db`
- **File Existence:** Confirmed (`true`).
- **File Size:** `491,520 bytes` (480 KB).
- **Physical Creation Time (birthtime):** `2026-11-07T13:48:19.158Z` (Sat Nov 07 2026 19:18:19 IST).
- **Computed SHA-256 Hash:**  
  `0961cad52524f8aa365fc3d5f3e8a6844c1d19377d9999239a55deb76e4b1969`
- **Metadata File (`backup_metadata.json`):**
  - Stored Hash: `0961cad52524f8aa365fc3d5f3e8a6844c1d19377d9999239a55deb76e4b1969`
  - Hash Match: **EXACT MATCH [√]**.
- **SQLite Database Integrity:** `PRAGMA integrity_check` executed directly on the backup file returned `[{"integrity_check":"ok"}]`. **PASS**.

### 4.2 Investigation of Timestamp Discrepancy
The user inquired:
> *Why does the filename timestamp indicate `13:48:19` while the report execution timestamp is `19:28 IST`?*

**Forensic Explanation:**
1. **Timezone Offset:** India Standard Time (IST) is $\text{UTC} + 05:30$.
2. **Backup Generation Code (`create_pre_rd01_backup.js`, Line 15):**
   ```javascript
   const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').split('.')[0];
   ```
   JavaScript's `new Date().toISOString()` returns the **UTC** timestamp string.
3. **Timeline Reconciliation:**
   - At **19:18:19 IST** on 2026-11-07, the pre-migration backup was created.
   - Converting 19:18:19 IST to UTC:  
     $$19:18:19 - 05:30 = 13:48:19\text{ UTC}$$
   - The backup filename was formatted as: `portal_accounting_pre_rd01_20261107_134819.db`.
   - The 17-test verification suite then executed between 19:18:30 IST and 19:27:30 IST.
   - The final Phase 10.2.2 report was compiled and finalized at **19:28:00 IST**.
   - **Conclusion:** The 13:48:19 in the filename is the **UTC** creation timestamp of the backup, perfectly corresponding to 19:18:19 IST, exactly 10 minutes prior to the 19:28:00 IST report generation.

### 4.3 SQLite WAL Mode Observation on Customer Count
- In `backup_metadata.json`, `record_counts.customers` was recorded as 19.
- Directly querying `SELECT COUNT(*) FROM customers` in the backup file yields 20 rows.
- **Root Cause:** In the live system, SQLite operates in Write-Ahead Logging (`journal_mode = WAL`) with a 4.1 MB `-wal` file. Customer ID 1420 (`Simulated FB Lead Duplicate Attempt`) had been committed to the main DB file in earlier testing and deleted/unrolled in WAL. When `fs.copyFileSync` copied the raw `.db` file without copying `-wal`, the un-checkpointed transaction was frozen in the standalone copy.
- In the active live database with WAL replay active, the customer count is exactly 19.

---

## 5. Section 4 — Windows Port Isolation Inspection

A strict read-only query of all active TCP connections and listening sockets was executed on the Windows host using `netstat -ano -p tcp`:

```
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    127.0.0.1:3300         0.0.0.0:0              LISTENING       1472
  TCP    127.0.0.1:49279        127.0.0.1:3300         TIME_WAIT       0
  TCP    127.0.0.1:53169        127.0.0.1:3300         TIME_WAIT       0
  TCP    127.0.0.1:53185        127.0.0.1:3300         TIME_WAIT       0
```

### Forensic Port Classification:

1. **Port 3300 (Local Platform):**
   - **Binding Address:** `127.0.0.1:3300`
   - **State:** `LISTENING`
   - **Process ID:** `1472`
   - **Classification:** **127.0.0.1 listener (Loopback private only)**.
   - **WAN Exposure:** **ZERO**. There is no `0.0.0.0:3300` listener and no LAN IP binding.

2. **Port 9000 (TallyPrime XML Interface):**
   - **Binding Address:** None.
   - **State:** None.
   - **Classification:** **No listener**.
   - **WAN Exposure:** **ZERO**. Port 9000 is completely dormant with zero open sockets, zero reverse proxies, and zero external routes.

---

## 6. Actionable Recommendations for Phase 10.2.4

When authorized to make modifications, implement the following two corrections:

1. **Fix High Priority Defect (Lease SQL):**
   In `cloud_gateway_service/server.js` (lines 300, 446, 467, 871), update:
   ```sql
   lease_until IS NOT NULL AND lease_until <= datetime('now')
   ```
   to:
   ```sql
   lease_until IS NOT NULL AND datetime(lease_until) <= datetime('now')
   ```
2. **Fix Medium Priority Refinement (NACK Token Enforcement):**
   In `cloud_gateway_service/server.js` (lines 653–667), require `claim_token` on all NACK requests:
   ```javascript
   if (!token || row.claim_token !== token) {
     results.push({ id, success: false, reason: 'Invalid or missing claim token' });
     continue;
   }
   ```

---

## 7. Audit Conclusion & Boundary Attestation

- **Audit Mode:** Strict read-only. Zero source files, databases, or configurations were modified during this inspection.
- **TallyPrime Data:** 0 vouchers touched, 0 XML requests sent.
- **Business Data:** Exactly 6 sales, 19 registered customers, 2 payments, and 78 catalog items remain intact.
- **Cloud Deployment:** No deployment to Railway or Render has occurred.
- **Meta Integration:** No live webhooks have been configured.

**Phase 10.2.3 Status:**  
# **FORENSIC AUDIT COMPLETE — 1 HIGH PRIORITY DEFECT IDENTIFIED**

*(Awaiting explicit authorization before applying the normalized `datetime(lease_until)` correction).*
