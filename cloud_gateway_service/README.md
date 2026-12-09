# NITI ENTITY — Secure Meta Webhook Cloud Gateway Relay (Hardened)

Ultra-lightweight, zero-external-dependency Node.js microservice designed to act as a public HTTPS buffer for Meta WhatsApp Cloud API and Facebook Lead Ads webhooks.

## Architecture: Mode B Outbound Pull
- **Public Ingress:** Meta servers deliver webhooks to this cloud service over HTTPS.
- **Fail-Closed HMAC Verification:** Validates `X-Hub-Signature-256` using your Meta App Secret. Incomplete, malformed, or missing secrets reject requests with HTTP 401.
- **Strict Production Validation:** Boot-time validation rejects placeholder/default tokens in production mode.
- **Dead-Letter Queue (DLQ):** Events exceeding 5 failed processing attempts are automatically quarantined to prevent queue stalling.
- **Zero Inbound Ports on Windows:** Your local shop PC with TallyPrime (port 9000) makes **authenticated outbound HTTPS GET calls** to pull events. Neither port 3300 nor port 9000 is ever reachable from the public internet.

---

## Runtime Requirements
- **Node.js Engine:** `>= 22.5.0` (Required for native `node:sqlite` `DatabaseSync` support).
- **Docker Base:** `node:22.14.0-alpine` (Fully tested and verified).

---

## Endpoints

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | None | Service health, uptime, and queue counts. |
| `GET` | `/ready` | None | Readiness probe: verifies SQLite database integrity & writable persistent storage. |
| `GET` | `/api/whatsapp/webhook` | Meta Challenge | Meta WhatsApp webhook verification handshake. |
| `POST` | `/api/whatsapp/webhook` | `X-Hub-Signature-256` | Ingestion of incoming WhatsApp messages & status updates. |
| `GET` | `/api/facebook/webhook` | Meta Challenge | Meta Facebook webhook verification handshake. |
| `POST` | `/api/facebook/webhook` | `X-Hub-Signature-256` | Ingestion of incoming Facebook Lead Ad submissions. |
| `GET` | `/api/cloud-gateway/events` | Bearer Token | Authenticated outbound pull for local agent. Quarantines dead letters after 5 attempts. |
| `POST` | `/api/cloud-gateway/ack` | Bearer Token | Acknowledges successfully processed event IDs. |
| `GET` | `/api/cloud-gateway/dead-letter` | Bearer Token | Inspects quarantined dead-letter events. |
| `POST` | `/api/cloud-gateway/dead-letter/replay` | Bearer Token | Safely resets a quarantined event back to `PENDING` for re-delivery. |
| `GET` | `/api/cloud-gateway/stats` | Bearer Token | Comprehensive queue metrics and last event timestamps. |

---

## 5-Minute Deployment Guide

### Deploy on Railway (Single-Instance Mode)
1. Log in to [railway.app](https://railway.app).
2. Click **New Project** -> **Deploy from GitHub repo** (or use Railway CLI: `railway up`).
3. **Mandatory Dashboard Settings (Must be set in Railway UI):**
   - **Attach Persistent Volume:** Add a **Volume** with Mount Path `/data` (Disk size 1 GB).
     *Notice: Docker containers have ephemeral filesystems. Without this attached volume, all webhooks will be erased upon restart!*
   - **Replica Count:** Ensure replicas is set to `1` (single instance). SQLite cannot be shared across multiple simultaneous container instances.
   - **Deployment Overlap:** Set deploy policy to `overlapSeconds: 0` (or `RECREATE`) so Railway releases the volume before starting the new container.
   - **Public Domain:** Click **Generate Domain** (e.g. `https://<service-name>.up.railway.app`).
4. **Environment Variables (Railway Dashboard):**
   - `NODE_ENV`: `production`
   - `GATEWAY_DATA_DIR`: `/data`
   - `DATA_DIR`: `/data` (backward compatibility alias)
   - `WA_VERIFY_TOKEN`: A secure, random 24+ character string.
   - `FB_VERIFY_TOKEN`: Same as `WA_VERIFY_TOKEN` (or dedicated token).
   - `FB_APP_SECRET`: Your Meta App Secret from Meta App Dashboard.
   - `CLOUD_SYNC_TOKEN`: A secure, random 32+ character hex string (stored in local database).
5. **Horizontal Scaling Architectural Note:**
   - Single-instance SQLite with a persistent volume easily handles thousands of webhooks per minute.
   - If multi-instance horizontal scaling (multiple cloud gateway replicas) is ever required in the future, the queue table must be migrated to a managed PostgreSQL cluster using `FOR UPDATE SKIP LOCKED`. SQLite WAL mode relies on POSIX shared memory primitives (`.shm`) that cannot cross container network boundaries.
6. **Copy your public domain into Meta App Dashboard:**
   - Webhook URL: `https://<service-name>.up.railway.app/api/whatsapp/webhook`
   - Verify Token: Your `WA_VERIFY_TOKEN`.
   - Subscribed fields: `messages`.

### Testing Locally
```bash
node server.js
# In another terminal:
node test_gateway.js
```
