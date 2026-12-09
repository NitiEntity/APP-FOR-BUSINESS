# PHASE 1.6 — SAAS BILLING & SECURITY REPORT

**Scope:** `saasBilling.js`, `platformControl.js`, `server.js` billing routes & isolated commercial audit (`verify_phase1_6_audit.js` + `verify_phase6_commercial.js`)  
**Payment Gateway Mode:** **`LIVE_PAYMENTS_ENABLED=false` (Sandbox Only — Live Razorpay NOT enabled or live-tested)**  

---

## Verification Matrix

| # | Test Name | Expected Result | Actual Result | Pass / Fail | Evidence | Risk Level | Remaining Action |
|---|---|---|---|---|---|---|---|
| 1 | Configurable plan pricing (`PUT /api/platform/plans/:code`) | `platform_admin` updates monthly/annual prices persisted in `saas_plan_configs` | Growth updated to `₹1599/mo`, `₹15990/yr`; `/api/tenant/billing/summary` returned updated pricing | **PASS** | `verify_phase1_6_audit.js` | Low | Owner configures final commercial INR/USD prices later |
| 2 | Configurable free trial (`PUT /api/platform/billing-settings`) | Toggling `free_trial_enabled` controls onboarding initial status (`trial` vs `past_due`) | Disabled trial -> Freelancer onboarded as `past_due`; re-enabled `14d` -> Beta onboarded as `trial` | **PASS** | `verify_phase1_6_audit.js` + `verify_phase1_5_clean_start.js` | Low | None |
| 3 | Monthly & Annual GST invoicing (`SAC 998314`, 18%) | Checkout creates pending invoice with CGST+SGST/IGST math in sandbox | Annual Growth invoice created (`HTTP 201`), printable tax invoice verified (`PAID`) | **PASS** | `verify_phase1_6_audit.js` + `verify_phase6_commercial.js` (`18/18`) | Low | None |
| 4 | Subscription expiry & server-side enforcement | Expired trials/lapsed plans reject operational writes with `402 SUBSCRIPTION_REQUIRED` | Write rejected (`HTTP 402`), while `GET /api/tenant/export-workspace` stays `200` | **PASS** | `verify_phase6_commercial.js` + `verify_phase1_5_clean_start.js` | Low | None |
| 5 | Renewal reminder evaluation | When `daysRemaining <= renewal_reminder_days`, `dueSoon: true` surfaces | With 3d left (threshold 5d): `dueSoon: true`, `"Your plan ends in 3 day(s)..."` | **PASS** | `verify_phase1_6_audit.js` | Low | Optional: add automated email reminder cron once SMTP configured |
| 6 | Fail-closed billing webhook & replay protection | Missing/bad HMAC -> `401`; valid HMAC -> `200` + idempotent replay guard | Invalid sig -> `HTTP 401`, valid HMAC -> `HTTP 200` activating annual sub & deduping replay | **PASS** | `verify_phase1_6_audit.js` + `verify_phase6_commercial.js` | Low | Live Razorpay KYC & production webhook test pending Phase 2+ approval |
| 7 | Server-side seat, branch & module enforcement | Plan limits (`403 SEAT_LIMIT_REACHED`) & industry modules enforced on server | Enforced cleanly (`403`) in Phase 5 (`41/41`) & Freelancer `inventory_stock=false` | **PASS** | `verify_phase5_platform.js` + `verify_phase1_5_clean_start.js` | Low | None |
| 8 | Tenant suspension & reactivation | Suspending kills sessions immediately (`401`); reactivating restores login (`200`) | `susp=200`, `apiAfterSusp=401`, `react=200`, `relogin=200` | **PASS** | `verify_phase1_6_audit.js` | Low | None |
| 9 | Sandbox safety lock (`LIVE_PAYMENTS_ENABLED=false`) | `livePaymentsEnabled` must remain `false` | `livePaymentsEnabled: false` verified across live and isolated environments | **PASS** | `verify_phase1_6_audit.js` | **Notice** | **Do NOT claim Razorpay production-ready without authorized live gateway test + KYC** |
