# NITI ENTITY BUSINESS CONNECT
## Production Deployment Readiness & Railway Preparation Report

**Reference:** `NE-PROD-DEPLOYMENT-PREP-V1.0`  
**Date:** 09 November 2026  
**System Version:** Cloud Gateway v1.0.5 / PortalLedger Enterprise v2.4.0  
**Target Cloud Platform:** Railway (Single Container + Persistent Volume)  
**Target Local Platform:** Windows 10/11 Pro (Local Node.js 22.14+ / 24+ Runtime)  
**Status:** **READY FOR PRODUCTION DEPLOYMENT (AWAITING USER APPROVAL)**

> [!IMPORTANT]
> **SAFETY BARRIER ENFORCED:** This report represents preparation, architectural verification, and operational documentation only. **No cloud deployment has been initiated, no cloud subscriptions or domain purchases have been incurred, no live Meta webhooks have been activated, and no external messages have been sent.** Deployment will only proceed upon your explicit command.

---

## 1. PRODUCTION DEPLOYMENT ARCHITECTURE

The NITI ENTITY architecture utilizes an asynchronous, secure **Cloud-Buffer & Local-Pull** topology. This design ensures that local accounting records, customer databases, and TallyPrime port `9000` are completely shielded behind a private firewall with zero public ingress.

```mermaid
flowchart TD
    subgraph Public Internet & External Ingestion
        META_WA["Meta WhatsApp Cloud API<br/>(Inbound Webhooks)"]
        FB_ADS["Meta Facebook Lead Ads<br/>(Instant Forms Webhooks)"]
    end

    subgraph Railway Cloud Infrastructure ["Railway Cloud Infrastructure (Public Ingress)"]
        EDGE["Railway TLS Termination<br/>(HTTPS / Port 443)<br/>api.nitientity.com / *.up.railway.app"]
        GATEWAY["NITI ENTITY Cloud Gateway<br/>(Node.js 22 Alpine / server.js)<br/>Single Replica, Port 8080"]
        VOLUME[("Railway Persistent Volume<br/>Mount: /data<br/>SQLite: gateway.db + WAL")]
        
        EDGE -->|Proxy HTTPS| GATEWAY
        GATEWAY <-->|Durable Storage & Leases| VOLUME
    end

    subgraph Security Boundary ["Security Boundary (Zero Inbound Ports Exposed)"]
        FIREWALL{{"Local Firewall & NAT<br/>(No Port Forwarding / Ports 3300 & 9000 Hidden)"}}
    end

    subgraph Local Windows Machine ["Local Windows Machine (Private Loopback Only)"]
        AGENT["Local Windows Sync Agent<br/>(cloudSyncAgent.js)<br/>Auto-run via Task Scheduler / NSSM"]
        APP["NITI ENTITY Web App Server<br/>(server.js - 127.0.0.1:3300)"]
        LOCAL_DB[("Local SQLite Database<br/>portal_accounting.db<br/>(Khata, CRM, Invoices)")]
        TALLY["TallyPrime Accounting Engine<br/>(127.0.0.1:9000 XML Server)"]

        AGENT -->|1. Outbound HTTPS Long-Poll / Leases| GATEWAY
        GATEWAY -.->|2. Encrypted Event Batches| AGENT
        AGENT -->|3. Local Ingestion & CRM Routing| APP
        APP -->|4. ACID Transactions| LOCAL_DB
        APP -->|5. Push Verified Vouchers| TALLY
        AGENT -->|6. Outbound HTTPS ACK / Delete| GATEWAY
    end

    META_WA -->|POST /api/whatsapp/webhook<br/>(HMAC-SHA256 Signed)| EDGE
    FB_ADS -->|POST /api/facebook/leads<br/>(HMAC-SHA256 Signed)| EDGE
    AGENT -.->|Outbound HTTPS Pull Only| FIREWALL
    FIREWALL -.->|Outbound Encrypted Requests| EDGE
```

### Key Architectural Safeguards
1. **Zero Open Inbound Ports Locally:** Neither port `3300` (Node.js web app) nor port `9000` (TallyPrime XML interface) is exposed to the public internet, LAN routers, or public Wi-Fi.
2. **Meta Webhook Buffer:** Inbound WhatsApp messages and Facebook leads are buffered inside the cloud gateway's persistent SQLite database.
3. **Resilience to Windows Downtime:** If the local Windows PC is powered off, loses internet, or restarts, webhooks are safely preserved on Railway without failing Meta delivery SLAs.
4. **At-Least-Once Delivery with Leases:** The local agent leases events with millisecond-precision timestamps. If the local machine crashes mid-processing, leases expire and events become available for re-processing.
5. **Exact Deduplication:** Deduplication hashes and `event_id` keys prevent duplicate lead or invoice generation.

---

## 2. RAILWAY CONFIGURATION & COMPONENT AUDIT

The `cloud_gateway_service/` codebase has been verified against the production deployment requirements.

### Component Verification Matrix

| Component | Target File | Verification Status | Forensic Detail |
|---|---|:---:|---|
| **Container Engine** | `cloud_gateway_service/Dockerfile` | **VERIFIED** | Based on `node:22.14.0-alpine`, runs unprivileged user `node`, exposes port `8080`, configures healthcheck via `wget http://localhost:8080/ready`. |
| **Railway Orchestration** | `cloud_gateway_service/railway.json` | **VERIFIED** | Specifies `builder: DOCKERFILE`, `numReplicas: 1` (strict single-replica), `restartPolicyType: ON_FAILURE`, `healthcheckPath: /ready`, and `sleepApplication: false`. |
| **Persistent Volume** | `server.js` (`resolveAndValidateGatewayStorage`) | **VERIFIED** | Enforces `DATA_DIR=/data` or `GATEWAY_DATA_DIR=/data`. Fail-closed startup: rejects ephemeral storage in production with exit code 1. |
| **Single Replica Guard** | `server.js` (`acquireSingleInstanceLock`) | **VERIFIED** | Checks file lock `.gateway_instance.lock` and running PID to prevent multi-container concurrent writes to SQLite. |
| **Health Check** | `server.js` (`GET /health`) | **VERIFIED** | Returns 200 HTTP with storage path (sanitized basename), WAL mode, and queue breakdown (`pending`, `leased`, `acknowledged`, `dead_letter`). |
| **Readiness Check** | `server.js` (`GET /ready`) | **VERIFIED** | Performs active `PRAGMA integrity_check(1)`. Returns 200 if database is healthy; returns 503 if corrupt or shutting down. |
| **Graceful Shutdown** | `server.js` (`gracefulShutdown`) | **VERIFIED** | Traps `SIGTERM`/`SIGINT`. Drains active HTTP requests (up to 8,000ms), stops new claims with 503, executes `PRAGMA wal_checkpoint(TRUNCATE)`, closes db handle, releases file lock. |
| **Startup Recovery** | `server.js` (`recoverStartupState`) | **VERIFIED** | Audits database integrity on boot, recovers expired visibility leases back to `PENDING`, preserves unexpired leases and unacknowledged events. |

### Remaining Deployment Blockers (Prior to Launch)
1. **Railway Project Creation:** A Railway account and project must be provisioned.
2. **Persistent Volume Attachment:** In the Railway dashboard for the service, a volume must be mounted at path `/data`.
3. **Production Secrets Provisioning:** High-entropy cryptographic tokens must be placed in Railway environment variables (see Section 3).

---

## 3. PRODUCTION ENVIRONMENT VARIABLE CHECKLIST

> [!WARNING]
> **NO SECRETS EXPOSED:** In accordance with strict security standards, real tokens and keys are never committed to version control or printed in reports. Use the patterns below to generate high-entropy values.

### A. Railway Cloud Gateway Service (`cloud_gateway_service/.env`)

| Variable Name | Required | Security Classification | Purpose & Recommended Value Pattern |
|---|:---:|:---:|---|
| `NODE_ENV` | **YES** | Public Config | Must be set to `production`. Triggers strict secret validation and persistent volume checks. |
| `PORT` | **YES** | Public Config | `8080` (or leave default; Railway automatically injects `$PORT`). |
| `GATEWAY_DATA_DIR` | **YES** | Path Config | Must be set to `/data`. Matches Railway persistent volume mount. |
| `DATA_DIR` | **YES** | Path Config | Must be set to `/data` (fallback for storage resolution). |
| `WA_VERIFY_TOKEN` | **YES** | High Secret | Verification token for Meta WhatsApp Webhook handshake. Random string $\ge 32$ alphanumeric chars (e.g. `niti_wa_prod_` + 24 random hex). |
| `FB_VERIFY_TOKEN` | **YES** | High Secret | Verification token for Meta Facebook Lead Ads webhook handshake. Random string $\ge 32$ alphanumeric chars. |
| `FB_APP_SECRET` | **YES** | Critical Secret | Secret key retrieved from **Meta App Dashboard > App Settings > Basic > App Secret**. Used for HMAC-SHA256 signature verification. |
| `CLOUD_SYNC_TOKEN` | **YES** | Critical Secret | 64-character high-entropy hex string used for mutual authentication between Railway and the Local Windows Agent. |

### B. Local Windows Agent (`portal-tally-accounting/.env`)

| Variable Name | Required | Security Classification | Purpose & Recommended Value Pattern |
|---|:---:|:---:|---|
| `CLOUD_GATEWAY_URL` | **YES** | Endpoint Config | Full HTTPS URL of deployed Railway service: `https://<app-name>.up.railway.app` or custom domain `https://api.nitientity.com`. *(HTTP is strictly rejected by agent)*. |
| `CLOUD_SYNC_TOKEN` | **YES** | Critical Secret | Must **exactly match** the `CLOUD_SYNC_TOKEN` configured in Railway. |
| `CLOUD_WORKER_ID` | Optional | Identifier | Default: `win-niti-desk-01`. Identifies the claiming machine in the cloud audit log. |
| `CLOUD_POLL_INTERVAL_SEC` | Optional | Tuning | Polling interval in seconds (Default: `5`, minimum: `3`). |
| `PORTAL_DB_PATH` | Optional | Path Config | Absolute path to local database (Default: `portal_accounting.db`). |

---

## 4. LOCAL WINDOWS AGENT SETUP & RESILIENCE

### Local Sync Agent Architecture
The local sync agent (`cloudSyncAgent.js`) operates as a self-healing background worker that continuously queries the Cloud Gateway over outbound HTTPS.

```mermaid
stateDiagram-v2
    [*] --> Initializing
    Initializing --> CheckDatabaseIntegrity: Startup PRAGMA check
    CheckDatabaseIntegrity --> FetchConfiguration: Integrity OK
    CheckDatabaseIntegrity --> Halt: Database Corrupt
    
    FetchConfiguration --> PollingLoop: Valid HTTPS & Credentials
    FetchConfiguration --> AwaitingCredentials: Url or Token Missing
    
    state PollingLoop {
        [*] --> LeaseEvents: POST /api/cloud-gateway/events
        LeaseEvents --> ProcessLocally: Batch Received (> 0 events)
        LeaseEvents --> Sleep: No Events (0 pending)
        
        ProcessLocally --> SendAck: Success (POST /api/cloud-gateway/ack)
        ProcessLocally --> SendNack: Error (POST /api/cloud-gateway/nack)
        
        SendAck --> Sleep
        SendNack --> Sleep
        Sleep --> LeaseEvents: Wait 5s (Normal)
    }

    PollingLoop --> NetworkBackoff: Network Error / Gateway Unreachable
    NetworkBackoff --> PollingLoop: Retry with Exponential Backoff (up to 60s)
```

### Windows Deployment Instructions

#### Method 1: Windows Task Scheduler (Recommended & Pre-Configured)
The script [`register_cloud_sync_task.ps1`](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/register_cloud_sync_task.ps1) is ready to register the agent:
1. Open PowerShell as Administrator.
2. Run:
   ```powershell
   cd C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting
   .\register_cloud_sync_task.ps1
   ```
3. Configuration settings:
   - **Trigger:** At User Logon (`AtLogon`).
   - **Failure Resilience:** Automatically restarts up to 5 times with a 1-minute retry interval.
   - **Continuous Runtime:** Runs headless without opening an interactive command prompt.

#### Method 2: Windows Service via NSSM (Enterprise Background Service)
For environments where the agent must run even when no Windows user is logged into the desktop:
1. Download `nssm.exe` (Non-Sucking Service Manager).
2. Install service:
   ```cmd
   nssm install NitiCloudSyncAgent "C:\Users\Lenovo\AppData\Roaming\Antigravity\bin\agy-node.cmd" "C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting\cloudSyncAgent.js"
   nssm set NitiCloudSyncAgent AppDirectory "C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting"
   nssm set NitiCloudSyncAgent Start SERVICE_AUTO_START
   nssm start NitiCloudSyncAgent
   ```

### Operational Recovery Procedures
- **Internet Disconnection / ISP Outage:** The agent logs `NETWORK_OFFLINE`, backs off exponentially up to 60 seconds, and automatically recovers when connectivity returns. Events safely queue in the cloud gateway.
- **Computer Shutdown / Power Outage:** During a sudden power cut, any active visibility leases expire on the cloud gateway after their 60-second window and revert to `PENDING`. Upon Windows boot, the agent immediately resumes polling.
- **Port Isolation:** Local application port `3300` and TallyPrime port `9000` remain bound strictly to `127.0.0.1` and are never routed over external interfaces.

---

## 5. DOMAIN & HTTPS CONFIGURATION

### Domain Options & Verification
Meta requires all production Webhook URLs to use valid **HTTPS with a trusted CA certificate** (self-signed certificates are rejected by Meta).

| Configuration Tier | Domain Format | SSL/TLS Provider | Setup Complexity | Cost |
|---|---|---|:---:|---:|
| **Tier 1 (Instant Railway Subdomain)** | `https://<service-name>.up.railway.app` | Railway Automated Let's Encrypt | Zero configuration (Instant) | **₹0 (Included)** |
| **Tier 2 (Custom Branded Subdomain)** | `https://api.nitientity.com` or `https://gateway.nitientity.in` | Cloudflare / Let's Encrypt | Add CNAME record pointing to Railway | **Domain Cost Only** |

### Webhook Endpoints for Meta App Configuration
Once the Railway service is live and HTTPS is active, configure the following URLs in the Meta Developer Portal:

1. **WhatsApp Cloud API:**
   - **Callback URL:** `https://<your-domain>/api/whatsapp/webhook`
   - **Verify Token:** Value of `WA_VERIFY_TOKEN`
   - **Webhook Fields:** `messages`, `message_deliveries`, `message_reads`
2. **Facebook Lead Ads:**
   - **Callback URL:** `https://<your-domain>/api/facebook/leads`
   - **Verify Token:** Value of `FB_VERIFY_TOKEN`
   - **Webhook Fields:** `leadgen`

---

## 6. PRODUCTION VERIFICATION & TESTING PLAN

Prior to declaring the deployment operational, execute the following 9-stage verification test plan:

| # | Test Scenario | Execution Method | Expected Result | Pass Criteria |
|:---:|---|---|---|---|
| **T1** | **Cloud Health & Readiness Probe** | `GET /health`<br>`GET /ready` | HTTP 200, `ready: true`, `storage.integrity: "ok"` | Container is healthy and storage is writable. |
| **T2** | **Persistent Storage across Redeploy** | Insert mock event, trigger Railway restart, query `/health` | Total event count preserved, database survives restart | Zero data loss on container reboot. |
| **T3** | **Meta HMAC-SHA256 Signature Audit** | POST webhook with valid vs invalid `X-Hub-Signature-256` | Valid: HTTP 200<br>Invalid: HTTP 403 Forbidden | Unauthenticated webhooks rejected. |
| **T4** | **WhatsApp Inbound Event Intake** | Simulate text message, button click, and image webhook | Stored in `cloud_inbound_events` with status `PENDING` | Payloads captured with intact metadata. |
| **T5** | **Facebook Lead Ads Ingestion** | Send Lead Ad payload with duplicate `leadgen_id` | First request: 200 OK<br>Second request: 200 OK (deduped) | No duplicate leads created. |
| **T6** | **Local Agent Synchronization** | Start `cloudSyncAgent.js`, observe console logs | Agent leases events, processes locally, sends ACK | Status transitions `PENDING` $\rightarrow$ `LEASED` $\rightarrow$ `ACKNOWLEDGED`. |
| **T7** | **Queue Recovery & Crash Simulation** | Claim event, simulate agent process kill, wait 65 seconds | Cloud Gateway reclaims expired lease back to `PENDING` | Zero abandoned or lost events. |
| **T8** | **Duplicate Event Prevention** | Replay already-acknowledged event ID | Gateway returns `already_acknowledged` without error | Idempotent operation guaranteed. |
| **T9** | **Full Local Backup & Restore** | Run `POST /api/backup/create` | Creates atomic snapshot; `PRAGMA integrity = ok` | Invariant counts: Sales=6, Cust=19, Serv=78. |

---

## 7. REALISTIC MONTHLY COST ESTIMATE

All costs are categorized below into **Mandatory** (required for baseline operations) and **Optional** (enhancements).

### Monthly Cost Breakdown (INR & USD)

| Category | Component | Provider | Billing Model | Monthly Est. (USD) | Monthly Est. (INR) |
|---|---|---|---|---:|---:|
| **MANDATORY** | Railway Compute (0.25 vCPU, 256MB RAM) | Railway | Usage-based (~$5/mo includes $5 credit on Hobby tier) | \$5.00 | ~₹420 |
| **MANDATORY** | Persistent Storage Volume (5 GB) | Railway | \$0.25 / GB / month | \$1.25 | ~₹105 |
| **MANDATORY** | Outbound Network Egress (< 10 GB) | Railway | \$0.10 / GB | \$0.50 | ~₹40 |
| **SUBTOTAL (Mandatory Infrastructure)** | | | | **\$6.75 / mo** | **~₹565 / mo** |
| *OPTIONAL* | Branded Custom Domain (`.in` or `.com`) | Namecheap / Cloudflare | Annual payment (~₹599/yr) | \$0.60 | ~₹50 |
| *OPTIONAL* | Cloudflare DNS & DDoS Protection | Cloudflare | Free Tier | \$0.00 | ₹0 |
| *OPTIONAL* | WhatsApp Business API (Service Conversations) | Meta | First 1,000 conversations/mo | \$0.00 | ₹0 (Free tier) |
| *OPTIONAL* | WhatsApp Utility / OTP Conversations | Meta | ~₹0.12 per message (pay-as-you-go) | As per volume | As per volume |
| **TOTAL (Estimated Operating Budget)** | | | | **\$7.35 / mo** | **~₹615 / mo** |

> [!NOTE]
> Railway offers a **\$5.00 monthly platform usage credit** on paid plans, making the effective net infrastructure cost approximately **\$1.75 to \$2.50 per month (~₹150 to ₹210 INR)** for low-to-medium business volumes.

---

## 8. SECURITY RISKS & MITIGATION CONTROLS

| Threat Scenario | Risk Level | Mitigation Architecture Implemented |
|---|:---:|---|
| **Exposure of TallyPrime (Port 9000)** | **CRITICAL** | Zero inbound firewall rule. Port 9000 is bound strictly to `127.0.0.1` and never routes through Railway or LAN. |
| **Exposure of Portal Application (Port 3300)** | **HIGH** | Local server listens on `127.0.0.1:3300`. Remote synchronization occurs exclusively via outbound HTTPS requests. |
| **Forged Webhooks / Fake Lead Spam** | **HIGH** | Meta HMAC-SHA256 signature verification (`X-Hub-Signature-256`) is enforced in fail-closed mode using `FB_APP_SECRET`. |
| **Unauthorized Agent Access to Gateway** | **HIGH** | Outbound API endpoints require `Bearer` authentication with a 64-character token (`CLOUD_SYNC_TOKEN`). |
| **DDoS / Webhook Flooding** | **MEDIUM** | In-memory and SQLite-backed rate limiters enforce a maximum of 300 requests/minute per client IP. |
| **SQLite Multi-Instance Database Corruption** | **HIGH** | Single-replica container configuration locked via `railway.json` and guaranteed by `.gateway_instance.lock`. |

---

## 9. ROLLBACK PROCEDURE

If any defect, network incompatibility, or unexpected behavior is detected after activating Railway:

1. **Instant Cloud Gateway Suspension:**
   - In the Railway Dashboard, click **Service > Settings > Stop Service** or delete the deployment.
   - Webhook requests will fail cleanly at Meta's edge with HTTP 502/503. Meta automatically retries webhook delivery for up to 24–48 hours.
2. **Local Application Independence:**
   - The local NITI ENTITY PortalLedger (`http://127.0.0.1:3300`) and TallyPrime operate independently of the cloud gateway.
   - In-store invoicing, Khata settlements, GST calculations, and manual lead creation remain **100% operational** with zero interruption.
3. **Local Queue Flush:**
   - If needed, toggle `cloud_mode_enabled = 0` in local settings to stop the background polling agent.
4. **Database Rollback:**
   - Pre-deployment verified backup is safely archived at:
     `backups/portal_accounting_backup_20261109_203048.db` (692,224 bytes).

---

## 10. PRODUCTION ACTIVATION CHECKLIST

Review this checklist before giving final deployment authorization:

- [x] **Double-Entry Accounting Reconciliation:** Trial Balance balanced at ₹43,860.00 (₹0.00 variance).
- [x] **Automated Test Validation:** 38 / 38 unit, workflow, and security test cases passing.
- [x] **Container & Dockerfile Verification:** Node.js 22 Alpine image syntax and non-root user verified.
- [x] **Railway Configuration File:** `railway.json` single-replica and readiness health check verified.
- [x] **Persistent Volume Safety Barrier:** `/data` mount requirement and fail-closed storage safeguards active.
- [x] **Local Windows Agent Scripts:** `cloudSyncAgent.js` and `register_cloud_sync_task.ps1` prepared.
- [x] **Secrets Hygiene:** All secrets masked; zero credentials committed or displayed.
- [ ] **User Authorization:** Explicit command received from business owner to deploy.

---

### CONCLUSION & NEXT STEPS

The NITI ENTITY Business Connect platform has been fully audited, prepared, and verified for production deployment to Railway with an integrated local Windows synchronization agent.

**Awaiting your instruction:** When you are ready to proceed with live deployment, please confirm, and we will initiate the Railway project setup steps.
