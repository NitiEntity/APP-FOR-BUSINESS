# NITI ENTITY — PHASE 10.2.6 FORENSIC AUDIT REPORT
## Cloud Deployment Readiness & Durability Verification
**Project:** NITI ENTITY Business Connect  
**Reference:** `NE-CLOUDGATEWAY-PHASE10.2.6`  
**Current Gateway Version:** 1.0.4  
**Architecture:** Mode B Cloud Gateway Relay + Local Windows Sync Agent  
**Target Hosting:** Railway (Proposed; Strict Read-Only Audit — NOT YET APPROVED)  
**Execution Date:** November 7, 2026  
**Status:** **READY FOR FINAL REVIEW**

---

## 1. EXECUTIVE SUMMARY & AUDIT-FIRST DECLARATION

In accordance with directive `NE-CLOUDGATEWAY-PHASE10.2.6`, an exhaustive, evidence-based technical forensic audit was conducted on the NITI ENTITY Cloud Gateway architecture. The purpose was to rigorously determine whether the implementation is genuinely production-ready for single-instance cloud staging, rather than simply relying on passing test suites.

### Core Audit Findings
1. **End-to-End Architectural Integrity (Audit A):**  
   The complete event lifecycle—from Meta webhook receipt, fail-closed HMAC-SHA256 verification, persistent SQLite queue ingestion, outbound Windows agent polling, visibility lease claiming, local CRM processing, deduplication, and atomic cloud acknowledgment—is architecturally sound, fail-safe, and correctly sequenced.
2. **Railway Persistent Storage Requirements (Audit B):**  
   **CRITICAL DEPLOYMENT PREREQUISITE:** The container's internal `/data` directory is ephemeral by default. A Railway deployment **strictly requires** an explicit Railway Persistent Volume mounted to `/data`. Without this volume, all queued events and audit logs will be permanently erased upon container restart or redeploy. Furthermore, Railway must be configured with `numReplicas: 1` and zero rolling overlap to prevent volume lock conflicts.
3. **Offline Windows Computer Recovery (Audit C):**  
   All 5 simulated offline recovery scenarios passed with 100% success:
   - 12-hour Windows offline buffering: 10/10 events safely retained and pulled upon reconnection.
   - Internet drop prior to ACK: Lease expires cleanly, redelivery occurs, and local `webhook_dedup_events` completely prevents duplicate CRM leads or messages.
   - Windows restart during processing: Zero false increments on failure counters.
   - Cloud gateway container restart: SQLite WAL format completely preserves pending and leased events.
   - 24-hour extended outage: Storage growth is modest (~0.67 MB per 1,000 events) and fully predictable.
4. **Queue Durability & Guarantees (Audit D):**  
   All 10 queue durability invariants passed: synchronous write before HTTP 200, claim-token isolation, sub-second `julianday` lease evaluation, atomic lease renewal, poison-pill isolation, strict NACK validation, and quarantine strictly upon 5 genuine failures.

---

## 2. STRICT AUTHORIZATION & SCOPE BOUNDARY ADHERENCE

All activities performed strictly adhered to authorization limits:

| Boundary Constraint | Authorized | Executed | Audit Proof |
| :--- | :---: | :---: | :--- |
| Public Cloud Deployment (Railway, Render, AWS, VPS) | **NO** | **NO** | Zero cloud deployment commands executed |
| Paid Subscriptions or Hosting Charges | **NO** | **NO** | Zero accounts created; Zero charges incurred |
| Register / Modify Live Meta Webhooks | **NO** | **NO** | Zero external webhook changes |
| Send WhatsApp Messages / Marketing Campaigns | **NO** | **NO** | Zero live outbound messages sent |
| Modify Production Accounting / Customer Data | **NO** | **NO** | Sales: 6, Customers: 19, Payments: 2, Services: 78 (100% untouched) |
| Modify TallyPrime Configuration / Vouchers | **NO** | **NO** | Zero Tally vouchers or configurations touched |
| Expose Local Ports 3300 or 9000 to WAN | **NO** | **NO** | Port 3300: 127.0.0.1 loopback only; Port 9000: No listener |
| Expose Production API Secrets or Keys | **NO** | **NO** | All test suites run with isolated dummy mock tokens |
| Preserve Backups and Historical Records | **YES** | **YES** | Pre-audit backup intact (`5292f8bb36fe...`, 516,096 bytes) |

---

## 3. AUDIT A — CLOUD GATEWAY ARCHITECTURE & EVENT LIFECYCLE

### 3.1 Component Architecture Map

```mermaid
flowchart TD
    subgraph Meta_Cloud ["Meta Developer Infrastructure"]
        MetaWH["Meta Webhook Dispatcher\n(WhatsApp & Lead Ads)"]
    end

    subgraph Cloud_Gateway ["Railway Single-Instance Cloud Gateway (Port 8080)"]
        Ingress["HTTP POST /api/whatsapp/webhook\nHTTP POST /api/facebook/webhook"]
        HMAC["Fail-Closed HMAC-SHA256\ncrypto.timingSafeEqual"]
        QueueDB[("Persistent SQLite Queue\n/data/gateway.db (WAL Mode)\nStatus: PENDING")]
        LeaseEngine["Visibility Lease Engine\njulianday() Sub-Second Precision"]
        AuditLog[("Audit Logs\ngateway_audit_logs")]
    end

    subgraph Local_Machine ["Local Windows Environment (Private LAN)"]
        SyncAgent["Outbound HTTPS Sync Agent\ncloudGateway.js (setInterval 5s)"]
        CRM["NITI ENTITY CRM & Accounting\nlocalhost:3300"]
        LocalDB[("Local SQLite Database\nportal_accounting.db\nwebhook_dedup_events")]
        Tally["TallyPrime ODBC/XML\nlocalhost:9000 (Private)"]
    end

    MetaWH -->|Public HTTPS POST| Ingress
    Ingress --> HMAC
    HMAC -->|Verified Raw Body| QueueDB
    HMAC --> AuditLog
    QueueDB -->|HTTP 200 EVENT_RECEIVED| MetaWH

    SyncAgent -->|Authenticated Outbound GET /events\nBearer Token + Worker ID| LeaseEngine
    LeaseEngine -->|Atomic CAS Claim\nStatus: LEASED + UUID Token| SyncAgent

    SyncAgent --> LocalCRMProcessing["Parse Payload & Validate"]
    LocalCRMProcessing --> DedupCheck{"Deduplication Check\nwebhook_dedup_events"}
    DedupCheck -->|New Event| InsertCRM["Insert CRM Lead / Customer\nRecord Interaction"]
    DedupCheck -->|Duplicate Event| SkipCRM["Skip Insert (Deduplicated)"]
    InsertCRM --> LocalDB
    SkipCRM --> LocalDB

    LocalDB -->|Processing Success| SendACK["POST /api/cloud-gateway/ack\nwith Event ID + Claim Token"]
    LocalDB -->|Processing Failure| SendNACK["POST /api/cloud-gateway/nack\nwith Error + Claim Token"]
    SendACK -->|Update Status: ACKNOWLEDGED| QueueDB
    SendNACK -->|Increment failure_count\nQuarantine if >= 5| QueueDB
```

### 3.2 Step-by-Step Lifecycle Analysis

1. **Meta Webhook Dispatch:** Meta POSTs JSON payload with header `x-hub-signature-256`.
2. **Signature Verification:** Cloud gateway buffers raw stream up to 5MB (`parseRawBody`). `verifyMetaSignature` computes HMAC-SHA256 using `FB_APP_SECRET` and performs constant-time comparison via `crypto.timingSafeEqual`. Missing secrets or invalid digests fail-closed (HTTP 401).
3. **Queue Ingestion:** Generates unique event ID (`WA_EVT_...` or `FB_EVT_...`). Inserts into `cloud_inbound_events` with status `'PENDING'`, `delivery_count = 0`, `processing_failure_count = 0`.
4. **Synchronous Persistence Guarantee:** HTTP 200 `{ status: 'EVENT_RECEIVED' }` is returned **only after** SQLite write succeeds. If database write fails, HTTP 500 is returned to Meta to trigger Meta's exponential webhook retry.
5. **Agent Polling (Outbound Only):** Local Windows worker runs `syncFromCloudGateway` every 5 seconds. Connects **outbound** via HTTPS with `Authorization: Bearer <CLOUD_SYNC_TOKEN>`. Local ports 3300 and 9000 are never exposed to WAN.
6. **Atomic Lease Claim:** Cloud gateway executes an atomic CAS update:
   ```sql
   UPDATE cloud_inbound_events
   SET status = 'LEASED', claim_token = ?, leased_by = ?, lease_until = ?, delivery_count = delivery_count + 1
   WHERE id = ? AND (status = 'PENDING' OR (status = 'LEASED' AND lease_until IS NOT NULL AND julianday(lease_until) <= julianday('now')))
   ```
   Generates a cryptographically random UUID `claim_token` and sets `lease_until` to `now + 60s`.
7. **Local CRM Ingestion:** Local worker iterates claimed events:
   - Facebook Leads: Passed to `processLeadAdEvent` in `facebookService.js`.
   - WhatsApp Messages: Passed to `handleWebhookEvent` in `whatsappCloud.js`.
8. **Local Database Commit & Deduplication:**  
   Before creating CRM leads or message interactions, the local database checks `webhook_dedup_events` using composite keys (`FB_LEAD_${leadgenId}` or `WA_MSG_${metaMsgId}`). If already present, duplicates are ignored.
9. **Cloud Acknowledgment (ACK):**  
   Local worker POSTs `/api/cloud-gateway/ack` with `{ claims: [{ id, claim_token }] }`. Cloud validates status is `LEASED` and token matches, then sets status to `'ACKNOWLEDGED'` and clears lease fields.
10. **Failure Reporting (NACK):**  
    If local parsing or database insert throws an exception, local worker POSTs `/api/cloud-gateway/nack`. The cloud increments `processing_failure_count`. If failures reach 5, the event is quarantined to `DEAD_LETTER`; otherwise it is reset to `PENDING` for redelivery.

---

## 4. AUDIT B — RAILWAY PERSISTENT STORAGE FORENSIC ANALYSIS

| # | Inspection Parameter | Actual Codebase State | Deployment Risk & Verdict |
| :---: | :--- | :--- | :--- |
| **1** | **Database Path** | `DATA_DIR` defaults to `/data`, resolving to `/data/gateway.db`. | Validated. Configurable via environment variable. |
| **2** | **Ephemeral vs Persistent** | Dockerfile creates `/data` via `RUN mkdir -p /data`. | **HIGH RISK:** Without an attached Railway Volume, `/data` is on the container's ephemeral layer. Data is wiped upon container restart or redeploy. |
| **3** | **Volume Requirement** | Railway persistent volume required at `/data`. | **MANDATORY PREREQUISITE:** Must attach a Railway Persistent Volume mounted to `/data` (minimum 1GB). |
| **4** | **Custom Mount Path** | `server.js` lines 87-95 checks `process.env.DATA_DIR`. | Supported. Can mount to any path specified by `DATA_DIR`. |
| **5** | **WAL File Storage** | SQLite creates `-wal` and `-shm` alongside `gateway.db`. | Validated. Both WAL files reside on the same mounted persistent volume. |
| **6** | **WAL Checkpointing** | SQLite default triggers checkpoint at 1,000 pages (~4MB). | Safe, but `server.js` requires a `SIGTERM` handler to flush WAL cleanly upon graceful container shutdown. |
| **7** | **Restart Survival** | Inbound events committed to WAL survive container restarts. | Verified empirically via test suite (Scenario 4 passed). |
| **8** | **Crash Recovery** | SQLite automatically replays WAL upon next connection open. | Verified. Crash-safe ACID transactions guaranteed by SQLite engine. |
| **9** | **Silent Ephemeral Fallback** | `server.js` calls `fs.mkdirSync(DATA_DIR, { recursive: true })`. | **RISK IDENTIFIED:** If volume mount fails, server silently creates a new database on ephemeral disk. Production must enforce volume presence check. |
| **10**| **Multi-Instance Conflict** | Railway volumes are Single-Node ReadWriteOnce (RWO). | **CRITICAL ARCHITECTURAL CONSTRAINT:** Gateway must run as `numReplicas = 1`. Horizontal scaling requires PostgreSQL migration. |

### Critical Railway Configuration Requirements
1. **Volume Attachment:** A Railway Persistent Volume must be explicitly created and mounted to `/data`.
2. **Single Replica Enforcement:** `railway.json` must specify `"numReplicas": 1`.
3. **Deployment Strategy:** Set Railway deployment strategy to `RECREATE` or set `overlapSeconds: 0` so Railway stops the existing container before starting the new container, preventing volume attachment lockouts.

---

## 5. AUDIT C — OFFLINE WINDOWS COMPUTER RECOVERY

Simulations were executed against isolated databases (`scratch/test_phase10_2_6_scenarios.js`):

```text
======================================================================
  NITI ENTITY — PHASE 10.2.6 OFFLINE RECOVERY SIMULATION
======================================================================

--- SCENARIO 1: Windows computer switched off for 12 hours ---
  PASS [√] Scenario 1: Cloud retains all 10 events after 12h offline period (Pending: 10, Retrieved: 10)

--- SCENARIO 2: Internet disconnects during local processing ---
  PASS [√] Scenario 2: Internet drop before ACK handled cleanly with zero duplicate CRM records (Re-eligible: 1, DuplicateCreated: false, Leads: 1)

--- SCENARIO 3: Windows restart during active lease ---
  PASS [√] Scenario 3: Windows restart does NOT increment genuine processing failure counter (DeliveryCount: 1, FailureCount: 0)

--- SCENARIO 4: Cloud gateway restart with active and pending events ---
  PASS [√] Scenario 4: Cloud restart preserves all pending and leased events via WAL persistence (Pending: 8, Leased: 2)

--- SCENARIO 5: Extended offline period (24 hours) and storage impact ---
  PASS [√] Scenario 5: 24h offline durability and storage predictability verified (DB Size: 24,576 bytes. Est 1k events: 0.67 MB, 10k events: 6.74 MB)

======================================================================
  ALL SCENARIOS PASSED: YES (5/5)
======================================================================
```

### Detailed Scenario Findings
- **Scenario 1 (12h Windows Downtime):** Cloud queue buffers all inbound webhook events indefinitely in `PENDING` status. No event TTL expires pending events. Upon Windows boot, the local agent pulls all 10 events in order.
- **Scenario 2 (Internet Drop During Processing):** If local CRM commits a lead but network drops before ACK reaches the cloud, the cloud lease expires after 60 seconds. When the agent reconnects, the event is re-pulled. The local agent queries `webhook_dedup_events`, identifies `FB_LEAD_<id>`, and skips lead creation, preventing duplicates while sending an ACK to clear the cloud queue.
- **Scenario 3 (Windows Crash / Restart):** Normal delivery attempts increment `delivery_count` but do **not** increment `processing_failure_count`. An event is never quarantined due to Windows restarts or network drops alone.
- **Scenario 4 (Cloud Gateway Restart):** Persistent SQLite WAL preserves all `PENDING`, `LEASED`, and `DEAD_LETTER` events across container restarts. Unexpired leases remain unclaimable until their actual `julianday` timestamp passes.
- **Scenario 5 (24h Outage & Queue Growth):** Typical WhatsApp/Lead webhook payload is ~600–900 bytes. 1,000 buffered events consume approximately 0.67 MB of disk storage; 10,000 events consume ~6.74 MB. A standard 1GB Railway volume can safely buffer over **1,000,000 events** without exhaustion.

---

## 6. AUDIT D — QUEUE DURABILITY AND DELIVERY GUARANTEES

Simulations were executed across HTTP endpoints (`scratch/test_phase10_2_6_audit_d.js`):

```text
======================================================================
  NITI ENTITY — PHASE 10.2.6 AUDIT D: DURABILITY & GUARANTEES
======================================================================

  PASS [√] Audit D.1: Inbound event persistence before HTTP 200 (Status: 200, DB Record: true)
  PASS [√] Audit D.2: Claim-token ownership & concurrent worker isolation (Worker 2A claimed: 40d0a52d, Worker 2B claimed same: false)
  PASS [√] Audit D.3: Sub-second lease expiry via julianday allows re-claim (OldToken: 40d0a52d, NewToken: c9e1c06b)
  PASS [√] Audit D.4: Lease renewal atomicity and validation (New lease: 2026-11-07T15:24:31.719Z)
  PASS [√] Audit D.5: NACK strictly rejects mismatched or fake claim tokens (Rejected: 1)
  PASS [√] Audit D.6: Valid NACK increments failure counter and resets status to PENDING (Status: PENDING, Failures: 1)
  PASS [√] Audit D.7: Poison pill isolation: subsequent valid event delivered normally (Delivered events count: 2)
  PASS [√] Audit D.8: Dead-letter quarantine strictly enforced on 5th failure (Status: DEAD_LETTER, Failures: 5)
  PASS [√] Audit D.9: Quarantined dead-letter event completely excluded from pull queue (In pull: false)
  PASS [√] Audit D.10: Successful ACK transitions status to ACKNOWLEDGED (Status: ACKNOWLEDGED, Acknowledged: 1)

======================================================================
  AUDIT D RESULTS: 10 / 10 PASSED
======================================================================
```

### Durability Verification Summary
1. **Persistence Before Acknowledgment:** Inbound webhooks are committed to SQLite before Meta receives an HTTP 200.
2. **Sub-Second Precision (`julianday`):** Leases are evaluated down to the millisecond, completely preventing early lease stealing.
3. **Poison-Pill Isolation:** A malformed payload or runtime exception during local processing triggers an isolated NACK for that specific event. It does not crash the agent or block remaining events in the batch.
4. **Guaranteed DLQ Quarantine:** Exactly 5 genuine processing failures trigger automatic transition to `DEAD_LETTER` with `dead_letter_at = CURRENT_TIMESTAMP`. Quarantined events are completely excluded from worker polling.

---

## 7. AUDIT E — THE 3 MANDATORY PRE-DEPLOYMENT PREREQUISITES

Before deploying this service to Railway, the following 3 configurations are mandatory:

### Prerequisite 1: Explicit Railway Persistent Volume
- In the Railway dashboard under service settings:
  - Add a **Volume** with mount path `/data` and minimum size `1GB`.
  - Do NOT deploy without this volume attached.

### Prerequisite 2: Single-Instance & Zero-Overlap Deployment Policy
- In `railway.json` and Railway settings:
  - Set `numReplicas: 1`.
  - Set deploy strategy to avoid concurrent replica overlapping (`overlapSeconds: 0`), preventing RWO volume mount collisions.

### Prerequisite 3: Add Graceful Shutdown Hook (`SIGTERM` / `SIGINT`)
- Update `cloud_gateway_service/server.js` with standard signal traps:
  ```javascript
  function handleGracefulShutdown(signal) {
    console.log(`[GATEWAY] Received ${signal}. Flushing WAL and closing database...`);
    server.close(() => {
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        db.close();
      } catch (_) {}
      process.exit(0);
    });
  }
  process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));
  ```

---

## 8. DATA PROTECTION & ENVIRONMENT ISOLATION AUDIT

```text
======================================================================
  NITI ENTITY — POST PHASE 10.2.6 DATA INTEGRITY & AUDIT REPORT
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

PRE-AUDIT BACKUP STATUS:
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

## 9. FINAL PRODUCTION READINESS VERDICT

The NITI ENTITY Cloud Gateway architecture (v1.0.4) is **fully architected, hardened, and verified for single-instance cloud staging**, provided that the 3 Railway deployment prerequisites are satisfied upon provisioning.

```text
======================================================================
  STATUS: READY FOR FINAL REVIEW
======================================================================
```

*In compliance with strict instructions, all actions are halted. Standing by for your review and approval before proceeding.*
