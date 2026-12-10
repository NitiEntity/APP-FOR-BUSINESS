# Phase 1C — Permanent Test Infrastructure & Quality Baseline Report

**Project:** NITI ENTITY Business Connect (`portalledger-business-connect`)
**Branch:** `stabilization/phase1-forensic-audit`
**Base Commit:** `85b4dd73c9d8093534345dfa054ae18e276f6b54`
**Status:** COMPLETE

---

## 1. Executive Summary

Phase 1C establishes a permanent, version-controlled, hermetic automated test infrastructure under `tests/` executed via `npm test`. All 10 test suites (143 automated assertions) execute deterministically against disposable SQLite databases in the OS temporary directory (`os.tmpdir()`), using synthetic credentials and ephemeral HTTP servers on dynamically allocated loopback ports (`127.0.0.1:0`).

Live production state in `portal_accounting.db`, owner accounts (`NitiEntity`, `NitiEntity_biz`), `NITI ENTITY` Lifetime Free entitlement, disabled public registration (`public_registration_enabled = 0`), disabled live payments (`LIVE_PAYMENTS_ENABLED=false`), and TallyPrime configuration remain completely untouched.

---

## 2. Permanent Test Structure & Files Added

All test modules were adapted cleanly into `tests/` and expose deterministic `{ run }` runners invoked sequentially by [run_all.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/run_all.js):

- [isolatedHarness.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/helpers/isolatedHarness.js)
  - Hermetic test workspace generator (`createIsolatedWorkspace`), fresh multi-tenant clean-start DB initializer (`initCleanMultiTenantDb`), synthetic owner bootstrap wrapper (`provisionSyntheticOwner`), ephemeral `127.0.0.1:<freePort>` HTTP server launcher (`startIsolatedServer`) with per-run ephemeral 256-bit `APP_ENCRYPTION_KEY`, recursive cleanup (`cleanupWorkspace`), and assertion reporter (`createReporter`).
  - Explicitly aborts if a DB path ever resolves to `portal_accounting.db`.
- [run_all.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/run_all.js) & [package.json](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/package.json#L12-L21)
  - Registered `"test": "node tests/run_all.js"`. Runs all 10 suites in predictable order, reports per-suite pass/fail counts and timings, and exits with status `1` if any suite or check fails.
- [phase1a_registration_security.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/authentication/phase1a_registration_security.test.js) *(11 checks)*
  - Verifies Sign In default screen state on initialized platforms (`needsBootstrap=false`, `needsOwnerBootstrap=false`, `registrationOpen=false`), `403 PUBLIC_REGISTRATION_DISABLED` on public/bootstrap registration routes, `403 OWNER_ALREADY_INITIALIZED` replay lock, Platform Admin vs Business Admin login isolation, toggle + fail-closed missing-config behavior, controlled Platform Admin onboarding, logout revocation, and Lifetime Free preservation.
- [phase1b_admin_and_owner_ux.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/platform/phase1b_admin_and_owner_ux.test.js) *(12 checks)*
  - Adapts Phase 1.5 Clean-Start owner bootstrap (`OWNER_BOOTSTRAP_TOKEN`, single-use `.owner_bootstrap_token` deletion, Lifetime Free checkout exemption & write immunity when trials are off) plus Phase 1B Section A/B/C/D syntax/DOM assertions, plan pricing editor, controlled pilot onboarding, restore drill via Platform API, hashed single-use password reset with session revocation, `>= 12` onboarding industries, and all 7 Simple Mode data endpoints.
- [phase1_7_api_hardening.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/security/phase1_7_api_hardening.test.js) *(8 checks)*
  - Verifies Phosphor CDN SRI/CORS attributes in `public/index.html`, cross-tenant `404` responses on `POST /api/accounting/journals/:id/reverse` and `DELETE /api/daybook/adjustments/:id`, valid same-tenant journal reversal & adjustment deletion balancing, and cross-tenant GST/P&L zero isolation.
- [phase1_6_tenant_isolation.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/security/phase1_6_tenant_isolation.test.js) *(22 checks)*
  - Verifies rejection of legacy default credentials, tamper immunity against injected `is_lifetime_free`/`platform_role` fields, RBAC blocking of business admins and staff from elevated endpoints, and 15-domain cross-tenant isolation (Customers, Suppliers/Purchases, Sales/Invoices, Daybook/Expenses, Payments, Journals, GST, Inventory, CRM Leads, WhatsApp threads/messages, Exports/Storage traversal, P&L/Balance Sheet, Backups, Connector secrets, and query/header tenant-switching attempts).
- [phase3_double_entry.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/accounting/phase3_double_entry.test.js) *(19 checks)*
  - Verifies unauthenticated `401` on all accounting endpoints, 15-group / 20-account COA + open FY initialization, unbalanced journal rejection (`400`), Capital/Contra/Purchase/Payment/Sale/Credit-Note workflows, exact Trial Balance, Balance Sheet equality (`Assets === Liabilities + Equity + NetProfit`), Cash Flow (`11540`), AR/AP aging (`410` / `1360`), closed financial period locking (`409`), and SQLite immutability/double-entry database triggers.
- [phase4_universal_connectors.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/connectors/phase4_universal_connectors.test.js) *(21 checks)*
  - Verifies unauthenticated `401` on connector routes, honest capability tiers across all 10 providers, non-HTTPS external SSRF webhook rejection (`400`), AES-256-GCM `enc::` storage and API masking, signed HMAC-SHA256 webhook delivery against a local mock HTTP receiver, retry/backoff -> `DeadLetter` -> manual retry recovery, HTTP `409` conflict queue -> `keep_local` resolution, CSV/IIF/GSTR-1/JSON exports, staff RBAC restrictions, and Zoho `ExportReady` isolation.
- [phase5_governance.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/platform/phase5_governance.test.js) *(31 checks)*
  - Verifies unauthenticated `401` on platform/governance endpoints, Platform overview financial/PII firewall, unconsented tenant data block (`403 SUPPORT_GRANT_REQUIRED`) with `platform_audit_logs` entry, time-bound read-only Support Grant scoping, write blocking (`403 SUPPORT_GRANT_READ_ONLY`), dual audit logging, instant grant revocation (`REVOKED_SUPPORT_GRANT`), seat/branch limit enforcement (`SEAT_LIMIT_REACHED`), workspace portability export isolation, tenant suspension/reactivation, and deletion request (`pending_deletion` + 30d retention + session revocation).
- [phase6_saas_billing.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/commercial/phase6_saas_billing.test.js) *(12 checks)*
  - Verifies security headers (`X-Content-Type-Options`, `X-Frame-Options`, `CSP`), `.env`/`.master_key` path traversal defense, trial expiry write blocking (`402`) while keeping workspace export accessible (`200`), sandbox GST invoice calculation (`SAC 998314`, INR `17688.20`), tampered payment webhook rejection (`401 INVALID_SIGNATURE`), verified HMAC activation & idempotency replay protection, printable PAID GST invoice, plan downgrade/cancellation, and password reset token flow.
- [predeploy_and_backup_restore.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/recovery/predeploy_and_backup_restore.test.js) *(3 checks)*
  - Simulates Docker build context via `.dockerignore` + `Dockerfile` to verify zero leak of `.db`, backups, `.env`, `.master_key`, `tests/`, or legacy scripts and confirms `/data/` volume & `LIVE_PAYMENTS_ENABLED=false` settings; runs isolated `performBackup()`, corrupt-target restore simulation, and `verifyRestoreDrill()` with zero leftover probes; validates HTTPS `Set-Cookie` (`HttpOnly`, `SameSite=Lax`, `Secure`).
- [live_db_safety_check.test.js](file:///C:/Users/Lenovo/.gemini/antigravity/scratch/portal-tally-accounting/tests/integration/live_db_safety_check.test.js) *(4 checks)*
  - Verifies `.gitignore` exclusions for live databases, backups, and secrets, and opens local `portal_accounting.db` (when present) strictly with `{ readOnly: true }` to verify `PRAGMA integrity_check === 'ok'`, `foreign_key_check === 0`, single active Platform Admin, NITI ENTITY Lifetime Free entitlement, `public_registration_enabled === 0`, and absent `.owner_bootstrap_token`. (Gracefully passes clean CI checkouts where `portal_accounting.db` is gitignored.)

---

## 3. Obsolete / Legacy Tests Excluded & Reasons

The following historical scripts remain outside the permanent `npm test` suite and were intentionally not migrated into `tests/`:

1. **Legacy Root Pre-Multi-Tenant Scripts (`test.js`, `verify_phase7.js`, `verify_phase8.js`, `verify_phase8_demo_safety.js`)**
   - *Reason:* Written before multi-tenancy and fail-closed authentication; they `require('./db')` directly against the live workspace database or probe hardcoded `127.0.0.1:3300`.
2. **Pre-Phase-1A Registration Script (`verify_phase1_security.js` in artifact scratch)**
   - *Reason:* Asserted that the first public call to `/api/auth/bootstrap-register` succeeds with HTTP `201` (superseded by Phase 1A fail-closed `403 PUBLIC_REGISTRATION_DISABLED`).
3. **Forensic Pre-Clean-Start Script (`verify_phase1_stabilization.js` in artifact scratch)**
   - *Reason:* Audited pre-clean-start archived snapshot `portal_accounting_backup_20261206_164914.db` and removed `niti-entity` seed records.
4. **Archived Legacy Record-Count Script (`verify_phase2_multitenancy.js` in artifact scratch)**
   - *Reason:* Hardcoded expectations for historical pre-clean-start record counts (`16` customers, `4` sales, `350` WA messages); equivalent multi-tenant isolation assertions live permanently in `tests/security/phase1_6_tenant_isolation.test.js`.

---

## 4. `npm test` Execution Results

Executed cleanly from repository root with no separate server pre-started:

```text
SUITES: 10/10 passed | CHECKS: 143 executed | FAILED SUITES: 0 | TIME: 29132ms
```

| Suite | Checks Passed | Status | Duration |
|---|---:|---|---:|
| `01 Authentication & Registration Security (Phase 1A)` | 11 / 11 | PASS | 2700 ms |
| `02 Owner Bootstrap, Admin Console & Simple Mode (Phase 1.5/1B)` | 12 / 12 | PASS | 2943 ms |
| `03 API & CDN Security Hardening (Phase 1.7)` | 8 / 8 | PASS | 2815 ms |
| `04 15-Domain Multi-Tenant Isolation & RBAC (Phase 1.6)` | 22 / 22 | PASS | 3765 ms |
| `05 Universal Double-Entry Accounting Engine (Phase 3)` | 19 / 19 | PASS | 3687 ms |
| `06 Multi-Accounting Connectors & Sync Engine (Phase 4)` | 21 / 21 | PASS | 5050 ms |
| `07 Tier-1 Platform Governance & Consent Grants (Phase 5)` | 31 / 31 | PASS | 3845 ms |
| `08 Commercial SaaS Billing & Webhook Security (Phase 6)` | 12 / 12 | PASS | 2799 ms |
| `09 Pre-Deploy Docker Audit & Backup Restore DR` | 3 / 3 | PASS | 1504 ms |
| `10 Live DB Read-Only Guard & Git Hygiene` | 4 / 4 | PASS | 21 ms |

**Prerequisites to run `npm test`:**
- Node.js `>=22.5.0` (verified on Node.js `v26.14.0`, zero external npm package dependencies required).
- Write permission to `os.tmpdir()` and loopback HTTP bind permission on `127.0.0.1` ephemeral ports.

---

## 5. Isolation & Safety Verification Evidence

- **Temp Workspace Cleanup:** `TMP_LEFTOVERS: []` verified across `os.tmpdir()` prefixes (`p1a-`, `p1b-`, `p16-`, `p17-`, `p3-`, `p4-`, `p5-`, `p6-`, `dr-`, `smoke-`).
- **Live DB Read-Only Check (`portal_accounting.db`):**
  - `PRAGMA integrity_check`: `ok`
  - `PRAGMA foreign_key_check`: `0` violations
  - `users` (`platform_role='platform_admin'`): 1 active user (`NitiEntity`)
  - `NITI ENTITY` subscription (`tenant_id=2`): `status='lifetime_free'`, `is_lifetime_free=1`
  - `saas_platform_settings` (`id=1`): `public_registration_enabled=0`
- **Secret Scan (`tests/`, `package.json`, `.gitignore`):** Zero real credentials, passwords, full GSTINs, API tokens, or private keys present; test cases use synthetic credentials and synthetic GSTIN strings.
- **Syntax & Whitespace Hygiene:**
  - `node --check` passed on every `.js` file under `tests/`.
  - Removed trailing whitespace from `docs/MASTER_PRODUCT_STATUS.md`, `docs/NEXT_PHASE_IMPLEMENTATION_PLAN.md`, `docs/PHASE_1A_REGISTRATION_SECURITY_REPORT.md`, and `docs/PHASE_1B_IMPLEMENTATION_REPORT.md`.
  - `git diff --check` exited with code `0` (`DIFF_CHECK_EXIT=0`).

---

## 6. Git Change Inventory

Modified tracked files:
- `.gitignore` (stopped ignoring `tests/` so permanent automated tests are committed in Git; production Docker builds continue excluding `tests/` via `.dockerignore`)
- `package.json` (added `"test": "node tests/run_all.js"`)
- `docs/MASTER_PRODUCT_STATUS.md` (trailing whitespace cleanup only)
- `docs/NEXT_PHASE_IMPLEMENTATION_PLAN.md` (trailing whitespace cleanup only)
- `docs/PHASE_1A_REGISTRATION_SECURITY_REPORT.md` (trailing whitespace cleanup only)
- `docs/PHASE_1B_IMPLEMENTATION_REPORT.md` (trailing whitespace cleanup only)

New untracked files ready for review/commit:
- `tests/` (12 JS files: `helpers/isolatedHarness.js`, `run_all.js`, and 10 suite files across 8 domain folders)
- `docs/PHASE_1C_TEST_INFRASTRUCTURE_REPORT.md`

---

## 7. Remaining Test Coverage Gaps

1. **Automated Browser E2E (Playwright / Headless DOM):** Current Section A/B/C/D DOM checks validate HTML element presence, `public/app.js` syntax, and backend APIs rather than executing browser clicks/viewport layout interactively inside `npm test` (browser UX was separately audited during Phase 1.6/1B via browser subagent).
2. **Live External Provider Integrations:** Live TallyPrime XML sync (`localhost:9000`), live Razorpay checkout/webhooks (`LIVE_PAYMENTS_ENABLED=false`), live Meta/WhatsApp Graph API calls, and live SMTP relay delivery remain mocked or intentionally disabled in automated offline runs.
3. **Cloud Gateway Test Integration (`npm run test:gateway`):** Existing `cloud_gateway_service/test_gateway.js` remains standalone under `npm run test:gateway` rather than folded into `tests/run_all.js`.
4. **Concurrency / Load Testing:** Multi-process write contention under SQLite WAL and high-concurrency session bursts have not yet been stress-tested in CI.
