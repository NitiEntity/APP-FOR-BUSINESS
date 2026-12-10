# PHASE 1A — REGISTRATION SECURITY & LOGIN FLOW REPORT

**Branch:** `stabilization/phase1-forensic-audit`  
**Pre-Edit Recoverable Backup:** `backups/source_phase1A_20261209/` (`auth.js.bak`, `saasBilling.js.bak`, `server.js.bak`, `public/app.js.bak`, `portal_accounting_pre_phase1A.db` — SHA-256 verified, `snapshotIntegrity = ok`)  
**Safety Compliance:** Live `portal_accounting.db` accounts (`NitiEntity` id=1, `NitiEntity_biz` id=2, `NITI ENTITY` tenant_id=2), Lifetime Free entitlement, passwords, GST config, payment lock (`LIVE_PAYMENTS_ENABLED=false`), and TallyPrime disconnect state were completely preserved. Public registration remains **disabled (`public_registration_enabled = 0`)**.

---

## 1. Files Changed & Exact Behavior Corrected

| File | Summary of Changes | Exact Lines / Functions |
|---|---|---|
| `auth.js` | Fixed `needsBootstrap(db)` so it checks strictly for zero active `admin` or `platform_admin` users (`COUNT(*) === 0`), instead of treating an initialized `NITI ENTITY` installation as uninitialized (`slug != 'niti-entity'`). | `auth.js:118-129` (`needsBootstrap`) |
| `saasBilling.js` | Added idempotent `public_registration_enabled INTEGER NOT NULL DEFAULT 0` to `saas_platform_settings`, added fail-closed `isPublicRegistrationEnabled(rawDb)` (returns `false` if missing/corrupt), added `getPlatformAdminBillingAndSecurityConfig(rawDb)`, kept `getPlatformBillingConfig(rawDb)` free of `public_registration_enabled` so public `/api/plans` never exposes it, and extended `updatePlatformBillingConfig`. | `saasBilling.js:153-246, 670-690` |
| `server.js` | Enforced fail-closed `403 PUBLIC_REGISTRATION_DISABLED` gate + platform audit logging (`PUBLIC_REGISTRATION_BLOCKED`) on `POST /api/tenants/register` and `POST /api/auth/bootstrap-register`; updated `GET /api/auth/me` to return `needsBootstrap: false`, `needsOwnerBootstrap: false`, and `registrationOpen` ONLY when unauthenticated; added Tier-1 Platform Admin routes `GET/PUT /api/platform/registration-settings` and controlled onboarding `POST /api/platform/tenants` (protected by line `776` `platform_role === 'platform_admin'`). | `server.js:153-163, 967-985, 1054-1072, 1375-1415, 1510-1545` |
| `public/app.js` | Updated `showAuthGate(mode, opts)` and `DOMContentLoaded` bootstrap handler so initialized applications always open on `#auth-login-panel` (**Sign In to Business Workspace**) and hide `#auth-mode-tabs` / `"Register New Business"` when public registration is disabled. | `public/app.js:308-360, 541-547` |

### Git Diff Summary
```text
 auth.js        | 14 +++-------
 public/app.js  | 24 ++++++++++++-----
 saasBilling.js | 42 ++++++++++++++++++++++++-----
 server.js      | 83 +++++++++++++++++++++++++++++++++++++++++++++++++++++++---
 4 files changed, 136 insertions(+), 27 deletions(-)
```

---

## 2. Database Changes

- Added one non-destructive column to `saas_platform_settings` via idempotent `PRAGMA table_info` check:
  `ALTER TABLE saas_platform_settings ADD COLUMN public_registration_enabled INTEGER NOT NULL DEFAULT 0`
- Zero existing rows deleted or altered; `id = 1` confirmed with `public_registration_enabled = 0`.
- Zero schema or record changes to `users`, `tenants`, `tenant_subscriptions`, `tenant_settings`, or accounting/CRM tables.

---

## 3. Requirement Verification Matrix (11/11 Requirements Verified + Live DB Check)

| # | Requirement Tested | Result | Actual Observed Evidence |
|---|---|---|---|
| **1** | Existing `NitiEntity` platform admin can log in | **PASS** | Isolated copy test (`verify_phase1a_registration_security.js`): `HTTP 200`, `isPlatformAdmin: true`, `platform_role: 'platform_admin'`. Live DB row (`id=1`, `is_active=1`) untouched. |
| **2** | Existing `NitiEntity_biz` business admin can log in | **PASS** | Isolated copy test (`200`, `tenant_id=2`, `platform_role='none'`, `subscription.status='lifetime_free'`) + live browser `127.0.0.1:3300` confirmed active `NitiEntity_biz` session continued working smoothly after Phase 1A restart (`0` console errors, all API `200`). |
| **3** | Existing owner bootstrap cannot run again | **PASS** | `POST /api/auth/bootstrap-owner` rejected with `HTTP 403`, `code: 'OWNER_ALREADY_INITIALIZED'`. `.owner_bootstrap_token` absent on live host. |
| **4** | Initialized application opens on Sign In | **PASS** | Live `GET /api/auth/me` returned `needsBootstrap: false`, `needsOwnerBootstrap: false`, `registrationOpen: false`. Cold Chromium verification on isolated `http://localhost:3384` (desktop `1280x800` & mobile `390x844`) opened directly on `"Sign In to Business Workspace"` (`#auth-login-panel` visible, `#auth-mode-tabs`/`#auth-tab-btn-bootstrap`/`#auth-onboarding-panel` hidden, `0` console errors, `0` horizontal overflow). |
| **5** | Public tenant registration returns `403` when disabled | **PASS** | Verified on both live `127.0.0.1:3300` and isolated `3385`: `POST /api/tenants/register` -> `HTTP 403 PUBLIC_REGISTRATION_DISABLED`. |
| **6** | Bootstrap registration returns `403` when disabled | **PASS** | `POST /api/auth/bootstrap-register` -> `HTTP 403 PUBLIC_REGISTRATION_DISABLED`. Missing `saas_platform_settings` row also verified failing closed (`HTTP 403`). |
| **7** | Authorized Platform Admin can change setting, left disabled | **PASS** | `NitiEntity` toggled `PUT /api/platform/registration-settings` `{ public_registration_enabled: true }` (`200`), then `{ public_registration_enabled: false }` (`200`), immediately restoring `403` block; left disabled (`0`). |
| **8** | Ordinary business administrators cannot view/change setting | **PASS** | `NitiEntity_biz` blocked (`HTTP 403 PLATFORM_ADMIN_REQUIRED`) on `GET/PUT /api/platform/registration-settings` & `PUT /api/platform/billing-settings`; setting absent from `/api/plans` and authenticated `/api/auth/me`. |
| **9** | Controlled Platform Admin onboarding remains functional | **PASS** | While `public_registration_enabled = 0`, `NitiEntity` created `Pilot Controlled Biz` via `POST /api/platform/tenants` (`HTTP 201`, `trial`, `is_lifetime_free=0`); ordinary business admin rejected (`HTTP 403`). |
| **10** | Tenant isolation & Lifetime Free entitlement remain intact | **PASS** | `Pilot Controlled Biz` saw `0` `NITI ENTITY` customers/sales (`404` on direct sale ID); `NITI ENTITY` billing summary stayed `effective_status: 'lifetime_free'`. |
| **11** | No regression in existing security, accounting, connector, platform & commercial tests | **PASS** | Executed post-edit against isolated DBs: `verify_phase1a_registration_security.js` (`12/12`), `verify_phase1_7_hardening.js` (`10/10`), `verify_phase3_accounting.js` (`20/20`), `verify_phase4_connectors.js` (`32/32`), `verify_phase5_platform.js` (`41/41`), `verify_phase6_commercial.js` (`18/18`), `verify_predeploy_audit.js` (`PASS`). |

---

## 4. Live Database Verification (Read-Only Post-Phase 1A)

- `PRAGMA integrity_check`: `ok`
- `PRAGMA foreign_key_check`: `0` violations
- `.owner_bootstrap_token` file present: `false`
- `users`: exact 2 users (`id=1 NitiEntity platform_admin`, `id=2 NitiEntity_biz tenant_id=2 admin`), hashes/salts untouched
- `tenants`: exact 2 rows (`id=1 starter-template`, `id=2 niti-entity NITI ENTITY active Assam regular_gst gstin_len=15`)
- `tenant_subscriptions` (`tenant_id=2`): `enterprise`, `lifetime`, `lifetime_free`, `is_lifetime_free=1`, `entitlement_source='owner_grant'`, `payment_mode='owner_exempt'`
- `saas_platform_settings` (`id=1`): `public_registration_enabled = 0`, `free_trial_enabled = 1`, `default_trial_days = 14`, `renewal_reminder_days = 5`

---

## 5. Remaining Scope / Next Steps

- **In Scope Later (Not Started in Phase 1A):** Phase 1B UI additions (Platform Admin UI toggle/controlled onboarding form, Forgot/Reset Password UI, hiding Tally status widgets for `built_in` tenants, migrating `scratch/` suites into committed `tests/`).
- **Operational Note:** Because `public_registration_enabled` now defaults to `0`, external self-service business signups will return `403` until `NitiEntity` explicitly enables registration or uses `POST /api/platform/tenants`.
