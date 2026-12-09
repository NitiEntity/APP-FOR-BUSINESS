# REGRESSION TEST REPORT

**Execution Scope:** All automated suites re-executed **after final code and UI edits** against the clean-start `portal_accounting.db` (read-only probes on live `127.0.0.1:3300` + isolated test DBs on `Ports 3392–3397`). Live clean `portal_accounting.db` has zero polluted test rows.  

---

## 1. Passed Automated Suites (`0` Failed Suites)

| Suite | Scope Verified | Outcome | Count |
|---|---|---|---|
| **Phase 1.5 Clean Start, Owner Free & Simple SaaS** (`verify_phase1_5_clean_start.js`) | Clean live state (`needsOwnerBootstrap=true`, `niti-entity` `401`), invalid token rejection (`401`), first-owner + `lifetime_free` bootstrap (`201`), replay lock (`403`), lifetime billing immunity (`400`), customer trial forced + expiry `402`, configurable plan pricing (`PUT /api/platform/plans/:code`, `/api/plans`), 12 business types (`12`), Freelancer inventory disabled (`false`) & trial-off `past_due`, Simple Dashboard daily `moneyReceived`/`moneySpent` (`2500`/`1500`) | **PASSED** | **19 / 19** |
| **Phase 6 Commercial Security & Billing** (`verify_phase6_commercial.js`) | Headers, path traversal protection, trial expiry (`402`), workspace export (`200`), GST billing invoice (`SAC 998314`), HMAC payment webhook replay guard, password reset, strict host backup `403` for tenant admin, isolated DR restore `OK` | **PASSED** | **18 / 18** |
| **Phase 5 Platform Governance & Isolation** (`verify_phase5_platform.js`) | Tier-1 `platform_admin` CLI setup, tenant privacy wall (`403 SUPPORT_GRANT_REQUIRED`), time-bound consent grants, dual audit trail, revocation, seat/branch limits, suspension & deletion lifecycle | **PASSED** | **41 / 41** |
| **Phase 4 Connectors, Crypto & Outbox** (`verify_phase4_connectors.js`) | 10-provider capability matrix, AES-256-GCM `enc::` secrets + masking, HTTPS validation, HMAC webhooks, backoff/DeadLetter recovery, `HTTP 409` conflict queue, exports (CSV/IIF/GSTR-1/JSON), cross-tenant isolation (`404`) | **PASSED** | **32 / 32** |
| **Phase 3 Double-Entry Accounting** (`verify_phase3_accounting.js`) | 15 groups / 20 COA accounts, unbalanced voucher rejection (`400`), SQLite immutability triggers (`del=true, unbal=true`), Trial Balance (`Dr === Cr = 14310`), Balance Sheet (`12310 === 12310`), Cash Flow (`11540`), AR/AP aging, reversals, closed-period lock (`409`) | **PASSED** | **20 / 20** |
| **Pre-Deploy Bundle & Clean DR Audit** (`verify_predeploy_audit.js`) | Clean Docker bundle (`45` files, `0` leaked secrets/DBs), isolated backup + restore drill (`OK`, `fk=0`), HTTPS `Set-Cookie` (`HttpOnly; SameSite=Lax; Secure`) | **PASSED** | **3 / 3** |
| **Cloud Gateway Microservice** (`cloud_gateway_service/test_gateway.js`) | Health, Meta GET verification, HMAC POST buffering, authenticated pull, ACK, empty re-delivery verification, metrics | **PASSED** | **10 / 10** |

---

## 2. Real Browser Interactive & Mobile UI Verification (Isolated Ephemeral Instance `3388`)

Executed via live Chromium `browser` subagent prior to the final minor drawer-resize & footer-pill CSS tweak (core JS routes & post-edit syntax verified):
- **Onboarding Wizard (`127.0.0.1:3388`):** `"What type of business do you run?"`, registered `"Sunrise Bakery"`, built-in accounting. **PASS**
- **Simple Mode `"My Business"` Home:** Plain-English title, welcome banner, trial indicator, `5` summary cards, `10` action buttons, `0` console/HTTP errors. **PASS**
- **Guided Workflows End-to-End:** 4-step `Add Money Spent` (`₹500.00`), 5-step `New Sale` (`₹650.00`), 4-step `Add Customer`, summary cards updated live. **PASS**
- **Mode Switch & Mobile (`390x844`):** `Simple Mode` <-> `Advanced Accounting` switch verified; cards & buttons stacked with `0` horizontal overflow (`390.4px`). **PASS** *(Minor sidebar drawer resize quirk & Tally footer pill hiding subsequently fixed and syntax/backend re-verified.)*

---

## 3. Blocked & Not Live-Tested Items (Honest Status)

| Item | Status | Reason |
|---|---|---|
| **Live TallyPrime (`127.0.0.1:9000`)** | **BLOCKED (Offline)** | Port `9000` was not listening on the workstation; XML generation/queuing verified in unit/outbox tests, live Tally sync NOT live-tested. |
| **Live External Zoho / WhatsApp / Meta / Razorpay API Calls** | **NOT LIVE-TESTED** | Verified via HMAC/adapter/webhook harness tests only (`LIVE_PAYMENTS_ENABLED=false`; no external SaaS/Meta tokens configured). |
| **Windows Task Scheduler `.bat`/`.ps1` Services** | **NOT LIVE-EXECUTED** | Scripts inspected; host Windows Task Scheduler was not modified during Phase 1. |
| **Unit Checks Verified Earlier (`gstEngine`, `tally.js` XML, `syncQueue`):** | **PASSED Previously** | Not edited since prior verified pass (`gstEngine`, `tally.js`, `syncQueue` unchanged). |
