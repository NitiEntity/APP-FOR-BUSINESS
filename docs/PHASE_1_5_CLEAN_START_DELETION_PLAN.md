# PHASE 1.5 — CLEAN START DELETION & OWNER ACCOUNT ARCHITECTURE PLAN

**Status:** **DESIGN & APPROVAL GATE ONLY — ZERO DELETIONS, MIGRATIONS, OR CREDENTIAL CHANGES EXECUTED**  
**Base Branch / Commit:** `stabilization/phase1-forensic-audit` @ `080818e952c76f3e35970be5f67d7a845d4900f3` (`080818e`)  
**Decision Basis:** Confirmed Option A — Preserve existing verified source code and modules, remove all legacy/test business data via controlled clean database re-initialization (after full offline cold archiving), and establish a secure Owner Lifetime-Free + Paid Customer SaaS architecture.  

---

## 1. Reset Strategy & Why Clean DB Re-Initialization Beats In-Place `DELETE`

1. **Trigger Immutability Blocker on In-Place `DELETE`:** `journal_lines` enforces SQLite trigger `trg_jl_immutable_delete` (`BEFORE DELETE ... WHEN status IN ('posted', 'reversed') RAISE(ABORT)`). Running `DELETE FROM tenants` cascades toward `journal_entries` / `journal_lines` and aborts cleanly unless triggers are bypassed or a fresh schema is initialized.
2. **Primary-Key Sequence & Cleanliness Guarantee:** In-place deletes leave inflated autoincrement sequences (`sqlite_sequence`) and residual free-list pages from legacy single-tenant data.
3. **Recommended Clean-Start Method (Non-Destructive Archival Cutover):**
   - Stop all running server/connector processes (`Port 3300`) cleanly.
   - Checkpoint and freeze the active DB (`PRAGMA wal_checkpoint(TRUNCATE)`).
   - **Move (never delete)** `portal_accounting.db`, `-wal`, `-shm` into an offline vault folder (e.g., `archives/pre_clean_start_<timestamp>/`) alongside SHA-256 checksums and preserve all existing files in `backups/`, `portal_accounting.db.bak`, and `portal_accounting.db.phase0_backup_20261106`.
   - Instantiate a brand-new `portal_accounting.db` purely from source DDL constructors (`db.js`, `tenantManager.js`, `accountingEngine.js`, `universalSyncEngine.js`, `platformControl.js`, `saasBilling.js`, and new `schema_migrations` tracking).
   - Seed **only** system template structures (`starter-template` tenant `id=1`, module catalog defaults, neutral settings template, and SQLite double-entry triggers/groups), followed by **secure first-owner bootstrap**.

---

## 2. Complete Table-by-Table Inventory & Disposition Matrix

### 2.1 Live SQLite Database (`portal_accounting.db` — All 72 Tables Verified)

| # | Table Name | Observed Rows | Category | Clean-Start Action | Foreign Key / Trigger Handling | Post-Reset Verification Target | Recovery Notes |
|---|---|---|---|---|---|---|---|
| 1 | `tenants` | 4 | Multi-Tenant Registry | **Clear legacy active tenants (`id 2,3,4`)**; preserve/re-seed `id=1` (`starter-template`, `status='template'`) only if required by FK defaults | Root parent (`ON DELETE CASCADE` target for 12+ child tables) | `COUNT(*) <= 1` (`template` only pre-onboarding) | Restorable from cold archive snapshot |
| 2 | `users` | 4 | Auth / Business + Platform Users | **Clear all** legacy users (`admin`, `staff`, `NitiEntity`); re-create owner securely via bootstrap | Parent of `sessions`, `password_reset_tokens` | `COUNT(*) = 0` before owner bootstrap; `1` `platform_admin` after bootstrap | Archived in cold vault |
| 3 | `sessions` | 2 | Auth Session Tokens | **Clear all** | `FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Ephemeral sessions; cleared |
| 4 | `password_reset_tokens` | 1 | Auth Recovery Tokens | **Clear all** | FK -> `users(id)`, `tenants(id)` (`CASCADE`) | `COUNT(*) = 0` | Ephemeral reset tokens |
| 5 | `settings` | 1 | Legacy Single-Tenant Settings Template | **Re-seed clean template row (`id=1`)** with neutral `'My Business'` & empty credentials | Standalone | `COUNT(*) = 1`, zero Niti/GSTIN/secret strings | Archived in cold vault |
| 6 | `tenant_settings` | 4 | Tenant Branding & API Secrets | **Clear all non-template rows (`tenant_id > 1`)**; keep clean template `tenant_id=1` (`My Business`) | FK -> `tenants(id) ON DELETE CASCADE` | Zero `Niti Entity`, zero GSTINs, zero tokens | Archived in cold vault |
| 7 | `tenant_branches` | 4 | Tenant Branches | **Clear non-template**; re-seed template HO (`tenant_id=1`) | FK -> `tenants(id) ON DELETE CASCADE` | Only template row (`tenant_id=1`) | Archived in cold vault |
| 8 | `tenant_modules` | 32 | Module Feature Flags | **Clear non-template**; re-seed `8` default module rows on template `tenant_id=1` | FK -> `tenants(id) ON DELETE CASCADE` | `8` module catalog rows on `tenant_id=1` | Re-created by `ensureMultiTenantControlTables` |
| 9 | `tenant_subscriptions` | 4 | SaaS Plans & Entitlements | **Clear non-template** (`id 2,3,4`); add `is_lifetime_free` column on clean schema | FK -> `tenants(id) ON DELETE CASCADE` | Only template (`id=1`); owner tenant set `lifetime_free` upon owner setup | Archived in cold vault |
| 10 | `subscription_invoices` | 1 | SaaS Billing Invoices | **Clear all** | FK -> `tenants(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Archived in cold vault |
| 11 | `payment_gateway_events` | 0 | Gateway Webhook Idempotency | **Clear all** (verify empty) | Nullable `tenant_id`, `invoice_id` | `COUNT(*) = 0` | Archived in cold vault |
| 12 | `tenant_support_grants` | 0 | Support Consent Grants | **Clear all** | FK -> `tenants(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Archived in cold vault |
| 13 | `tenant_deletion_requests` | 0 | Tenant GDPR Deletion Requests | **Clear all** | FK -> `tenants(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Archived in cold vault |
| 14 | `customers` | 17 | Business Data (Parties) | **Clear all** | Referenced (`NO ACTION`) by `sales`, `crm_quotations`; referenced (`CASCADE`) by `customer_payments`; clean rebuild avoids FK errors | `COUNT(*) = 0` | Full legacy data in cold vault & `owner_archive` |
| 15 | `sales` | 4 | Business Data (Invoices) | **Clear all** | FK -> `customers(id) NO ACTION`; referenced by `sale_items` (`CASCADE`), `crm_quotations` (`NO ACTION`), `customer_payments` (`NO ACTION`) | `COUNT(*) = 0` | Full legacy data in cold vault |
| 16 | `sale_items` | 4 | Business Data (Invoice Lines) | **Clear all** | FK -> `sales(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Archived in cold vault |
| 17 | `purchases` | 0 | Business Data (Bills) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 18 | `customer_payments` | 0 | Business Data (Receipts) | **Clear all** | FK -> `customers(id)` (`CASCADE`), `sales(id)` (`NO ACTION`) | `COUNT(*) = 0` | Archived in cold vault |
| 19 | `supplier_payments` | 0 | Business Data (Payables) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 20 | `services` | 136 | Catalog (`58` template + `78` legacy Niti items) | **Clear all legacy `tenant_id > 1`**; decide whether clean template uses neutral catalog (`tenant_id=1`) without legacy shop-specific items | Tenant scoped | Zero Niti Entity custom SKUs | Archived in cold vault |
| 21 | `stock_movements` | 11 | Business Data (Inventory Ledger) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 22 | `daybook_adjustments` | 0 | Business Data (Daybook) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 23 | `bank_reconciliations` | 0 | Business Data (Banking) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 24 | `ledger_groups` | 45 | Accounting Structure (per tenant) | **Clear all legacy tenant groups** (`15` system standard groups seeded fresh per new tenant upon onboarding) | Parent of `chart_of_accounts` (`NO ACTION`), FK -> `tenants(id)` (`CASCADE`) | `COUNT(*) = 0` (or template only) | Re-seeded cleanly per new tenant |
| 25 | `chart_of_accounts` | 60 | Accounting COA (per tenant) | **Clear all legacy accounts** (`20` standard accounts seeded fresh per new tenant) | FK -> `ledger_groups(id)` (`NO ACTION`), `tenants(id)` (`CASCADE`); referenced by `journal_lines` (`NO ACTION`) | `COUNT(*) = 0` (or template only) | Re-seeded cleanly per new tenant |
| 26 | `financial_periods` | 3 | Accounting Fiscal Periods | **Clear all** | FK -> `tenants(id) ON DELETE CASCADE`; referenced by `journal_entries` (`NO ACTION`) | `COUNT(*) = 0` | Archived in cold vault |
| 27 | `journal_entries` | 5 | Business Data (Double-Entry Headers) | **Clear all via fresh schema rebuild** (preserve `trg_je_post_balance_check` trigger) | FK -> `financial_periods(id)` (`NO ACTION`), `tenants(id)` (`CASCADE`) | `COUNT(*) = 0` & trigger active | Immutable archived copy in cold vault |
| 28 | `journal_lines` | 21 | Business Data (Double-Entry Lines) | **Clear all via fresh schema rebuild** (`trg_jl_immutable_delete` & `trg_jl_immutable_update` block direct SQL delete!) | FK -> `chart_of_accounts(id)` (`NO ACTION`), `journal_entries(id)` (`CASCADE`), `tenants(id)` (`CASCADE`) | `COUNT(*) = 0` & immutability triggers active | Immutable archived copy in cold vault |
| 29 | `credit_debit_notes` | 0 | Business Data (Notes) | **Clear all** | FK -> `journal_entries(id)` (`NO ACTION`), `tenants(id)` (`CASCADE`) | `COUNT(*) = 0` | Archived in cold vault |
| 30 | `crm_leads` | 1 | Business Data (CRM Leads) | **Clear all** | Parent of `crm_lead_assignments`, `crm_lead_interactions` (`CASCADE`), `crm_follow_ups`/`crm_quotations`/`service_requests` (`SET NULL`) | `COUNT(*) = 0` | Archived in cold vault |
| 31 | `crm_lead_assignments` | 1 | Business Data (CRM) | **Clear all** | FK -> `crm_leads(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Archived in cold vault |
| 32 | `crm_lead_interactions` | 0 | Business Data (CRM) | **Clear all** | FK -> `crm_leads(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Archived in cold vault |
| 33 | `crm_follow_ups` | 41 | Business Data (CRM) | **Clear all** | FK -> `crm_leads(id) ON DELETE SET NULL` | `COUNT(*) = 0` | Archived in cold vault |
| 34 | `crm_quotations` | 0 | Business Data (Quotes) | **Clear all** | FK -> `crm_leads`, `sales`, `customers` | `COUNT(*) = 0` | Archived in cold vault |
| 35 | `crm_referrals` | 0 | Business Data (Referrals) | **Clear all** | FK -> `customers(id) ON DELETE SET NULL` | `COUNT(*) = 0` | Archived in cold vault |
| 36 | `crm_renewals` | 3 | Business Data (Renewals) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 37 | `crm_tasks` | 0 | Business Data (Tasks) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 38 | `service_requests` | 0 | Business Data (Tickets) | **Clear all** | FK -> `crm_leads`, `customers` (`SET NULL`) | `COUNT(*) = 0` | Archived in cold vault |
| 39 | `customer_consent_logs` | 67 | Business Data (Opt-In/Out Consent) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 40 | `customer_reactivations` | 0 | Business Data (Win-back) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 41 | `facebook_campaigns` | 14 | Business Data (Meta Ads) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 42 | `lead_campaigns` | 10 | Business Data (Lead Gen) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 43 | `promotional_templates` | 14 | Business Data / Campaign Templates | **Clear all** (verify neutral system templates only if seeded cleanly) | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 44 | `gbp_posts` | 10 | Business Data (Google Business Profile) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 45 | `gbp_qna` | 20 | Business Data (GBP Q&A) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 46 | `gbp_reviews` | 8 | Business Data (GBP Reviews) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 47 | `whatsapp_campaigns` | 0 | Business Data (WA Broadcasts) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 48 | `whatsapp_conversations` | 7 | Business Data (WA Threads) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 49 | `whatsapp_messages` | 350 | Business Data (WA Chat History) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 50 | `whatsapp_templates` | 25 | Business Data (WA Templates) | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 51 | `automation_rules` | 8 | Business/CRM Rules | **Clear all** (re-seed neutral defaults per tenant only if defined in onboarding) | Parent of `automation_logs` (`SET NULL`) | `COUNT(*) = 0` | Archived in cold vault |
| 52 | `automation_logs` | 207 | Operational Automation History | **Clear all** | FK -> `automation_rules(id) ON DELETE SET NULL` | `COUNT(*) = 0` | Archived in cold vault |
| 53 | `tenant_connectors` | 3 | Accounting Connector Configs (Encrypted) | **Clear all legacy tenant connectors** | FK -> `tenants(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Archived in cold vault |
| 54 | `sync_jobs` | 0 | Universal Sync Outbox Queue | **Clear all** | FK -> `tenants(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Archived in cold vault |
| 55 | `sync_conflicts` | 0 | Universal Sync Conflict Queue | **Clear all** | FK -> `tenants(id) ON DELETE CASCADE` | `COUNT(*) = 0` | Archived in cold vault |
| 56 | `sync_queue` | 25 | Legacy Tally Outbox Queue | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 57 | `tally_connectors` | 1 | Registered Windows Tally Agents | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 58 | `tally_logs` | 0 | Tally Sync Error/Call Logs | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 59 | `tally_master_groups` | 56 | Tally Imported Groups Cache | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 60 | `tally_master_ledgers` | 0 | Tally Imported Ledgers Cache | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 61 | `tally_master_stock_items` | 21 | Tally Imported Stock Items Cache | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 62 | `tally_reconciliation` | 7 | Tally vs App Recon Cache | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 63 | `tally_reports_cache` | 1 | Tally Report XML/JSON Cache | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 64 | `tally_sync_audit` | 3 | Tally Sync History | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 65 | `tally_vouchers` | 35 | Imported/Synced Tally Vouchers | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 66 | `cloud_inbound_events` | 23 | Cloud Webhook Buffer Mirror | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 67 | `webhook_dedup_events` | 138 | Webhook Event Replay Guard | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 68 | `audit_logs` | 775 | Tenant Security & Action Logs | **Clear all legacy tenant audit events** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 69 | `platform_audit_logs` | 7 | Tier-1 Platform Audit Logs | **Clear legacy pre-reset logs** (first event in fresh DB will be clean-start initialization + owner bootstrap) | `hasTenantId = false` (global platform table) | `COUNT(*) = 1..2` (init + bootstrap event only) | Archived in cold vault |
| 70 | `production_audit_checks` | 24 | Pre-Launch Audit Check Cache | **Clear all** | Tenant scoped | `COUNT(*) = 0` | Archived in cold vault |
| 71 | `verified_backup_logs` | 18 | Backup Verification History | **Clear stale pre-reset log rows**; log first clean baseline backup immediately after reset | Tenant scoped (`id=1`) | Fresh entry for post-reset backup | Old logs preserved in archive DB |
| 72 | `rate_limit_hits` | 26 | Auth/API Rate Limiter Counters | **Clear all** | `hasTenantId = false` (IP/route window table) | `COUNT(*) = 0` | Ephemeral counters |
| *New* | `schema_migrations` | *(Proposed)* | Migration Version Tracking | **Add via approved clean-start schema** and record Phase 1–1.5 baseline version | System control table (preserve across future upgrades) | `1+` baseline migration row | N/A |

### 2.2 Secondary Databases, Attachments & Legacy Snapshots

| Asset / Path | Observed State | Classification | Clean-Start Action | Verification | Recovery |
|---|---|---|---|---|---|
| `cloud_gateway_service/data/gateway.db` | `cloud_inbound_events=0`, `rate_limit_hits=7`, `gateway_audit_logs=2` | Gateway Relay State | Archive existing file & initialize clean `gateway.db` | `COUNT(*) = 0` on inbound events & audit logs | Restore archived `gateway.db` |
| `storage/tenants/` | `51` tenant UUID subdirectories (`0` stored files) | Tenant File / Attachment Storage | Archive/clean empty legacy UUID folders (preserve `storage/tenants/` root) | `0` leftover legacy UUID directories | N/A (empty) / Archive copy if any file appears before cutover |
| `connector_config.json` & `.env` | Present on workstation | Local Runtime Credentials | **Inspect & rotate legacy tokens (`cloud_sync_token`, WhatsApp/Meta tokens) ONLY on explicit approval**; never expose in Git | `.env` valid for clean owner setup | Previous config backed up offline |
| `backups/portal_accounting_backup_*.db` (`13` files) | Verified `OK`, `0` FK violations | Historical Business Snapshots | **DO NOT DELETE** — move to cold offline `archives/` vault outside active `backups/` rotation so `/api/backup/list` doesn't surface old Niti snapshots in clean SaaS | Active `backups/` contains only clean-start snapshots; historical snapshots preserved offline | Direct copy back from offline `archives/` |
| `portal_accounting.db.bak`, `portal_accounting.db.phase0_backup_20261106` | Legacy pre-multi-tenant snapshots | Historical Business Snapshots | Move out of active repo root into cold `archives/` vault (or keep quarantined outside runtime scope) | Zero legacy `.db.*` files in active runtime root | Direct file restore |
| `cloud_gateway_service/test_data/`, `scratch/` | Test artifacts (`phase10_*`, etc.) | Dev/Test Artifacts | Clean test SQLite artifacts cleanly without touching `docs/` or code | Zero test DB pollution in runtime directories | Re-run test suites to regenerate |

---

## 3. System Configuration Preserved vs Cleared Business Data

**Preserved Intact (Code, Engines & System Structure):**
- All `39` root backend JS modules (`server.js`, `db.js`, `auth.js`, `cryptoUtils.js`, `accountingEngine.js`, `gstEngine.js`, `invoicePrintEngine.js`, `tenantManager.js`, `tenantDb.js`, `platformControl.js`, `saasBilling.js`, `accountingConnectors.js`, `universalSyncEngine.js`, `tally*.js`, `whatsapp*.js`, `facebookService.js`, `gbpService.js`, `automation.js`, `backup_db.js`).
- Frontend SPA (`public/index.html`, `public/app.js`, `public/styles.css`), `cloud_gateway_service/`, `migrations/`, `scripts/create_platform_admin.js`, `package.json`, `Dockerfile`, `railway.json`, `.env.production.example`.
- Role hierarchy (`staff` < `manager` < `admin` + Tier-1 `platform_role = 'platform_admin'`), scrypt password hashing + salt, session expiry, lockout, HMAC-SHA256 fail-closed webhooks, AES-256-GCM encryption (`enc::`), and SQLite double-entry immutability triggers.
- Subscription catalog (`starter`, `growth`, `enterprise` with monthly & annual pricing in `SAAS_PLAN_CATALOG`) and GST billing calculator (`SAC 998314`, 18% CGST/SGST vs IGST).

**Removed Completely:**
- Tenants `id=2, 3, 4` (`niti-entity`, `niti-entity-2`, `niti-entity-3`), all `4` legacy users, all `17` customers, `4` sales, `5` journals / `21` lines, `78` legacy shop services, `350` WhatsApp messages, `775` tenant audit logs, all `138` webhook dedup events, `35` Tally vouchers, `25` sync queue items, and `51` orphaned `storage/tenants/` UUID folders.

---

## 4. Architecture Design: First-Owner Bootstrap & Lifetime Free Entitlement (Task 3)

### 4.1 Security Principles
- **Zero Hardcoded Passwords:** Never insert `admin123`, `staff123`, or environment-static passwords in code or SQL seeds.
- **Explicit Separation Between Platform Control & Tenant Business Usage:**
  - Owner receives a Tier-1 `platform_admin` account (`users.platform_role = 'platform_admin'`).
  - If the Owner also runs their own business workspace (e.g., NITI ENTITY on the SaaS platform), that workspace receives its own isolated `tenant_id` linked with an explicit **Lifetime Free** entitlement — while other customers' tenants remain isolated behind consent-gated Support Grants (`tenant_support_grants`).

### 4.2 First-Owner Bootstrap Workflow (When `platform_admin` Count = 0)
1. **CLI Operator Bootstrap (Preferred for Mode A & Initial Server Setup):**
   - Enhance `scripts/create_platform_admin.js` (or new `scripts/bootstrap_owner.js`) to accept interactive masked stdin prompt or one-time environment setup (`--username`, `--password` / stdin), enforce `validatePasswordStrength()`, hash with `scrypt` (`64`-byte + `16`-byte random salt), create `platform_admin` (`tenant_id = 1`, `platform_role = 'platform_admin'`), and optionally provision the Owner's private Business Workspace with **`lifetime_free`** entitlement.
2. **Optional Browser First-Run Owner Setup Screen (If Enabled Strictly When `COUNT(platform_admin) === 0`):**
   - Guarded by a cryptographically random one-time bootstrap setup token generated at clean startup (printed once in startup terminal / protected `.bootstrap_token` file with `15`-minute expiry and single-use invalidation).
   - Once any `platform_admin` exists in `users`, the owner bootstrap route permanently returns `403 / 410 ALREADY_INITIALIZED`.
3. **Owner Entitlement Schema Extension (Requires Approved DB Migration in Phase 2):**
   - Extend `tenant_subscriptions` (currently `plan_code`, `billing_cycle`, `status`, `seat_limit`, `branch_limit`, `trial_ends_at`, `current_period_end`) with:
     - `is_lifetime_free INTEGER NOT NULL DEFAULT 0`
     - `entitlement_source TEXT NOT NULL DEFAULT 'standard'` (`'owner_grant' | 'standard' | 'promo'`)
     - Allow `status = 'lifetime_free'` and `billing_cycle = 'lifetime'` on explicit owner grant.
   - Update `getEffectiveSubscriptionState()` and `enforceSubscriptionStanding()` in `saasBilling.js` so `is_lifetime_free === 1` AND `status === 'lifetime_free'`:
     - Never expires to `past_due` or `expired`.
     - Grants unrestricted features (`seat_limit` / `branch_limit` uncapped or high tier) with zero recurring invoices (`createBillingCheckout` blocked/unnecessary for lifetime-free workspaces).
     - **Tamper-Proof:** Cannot be set via public `/api/auth/register` or tenant `/api/tenant/billing/*` endpoints — only via CLI bootstrap or verified `platform_admin` action (with `platform_audit_logs` trail).

---

## 5. Architecture Design: Paid Customer Onboarding & Enforcement (Task 4)

1. **Strict Customer Entitlement Policy:**
   - Every customer business registered via self-serve onboarding (`/api/auth/register` / `provisionTenant()`) starts cleanly in `status = 'trial'` (configurable trial duration, e.g., `14` days default — or `0`-day immediate payment required if configured via platform policy `REQUIRE_UPFRONT_PLAN=true`) with selected plan (`starter`, `growth`, `enterprise`) and billing cycle (`monthly` or `annual`).
   - Configurable plans remain driven by `SAAS_PLAN_CATALOG` (and future DB-backed plan pricing table managed by `platform_admin`).
2. **Fail-Closed Server-Side Enforcement (`enforceSubscriptionStanding` in `saasBilling.js` + `server.js`):**
   - Every tenant write API (`POST`, `PUT`, `PATCH`, `DELETE`) checks `getEffectiveSubscriptionState(rawDb, tenantId)`.
   - Automatically transitions expired trials (`trial_ends_at <= now`) -> `'expired'` and lapsed paid periods (`current_period_end <= now`) -> `'past_due'`.
   - Returns **`402 SUBSCRIPTION_REQUIRED`** on all operational writes when `status IN ('expired', 'past_due', 'cancelled', 'suspended')`, while intentionally keeping `/api/auth/*`, `/api/tenant/billing/*`, and `/api/tenant/export-workspace` (`GET`) accessible so customers can pay or export their own data.
   - Enforce seat (`users`) and branch (`tenant_branches`) limits server-side on creation.
   - **Real Payments Safety Lock:** Keep `LIVE_PAYMENTS_ENABLED=false` (`sandbox` gateway mode only) until Razorpay/payment KYC, `RAZORPAY_KEY_SECRET`, and `BILLING_WEBHOOK_SECRET` are explicitly approved.
3. **UX Simplicity + Advanced Accounting Separation (Product Alignment):**
   - Default customer dashboard and navigation present a **Simple Business Mode** (`Quick Bill`, `Customers`, `Purchases & Expenses`, `GST Summary`, `Payments`) tailored for non-technical shop owners.
   - **Advanced Accounting Mode** (`Manual Journals`, `Contra Vouchers`, `Credit/Debit Notes`, `Chart of Accounts`, `Financial Period Locks`, `Trial Balance / Balance Sheet`, `TallyPrime / ERP Connectors`) stays cleanly organized under an expandable **Advanced Accounting & Connectors** workspace toggle — preserving full double-entry integrity under the hood for both modes.

---

## 6. Recovery & Rollback Plan

If the clean-start initialization fails verification or needs to be reverted:
1. Stop `server.js` (`Port 3300`).
2. Move the failed/new `portal_accounting.db` (`-wal`/`-shm`) out to `scratch/failed_reset_<timestamp>/`.
3. Copy the SHA-256-verified cold archive `archives/pre_clean_start_<timestamp>/portal_accounting.db` back to `portal_accounting.db`.
4. Verify `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, and row counts match pre-reset baseline (`4` tenants, `17` customers, `4` sales, `5` journals).
5. Restart `server.js`. **Time-to-Recover (RTO): < 2 minutes; Data Loss (RPO): Zero.**

---

## 7. Pre-Execution Verification Checklist (Run Only After Explicit Owner Approval)

After executing the approved clean reset script:
1. `PRAGMA integrity_check` returns `ok` and `PRAGMA foreign_key_check` returns `[]`.
2. Double-entry SQLite triggers (`trg_je_post_balance_check`, `trg_jl_immutable_delete`, `trg_jl_immutable_update`) exist in `sqlite_master`.
3. `tenants` has no legacy `niti-entity` rows (`0` customer/sales/journal/lead/message rows).
4. `storage/tenants/` has `0` stale UUID folders.
5. `users` has `1` verified `platform_admin` created via interactive bootstrap (zero default passwords).
6. Regression tests run against an isolated copy confirm: unauthenticated `/api/* -> 401`, customer trial expiry `-> 402`, owner `lifetime_free` stays active without billing block, and customer `staff/admin` cannot escalate to `platform_admin` or set `is_lifetime_free`.
