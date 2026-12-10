# NITI ENTITY BUSINESS CONNECT — MASTER DEVELOPMENT ROADMAP

**Guiding Architecture:** Beginner-first UX on the surface (`Simple Mode`), strict GAAP/GST double-entry engine underneath (`Advanced Accounting`), multi-tenant isolation from SQLite up, `NITI ENTITY` preserved as `lifetime_free`, and external connectors kept disconnected until core commercial SaaS modules are hardened.

---

## Roadmap Overview & Dependencies

```
[Phase 1: Core Platform & Security]
   └──> [Phase 2: Workspace, Onboarding & Branding]
           ├──> [Phase 3: Business Management Modules (Simple + Advanced)]
           ├──> [Phase 4: Universal Accounting Engine Hardening]
           │       └──> [Phase 6: Reports & Analytics]
           ├──> [Phase 5: CRM & Communication]
           └──> [Phase 7: Commercial Subscription & Billing]
                   └──> [Phase 8: External Accounting Integrations (Tally/Zoho/QBO/Xero/Odoo/ERPNext)]
                           └──> [Phase 9: End-to-End Testing & Commercial Release Readiness]
```

---

### Phase 1 — Core Platform & Security Lock *(HIGHEST IMMEDIATE PRIORITY)*
- **Dependencies:** Completed Phase 1.7 + First-Owner (`NitiEntity`) initialized.
- **Scope:**
  - Fix `needsBootstrap()` (`auth.js:122-135`) and add `public_registration_enabled` (`saas_platform_settings`, default `0`) so unauthenticated `/` lands on **Sign In** and `POST /api/tenants/register` / `/api/auth/bootstrap-register` stays closed until explicitly enabled by Platform Admin.
  - Complete **Platform Admin Console UI** (`public/app.js`, `public/index.html`) covering plan pricing (`PUT /api/platform/plans/:code`), trial & public registration toggles (`PUT /api/platform/billing-settings`), controlled invite/admin onboarding of pilot tenants, restore drill UI (`POST /api/platform/backups/verify-restore`), and deletion queue review.
  - Add UI for **Forgot Password / Reset Password** (`public/index.html`, `public/app.js`) wired to `/api/auth/forgot-password` & `/api/auth/reset-password`, plus optional SMTP transport abstraction (`NOOP` when unconfigured, STARTTLS when configured).
  - Decouple Tally background noise: keep TallyPrime disabled for `built_in` tenants and hide Tally-specific UI alerts when `accounting_mode === 'built_in'`.
  - Migrate active test scripts into a versioned `tests/` directory (`npm test`) and quarantine stale legacy `.bak` clutter in a tracked cleanup commit (keeping `portal_accounting.db` and archives untouched).
- **Exit & Test Requirements:** Anonymous `/` defaults to Sign In; `/api/tenants/register` rejects with `403` when `public_registration_enabled = 0`; Platform Admin UI edits plans/settings end-to-end; all `tests/` suites pass `100%` on isolated DB copies.

---

### Phase 2 — Business Workspace, Onboarding & Tenant Branding
- **Dependencies:** Phase 1 complete.
- **Scope:**
  - Add controlled onboarding flow (invite code or Platform Admin-provisioned tenant creation alongside optional public registration toggle).
  - Implement per-tenant **Logo Upload & Branding Storage** under `storage/tenants/<tenant_uuid>/branding/` (`tenant_settings.logo_path`, strict MIME/magic-byte validation + size cap, authenticated tenant-scoped file serving route — zero cross-tenant file reads).
  - Add workspace switcher / multi-company linkage or clean multi-branch UX polish (HO + branches selector in header, state code lookup for all Indian states/UTs beyond Assam).
  - Self-host Tailwind compiled CSS (`public/tailwind.min.css`) & `@phosphor-icons/web` static CSS + `.woff2` fonts in `public/vendor/` so UI works offline and under strict CSP without external CDN risk.
- **Exit & Test Requirements:** Cross-tenant logo/attachment access returns `403/404`; all Indian states auto-resolve GST state codes; `0` external CDN requests required for styling/icons.

---

### Phase 3 — Business Management Modules (Grade-1 Simple UX Parity)
- **Dependencies:** Phase 2 complete.
- **Scope:**
  - Build dedicated beginner-friendly Simple Mode views for every core button so users stay in Grade-1 language instead of falling back into Advanced Accountant screens:
    - **New Sale & My Bills** (reprint, share WhatsApp text, simple return/cancel, overdue reminders).
    - **Add Money Received / Spent** (simple expense categories, attach bill photo in `storage/tenants/<uuid>/receipts/`).
    - **My Customers & My Suppliers** (simple Khata / "Who owes you / Who you owe" cards with one-click payment collection/payout).
    - **My Products, My Stock & Add Stock Purchased** (guided Purchase / Stock-In wizard; cleanly hidden when industry preset disables `inventory_stock`, e.g., `freelancer`, `consultant`, `service_provider`).
  - Fix `<1024px` tablet/mobile sidebar auto-close on tab switch (`switchTab` in `public/app.js`).
  - Pre-configured industry terminology & quick-start checklists across all 12 business types (`shop`, `retail_shop`, `bakery`, `restaurant`, `service_provider`, `freelancer`, `consultant`, `traders_distributors`, `professional_firm`, `agency_marketing`, `manufacturer`, `wholesaler` / `general`).
- **Exit & Test Requirements:** Full Chromium desktop (`1280x800`) + mobile (`390x844`) end-to-end tests verify a beginner user can complete every daily task with `0` technical accounting terms exposed in Simple Mode.

---

### Phase 4 — Universal Accounting Engine Hardening
- **Dependencies:** Phase 3 complete (Simple actions must guarantee exact double-entry postings).
- **Scope:**
  - Audit and standardize remaining legacy routes (`credit/debit notes`, inventory COGS / opening balances, round-off edge cases, multi-rate invoices, financial year closing carry-forward).
  - Allow clean **Opening Balances Import** wizard (Customers, Suppliers, Cash/Bank, Stock, Ledger opening entry dated at FY start, strictly balanced).
  - Enforce server-side `idempotency_key` deduplication on sale/purchase/payment posting to guarantee double-click network retries never post duplicate journals.
  - Ensure Advanced Mode exposes full voucher drill-down (`Journal`, `Contra`, `Receipt`, `Payment`, `Sales`, `Purchase`, `Credit/Debit Note`), period locking UI, and CSV/JSON ledger export.
- **Exit & Test Requirements:** Opening balance + multi-rate GST + FY close + concurrent double-click stress tests maintain `SUM(Dr) === SUM(Cr)` across every transaction (`0` drift).

---

### Phase 5 — CRM, Quotations, Renewals & Communication
- **Dependencies:** Phases 2–3 complete.
- **Scope:**
  - Ensure all CRM views (`Leads`, `Pipeline`, `Follow-ups`, `Quotations -> Convert to Sale`, `Service Requests`, `Renewals`, `Customer Reactivations`) obey `crm_pipeline` module gate, Branch scoping, and Beginner/Advanced presentation cleanly.
  - Complete end-to-end **Quotation -> One-Click Tax Invoice** conversion carrying customer, GST state, items, and journal posting seamlessly.
  - Harden Meta WhatsApp Cloud / Facebook Lead Ads webhook verification UX (tenant webhook URL copy, signature test simulator, dry-run mode before live Meta app credentials).
- **Exit & Test Requirements:** Multi-tenant isolation checks pass for CRM quotations, lead attachments, follow-up reminders, and webhook routing (`X-Webhook-Token` / Meta HMAC); offline simulation suite passes without live Meta tokens.

---

### Phase 6 — Reports & Analytics
- **Dependencies:** Phases 4–5 complete.
- **Scope:**
  - **Simple Mode ("My Business Reports"):** Plain-English profit estimator ("Money In vs Money Out", "Top Selling Items", "Who Owes You", "Monthly GST You Collected vs Paid") + one-click PDF/Print & Accountant Export pack.
  - **Advanced Mode & Accountant Reports:** Trial Balance, Profit & Loss, Balance Sheet, Cash Flow, AR/AP Aging, GSTR-1 JSON, GSTR-3B Summary, HSN Summary, Audit Trail report with filterable date ranges & financial years.
  - Verify mathematical reconciliation between Simple Mode dashboard cards and Advanced P&L / Trial Balance totals so numbers never contradict each other.
- **Exit & Test Requirements:** Automated reconciliation suite proves exact numeric parity across Simple Summary Cards, Advanced P&L, Balance Sheet, Cash Flow, and GSTR-3B tables.

---

### Phase 7 — Commercial Subscription & Billing Activation Prep
- **Dependencies:** Phases 1–6 verified.
- **Scope:**
  - Complete Billing UI (Monthly + **Annual** checkout buttons, plan upgrade/downgrade preview, cancel/reactivate UI, hide checkout panels cleanly on `lifetime_free` NITI ENTITY workspace).
  - Wire automated **SMTP Transactional Mailer** (password recovery emails, trial expiry reminders, GST subscription invoice PDF/HTML receipts).
  - Wire **Automated Off-Site Encrypted Cloud Backup Replication** (`AES-256-GCM` -> R2/S3 with Object Lock WORM + weekly automated restore drill verification).
  - Integrate **Razorpay** (or Stripe/Razorpay dual provider) checkout modal + signature verification; execute sandbox + authorized KYC live ₹1 test before setting `LIVE_PAYMENTS_ENABLED=true`.
- **Exit & Test Requirements:** Verified live/sandbox payment lifecycle (`trial -> pending -> paid active -> webhook replay blocked -> GST invoice printed -> expiry/renewal -> cancellation -> owner lifetime_free unaffected`), verified off-site encrypted backup & restore drill.

---

### Phase 8 — External Accounting Integrations *(Kept Disabled Until Phase 7 Complete)*
- **Dependencies:** Core SaaS stable & Phase 4 accounting model locked.
- **Scope (Explicitly Staged by Provider):**
  - **Stage 8A — TallyPrime Local Windows Agent:** Enable only when tenant explicitly selects `tally`; packaged secure Windows outbound relay (`cloud_gateway_service` + local agent) syncing without exposing ports; live tested against an authorized TallyPrime Port `9000` test company.
  - **Stage 8B — Live Cloud API OAuth2 Adapters:** Implement OAuth2 authorization, token refresh (`cryptoUtils.js` AES vault), and bi-directional/push sync + conflict resolution for **Zoho Books**, **QuickBooks Online**, and **Xero** (`livePushSupported: true` only after sandbox API tests pass).
  - **Stage 8C — Open-Source ERP & Local Interchange:** Add **Odoo** (JSON-RPC/REST) and **ERPNext** (Frappe REST API) adapters; maintain verified CSV/XML/IIF export packs for **BUSY**, **Marg ERP**, and **Vyapar** with accurate capability badges (`FILE_EXPORT_READY`).
- **Exit & Test Requirements:** Each live connector passes mock + live sandbox sync, idempotency, conflict resolution, and duplicate-voucher prevention without mutating historical built-in books.

---

### Phase 9 — End-to-End Testing, PostgreSQL Readiness & Release Readiness
- **Dependencies:** Phases 1–8 complete.
- **Scope:**
  - Optional PostgreSQL adapter migration (for multi-instance horizontal scaling beyond single-node SQLite pilot).
  - Full load testing, penetration/DAST scan, cross-tenant IDOR regression sweep across every endpoint and uploaded file, mobile PWA/responsive QA, Privacy Policy / Terms of Service / DPDPA consent & GST SaaS invoice legal sign-off.
  - Controlled external Pilot (2–5 businesses) before flipping `public_registration_enabled=1` and `LIVE_PAYMENTS_ENABLED=true`.
- **Exit & Test Requirements:** Zero P0/P1 findings, `100%` CI `npm test` pass rate, verified backup restore under simulated cloud host failure, formal commercial Go-Live sign-off.
