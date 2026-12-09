# SECURITY AND TENANT ISOLATION REPORT

**Platform:** NITI ENTITY Business Connect  
**Latest Commit Scope:** `080818e` + `3d7077f` + Phase 1 UX/SaaS Hardening  

---

## 1. Security Controls Implemented & Verified

- **Fail-Closed Authentication & Rate Limiting (`auth.js`, `server.js`):**
  - Unauthenticated requests to all protected `/api/*` routes reject with `401 AUTH_REQUIRED`.
  - No hardcoded `admin/admin123` or `staff/staff123` credentials exist (`401` verified on `starter-template` and cleared DB).
  - First-owner API bootstrap (`/api/auth/bootstrap-owner`) is gated by a cryptographically random `48`-hex setup token (`.owner_bootstrap_token`, timing-safe comparison), permanently returns `403 OWNER_ALREADY_INITIALIZED` after initial setup, and destroys the token file immediately.
  - Persistent SQLite-backed sliding-window rate limiter (`rate_limit_hits`) and 5-attempt account lockout (`423`) protect login, password recovery, and registration endpoints.
- **Shared-DB Backup Exfiltration Closed (`P0-1`, hardened post-clean-start):**
  - `isFullBackupAuthorized` enforces `user.platform_role === 'platform_admin'` unconditionally on `/api/backup/run`, `/api/backup/create`, `/api/backup/verify-restore`, `/api/backup/list`, and `/api/backup/download/*` (returns `403` for tenant Business Admins even in single-customer SaaS state). Tenants export only their own workspace via `/api/tenant/export-workspace`.
- **Fail-Closed Webhook HMAC Validation (`P0-2`, `P1-1`):**
  - `facebookService.verifyWebhookSignature`, `POST /api/whatsapp/webhook`, and `POST /api/billing/webhook` reject unsigned or tampered payloads (`401`) and never use hardcoded fallback verify tokens.
- **Encrypted Secrets at Rest (`cryptoUtils.js`, `universalSyncEngine.js`):**
  - External connector credentials stored in AES-256-GCM (`enc::`) and masked on API reads.

---

## 2. Two-Tenant Isolation Proof

Verified in isolated execution suites (`verify_phase3_accounting.js`, `verify_phase4_connectors.js`, `verify_phase5_platform.js`, `verify_phase6_commercial.js`, `verify_phase1_5_clean_start.js`):

- **Business A vs Business B Customers, Invoices, Ledgers & Reports:** Tenant B receives `0` rows of Tenant A across `createTenantDb` scoped queries; cross-tenant retry/conflict mutations return `404`.
- **Tenant File Storage (`storage/tenants/<tenant_uuid>/`):** Path-traversal checks block escapes; tenant exports include only matching `tenant_id` records.
- **Platform Admin Privacy Wall:** Unconsented Tier-1 `platform_admin` requests to `/api/tenant/context` or `/api/audit-logs` are blocked (`403 SUPPORT_GRANT_REQUIRED`) and audited; time-bound `read_only` Support Grants allow scoped diagnostics (`403` on writes) and immediately revoke (`403 REVOKED_SUPPORT_GRANT`).
