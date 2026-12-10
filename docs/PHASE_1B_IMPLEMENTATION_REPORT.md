# PHASE 1B — PLATFORM ADMIN CONSOLE & USER EXPERIENCE REPORT

**Branch:** `stabilization/phase1-forensic-audit`  
**Pre-Phase 1B Backup:** `backups/source_phase1B_20261209/` (`server.js.bak`, `saasBilling.js.bak`, `public/index.html.bak`, `public/app.js.bak`, `portal_accounting_pre_phase1B.db` — `integrity = ok`)  
**Safety Compliance:** Live `portal_accounting.db` (`NitiEntity` id=1, `NitiEntity_biz` id=2, `NITI ENTITY` tenant_id=2 `lifetime_free`), `.owner_bootstrap_token` absent, `public_registration_enabled = 0`, `LIVE_PAYMENTS_ENABLED=false`, and TallyPrime disconnected state remain strictly preserved.

---

## 1. Files Changed Across Phase 1A + Phase 1B (`git diff --stat`)

```text
 auth.js           |  14 +-
 public/app.js     | 720 ++++++++++++++++++++++++++++++++++++++++++++++++++++--
 public/index.html | 277 +++++++++++++++++++--
 saasBilling.js    |  80 ++++--
 server.js         |  90 ++++++-
 5 files changed, 1102 insertions(+), 79 deletions(-)
```

| Section | Files Modified | Implemented Changes |
|---|---|---|
| **A. Platform Admin Console & Role Separation** | `public/index.html`, `public/app.js` | Added Monthly/Yearly Plan Pricing & Limit Editor (`PUT /api/platform/plans/:code`), Free Trial & Public Registration Policy controls (`PUT /api/platform/billing-settings`, public signup unchecked/disabled by default), Controlled Pilot Onboarding panel (`POST /api/platform/tenants`), and Isolated Restore Verification Drill (`POST /api/platform/backups/verify-restore`). Tagged business sidebar/header items `[data-business-only="true"]` so `platform_admin` (`NitiEntity`) sees only Tier-1 SaaS Control Plane & Sign Out cleanly. |
| **B. Password Management & SMTP Readiness** | `saasBilling.js`, `server.js`, `public/index.html`, `public/app.js` | Built Forgot Password (`#auth-forgot-panel`) and Reset Password (`#auth-reset-panel`) UI flows wired to `/api/auth/forgot-password` and `/api/auth/reset-password`; guarded `createPasswordResetToken` against ambiguous cross-tenant username collisions; added `getSmtpReadiness()` (`smtpConfigured` status surfaced without credentials); never leaks raw `prt_` tokens or passwords in normal runtime logs or HTTP bodies. |
| **C. Dedicated Simple Mode Screens** | `public/index.html`, `public/app.js` | Added `#simple-dedicated-view` with `"Back to My Business"` (`#btn-simple-back-home`) and dedicated plain-English views + actions for **My Bills**, **My Customers**, **My Suppliers**, **My Products**, **My Stock**, **My Reports**, and **My GST**. Updated sidebar Simple tab routing (`switchTab`) and Home buttons/cards so users stay in Simple Mode rather than dropping into legacy Advanced screens, while keeping Advanced View accessible via `#btn-ui-mode-toggle`. |
| **D. Accounting Interface Separation (Built-In Mode)** | `public/index.html`, `public/app.js` | Tagged `#tally-status-pill`, `Sync Masters`, `Sync Tally`, and `#adv-tally-health-card` with `[data-tally-indicator="true"]`; added `isBuiltInAccountingWorkspace()` & `applyExternalAccountingUiVisibility()` hiding all Tally status indicators and `/api/sync/health` polling for `built_in` / `universal` workspaces while showing `#adv-builtin-accounting-card` (**Built-In Double-Entry Accounting Engine Active Native**). External connector modules remain intact for future phases. |

---

## 2. Database Changes

- **Phase 1B schema impact:** Zero destructive or new migrations beyond Phase 1A's additive column `public_registration_enabled INTEGER NOT NULL DEFAULT 0` on `saas_platform_settings` (`id = 1`).
- **Live DB Read-Only Post-Check:**
  - `PRAGMA integrity_check`: `ok` (`fkViolations: 0`)
  - `users`: `id=1 NitiEntity (platform_admin)`, `id=2 NitiEntity_biz (tenant_id=2 admin)`
  - `tenants`: `id=1 starter-template (template)`, `id=2 niti-entity (NITI ENTITY, active)`
  - `tenant_subscriptions` (`tenant_id=2`): `enterprise`, `lifetime`, `lifetime_free`, `is_lifetime_free=1`, `entitlement_source='owner_grant'`, `payment_mode='owner_exempt'`
  - `saas_platform_settings` (`id=1`): `free_trial_enabled=1`, `default_trial_days=14`, `renewal_reminder_days=5`, `public_registration_enabled=0`

---

## 3. Automated Suites & End-to-End Browser Test Results

| Verification | Result | Notes |
|---|---|---|
| `verify_phase1b_sectionA.js` | **6/6 PASS** (`EXIT=0`) | JS syntax, Plan Pricing editor, Trial & `public_registration_enabled=0`, Controlled Onboarding (`201` vs public `403`), Isolated Restore Drill (`OK`), Business Admin blocked `403` |
| `verify_phase1b_sectionB.js` | **4/4 PASS** (`EXIT=0`) | Forgot/Reset UI IDs, `smtpConfigured: false` & zero `prt_` token leak, expired token `400`, strong reset (`200`), prior session revocation (`401`), single-use replay block (`400`) |
| `verify_phase1b_sectionC.js` | **2/2 PASS** (`EXIT=0`) | Simple Mode UI elements & all 7 backend endpoints (`/api/sales`, `/api/khata`, `/api/supplier-khata`, `/api/purchases`, `/api/services?format=full`, `/api/items/stock-adjust`, `/api/daybook`, `/api/accounting/profit-loss`, `/api/reports/gst`) |
| `verify_phase1a_registration_security.js` | **12/12 PASS** (`EXIT=0`) | All Phase 1A auth, login default, `403 PUBLIC_REGISTRATION_DISABLED`, isolation & fail-closed checks |
| `verify_phase1_7_hardening.js` | **10/10 PASS** (`EXIT=0`) | Cross-tenant journal reversal `404`, daybook delete `404`, SRI & TB checks |
| `verify_phase3_accounting.js` | **20/20 PASS** (`EXIT=0`) | Double-entry invariants, statements, closed periods, DB triggers |
| `verify_phase4_connectors.js` | **32/32 PASS** (`EXIT=0`) | AES connector secrets, queues, CSV/IIF/GSTR-1 exports, staff RBAC |
| `verify_phase5_platform.js` | **41/41 PASS** (`EXIT=0`) | Platform governance, seat/branch quotas, support grants, suspension/retention |
| `verify_phase6_commercial.js` | **18/18 PASS** (`EXIT=0`) | Trial expiry `402`, GST SaaS invoice, HMAC replay, DR restore drill |
| `verify_predeploy_audit.js` | **PASS** (`EXIT=0`) | Docker exclusions & isolated restore verification |
| **Chromium Browser E2E (`http://localhost:3380`)** | **PASS (`0` console errors, `0` HTTP >=400)** | Verified Desktop (`1280x800`) & Mobile (`390x844`): Cold Sign In, Forgot/Reset Password UI, `NitiEntity` Platform Console (`Verify Restore Drill`, Plan `499->549`, Pilot Onboarding `"Meghalaya Crafts"`), `NitiEntity_biz` Simple Mode across all 7 dedicated screens (`Test Brass Lamp`, stock `1->2`, supplier `"Assam Suppliers"`, New Sale `₹250` -> `My Bills`, `My Reports`, `My GST`), Advanced View showing `#adv-builtin-accounting-card` with `#tally-status-pill` / `Sync Tally` / `#adv-tally-health-card` hidden and `0` `/api/sync/health` network requests. Host-verified screenshot: `browser_evidence/a4e6ca8b-805d-4f06-92bd-50b451aae061/final_step_55.png`. |

---

## 4. Minor Observations & Remaining Risks

1. **Mobile Branch Selector Clipping (`390x844`):** On very narrow phones (`390px`), `#top-branch-switcher` inside the top command bar extends horizontally past `390px` (`x=361.2..433.5`) within its clipped header container (`0` page horizontal scroll, cosmetic header polish for Phase 2).
2. **SMTP Dispatch Not Yet Wired:** Forgot/Reset Password UI and single-use tokens work end-to-end, but automated email delivery requires configuring `SMTP_*` environment variables and a mail sender (`Phase 7` / deployment).
3. **External Accounting & Live Payments Disabled:** TallyPrime (`Port 9000`), live Zoho/QBO/Xero APIs, and `LIVE_PAYMENTS_ENABLED=false` remain intentionally inactive.
4. **CDN Self-Hosting:** Tailwind Play CDN (`cdn.tailwindcss.com`) and dynamic Phosphor CSS stylesheets remain external until self-hosted in `public/vendor/`.
