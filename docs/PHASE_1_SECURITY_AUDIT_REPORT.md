# PHASE 1 SECURITY AUDIT REPORT

**Project:** NITI ENTITY Business Connect  
**Scope:** Authentication, RBAC, Multi-Tenant Isolation, Webhook Security, Encryption & Secret Management  
**Live Endpoints Tested Against:** `http://127.0.0.1:3300` and isolated ephemeral test instances (`3393`–`3397`)  

---

## 1. Security Audit Summary Matrix

| Control Area | Status | Evidence / Notes |
|---|---|---|
| **Session Auth & Fail-Closed Guard** | **Verified Pass** | Unauthenticated requests to `/api/*` return `401`. No localhost auto-admin kiosk fallback. |
| **Default Hardcoded Passwords** | **Verified Clean in Code / Pending DB Rotation on Legacy Tenant 2** | Fresh workspaces reject `admin/admin123` (`401`). Migrated `tenant_id=2` users (`id=1 admin`, `id=2 staff`) remain blocked by `must_change_password=1` (`403 PASSWORD_CHANGE_REQUIRED`) pending owner-approved rotation. |
| **Password Hashing & Reset Flow** | **Verified Pass** | Password reset tokens are not leaked in HTTP responses (`hasLeak=false`), invalidate old sessions on reset (`401`), block token replay (`400`), and allow new login (`200`). |
| **Role-Based Access Control (RBAC)** | **Verified Pass** | Business Admins blocked from `/api/platform/*` (`403`); Staff blocked from connector config, sync outbox, and `/api/facebook/test-lead` (`403`). |
| **Multi-Tenant Data & Storage Isolation** | **Verified Pass** | Cross-tenant sync retries, conflicts, exports, and workspace access return `404`/`403` cleanly across tenants A & B (`verify_phase4`, `verify_phase5`). |
| **Shared Multi-Tenant Backup Access (`P0-1`)** | **FIXED & VERIFIED** | `/api/backup/*` now enforces `isFullBackupAuthorized` — Business Admins return `403` when `>1` tenant exists; only `platform_admin` is permitted (`200`). |
| **Meta Webhook HMAC Validation (`P0-2`)** | **FIXED & VERIFIED** | `facebookService.verifyWebhookSignature` and `/api/whatsapp/webhook` POST fail closed (`401`) when `app_secret` or `x-hub-signature-256` header is missing/invalid. |
| **Hardcoded Verify Token Fallbacks (`P1-1`)** | **FIXED & VERIFIED** | Removed hardcoded `'niti_entity_verify_token_2026'` and `'niti_fb_lead_verify_2026'` fallbacks in `whatsappCloud.js`, `facebookService.js`, and `server.js`; empty verify tokens reject (`403`). |
| **Credential Encryption at Rest** | **Verified Pass** | Sensitive connector secrets stored with AES-256-GCM (`enc::` envelope prefix) and masked in API responses (`Supe••••••••••••_123`). |
| **Payment Billing Webhook Security** | **Verified Pass** | Unconfigured live webhook fails closed (`401`); tampered signatures fail (`401 INVALID_SIGNATURE`); `LIVE_PAYMENTS_ENABLED=false` safely locks sandbox mode. |
| **Transport & Browser Headers** | **Verified Pass** | CSP, path-traversal neutralization (`.` / `.env` / `.master_key` never leaked), and `HttpOnly; SameSite=Lax; Secure` cookie on HTTPS proxy confirmed. |

---

## 2. Confirmed Vulnerabilities Remediated in Phase 1

### P0-1: Multi-Tenant Database Exfiltration via Shared Backup Endpoints
- **Defect:** Any Business Admin could previously invoke `/api/backup/run`, `/api/backup/create`, `/api/backup/verify-restore`, `/api/backup/list`, or `/api/backup/download/*`, gaining access to the entire shared SQLite database containing all tenants' financial and customer data.
- **Files Modified:** `server.js`
- **Correction:** Added `isFullBackupAuthorized(rawDb, currentUser)` restricting full-database backup/restore/download operations to `platform_admin` whenever more than 1 non-template tenant exists, plus dedicated Tier-1 routes (`/api/platform/backups`, `/api/platform/backups/verify-restore`, `/api/platform/backups/download/`).
- **Regression Evidence:** `verify_phase1_stabilization.js` confirmed Business Admin gets `403` on `/api/backup/list` and `/api/backup/download/*` while Platform Admin receives `200`; `verify_phase6_commercial.js` confirmed `403` on Business Admin DR probe.

### P0-2: Fail-Open Meta / WhatsApp Webhook HMAC Bypass
- **Defect:** `facebookService.verifyWebhookSignature` returned `true` when `!appSecret || !signatureHeader`, and `server.js` `POST /api/whatsapp/webhook` skipped HMAC signature validation when `appSecret` was blank — allowing spoofed inbound WhatsApp or Facebook Lead Ads payloads if a tenant left App Secret empty.
- **Files Modified:** `facebookService.js`, `server.js`
- **Correction:** Enforced strict fail-closed HMAC-SHA256 verification via `verifyMetaSignature` whenever secret or signature is missing/malformed. Elevated `POST /api/facebook/test-lead` from any authenticated user to `manager`+ role.
- **Regression Evidence:** `verify_phase1_stabilization.js` verified `401` on unsigned FB and WA POST webhooks and `200` with valid SHA-256 `x-hub-signature-256`, plus `403` for `staff` on `/api/facebook/test-lead`.

### P1-1: Hardcoded Meta Verify Token Fallbacks
- **Defect:** `whatsappCloud.js`, `facebookService.js`, and `server.js` contained hardcoded fallback strings (`'niti_entity_verify_token_2026'`, `'niti_fb_lead_verify_2026'`).
- **Files Modified:** `whatsappCloud.js`, `facebookService.js`, `server.js`
- **Correction:** Removed all hardcoded token fallbacks; webhook GET verification now strictly rejects (`403`) unless the tenant has an explicit configured token matching `hub.verify_token`.

---

## 3. Items Stopped Pending Explicit Owner Approval (Section 13 Governance)

No live credential rotation or database data update was performed without authorization:

1. **Legacy `niti-entity` (`tenant_id=2`) User Credentials:**
   - User `id=1` (`admin`) and `id=2` (`staff`) still retain migrated pre-Phase-1 password hashes protected by `must_change_password=1`. Live server verification confirmed `403 PASSWORD_CHANGE_REQUIRED` blocks their API access until rotated.
   - **Required Action (Approved by Owner):** Log in and complete the forced password rotation flow for `tenant_id=2` (`admin` and `staff`), or explicitly authorize a controlled CLI/API rotation.
2. **Legacy `niti-entity` (`tenant_id=2`) Webhook Tokens & Empty `fb_app_secret` Across Tenants 1–4:**
   - All 4 `tenant_settings` rows currently have `fb_app_secret = NULL` (which now safely fails closed on inbound webhooks under P0-2 until a Meta App Secret is configured) and `tenant_id=2` retains legacy verify tokens in the database.
   - **Required Action (Approved by Owner):** Rotate `wa_webhook_verify_token` / `fb_verify_token` in NITI ENTITY's tenant settings and enter valid `fb_app_secret` / `whatsapp_app_secret` values before re-enabling live Meta webhooks.

---

## 4. P2/P3 Security Observations (No Code Rewrite in Phase 1)

- **CDN Frontend Dependencies (`public/index.html`):** `https://cdn.tailwindcss.com` and `https://unpkg.com/@phosphor-icons/web` load without Subresource Integrity (SRI) hashes and require internet connectivity. Recommend bundling local CSS/icons prior to public commercial launch or offline deployment.
- **CSP Inline Scripts:** CSP is active on `/`, while legacy single-file inline script patterns in `public/index.html` remain preserved for compatibility; tighten CSP when refactoring frontend into bundled assets.
