# SAAS SUBSCRIPTION IMPLEMENTATION REPORT

**Module:** `saasBilling.js` + Tier-1 Controls (`server.js`, `platformControl.js`, `tenantManager.js`)  
**Live Payment Gateway Status:** **LOCKED IN SANDBOX (`LIVE_PAYMENTS_ENABLED=false`)** — zero real charges or live gateway keys active.  

---

## 1. Subscription & Entitlement Model

| Entitlement / State | Server-Side Behavior | Expiry / Enforcement |
|---|---|---|
| **Owner Lifetime Free** (`is_lifetime_free=1`, `status='lifetime_free'`) | Granted exclusively via `bootstrapFirstOwner` CLI/bootstrap or `platform_admin` `grantOwnerLifetimeEntitlement`. Rejected if attempted via public registration or self-serve billing routes. | Never expires; exempt from recurring billing invoices & `402` blocks. |
| **Customer Free Trial** (`status='trial'`) | Activated on ordinary onboarding when `saas_platform_settings.free_trial_enabled = 1` (default `14` days, configurable by Platform Owner). | Auto-transitions to `'expired'` when `trial_ends_at <= now`. |
| **Trial Disabled Mode** (`free_trial_enabled = 0`) | Configurable by Platform Owner via `PUT /api/platform/billing-settings`. New customer workspaces start in `'past_due'` requiring plan checkout. | Blocks write operations (`402 SUBSCRIPTION_REQUIRED`) until paid/activated. |
| **Paid Active Plan** (`status='active'`) | Activated via verified HMAC payment webhook (`POST /api/billing/webhook`) on `monthly` or `annual` billing cycle; generates printable GST tax invoice (`SAC 998314`, 18% CGST+SGST vs IGST). | Auto-transitions to `'past_due'` upon `current_period_end <= now`. |
| **Expired / Past Due / Cancelled / Suspended** | Enforced server-side across all operational write endpoints (`POST`/`PUT`/`PATCH`/`DELETE`) via `enforceSubscriptionStanding()`. | Returns `402 SUBSCRIPTION_REQUIRED` while preserving `GET /api/tenant/export-workspace` and `/api/tenant/billing/*`. |

---

## 2. Configurable Plan Catalog & Renewal Reminders

- **DB Tables Added:** `saas_plan_configs` (stores `monthly_price_inr`, `annual_price_inr`, `seat_limit`, `branch_limit`, `trial_days`, `is_active` for `starter`, `growth`, `enterprise`) and `saas_platform_settings` (`free_trial_enabled`, `default_trial_days`, `renewal_reminder_days`).
- **Owner Management Endpoints (`platform_admin` only):**
  - `GET /api/platform/billing-settings`
  - `PUT /api/platform/billing-settings` (enable/disable trial, configure trial days and reminder window)
  - `PUT /api/platform/plans/:code` (reconfigure monthly/annual pricing and seat/branch limits without code edits)
- **Public Plan Lookup:** `GET /api/plans` serves live active plans without activating real payments.
- **Renewal Reminder Hook:** `getEffectiveSubscriptionState()` evaluates `renewal_reminder` (`dueSoon`, `daysRemaining`, plain-English message) surfaced cleanly on `/api/analytics/dashboard` (`#simple-sub-banner`).
