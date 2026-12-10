# PHASE 1 CRITICAL FIXES REPORT

**Branch:** `stabilization/phase1-forensic-audit`  
**Constraint Adherence:** Minimal, non-destructive fixes only; zero DB migrations, zero credential rotations, and zero business-record modifications performed.  

---

## 1. Implemented & Verified P0 / P1 Fixes

### P0-1: Restrict Shared-DB Backup, Restore & Download Endpoints (`server.js`)
- **Severity:** **P0 — Critical Cross-Tenant Data Exfiltration Risk**
- **Defect:** Multi-tenant Business Admins (`role === 'admin'`) could call `/api/backup/run`, `/api/backup/create`, `/api/backup/verify-restore`, `/api/backup/list`, and `/api/backup/download/*`, exposing the shared SQLite file containing all other tenants' ledgers, invoices, and customer records.
- **Affected Files:** `server.js` (also updated test assertion in scratch `verify_phase6_commercial.js` line 254 to assert `403` for tenant Business Admin).
- **Correction:**
  - Added `isFullBackupAuthorized(rawDb, currentUser)` denying non-`platform_admin` users when `>1` non-template tenant exists.
  - Extracted shared helpers `listLocalBackupArchives()` and `streamLocalBackupArchive()`.
  - Added dedicated Tier-1 endpoints `/api/platform/backups`, `/api/platform/backups/verify-restore`, and `/api/platform/backups/download/`.
- **Verification:** Passed in `verify_phase1_stabilization.js` (`tenantList=403`, `tenantDl=403`, `platList=200`) and `verify_phase6_commercial.js` (`tenantBlocked=403`, Platform/DR verify `OK`).

### P0-2: Fail-Closed Meta / WhatsApp Webhook HMAC & Elevated Test-Lead RBAC (`facebookService.js`, `server.js`)
- **Severity:** **P0 — Unauthenticated Webhook Forgery Bypass**
- **Defect:** `verifyWebhookSignature()` previously returned `true` when `!appSecret || !signatureHeader`, and `POST /api/whatsapp/webhook` skipped HMAC checks when `appSecret` was blank. Additionally `POST /api/facebook/test-lead` only checked basic auth rather than `manager`+.
- **Affected Files:** `facebookService.js`, `server.js`.
- **Correction:**
  - Enforced strict fail-closed HMAC-SHA256 validation (`401`) whenever `appSecret` or `x-hub-signature-256` header is missing/invalid.
  - Raised `POST /api/facebook/test-lead` role requirement to `manager`+.
- **Verification:** Passed in `verify_phase1_stabilization.js` (`fbNoHdr=401`, `waNoHdr=401`, `waSigned=200`, `staffTestLead=403`).

### P1-1: Remove Hardcoded Meta Webhook Verify Token Fallbacks (`whatsappCloud.js`, `facebookService.js`, `server.js`)
- **Severity:** **P1 — Hardcoded Default Secret Exposure**
- **Defect:** Code paths fell back to hardcoded strings `'niti_entity_verify_token_2026'` and `'niti_fb_lead_verify_2026'` when tenant settings did not define verify tokens.
- **Affected Files:** `whatsappCloud.js`, `facebookService.js`, `server.js`.
- **Correction:** Removed all hardcoded verify token fallbacks; webhook GET handshakes reject (`403`) unless the tenant has an explicit matching configured token.
- **Verification:** Passed in `verify_phase1_stabilization.js` (`emptyReject=403/403`, `valid=CHAL99/CHAL88`).

### P1-2: Reconstruct Missing Root `package.json` & Sanitize `README.md` (`package.json`, `README.md`)
- **Severity:** **P1 — Missing Package Manifest & Stale Default Password Documentation**
- **Defect:** Root `package.json` was missing while `README.md` referenced obsolete `admin/admin123` login info and old hardcoded tokens.
- **Affected Files:** `package.json` (created), `README.md` (updated).
- **Correction:** Added `package.json` (`portalledger-business-connect`, `v1.6.0`, `dependencies: {}`, `engines: { node: ">=22.5.0" }`) matching verified `node:*` imports, and updated `README.md` cleanly for Mode A & Mode B without default credentials.
- **Verification:** Verified `node --check server.js` and `package.json` scripts cleanly.

### P1-3: Neutralize Hardcoded Business Branding Fallbacks (`automation.js`)
- **Severity:** **P1 — Cross-Tenant Branding Leakage in Automated Notifications**
- **Defect:** `automation.js` defaulted `shop_name` to `'Niti Entity'` and fallback contact phone to `'9876543210'`.
- **Affected Files:** `automation.js`.
- **Correction:** Replaced with tenant-neutral fallbacks `'Your Business'` and `'Support Desk'`.
- **Verification:** Live daemon restarted cleanly (`server.js` syntax checked) and all Phase 1–6 regression suites passed (`0` failures).

---

## 2. Held Items Requiring Explicit Owner Authorization (Stopped per Section 13)

| ID | Issue | Why Held | Required Owner Approval Action |
|---|---|---|---|
| **P1-HOLD-1** | Legacy `niti-entity` (`tenant_id=2`) user password hashes (`id=1 admin`, `id=2 staff`) | Requires mutating live tenant user credentials (`must_change_password=1` currently blocks API use with `403`). | Authorize password rotation via `/api/auth/change-password` upon first login or controlled admin reset. |
| **P1-HOLD-2** | Legacy `niti-entity` (`tenant_id=2`) webhook tokens in DB & empty `fb_app_secret` across tenants `1..4` | Requires mutating live `tenant_settings` rows and obtaining real Meta App Secrets. | Provide Meta App Secret & rotate verify tokens per tenant before enabling live Meta webhooks. |
| **P1-HOLD-3** | Missing `schema_migrations` version table in `portal_accounting.db` | Requires live DB DDL migration (`CREATE TABLE schema_migrations`). | Approve controlled DB migration with verified pre-migration backup. |
