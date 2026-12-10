# NITI ENTITY BUSINESS CONNECT — MASTER PRODUCT STATUS AUDIT

**Audit Date:** 2026-12-09  
**Audited Branch:** `stabilization/phase1-forensic-audit`  
**Live Environment State:** First-Owner (`NitiEntity`, `platform_role='platform_admin'`) and Lifetime-Free Workspace (`NITI ENTITY`, login `NitiEntity_biz`, `tenant_id=2`, `status='lifetime_free'`) verified intact (`PRAGMA integrity_check = ok`, `fkViolations = 0`).  
**Audit Method:** Read-only code inspection across backend, frontend, database schema, connectors, billing, and verified isolated test suites — zero assumptions from historical reports.

---

## 1. Completed & Verified Modules

| Domain | Verified Functionality | Primary Files | Verification Evidence |
|---|---|---|---|
| **Authentication & Session Security** | Scrypt password hashing, `timingSafeEqual` verify, 5-attempt / 15m account lockout, HttpOnly cookie + Bearer session tokens, SQLite-backed sliding rate limiter, zero default credentials | `auth.js`, `server.js:465-551, 995-1068, 1506-1565` | `verify_phase1_6_audit.js` (`31/31`), live `/api/auth/me` probes (`401` on default passwords) |
| **First-Owner & Lifetime-Free Architecture** | CLI & single-use token owner bootstrap (`NitiEntity` in `tenant_id=1`), isolated `NITI ENTITY` business tenant (`tenant_id=2`), `enterprise` / `lifetime_free` / `owner_grant` / `owner_exempt` immune to trial expiry & billing locks | `scripts/create_platform_admin.js`, `platformControl.js:511-633`, `saasBilling.js:144-154` | `verify_phase1_5_clean_start.js` (`19/19`), read-only live DB check (`22/22`) |
| **Multi-Tenant DB Scoping & RBAC** | Automatic `tenant_id` query proxy (`createTenantDb`), role hierarchy (`staff < manager < admin`), `platform_role='platform_admin'` separated from tenant workspace data, audited time-bound Support Grants (`sg_`), `404` hardened journal reverse & daybook adjustment delete | `tenantDb.js`, `tenantManager.js`, `platformControl.js:355-430`, `server.js:585-645, 7917-7956, 8355-8385` | `verify_phase1_7_hardening.js` (`10/10`), `verify_phase1_6_audit.js` (`31/31`), `verify_phase5_platform.js` (`41/41`) |
| **Built-In Double-Entry Accounting Engine** | 15-group / 20-account Chart of Accounts, auto-posted sales/purchases/receipts/payments/adjustments/credit-debit notes, balanced journal enforcement, SQLite immutability/balance triggers (`trg_je_post_balance_check`, `trg_jl_immutable_*`), financial periods, Trial Balance, P&L, Balance Sheet, Cash Flow, AR/AP Aging, Bank Reconciliation | `accountingEngine.js`, `gstEngine.js`, `invoicePrintEngine.js`, `server.js:8230-8570` | `verify_phase3_accounting.js` (`20/20`), `verify_phase1_7_hardening.js` (`10/10`) |
| **Core Operations Backend (Sales, Purchases, Daybook, Khata, Catalog)** | GST split calculation (CGST/SGST vs IGST), invoice print HTML, supplier/customer ledgers, stock movement ledger, branch-aware invoice numbering | `server.js:2000-3280, 7853-7956`, `gstEngine.js`, `invoicePrintEngine.js` | `verify_phase3_accounting.js` (`20/20`), Browser Chromium tests |
| **Subscription Engine & Sandbox Billing** | Configurable plan pricing (`saas_plan_configs`), trial toggle & renewal reminders (`saas_platform_settings`), `402 SUBSCRIPTION_REQUIRED` write enforcement while allowing `/api/tenant/export-workspace`, GST billing (`SAC 998314`, 18%), fail-closed HMAC webhook verification & replay dedupe | `saasBilling.js`, `server.js:1279-1350, 1456-1504` | `verify_phase6_commercial.js` (`18/18`), `verify_phase1_6_audit.js` (`31/31`) |
| **Local Backup & DR Verification** | Consistent SQLite snapshot (`backup_db.js`), isolated restore verification (`verifyRestoreDrill`), `403` block for non-platform admins, `.dockerignore` exclusion of DBs/archives | `backup_db.js`, `Dockerfile`, `.dockerignore`, `server.js:421-436, 1412-1448` | `verify_predeploy_audit.js` (`PASS`), `verify_phase6_commercial.js` (`18/18`) |

---

## 2. Partially Completed Modules (Verified Gaps Between Backend & UI / External Behavior)

1. **Beginner-Friendly Simple Mode (`public/app.js:10119-10225`, `public/index.html`):**
   - **Works:** `"My Business"` home dashboard (5 summary cards, 10 big action buttons), guided step-by-step wizards (`New Sale`, `Add Money Received`, `Add Money Spent`, `Add Customer`), Mode switcher (`Simple Mode` <-> `Advanced Accounting`), mobile drawer & `390x844` layout (`0` horizontal overflow).
   - **Incomplete / UX Gap:** Clicking `My Bills`, `My Customers`, `My Products`, `My Stock`, `My Reports`, or `My GST` (`public/app.js:10155-10173`) navigates directly into legacy Advanced tabs (`sales`, `khata`, `items`, `daybook`) where technical fields/sub-tabs (`Trial Balance`, `COA`, `Journal Vouchers`, `Credit/Debit Notes`, HSN/SAC jargon) remain inside views. Simple Mode lacks guided **Suppliers** and **Purchase / Stock-In** wizards, and on `<1024px` screens sidebar navigation clicks do not auto-close the drawer.
2. **Platform Admin Console UI (`public/app.js:9911-10025`, `public/index.html:4854-4905`):**
   - **Works:** Backend APIs cover health, tenant list/status, plan presets, dynamic `saas_plan_configs` pricing (`PUT /api/platform/plans/:code`), billing/trial toggles (`PUT /api/platform/billing-settings`), backup/restore drill, audit logs, and support-grant inspection.
   - **Incomplete / UI Gap:** `loadPlatformConsole()` in `public/app.js` only renders summary cards, tenant table (`Plan`/`Suspend`/`Activate`), audit logs, backup button, and support-grant reader. It has **no UI** to edit plan pricing/limits, toggle `free_trial_enabled` or trial days, manage tenant deletion requests, trigger restore drills (`verify-restore`), create controlled customer workspaces, or toggle public registration.
3. **Tenant Subscription Billing UI (`public/app.js:10029-10114`):**
   - **Works:** Displays status, active seat/branch counts, GST invoices list, printable invoice link, and `"Checkout Monthly"` / `"Switch Plan"`.
   - **Incomplete / UI Gap:** Missing **"Checkout Annual"** button (even though `saasBilling.js` handles `annual` cycle), missing **"Cancel Subscription"** UI (`POST /api/tenant/billing/cancel`), and does not cleanly hide commercial checkout controls for `lifetime_free` owner workspaces (`saasBilling.js` rejects on server with `400`).
4. **Password Recovery & Onboarding Gate (`auth.js:122-135`, `server.js:539-542, 967, 1234-1277`, `public/index.html:7850-7926`):**
   - **Incomplete / Risky:**
     - `needsBootstrap()` (`auth.js:128`) checks `tenants WHERE status = 'active' AND slug != 'niti-entity'`, so even with `NitiEntity` initialized, unauthenticated visitors get `"needsBootstrap": true` and land on `"Create Business Workspace"` instead of `"Sign In"`.
     - `POST /api/tenants/register` and `/api/auth/bootstrap-register` are currently **unconditionally open** to unauthenticated traffic (no `public_registration_enabled` gate).
     - `/api/auth/forgot-password` and `/api/auth/reset-password` have backend token logic (`createPasswordResetToken`, `consumePasswordResetToken`), but **zero UI** in `public/index.html`/`public/app.js` and **no SMTP mailer transport wired**.
5. **CRM, WhatsApp Cloud & Growth Modules (`server.js:3285-6975`, `whatsappBot.js`, `whatsappCloud.js`, `facebookService.js`, `gbpService.js`, `freeLeadGenPhase2.js`, `freeLeadGenPhase3.js`):**
   - **Works internally:** Tenant-scoped CRUD, consent tracking (`opt-in/STOP`), quotation GST calculation/HTML print, lead pipeline, follow-ups, renewals, local SEO utilities.
   - **Not Live-Verified externally:** Live Meta WhatsApp Cloud API webhook/send, Facebook Lead Ads live token ingestion, and Google Business Profile external APIs were not live-tested against external Meta/Google accounts.
6. **External Accounting Software Connectors (`accountingConnectors.js`, `universalSyncEngine.js`, `syncQueue.js`, `tally*.js`, `zohoCsvMapper.js`):**
   - **Works:** `universal` (native ledger), `universal_erp` (signed HMAC webhook + CSV/JSON outbox), and **file-export packs** (`ClearTax GSTR-1 JSON`, `Zoho Books CSV`, `QuickBooks .IIF/CSV`, `Xero CSV`, `BUSY XML/CSV`, `Marg CSV/JSON`, `Vyapar CSV`). Note: `tally` XML local HTTP (`Port 9000`) & Windows agent scripts exist in code, **but are intentionally disconnected/untested live and must remain disabled now**.
   - **Not Implemented:** Live OAuth2 + REST bidirectional sync for **Zoho Books**, **QuickBooks Online**, and **Xero** (`livePushSupported: false` in `universalSyncEngine.js:38-67`, zero OAuth routes).

---

## 3. Missing Functionality (Versus Product Vision)

1. **Odoo & ERPNext Connectors:** Not registered in `SUPPORTED_ACCOUNTING_SOFTWARES` (`accountingConnectors.js`) or `PROVIDER_CAPABILITIES` (`universalSyncEngine.js`).
2. **Tenant Branding & Document Attachments:** `server.js` and `db.js` have no upload endpoint or schema columns for business logos on invoices, letterhead customization, or customer/expense PDF/image receipt attachments under `storage/tenants/<uuid>/`.
3. **Self-Hosted Frontend CSS & Icon Assets (`public/index.html:8, 36`):** `cdn.tailwindcss.com` cannot use SRI (`Access-Control-Allow-Origin` omitted), and `@phosphor-icons/web@2.1.2/src/index.js` dynamically injects 6 unverified `cdn.jsdelivr.net` stylesheets plus Google Fonts links.
4. **Live Payment Gateway Integration:** `LIVE_PAYMENTS_ENABLED=false`; no Razorpay Order SDK integration or KYC live webhook test executed.
5. **SMTP Email Dispatch & Scheduled Notifications:** `.env.production.example` defines `SMTP_*`, but `package.json` has `dependencies: {}` and no email transport sends password reset links or billing renewal reminders.
6. **Off-Site Encrypted Cloud Backup Replication:** Local snapshots work (`backup_db.js`), but encrypted upload to Cloudflare R2 / S3 Object Lock is not implemented yet.
7. **Horizontal Database Scalability (PostgreSQL):** Currently tied to single-node `node:sqlite` (`DatabaseSync`, `replicas=1`).
8. **Versioned CI Test Directory:** Active Phase 1.5–1.7 & Phase 3–6 suites sit in ephemeral workspace scratch rather than a committed `tests/` suite runnable via `npm test`.

---

## 4. Risky Behaviour, Debt & Cleanup Needed

- **Open Public Registration & `needsBootstrap` Default:** Unauthenticated visitors currently default to Workspace Registration and can call `POST /api/tenants/register` freely unless gated by an explicit Platform Admin setting.
- **Passive Sync Intervals & Tally UI Noise (`server.js:398-462`, `public/index.html`):** Background intervals run every 30s/5s checking `tenant_settings` and Advanced Dashboard prominently renders `TallyPrime Synchronization Health (Port 9000 Offline)` even for tenants using Built-In Accounting (`universal`).
- **Stale Legacy Verification & Root Clutter:** Legacy `verify_phase1_security.js` (`4/5`) and `verify_phase2_multitenancy.js` (`5/6`) assert pre-Clean-Start assumptions; root and `public/` contain historical `.bak`, `.leadgen_phase*_bak`, `test.js`, `update_db.js`, and 0-byte artifact files (`console.log(Object.keys(d)))`, `r.name))`).

---

## 5. Automated Test Coverage Snapshot (Latest Isolated Run Post-Edit)

| Suite | Result | Notes |
|---|---|---|
| `verify_phase1_7_hardening.js` | **10/10 PASS** (`EXIT=0`) | Cross-tenant journal reverse `404`, daybook delete `404`, valid ops `200`, CDN SRI check |
| `verify_phase1_6_audit.js` | **31/31 PASS** (`EXIT=0`) | Owner bootstrap, 15-domain tenant isolation, SaaS billing/webhooks, suspension |
| `verify_phase1_5_clean_start.js` | **19/19 PASS** (`EXIT=0`) | Clean start, owner `lifetime_free`, dynamic plans, trial toggle, 12 industries |
| `verify_phase3_accounting.js` | **20/20 PASS** (`EXIT=0`) | Double-entry invariants, statements, closed periods, DB triggers |
| `verify_phase4_connectors.js` | **32/32 PASS** (`EXIT=0`) | AES connector secrets, queue conflicts, CSV/IIF/GSTR-1 exports, staff RBAC |
| `verify_phase5_platform.js` | **41/41 PASS** (`EXIT=0`) | Seat/branch limits, workspace JSON export, tenant suspend/deletion policy |
| `verify_phase6_commercial.js` | **18/18 PASS** (`EXIT=0`) | `402` trial expiry lock, GST SaaS invoice, HMAC replay, DR restore drill |
| `verify_predeploy_audit.js` | **PASS** (`EXIT=0`) | Docker build exclusions (`0` DB/secret leaks) & isolated restore |
| Live Chromium Audit (`http://127.0.0.1:3388`) | **PASS** (`0` console errs) | Desktop `1280x800` & Mobile `390x844` responsive flows, Phosphor SRI load |
| Legacy `verify_phase1_security.js` / `verify_phase2_multitenancy.js` | **FAIL (`4/5`, `5/6`)** | Expect pre-Clean-Start single-tenant bootstrap / historical `niti-entity` DB rows |
