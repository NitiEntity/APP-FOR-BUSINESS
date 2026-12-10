# OWNER ACCOUNT SETUP GUIDE

**Security Architecture:** Zero hardcoded passwords; separated Tier-1 `platform_admin` governance and isolated Owner **Lifetime Free** Business Workspace (`is_lifetime_free = 1`, `status = 'lifetime_free'`).  

---

## 1. Option A — Interactive / Command-Line Owner Setup (Recommended)

Run inside `C:\Users\Lenovo\.gemini\antigravity\scratch\portal-tally-accounting` using your own strong password (8+ characters, never commit or share):

### Create BOTH Tier-1 Platform Admin + Your Lifetime-Free Business Workspace
```powershell
node scripts/create_platform_admin.js `
  --username "<your_platform_username>" `
  --password "<YourStrongPassword!>" `
  --name "<Your Full Name>" `
  --email "<your@email.com>" `
  --business "<Your Business Name>" `
  --business-username "<your_biz_username>" `
  --state "Assam" `
  --gst-regime "regular_gst"
```

- **`<your_platform_username>`** logs into the **Tier-1 Platform Administrator Console** (`platform_role = 'platform_admin'`) to manage customer plans, free trial policy, tenant status, audit logs, and system health.
- **`<your_biz_username>`** logs into your private **Business Workspace** (`is_lifetime_free = 1`, `entitlement_source = 'owner_grant'`, `status = 'lifetime_free'`), enjoying unrestricted POS, accounting, GST, CRM, and connectors with **zero recurring billing or expiry**.

---

## 2. Option B — One-Time Secure API Bootstrap (`POST /api/auth/bootstrap-owner`)

- Active **strictly** while `COUNT(users WHERE platform_role = 'platform_admin') === 0` (`needsOwnerBootstrap: true`).
- Protected by a single-use 48-hex cryptographic token stored locally at `.owner_bootstrap_token` (mode `0o600`, excluded from Git and Docker).
- Immediately destroys `.owner_bootstrap_token` on success; every subsequent attempt returns `403 OWNER_ALREADY_INITIALIZED`.

---

## 3. Entitlement & Security Guarantees (Verified via Automated Suite)

- Public `/api/tenants/register` and `/api/auth/bootstrap-register` strictly ignore any client-supplied `is_lifetime_free` or `status: 'lifetime_free'` fields.
- Self-serve tenant billing routes (`/api/tenant/billing/checkout`, `change-plan`, `cancel`) reject modifications to an Owner `lifetime_free` workspace.
- Platform Admin access into external customers' financial tables continues to require explicit customer-issued, time-bound **Support Grants** (`tenant_support_grants`).
