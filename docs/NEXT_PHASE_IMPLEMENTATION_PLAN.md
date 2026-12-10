# NEXT PHASE IMPLEMENTATION PLAN — PHASE 1: CORE PLATFORM LOCK, PLATFORM ADMIN CONSOLE & AUTH HYGIENE

**Selected Highest-Priority Phase:** **Phase 1 (Core Platform & Security)**  
**Why Now:** First-Owner (`NitiEntity` / `NITI ENTITY`) setup just succeeded, and **public registration must remain disabled** while the core product is developed and tested privately. Inspecting live code revealed that unauthenticated `/` still defaults to `"Create Business Workspace"` (`needsBootstrap: true`), `POST /api/tenants/register` is open to the public, Platform Admin lacks UI controls for plan pricing/trial/registration toggles/restore drills, Forgot/Reset Password has no UI, and active test suites are scattered outside a versioned `tests/` runner.

---

## 1. Strict Safety & Non-Goals Guarantee

- **Preserve live `portal_accounting.db`:** Use **idempotent additive** schema updates (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS` pattern via `PRAGMA table_info`) — **no** resets, **no** deletion of `NitiEntity` (`id=1`), `NITI ENTITY` (`id=2`), `NitiEntity_biz`, or `lifetime_free` entitlement.
- **Keep TallyPrime disconnected:** Keep `accounting_software='universal'`, `auto_sync_enabled=0`; do not initiate Tally Port `9000` connections.
- **Keep payments disabled:** `LIVE_PAYMENTS_ENABLED=false`.
- **Keep public registration disabled by default:** Set `public_registration_enabled = 0` after migration so unauthenticated users cannot self-register unless Platform Admin explicitly enables it or provisions a tenant from the console.
- **Do not deploy publicly or rotate production keys.**

---

## 2. Exact File Changes Planned

### A. Backend Registration Lock & `needsBootstrap` Fix (`auth.js`, `platformControl.js`, `server.js`)
1. **`platformControl.js` (`ensurePlatformSchema`, `getPlatformBillingConfig`, `updatePlatformBillingConfig`, `provisionControlledTenant`):**
   - Add integer column `public_registration_enabled INTEGER NOT NULL DEFAULT 0` to `saas_platform_settings` (idempotent `PRAGMA table_info` check).
   - Expose `public_registration_enabled` (`Boolean`) cleanly via `getPlatformBillingConfig` and updatable via `updatePlatformBillingConfig` (`PUT /api/platform/billing-settings` — strictly `platform_admin` only).
   - Add `POST /api/platform/tenants` (strictly `platform_admin` only) wrapping `provisionTenant` so **Platform Admin (`NitiEntity`)** can onboard private pilot workspaces even when public registration is turned OFF!
2. **`auth.js:122-135` (`needsBootstrap`):**
   - Update `needsBootstrap(db)` to check solely whether any active admin (`COUNT(*) FROM users WHERE is_active = 1 AND role = 'admin'`) exists AND return `false` once `NitiEntity` / `NitiEntity_biz` exists (`needsBootstrap: false`).
   - Add `publicRegistrationEnabled` boolean from `saas_platform_settings` to `GET /api/auth/me` (`server.js:1054-1068`).
3. **`server.js:539, 542, 967-993` (`POST /api/tenants/register`, `POST /api/auth/bootstrap-register`):**
   - Enforce gate at top of handler: read `getPlatformBillingConfig(rawDb).public_registration_enabled`. When `false`, reject unauthenticated requests with **`HTTP 403 PUBLIC_REGISTRATION_DISABLED`** `{ success: false, code: 'PUBLIC_REGISTRATION_DISABLED', error: 'Public self-registration is currently disabled. Contact Platform Administrator.' }`.
   - Maintain an explicit env override check ONLY if needed for isolated automated test suites (`process.env.ALLOW_TEST_PUBLIC_REG === '1'` or tests enabling it via `PUT /api/platform/billing-settings` using `platform_admin`!). *Prefer enabling via `PUT /api/platform/billing-settings` in tests so production code never has test backdoors!*

### B. Complete Platform Admin Console UI (`public/index.html`, `public/app.js`)
1. **`public/index.html` (`#tab-platform-admin`, lines `4850-4930`):**
   - Add **Platform Registration & Trial Controls** card:
     - Checkbox/toggle: `Allow Public Self-Registration` (`public_registration_enabled`)
     - Checkbox/toggle: `Enable Free Trial for New Tenants` (`free_trial_enabled`) + numeric inputs (`default_trial_days`, `renewal_reminder_days`)
     - Save button calling `PUT /api/platform/billing-settings`.
   - Add **Create Controlled Business Workspace** modal/panel for `NitiEntity` (`POST /api/platform/tenants`) so you can onboard test/pilot businesses privately while public signup stays OFF.
   - Add **Plan Pricing & Limits Editor** table (`starter`, `growth`, `enterprise` monthly/annual INR, seat/branch limits) calling `PUT /api/platform/plans/:code`.
   - Add **Backup Restore Verification Button** calling `POST /api/platform/backups/verify-restore` and rendering exact `integrity / fkViolations / balanced` output without showing customer data.
2. **`public/app.js` (`loadPlatformConsole`, lines `9911-10025`):**
   - Wire `GET /api/platform/billing-settings`, save handlers, plan pricing edit handler, controlled tenant creation form, and restore drill UI.
   - Ensure **Auth Gate (`showAuthGate` / `/api/auth/me`)** hides the `"Create Business Workspace"` registration tab whenever `publicRegistrationEnabled === false`, defaulting cleanly to **Sign In**!

### C. Password Reset UI & Tally Noise Reduction (`public/index.html`, `public/app.js`, `server.js`)
1. **Forgot / Reset Password UI (`public/index.html:7873-7919`, `public/app.js`):**
   - Add `"Forgot password?"` view inside `#auth-gate-overlay` calling `POST /api/auth/forgot-password` and token-entry form calling `POST /api/auth/reset-password`. Document clearly that when `SMTP_HOST` is unconfigured, recovery tokens require out-of-band Platform Admin assistance (never returned in HTTP response).
2. **Tally Disconnect Quieting (`public/app.js`, `server.js:398-414`):**
   - Verify `server.js:404` (`WHERE t.status = 'active' AND (ts.auto_sync_enabled = 1 OR ts.accounting_software != 'universal' OR ts.accounting_mode != 'built_in')`) skips `NITI ENTITY` cleanly.
   - On frontend (`public/app.js`), hide Tally status badges, `/api/sync/health` alert banners, and `Sync Tally` cards whenever `currentTenantContext?.tenant?.accounting_mode === 'built_in'` or `accounting_software === 'universal'`, even in **Advanced Accounting** view!

### D. Repository & CI Test Hygiene (`package.json`, `tests/`)
1. Promote active Phase 1.5, 1.6, 1.7, 3, 4, 5, 6, and pre-deploy verification scripts into committed `tests/` scripts (updating `verify_phase1_security.js` / `verify_phase2_multitenancy.js` or creating clean modular suites matching the multi-tenant Clean-Start architecture, and keeping `tests/` isolated with disposable DB copies).
2. Wire `"test": "node tests/run_all.js"` into `package.json`.
3. Update `.gitignore` / `.dockerignore` or archive historical `*.bak` / `*.leadgen_phase*_bak` clutter safely (only after verifying zero runtime references!).

---

## 3. Verification & Test Plan (Isolated DB Only)

Before any commit of Phase 1 implementation:
1. **Public Registration Lock Tests:**
   - Unauthenticated `GET /api/auth/me` on live DB returns `"needsBootstrap": false`, `"needsOwnerBootstrap": false`, `"publicRegistrationEnabled": false`.
   - `POST /api/tenants/register` and `POST /api/auth/bootstrap-register` return `HTTP 403 PUBLIC_REGISTRATION_DISABLED` by default.
   - Browser visiting `/` lands cleanly on **Sign In** (Registration tab hidden).
2. **Platform Admin Control Tests:**
   - Logging in as `NitiEntity` (`platform_admin`) creates a test business via `POST /api/platform/tenants` (`201`), updates plan prices (`PUT /api/platform/plans/growth`), toggles `public_registration_enabled` (`200`), and runs `POST /api/platform/backups/verify-restore` (`integrity: "ok"`).
   - Ordinary business admin (`NitiEntity_biz`) gets `HTTP 403` on all `/api/platform/*` routes.
3. **Auth Recovery & Regression Tests:**
   - Forgot-password UI + Reset-password flow invalidates old sessions without exposing tokens in logs or responses.
   - Tally UI badge stays hidden for `NITI ENTITY` (`built_in` / `universal`) in both Simple and Advanced views; `0` Tally HTTP calls made.
   - Full `tests/run_all.js` suite (`100%` pass) + isolated Chromium desktop/mobile verification.
4. **Rollback Plan:**
   - Backup `portal_accounting.db`, `server.js`, `auth.js`, `platformControl.js`, `public/index.html`, and `public/app.js` prior to edits (`backups/pre_next_phase_1/`). Database change is single additive column `public_registration_enabled DEFAULT 0`; rollback requires only `git revert` or restoring backed-up JS/HTML files without touching user/tenant rows.
