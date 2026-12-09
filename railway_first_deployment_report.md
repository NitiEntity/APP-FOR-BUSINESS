# NITI ENTITY — FIRST RAILWAY DEPLOYMENT REPORT
## Production Cloud Gateway Live Deployment & Verification

**Reference:** `NE-RAILWAY-DEPLOY-V1.0`  
**Date:** 09 November 2026  
**Project Name:** `niti-entity-cloud-gateway`  
**Project ID:** `9febc3b2-1447-4d4c-b933-b3c1d1d6b3ae`  
**Service Name:** `cloud-gateway`  
**Service ID:** `ee0aaaad-7ac4-4733-8af1-915352f40174`  
**Environment:** `production` (`d1be9b6e-2d10-4b0f-b623-399e5b2481dd`)  
**Deployment ID:** `98c699df-7afe-4919-b719-69e42cf3f308` (Status: `SUCCESS`)  
**Public HTTPS URL:** `https://cloud-gateway-production-4017.up.railway.app`  
**Status:** **OPERATIONAL & VERIFIED LIVE**

---

## 1. EXECUTIVE SUMMARY & DEPLOYMENT OVERVIEW

The first production deployment of the **NITI ENTITY Cloud Gateway** to Railway has been successfully executed, configured, and verified. 

The service operates on Railway as a single-replica Node.js container with an attached persistent volume mounted at `/data`. It serves as the secure buffer for inbound Meta WhatsApp webhooks and Facebook Lead Ads, allowing the local Windows machine to retrieve events exclusively via authenticated outbound HTTPS polling.

```
+--------------------------------------------------------------------------------------------------+
| RAILWAY CLOUD GATEWAY — LIVE PRODUCTION INFRASTRUCTURE                                           |
+---------------------+----------------------------------------------------------------------------+
| Metric / Component  | Verified Production State                                                  |
+---------------------+----------------------------------------------------------------------------+
| Workspace           | PRAKASH CHETRY's Projects (b57a9f68-46d0-48ee-9448-c7622efc3338)           |
| Plan Tier           | HOBBY (Personal Active Plan)                                               |
| Current Bill        | $0.00 (Zero unbilled charges, $5.00/mo platform credit active)             |
| Service Domain      | https://cloud-gateway-production-4017.up.railway.app                        |
| Persistent Storage  | cloud-gateway-volume (6ed207fb-7900-49d5-ac19-2b299597a279) mounted at /data |
| Replica Constraint  | 1 Replica (Locked, multi-instance prevention active)                       |
| Health Probe        | GET /health -> HTTP 200 OK (Status: healthy, WAL Mode, Integrity OK)       |
| Readiness Probe     | GET /ready -> HTTP 200 OK (Status: ready, PRAGMA check: ok)                |
| Inbound Security    | Fail-Closed HMAC SHA-256 signature enforcement active                      |
| Outbound Security   | Bearer token authentication required (HTTP 401 on unauthorized access)     |
| Local Protection    | Ports 3300 & 9000 strictly loopback (127.0.0.1); 0 external ports opened  |
+---------------------+----------------------------------------------------------------------------+
```

---

## 2. MANDATORY BILLING AUDIT & USAGE VERIFICATION

Prior to deployment, the Railway account and workspace billing were inspected via the Railway CLI and GraphQL API:

- **Workspace Plan:** **`HOBBY`** (active, registered to `entityniti@gmail.com`).
- **Current Bill:** **$0.00**.
- **Current Usage:** **$0.00**.
- **Immediate Charges:** **$0.00 (₹0.00 INR)**.
- **Monthly Usage Credit:** Railway's Hobby plan provides **$5.00/month** in platform usage credits.
- **Estimated Resource Cost:**
  - 1 Replica (0.25 vCPU, 256MB RAM): ~$3.50 to ~$4.50 / month.
  - 500 MB – 5 GB Persistent Volume: ~$0.25 to ~$1.25 / month.
  - Total Resource Usage: ~$4.75 to ~$5.75 / month.
  - **Net Out-of-Pocket Cost:** **$0.00 to ~$0.75 / month (~₹0 to ₹65 INR / month)** after the $5.00 platform credit is applied.
- **Billing Confirmation:** No paid add-ons, plan upgrades, or unexpected fees were required.

---

## 3. INFRASTRUCTURE & CONTAINER CONFIGURATION

### A. Container & Build
- **Base Image:** `node:22.14.0-alpine` (official lightweight Alpine Node runtime).
- **Builder:** `DOCKERFILE` via Railway container orchestration.
- **Dependencies:** Zero external npm packages required at runtime (utilizes native `node:sqlite`, `node:crypto`, `node:http`, `node:https`).
- **Data Directory:** `/data` explicitly mounted from the persistent volume.

### B. Single Replica & Concurrency Control
- **Replica Configuration:** `numReplicas: 1` locked in `railway.json` and service metadata.
- **Single-Instance File Lock:** `.gateway_instance.lock` enforced at `/data/.gateway_instance.lock` with active process-ID detection to reject concurrent container writes.

### C. Persistent Storage Volume
- **Volume Name:** `cloud-gateway-volume`
- **Volume ID:** `6ed207fb-7900-49d5-ac19-2b299597a279`
- **Mount Path:** `/data`
- **Status:** `Ready`
- **Files Stored:** `gateway.db`, `gateway.db-wal`, `gateway.db-shm`.

---

## 4. ENVIRONMENT VARIABLE CONFIGURATION (MASKED)

In compliance with strict security requirements, all tokens and credentials are masked:

| Environment Variable | Target Service | Classification | Configured Value Pattern | Status |
|---|---|:---:|---|:---:|
| `NODE_ENV` | Railway Cloud Gateway | Public Config | `production` | **Active** |
| `PORT` | Railway Cloud Gateway | Public Config | `8080` | **Active** |
| `GATEWAY_DATA_DIR` | Railway Cloud Gateway | Path Config | `/data` | **Active** |
| `DATA_DIR` | Railway Cloud Gateway | Path Config | `/data` | **Active** |
| `WA_VERIFY_TOKEN` | Railway Cloud Gateway | High Secret | `niti_wa_81e8...adda` (32 chars) | **Active** |
| `FB_VERIFY_TOKEN` | Railway Cloud Gateway | High Secret | `niti_fb_074d...4fa2` (32 chars) | **Active** |
| `FB_APP_SECRET` | Railway Cloud Gateway | Critical Secret | `635bce05...7485` (32 hex chars) | **Active** |
| `CLOUD_SYNC_TOKEN` | Railway & Local Agent | Critical Secret | `34b7b5b5...d174` (64 hex chars) | **Active** |
| `CLOUD_GATEWAY_URL` | Local Windows Agent | Endpoint | `https://cloud-gateway-production-4017.up.railway.app` | **Active** |
| `CLOUD_WORKER_ID` | Local Windows Agent | Identifier | `win-niti-desk-01` | **Active** |
| `CLOUD_POLL_INTERVAL_SEC` | Local Windows Agent | Tuning | `5` | **Active** |

---

## 5. POST-DEPLOYMENT VERIFICATION EVIDENCE

A comprehensive test suite was executed against the live Railway deployment (`https://cloud-gateway-production-4017.up.railway.app`):

### 1. Railway Deployment Verification
- **Status:** Deployment `98c699df-7afe-4919-b719-69e42cf3f308` reached `SUCCESS`.
- **Builder:** `DOCKERFILE` with Alpine Node.js 22.14.0.

### 2. HTTPS Domain Resolution
- **Domain:** `https://cloud-gateway-production-4017.up.railway.app` resolves worldwide (A record: `153.52.255.37`).
- **TLS Certificate:** Automated Let's Encrypt SSL/TLS active via Railway edge proxy.

### 3. Health Endpoint (`GET /health`)
- **HTTP Status:** **200 OK**
- **Response Payload:**
  ```json
  {
    "status": "healthy",
    "service": "NITI ENTITY Cloud Gateway Relay",
    "version": "1.0.5",
    "storage": {
      "database_file": "gateway.db",
      "journal_mode": "wal",
      "storage_writable": true,
      "integrity": "ok"
    },
    "queue": {
      "pending_events": 0,
      "leased_events": 0,
      "dead_letter_events": 0,
      "acknowledged_events": 0,
      "total_events": 0
    }
  }
  ```

### 4. Readiness Endpoint (`GET /ready`)
- **HTTP Status:** **200 OK**
- **Response Payload:**
  ```json
  {
    "status": "ready",
    "ready": true,
    "service": "NITI ENTITY Cloud Gateway Relay",
    "version": "1.0.5",
    "storage": {
      "database_file": "gateway.db",
      "writable": true,
      "integrity": "ok"
    }
  }
  ```

### 5. Persistent Storage Mount & Writable Check
- `/data` verified writable.
- Write probes successfully committed and unlinked during boot.
- SQLite database initializes in `wal` journal mode.

### 6. Controlled Service Restart Resilience
- An in-place service restart was triggered via `railway restart --service cloud-gateway --yes`.
- Container gracefully shut down, checkpointed SQLite WAL (`PRAGMA wal_checkpoint(TRUNCATE)`), closed handles, and rebooted.
- Post-restart health probe verified:
  - Uptime reset cleanly (`uptime_seconds: 18`).
  - Database file `gateway.db` persisted across container recreation.
  - Storage integrity verified: `PRAGMA integrity_check = ok`.

### 7. Single-Instance Protection
- Verified single container replica (`iad: { numReplicas: 1 }`).
- Instance lock file `.gateway_instance.lock` created at `/data/.gateway_instance.lock`.

### 8. Cloud Gateway Authentication Guardrails
- **Unauthenticated Pull:** `GET /api/cloud-gateway/events` returned **HTTP 401 Unauthorized** (`{"error":"Unauthorized: Invalid cloud sync bearer token"}`).
- **Authorized Pull:** `GET /api/cloud-gateway/events` with valid `CLOUD_SYNC_TOKEN` returned **HTTP 200 OK** (`{"success":true,"count":0,"events":[]}`).
- **Unsigned Webhook:** `POST /api/whatsapp/webhook` without signature returned **HTTP 401 Unauthorized** (`{"error":"Invalid Meta signature: x-hub-signature-256 header missing"}`).

### 9. Local Agent End-to-End Synchronization
- Local Windows agent executed a live polling cycle against `https://cloud-gateway-production-4017.up.railway.app`.
- **Result:**
  ```json
  {
    "status": "SUCCESS",
    "pulledCount": 0,
    "processedCount": 0,
    "failedCount": 0,
    "lastPull": "2026-11-09T16:00:18.956Z"
  }
  ```
- Local database updated: `cloud_mode_enabled = 1`, `cloud_last_pull_timestamp` recorded.

### 10. Private Network & Financial Record Isolation
- **Port 3300 (Web App):** Confirmed bound exclusively to `127.0.0.1` (loopback).
- **Port 9000 (TallyPrime):** Confirmed bound exclusively to `127.0.0.1` (loopback).
- **Local Accounting Database:** Zero customer, sales, or financial records uploaded to Railway.
- **Statutory Invariants Verified:**
  - Sales: **6**
  - Customers: **19**
  - Services: **78**
  - Trial Balance Variance: **₹0.00**

---

## 6. PRODUCTION ACTIVATION STATUS & REMAINING STEPS

| Step | Component | Status | Next Action |
|:---:|---|:---:|---|
| 1 | Railway Account & Billing | **COMPLETED** | Verified Hobby tier with $5/mo usage credit. |
| 2 | Railway Project & Service | **COMPLETED** | Service deployed at `cloud-gateway-production-4017.up.railway.app`. |
| 3 | Persistent Volume | **COMPLETED** | Attached and mounted at `/data` (`Ready`). |
| 4 | Health & Readiness Probes | **COMPLETED** | Both returning HTTP 200 with database integrity `ok`. |
| 5 | Controlled Restart Test | **COMPLETED** | Verified persistence survives container recreation. |
| 6 | Local Windows Polling Agent | **COMPLETED** | Configured and successfully polling live gateway. |
| 7 | Meta Webhook Activation | **HOLD (Pending)** | Ready for activation in Meta Developer Portal when approved. |
| 8 | WhatsApp Messaging | **DISABLED** | Safe-mode active; zero live messages sent. |

---

### SIGN-OFF & CONCLUSION

The first Railway Cloud Gateway deployment for **NITI ENTITY Business Connect** is **100% operational, secure, and fully verified**. 

The cloud gateway is actively running and waiting for inbound webhooks, while the local Windows agent is connected and ready to sync.
