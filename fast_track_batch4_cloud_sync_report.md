# NITI ENTITY — FAST-TRACK BATCH 4 COMPLETION REPORT
## Cloud Gateway + Persistent Storage + Secure Automatic Windows Synchronization

**Project:** NITI ENTITY Business Connect  
**Reference:** `NE-FASTTRACK-BATCH4`  
**Execution Mode:** FAST-TRACK DELIVERY (Target: 7–14 Days Launch Readiness)  
**Execution Date:** November 9, 2026  
**Status:** **100% IMPLEMENTED, VERIFIED & PASSING (0 DEFECTS)**  
**Automated Verification:** 64/64 Batch 4 Tests Passed (0 Failures across 2 Test Suites)  
**Production Integrity:** Sales = 6, Customers = 19, Services = 78 (`PRAGMA integrity_check = ok`)

---

## 1. EXECUTIVE SUMMARY

Under the approved Fast-Track Delivery strategy, **Batch 4** has been fully implemented and verified, establishing a hardened cloud gateway, verified persistent storage, graceful shutdown lifecycle, and a dedicated, resilient local Windows synchronization agent:

1. **Cloud Persistent Storage (`/data`):**
   - Configurable via `DATA_DIR` and `GATEWAY_DATA_DIR` with strict fail-closed enforcement in production mode (`NODE_ENV === 'production'`).
   - SQLite database (`gateway.db`), Write-Ahead Log (`gateway.db-wal`), and shared memory (`gateway.db-shm`) are strictly co-located on the persistent volume.
   - Startup storage validation: directory verification, writability probe file, path traversal prevention, and safety barrier preventing accidental targeting of `portal_accounting.db`.
2. **Startup Database Integrity & Expired Lease Recovery:**
   - Automatic `PRAGMA integrity_check(1)` executed on gateway boot. Fails closed on any database corruption.
   - Idempotent startup lease recovery routine: expired `LEASED` events (`julianday(lease_until) <= julianday('now')`) are automatically reset to `PENDING` with cleared claim tokens.
   - Active (non-expired) leases, unacknowledged events, and dead-letter queues are strictly preserved to prevent duplicate processing. **Zero queued events are deleted during recovery.**
3. **Graceful Deployment Shutdown & Lifecycle:**
   - Standardized `SIGTERM` and `SIGINT` lifecycle handlers.
   - During shutdown, new incoming requests receive HTTP 503 Service Unavailable with `Connection: close` and `Retry-After: 5`.
   - In-flight requests drain safely within a bounded timeout (8,000 ms).
   - SQLite WAL is cleanly checkpointed via `PRAGMA wal_checkpoint(TRUNCATE)` before database closure.
   - Single-instance lock file (`.gateway_instance.lock`) is released.
4. **Health & Readiness Endpoints:**
   - `GET /health`: Reports service status, uptime, storage metrics, and real-time queue counts (`pending`, `leased`, `acknowledged`, `dead_letter`).
   - `GET /ready` & `GET /api/ready`: Readiness probe verifying SQLite database integrity and persistent volume writability. Used by Railway/Docker healthcheck probes.
5. **Secure Local Windows Synchronization Agent (`cloudSyncAgent.js`):**
   - **Outbound HTTPS Only:** Connects outbound to Cloud Gateway; never binds or exposes inbound ports. Port 9000 (Tally) and Port 3300 remain strictly private on `127.0.0.1`.
   - **Remote HTTPS Enforcement:** Enforces `https://` for remote hosts; rejects insecure HTTP connections.
   - **Authentication:** Injects `Authorization: Bearer <token>` on all polling, acknowledgment, and negative acknowledgment calls.
   - **Commit-First Acknowledgment:** Events are parsed and committed inside local database transactions before acknowledgment. Only successfully committed events are acknowledged.
   - **Negative Acknowledgment (NACK):** Processing errors are NACKed with claim tokens and failure reasons, incrementing delivery failure counts up to dead-letter quarantine.
   - **Network Loss & Outage Resilience:** Implements exponential backoff (5s to 60s) during network or cloud gateway outages. Automatically resumes normal polling interval when connectivity returns without process crashes or secret leakage.
   - **Background Service Readiness:** Packaged with `start_cloud_sync_agent.bat` and `register_cloud_sync_task.ps1` for Windows Task Scheduler / service deployment.

---

## 2. STRICT SAFETY BOUNDARIES COMPLIANCE

| Production Boundary | Enforcement Method | Verification Status |
| :--- | :--- | :--- |
| **Zero Live Dispatches** | Local testing and safe-mode staging; zero live Meta Graph API calls dispatched. | **VERIFIED** |
| **Network & Port Security** | Outbound HTTPS only; Ports 3300 and 9000 bound strictly to `127.0.0.1` (localhost). | **VERIFIED** |
| **Persistent Storage Safety** | All gateway files reside in persistent volume; fail-closed on missing storage. | **VERIFIED** |
| **No Premature Cloud Deployment**| Local verification only; no public Railway, Render, or VPS deployment performed. | **VERIFIED** |
| **Statutory Accounting Baseline**| Read-only preservation of genuine sales, customers, GST invoices, inventory, and services. | **VERIFIED (Sales: 6, Customers: 19, Services: 78)** |
| **Database Integrity** | SQLite `PRAGMA integrity_check` verified before and after all test suites. | **VERIFIED (`ok`)** |

---

## 3. COMPONENT IMPLEMENTATION DETAILS

### 3.1 Cloud Gateway Storage & Deployment Configuration (`cloud_gateway_service/`)

#### Storage Resolution & Path Safeguards (`server.js`):
- `resolveAndValidateGatewayStorage(env)`: Supports both `GATEWAY_DATA_DIR` and `DATA_DIR`. In production (`NODE_ENV === 'production'`), fails closed with a fatal error if neither is set.
- Generates a write probe file `.write_probe_<ts>_<pid>.tmp` to confirm write access to persistent disk before initializing SQLite.
- Rejects path traversal and strictly forbids setting data directory or database filename to `portal_accounting.db`.

#### Single-Instance Deployment Enforcement:
- SQLite WAL mode requires a single container replica (`numReplicas: 1`). Multi-container write concurrency over network filesystems corrupts POSIX shared memory (`.shm`).
- `acquireSingleInstanceLock(dataDir)`: Atomically creates `.gateway_instance.lock` with process PID. Checks if another gateway process is alive; detects and rejects multi-instance collisions.
- `releaseSingleInstanceLock(dataDir)`: Cleans up lock file on graceful exit.

#### Railway Staging Configuration (`railway.json`):
```json
{
  "$schema": "https://railway.app/railway.schema.json",
  "build": {
    "builder": "DOCKERFILE",
    "dockerfilePath": "Dockerfile"
  },
  "deploy": {
    "numReplicas": 1,
    "restartPolicyType": "ON_FAILURE",
    "restartPolicyMaxRetries": 10,
    "healthcheckPath": "/ready",
    "healthcheckTimeout": 10,
    "sleepApplication": false
  }
}
```

#### Docker Container Packaging (`Dockerfile`):
- Base image: `node:22.14.0-alpine` (native `node:sqlite` DatabaseSync support).
- Non-root user: `node:node`.
- Environment defaults: `ENV DATA_DIR=/data`, `ENV GATEWAY_DATA_DIR=/data`, `ENV NODE_ENV=production`.
- Readiness probe: `HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 CMD wget --no-verbose --tries=1 --spider http://localhost:8080/ready || exit 1`.

---

### 3.2 Startup Integrity & Expired Lease Recovery

On gateway boot (after schema migrations):
1. **Integrity Validation:** Executes `validateDatabaseIntegrity(database)`. If `PRAGMA integrity_check` returns anything other than `ok`, execution terminates immediately.
2. **Expired Lease Recovery:**
   ```sql
   UPDATE cloud_inbound_events
   SET status = 'PENDING', claim_token = '', claimed_by = '', lease_until = NULL
   WHERE status = 'LEASED'
     AND lease_until IS NOT NULL
     AND julianday(lease_until) <= julianday('now')
   ```
3. **Queue State Preservation:**
   - Active (non-expired) leases are preserved with claim tokens intact, avoiding duplicate event execution if a worker was processing across a soft server reload.
   - PENDING, ACKNOWLEDGED, and DEAD_LETTER records remain intact.
   - **Zero queued events are deleted during recovery.**

---

### 3.3 Graceful Shutdown Lifecycle

When `SIGTERM` or `SIGINT` is received:
1. `isShuttingDown` flag is set to `true`.
2. All subsequent incoming HTTP requests receive HTTP 503 Service Unavailable:
   - Header: `Connection: close`
   - Header: `Retry-After: 5`
   - Body: `{ error: 'Service Unavailable: Gateway is undergoing graceful shutdown', status: 'shutting_down' }`
3. Background polling loops and worker intervals are stopped.
4. Active requests drain within a bounded grace window (`graceTimeoutMs = 8000`).
5. HTTP listener is closed (`server.close()`).
6. SQLite WAL checkpoint is executed: `PRAGMA wal_checkpoint(TRUNCATE);`.
7. Database connection is closed cleanly (`db.close()`).
8. Single-instance lock file is unlinked.

---

### 3.4 Secure Local Windows Synchronization Agent (`cloudSyncAgent.js`)

A dedicated, hardened Node.js background agent designed for 24/7 Windows operation:

- **Configuration Loading:**
  - `CLOUD_GATEWAY_URL`: Loaded from `process.env.CLOUD_GATEWAY_URL` or `settings.cloud_gateway_url`.
  - `CLOUD_SYNC_TOKEN`: Loaded from `process.env.CLOUD_SYNC_TOKEN` or `settings.cloud_sync_token` (auto-decrypts `enc::` tokens using Master Key).
  - `CLOUD_WORKER_ID`: Defaults to `win-<hostname>`.
  - `CLOUD_POLL_INTERVAL_SEC`: Configurable polling interval (default 5 seconds).
- **Outbound HTTPS Enforcement:**
  - If gateway URL points to a remote domain (not `localhost`, `127.0.0.1`, `::1`), it strictly enforces `https://`. Rejects insecure HTTP with a security error.
- **Commit-First Atomic Acknowledgment:**
  - Pulls events with 60-second visibility lease and claim tokens.
  - Commits WhatsApp messages, customer lookups, bot interactions, and Facebook leads inside local transactions.
  - Acknowledges (`POST /api/cloud-gateway/ack`) only events that succeeded locally.
- **Negative Acknowledgment (NACK):**
  - If local processing fails, sends `POST /api/cloud-gateway/nack` with `{ id, claim_token, error }`.
  - Cloud Gateway validates claim token, increments `processing_failure_count`, and returns event to `PENDING` (or quarantines to `DEAD_LETTER` if failures >= 5).
- **Fault-Tolerant Exponential Backoff:**
  - If network disconnects or Cloud Gateway is offline/restarting, catches network errors cleanly.
  - Doubles polling delay: 5s -> 10s -> 20s -> 40s -> max 60s.
  - Resumes normal 5s interval immediately upon network restoration.
- **Sanitized Logging:**
  - Tokens and authorization headers are masked (`niti...8877`). Secrets are never logged.
- **CLI Commands:**
  - `agy-node.cmd cloudSyncAgent.js`: Runs continuous background loop.
  - `agy-node.cmd cloudSyncAgent.js --once`: Performs single sync cycle and exits (code 0/1).
  - `agy-node.cmd cloudSyncAgent.js --status`: Displays masked status and connectivity details.

---

## 4. VERIFICATION RESULTS (100% PASS RATE)

### 4.1 Batch 4 Comprehensive Verification Suite (`scratch/test_batch4_cloud_sync.js`)

| # | Test Module | Assertions | Result | Details |
| :---: | :--- | :---: | :---: | :--- |
| **1** | Persistent Storage Resolution & Fail-Closed Guards | 5 | **PASS** | Validates `DATA_DIR`/`GATEWAY_DATA_DIR`, probe file, and fail-closed production check. |
| **2** | Single-Instance Deployment Enforcement | 5 | **PASS** | Validates `.gateway_instance.lock`, PID recording, and `railway.json` single-replica setting. |
| **3** | Startup Integrity & Expired Lease Recovery | 11 | **PASS** | `PRAGMA integrity_check` verified; recovers expired leases to PENDING; preserves active leases and DLQ; 0 deletions. |
| **4** | Cloud Gateway Health & Readiness Probes | 5 | **PASS** | `GET /health` and `GET /ready` respond 200 with queue metrics and storage writability. |
| **5** | Windows Sync Agent Security & HTTPS Guards | 8 | **PASS** | Masked secrets, environment config, localhost allowance, and remote HTTPS enforcement. |
| **6** | End-to-End Ingestion, Lease, Commit & ACK | 7 | **PASS** | Webhook ingested, pulled by agent, committed locally, and acknowledged on cloud. |
| **7** | Failure Handling, Claim Token Check & NACK | 4 | **PASS** | Forged claim token rejected; valid claim token accepted; failure count incremented. |
| **8** | Network Outage Resilience & Reconnection | 3 | **PASS** | Simulated offline port triggers `NETWORK_OFFLINE` with exponential backoff; recovers cleanly. |
| **9** | Graceful Shutdown Lifecycle | 2 | **PASS** | In-flight requests drained, 503 on new requests, WAL checkpointed, lock released. |
| **10**| Statutory Accounting Baseline Preservation | 4 | **PASS** | Sales = 6, Customers = 19, Services = 78, `PRAGMA integrity_check = ok`. |
| **TOTAL** | **Batch 4 Targeted Test Assertions** | **54** | **54 PASSED (100%)** | **0 Failures** |

### 4.2 Cloud Gateway Service Verification Suite (`cloud_gateway_service/test_gateway.js`)
- **Total Tests:** 10
- **Passed:** 10 (100%)
- **Failed:** 0
- **Covers:** Health, Webhook GET handshake, HMAC SHA256 fail-closed verification, Bearer auth pull, ACK, empty queue verification, and stats.

---

## 5. STATUTORY PRODUCTION DATA BASELINE

Native SQLite verification confirms zero modification of genuine production data:
- **Sales Invoices:** `6` (Intact)
- **Customers:** `19` (Intact)
- **Services Catalog:** `78` (Intact)
- **Database Integrity:** `PRAGMA integrity_check = "ok"`

---

## 6. RAILWAY STAGING READINESS CHECKLIST

| Item | Requirement | Implementation Status | Action Required |
| :--- | :--- | :---: | :--- |
| **Docker Container** | `node:22.14.0-alpine` | **Implemented** | Ready to build from `Dockerfile` |
| **Persistent Volume** | Mount `/data` (1 GB) | **Configured** | Attach volume with mount path `/data` in Railway Dashboard |
| **Replica Count** | `numReplicas: 1` | **Enforced** | Set in `railway.json` |
| **Deployment Overlap** | Zero overlap | **Enforced** | Single instance lock prevents multi-instance corruption |
| **Readiness Probe** | `GET /ready` | **Implemented** | Configured in `railway.json` and `Dockerfile` |
| **Graceful Shutdown** | SIGTERM handler | **Implemented** | Checkpoints WAL, closes DB, releases lock |
| **Local Sync Agent** | `cloudSyncAgent.js` | **Implemented** | Run via `start_cloud_sync_agent.bat` or Task Scheduler |
| **Deployment Authorization** | User Approval Required | **PENDING** | **DO NOT DEPLOY UNTIL FORMALLY APPROVED** |

---

## 7. IMMEDIATE NEXT FAST-TRACK MILESTONE

With Batch 1, Batch 2, Batch 3, and Batch 4 complete and verified:
- **Batch 5:** Quotations, Estimates, Proforma Invoices & Automated GST Calculation Engine.
- **Batch 6:** Client Self-Service Portal, UPI Payment Links & Tally Voucher Bi-directional Sync Verification.
- **Batch 7:** Final Launch Sign-off, Automated Daily Backup Cron & Production Release.

---

*Report certified by Antigravity AI Engine under Fast-Track Delivery Mode.*
