# NITI ENTITY — PHASE 10.2.7 IMPLEMENTATION REPORT
## Railway Persistence & Graceful Shutdown Implementation
**Reference:** `NE-CLOUDGATEWAY-PHASE10.2.7`  
**Execution Date:** November 7, 2026  
**Status:** **READY FOR FINAL REVIEW**

---

## 1. EXECUTIVE SUMMARY

Pursuant to directive `NE-CLOUDGATEWAY-PHASE10.2.7`, Phase 10.2.7 implemented the verified SQLite persistence architecture, single-instance safeguards, and graceful `SIGTERM`/`SIGINT` shutdown lifecycle required for single-instance cloud deployment on Railway.

### Key Deliverables Implemented
1. **Verified SQLite Persistence Path (`resolveAndValidateGatewayStorage`):**  
   Configurable primary storage path via `GATEWAY_DATA_DIR` (with `DATA_DIR` backward compatibility). In production (`NODE_ENV === 'production'`), missing or unwritable directories fail closed immediately—eliminating silent fallback to ephemeral container disk. Directory writability is confirmed via probe files, path traversal is blocked, and an explicit safety barrier prevents accidental targeting of the primary accounting database (`portal_accounting.db`).
2. **Single-Instance Storage Lock (`acquireSingleInstanceLock`):**  
   Enforces a process-level mutual exclusion lock file (`.gateway_instance.lock`) on the persistent volume directory. Detects and refuses concurrent running gateway instances using the same SQLite storage, preventing database corruption.
3. **Graceful Shutdown Lifecycle (`gracefulShutdown`):**  
   Implements a clean 11-step shutdown sequence intercepting `SIGTERM` and `SIGINT`:
   - Flags `isShuttingDown = true` and rejects new HTTP operations with HTTP 503 (`Retry-After: 5`).
   - Tracks active in-flight requests and allows them to drain within a bounded grace window (default 8,000ms).
   - Unacknowledged events remain safely buffered in `PENDING` status.
   - Genuine processing-failure counters are **never** incremented due to shutdown.
   - Executes `PRAGMA wal_checkpoint(TRUNCATE)` to flush WAL frames into `gateway.db`.
   - Closes the SQLite database handle and releases instance locks.
   - Handles repeated shutdown signals idempotently without duplicate cleanup.
4. **Enhanced Startup Health Check:**  
   `GET /health` reports sanitized database filename (`gateway.db`), active SQLite journal mode (`wal`), storage writability (`true`), database integrity status (`ok`), and gateway version (`1.0.5`), without exposing sensitive filesystem paths or secrets.
5. **Configuration & Documentation Updates:**  
   Updated `Dockerfile`, `railway.json`, `README.md`, and `.env.example` detailing exact Railway volume mount paths and single-replica policies.

---

## 2. STRICT AUTHORIZATION BOUNDARIES ADHERENCE

| Boundary Constraint | Authorized | Executed | Audit Proof |
| :--- | :---: | :---: | :--- |
| Public Cloud Deployment (Railway, Render, VPS) | **NO** | **NO** | Zero deployment commands executed |
| Paid Subscriptions or Hosting Charges | **NO** | **NO** | Zero accounts created; Zero charges incurred |
| Activate Meta Webhooks / Webhook URLs | **NO** | **NO** | Zero external webhook changes |
| Send WhatsApp Messages / Marketing Campaigns | **NO** | **NO** | Zero outbound messages sent |
| Modify Production Accounting / Customer Data | **NO** | **NO** | Sales: 6, Customers: 19, Payments: 2, Services: 78 (100% untouched) |
| Modify TallyPrime Configuration / Vouchers | **NO** | **NO** | Zero Tally vouchers or configurations touched |
| Expose Local Ports 3300 or 9000 to WAN | **NO** | **NO** | Port 3300: 127.0.0.1 loopback only; Port 9000: No listener |
| Expose Production API Secrets or Keys | **NO** | **NO** | All test suites run with isolated dummy mock tokens |
| Preserve Backups and Historical Records | **YES** | **YES** | Pre-implementation backup captured (`f9995089e45...`, 516,096 bytes) |

---

## 3. FILES MODIFIED

1. [`cloud_gateway_service/server.js`](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/cloud_gateway_service/server.js)
   - Bumped version to `1.0.5`.
   - Added `resolveAndValidateGatewayStorage` enforcing fail-closed production storage rules.
   - Added `acquireSingleInstanceLock` and `releaseSingleInstanceLock`.
   - Added request tracking (`activeRequestsCount`) and shutdown rejection middleware.
   - Implemented `gracefulShutdown` lifecycle with bounded grace period and WAL checkpoint.
   - Updated `/health` endpoint to report sanitized storage metrics and version `1.0.5`.
   - Added `process.on('SIGTERM')` and `process.on('SIGINT')` signal traps.
2. [`cloud_gateway_service/package.json`](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/cloud_gateway_service/package.json)
   - Updated version to `1.0.5`.
3. [`cloud_gateway_service/Dockerfile`](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/cloud_gateway_service/Dockerfile)
   - Added `ENV GATEWAY_DATA_DIR=/data`.
   - Documented Railway persistent volume requirement.
4. [`cloud_gateway_service/railway.json`](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/cloud_gateway_service/railway.json)
   - Enforced single-replica deploy configuration (`"numReplicas": 1`).
5. [`cloud_gateway_service/.env.example`](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/cloud_gateway_service/.env.example)
   - Documented primary `GATEWAY_DATA_DIR=/data` and fallback `DATA_DIR=/data`.
6. [`cloud_gateway_service/README.md`](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/cloud_gateway_service/README.md)
   - Documented Railway single-instance settings, volume mounting, deploy overlap policy, and horizontal scaling constraints.

---

## 4. PRE-FIX BACKUP & DATA PROTECTION

Before any source code modifications were performed, the database WAL journal was checkpointed and a verified pre-fix backup was captured:

- **Backup File Path:** `backups/phase10_2_7_pre_fix/portal_accounting_pre_fix_10_2_7_2026_11_07_15_39_13.db`
- **Backup File Size:** 516,096 bytes
- **Backup SHA-256 Checksum:** `f9995089e453807ee28e898dedf552e9c8b25471bc23da70243ee15a2aeec3c3`
- **PRAGMA integrity_check:** `ok`
- **Baseline Business Records:**
  - Sales: **6**
  - Customers: **19**
  - Customer Payments: **2**
  - Services: **78**

---

## 5. DETAILED TECHNICAL IMPLEMENTATION

### 5.1 Storage Path Resolution & Safeguards (`resolveAndValidateGatewayStorage`)
```javascript
function resolveAndValidateGatewayStorage(env = process.env) {
  const isProd = (env.NODE_ENV || '').trim() === 'production';
  const configuredDir = (env.GATEWAY_DATA_DIR || env.DATA_DIR || '').trim();

  let targetDir = configuredDir;

  if (isProd) {
    if (!configuredDir) {
      throw new Error('[FATAL] Storage configuration error: GATEWAY_DATA_DIR must be explicitly configured in production (e.g. GATEWAY_DATA_DIR=/data). Silent fallback to ephemeral storage is strictly prohibited.');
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
```

### 5.2 Graceful Shutdown Lifecycle Sequence
```javascript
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
```

---

## 6. PHASE 10.2.7 TEST RESULTS

Executed via `scratch/test_phase10_2_7_master_suite.js` on Node.js v24.21.0 against isolated databases:

| Test # | Description | Result | Details |
| :---: | :--- | :---: | :--- |
| **1** | Database path points to configured persistent directory | **PASS** | Resolves `gateway.db` inside configured path |
| **2** | Missing production directory causes safe startup failure | **PASS** | Throws fail-closed error when `GATEWAY_DATA_DIR` omitted in production |
| **3** | Unwritable directory causes safe startup failure | **PASS** | Write probe detects unwritable paths and halts startup |
| **4** | No accidental fallback to ephemeral storage | **PASS** | Ephemeral fallback strictly forbidden under `NODE_ENV=production` |
| **5** | Database writes survive process restart | **PASS** | Inserted records verified after connection reopen |
| **6** | WAL recovery after simulated process interruption | **PASS** | Un-checkpointed WAL frames recovered cleanly on next open |
| **7** | SIGTERM stops new event claims | **PASS** | Event pull during shutdown returns HTTP 503 `shutting_down` |
| **8** | Active requests complete safely during bounded grace period | **PASS** | In-flight requests drain before database is closed |
| **9** | Unacknowledged events remain recoverable | **PASS** | Events remain in `PENDING` status for subsequent delivery |
| **10**| Shutdown does not increment `processing_failure_count` | **PASS** | Failure count remains 0 across shutdown |
| **11**| Repeated shutdown signals do not cause duplicate cleanup | **PASS** | Returns existing promise idempotently |
| **12**| Database closes successfully upon shutdown completion | **PASS** | `DatabaseSync` handle closed cleanly |
| **13**| Gateway refuses unsafe multi-instance configuration | **PASS** | Detects active process PID holding `.gateway_instance.lock` |
| **14**| Phase 10.2.5 sub-second `julianday` lease precision intact | **PASS** | Leases evaluated with exact sub-second precision |

**Phase 10.2.7 Score: 14 / 14 PASSED (100%)**

---

## 7. BACKWARD COMPATIBILITY REGRESSION RESULTS

| Regression Test Suite | Tests Run | Result | Evidence |
| :--- | :---: | :---: | :--- |
| **Phase 10.2.5 Master Suite** (`scratch/test_phase10_2_5_master_suite.js`) | 18 | **18 / 18 PASS** | Sub-second lease precision, NACK transactions, quarantine |
| **Phase 10.2.4 Master Suite** (`scratch/test_phase10_2_4_all_20_tests.js`) | 20 | **20 / 20 PASS** | SQLite lease comparison normalization, strict NACK rules |
| **Phase 10.2.2 Invariant Suite** (`scratch/test_phase10_2_2_all_17_tests.js`) | 17 | **17 / 17 PASS** | Full visibility lease lifecycle, network drops, poison pill isolation |

**Total Invariants Verified Across Suites: 69 / 69 PASSED (0 FAILED)**

---

## 8. POST-IMPLEMENTATION DATA INTEGRITY & PORT AUDIT

Following test execution, a post-fix audit was conducted against the live application database:

```text
======================================================================
  NITI ENTITY — POST PHASE 10.2.7 DATA INTEGRITY & AUDIT REPORT
======================================================================

LIVE DATABASE STATUS:
- Path: portal_accounting.db
- Size: 516,096 bytes
- PRAGMA integrity_check: ok
- Genuine Sales Records: 6 (Baseline: 6)
- Genuine Customer Records: 19 (Baseline: 19)
- Genuine Customer Payment Records: 2 (Baseline: 2)
- Genuine Service Records: 78 (Baseline: 78)
- Cloud Inbound Events: 12 (Isolated queue events)

PRE-FIX BACKUP STATUS:
- Path: backups\phase10_2_7_pre_fix\portal_accounting_pre_fix_10_2_7_2026_11_07_15_39_13.db
- Size: 516,096 bytes
- SHA-256: f9995089e453807ee28e898dedf552e9c8b25471bc23da70243ee15a2aeec3c3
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

## 9. RAILWAY CONFIGURATION VS DASHBOARD SETTINGS SPECIFICATION

To ensure safe cloud deployment, the following distinction between code repository configuration and manual Railway dashboard settings must be strictly maintained:

### In Repository Files:
- **`Dockerfile`:** Contains `ENV GATEWAY_DATA_DIR=/data` and `ENV DATA_DIR=/data`.
- **`railway.json`:** Specifies `"numReplicas": 1`, `"restartPolicyType": "ON_FAILURE"`, and healthcheck path `/health`.

### In Railway Dashboard (Manual Configuration Required):
1. **Persistent Volume:**
   - Under service **Settings** $\rightarrow$ **Volumes** $\rightarrow$ **Add Volume**.
   - **Mount Path:** `/data` (Disk size minimum: 1 GB).
   - *Failure to add this volume will trigger the fail-closed boot check in production mode.*
2. **Single Instance Policy:**
   - In **Settings**, verify replica count is set to `1`.
3. **Deployment Overlap Policy:**
   - In **Deploy**, set deployment strategy to `RECREATE` or set `overlapSeconds: 0`. Because Railway volumes are Single-Node ReadWriteOnce (RWO), overlapping containers will collide on volume mounting.
4. **Environment Variables:**
   - `NODE_ENV`: `production`
   - `GATEWAY_DATA_DIR`: `/data`
   - `WA_VERIFY_TOKEN`: Minimum 24-character random token.
   - `FB_VERIFY_TOKEN`: Same as `WA_VERIFY_TOKEN` (or dedicated token).
   - `FB_APP_SECRET`: Meta App Secret from Meta Developer Portal.
   - `CLOUD_SYNC_TOKEN`: 32+ character hex token matching local application settings.

---

## 10. FINAL STATUS & VERIFICATION SIGN-OFF

All requirements of Phase 10.2.7 have been implemented, tested, and validated. Zero genuine business records or Tally vouchers were modified. Ports 3300 and 9000 remain completely isolated.

```text
======================================================================
  STATUS: READY FOR FINAL REVIEW
======================================================================
```

*In compliance with strict instructions, all actions are halted. Standing by for administrator review and approval before proceeding.*
